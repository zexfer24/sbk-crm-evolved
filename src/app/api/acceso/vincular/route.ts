import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorText, log } from "@/lib/log";
import { verificarReto } from "@/lib/acceso/reto";
import { huellaDeLlave, normalizarLlavePublica, verificarFirma } from "@/lib/acceso/firma";
import { describirEquipo } from "@/lib/acceso/tipo-equipo";
import { ERROR_SIN_MIGRACION, faltaLaMigracion, leerEstadoDeSesion } from "@/lib/acceso/estado-de-sesion";
import { parseEstadoDeAcceso } from "@/lib/acceso/tipos";

// ---------------------------------------------------------------------------
// POST /api/acceso/vincular (T2, plan "El CRM solo abre en las computadoras
// del negocio", 2/12/2026, sección 6.2): el segundo paso de la prueba del
// equipo. El navegador manda el reto que pidió, su llave pública y la firma
// del reto con la llave privada que no puede exportar.
//
// Orden, y por qué:
//   1. Cuerpo (tamaño y forma): barato, sin tocar la base.
//   2. Sesión con el cliente de SESIÓN (`estado_de_acceso()`): de ahí salen
//      `session_id` y `agent_id`. NUNCA del cuerpo ni de la cookie sin verificar.
//      Con `sesion_cerrada` (T8) se responde ahí mismo y no se vincula nada.
//   3. Reto (HMAC, vigencia, misma sesión) y firma ECDSA contra la llave que
//      mandó. La huella la calcula el servidor.
//   4. SOLO ahora se crea el cliente admin (service_role) y se llama a
//      `vincular_equipo`: ningún cuerpo hostil llega a la base sin probar antes
//      qué llave es y qué sesión es. La RPC no es ejecutable por `authenticated`.
//
// La respuesta es el `EstadoDeAcceso` de la base, con 200 aunque `permitido`
// sea false: un equipo pendiente es una respuesta válida, no un error.
// Nada de firma, reto ni llave en los logs.
// ---------------------------------------------------------------------------

const MAX_CUERPO_BYTES = 8 * 1024;
const MAX_TEXTO = 60;
const MAX_IP = 64;
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

function responder(cuerpo: object, status: number) {
  return NextResponse.json(cuerpo, { status, headers: SIN_CACHE });
}

/** Texto de pantalla: sin caracteres de control (un NUL rompe un `text` de Postgres) y a 60 caracteres. */
function limpiar(texto: string, largo: number): string {
  return texto.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, largo);
}

const cuerpoSchema = z.object({
  reto: z.string().min(1).max(200),
  llavePublica: z.unknown(),
  firma: z.string().min(1).max(200),
  navegador: z.string().max(MAX_CUERPO_BYTES).transform((t) => limpiar(t, MAX_TEXTO)),
  sistema: z.string().max(MAX_CUERPO_BYTES).transform((t) => limpiar(t, MAX_TEXTO)),
  movil: z.boolean(),
});

/**
 * La IP que se guarda para el panel. T8 (2/12/2026): el ÚLTIMO valor de
 * `x-forwarded-for`, no el primero. Lo que el cliente escribe en la cabecera va
 * al principio y lo puede inventar (la IP del panel serviría para despistar);
 * el proxy de adelante (Traefik) agrega al final la dirección que de verdad vio.
 */
function ipDe(request: Request): string | null {
  const valores = (request.headers.get("x-forwarded-for") ?? "").split(",");
  const ip = limpiar(valores[valores.length - 1] ?? "", MAX_IP);
  return ip === "" ? null : ip;
}

export async function POST(request: Request) {
  // 1. Cuerpo.
  const declarado = Number(request.headers.get("content-length"));
  if (Number.isFinite(declarado) && declarado > MAX_CUERPO_BYTES) {
    return responder({ error: "El cuerpo es demasiado grande." }, 413);
  }
  let texto: string;
  try {
    texto = await request.text();
  } catch {
    return responder({ error: "No se pudo leer el cuerpo." }, 400);
  }
  if (Buffer.byteLength(texto, "utf8") > MAX_CUERPO_BYTES) {
    return responder({ error: "El cuerpo es demasiado grande." }, 413);
  }
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto);
  } catch {
    return responder({ error: "El cuerpo no es JSON válido." }, 400);
  }
  const parsed = cuerpoSchema.safeParse(crudo);
  if (!parsed.success) return responder({ error: "El cuerpo no tiene la forma esperada." }, 400);
  const cuerpo = parsed.data;
  const llave = normalizarLlavePublica(cuerpo.llavePublica);
  if (!llave) return responder({ error: "La llave pública no es válida." }, 400);

  // 2. Sesión.
  const supabase = await createClient();
  const lectura = await leerEstadoDeSesion(supabase);
  if (!lectura.ok) return responder({ error: lectura.error }, lectura.status);
  const { estado } = lectura;

  // T8: la contraseña de la cuenta cambió después de emitirse este token. No se
  // vincula ni se renueva nada (vincular le daría 12 h más a un token que la base
  // ya cerró): se devuelve el estado para que el navegador cierre su sesión local
  // y vaya a /login. Va antes del reto: no hay nada que probar de una sesión muerta.
  if (estado.motivo === "sesion_cerrada" || estado.motivo === "sesion_inactiva") return responder(estado, 200);

  // 3. Reto y firma.
  let retoValido: boolean;
  try {
    retoValido = verificarReto(cuerpo.reto, estado.session_id);
  } catch (err) {
    log.error("acceso_reto_no_verificable", { detail: errorText(err) });
    return responder({ error: "No se pudo verificar el reto." }, 500);
  }
  if (!retoValido) {
    log.warn("acceso_vinculo_rechazado", { motivo: "reto", agentId: estado.agent_id });
    return responder({ error: "El reto no es válido o venció." }, 403);
  }
  const firmaValida = await verificarFirma({ llave, firma: cuerpo.firma, sessionId: estado.session_id, reto: cuerpo.reto });
  if (!firmaValida) {
    log.warn("acceso_vinculo_rechazado", { motivo: "firma", agentId: estado.agent_id });
    return responder({ error: "La firma no es válida." }, 403);
  }

  // La cuenta de seguridad no necesita equipo, y sin fila en `agents` no hay a
  // quién vincular: se devuelve su estado tal cual, sin crear nada.
  if (estado.rol === null || estado.rol === "seguridad") return responder(estado, 200);

  // 4. Recién ahora la base, con service_role.
  const userAgent = request.headers.get("user-agent") ?? "";
  const declaraMovil = cuerpo.movil || request.headers.get("sec-ch-ua-mobile") === "?1";
  const descrito = describirEquipo({ userAgent, uaMovil: declaraMovil });

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("vincular_equipo", {
    p_session_id: estado.session_id,
    p_agent_id: estado.agent_id,
    p_huella: huellaDeLlave(llave),
    p_llave: { ...llave },
    p_tipo: descrito.tipo,
    p_navegador: cuerpo.navegador || descrito.navegador,
    p_sistema: cuerpo.sistema || descrito.sistema,
    // El tipo generado dice `string`, pero la RPC acepta null (`coalesce(p_ip,
    // ultima_ip)`: sin IP no pisa la última conocida).
    p_ip: ipDe(request) as string,
  });

  if (error) {
    if (faltaLaMigracion(error)) {
      log.error("acceso_sin_migracion", { rpc: "vincular_equipo", detail: errorText(error) });
      return responder({ error: ERROR_SIN_MIGRACION }, 503);
    }
    if (error.code === "42501") {
      log.warn("acceso_vinculo_rechazado", { motivo: "sesion_ajena", agentId: estado.agent_id });
      return responder({ error: "Esa sesión no puede vincularse." }, 403);
    }
    log.error("acceso_vinculo_fallido", { agentId: estado.agent_id, detail: errorText(error) });
    return responder({ error: "No se pudo vincular el equipo." }, 500);
  }

  const resultado = parseEstadoDeAcceso(data);
  if (!resultado) {
    log.error("acceso_vinculo_ilegible", { agentId: estado.agent_id });
    return responder({ error: "No se pudo vincular el equipo." }, 500);
  }
  return responder(resultado, 200);
}
