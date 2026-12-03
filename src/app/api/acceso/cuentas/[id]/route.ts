import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorText, log } from "@/lib/log";
import { ERROR_SIN_MIGRACION, faltaLaMigracion, leerEstadoDeSesion } from "@/lib/acceso/estado-de-sesion";
import {
  agentAccountPatchSchema,
  firstIssueMessage,
  MSG_PASSWORD_SHORT_SEGURIDAD,
  PASSWORD_MIN_SEGURIDAD,
  type AgentAccountPatchResponse,
} from "@/lib/agent-account";

// ---------------------------------------------------------------------------
// Cambiar el nombre visible y la contraseña de una cuenta del CRM (T7, plan
// "El CRM solo abre en las computadoras del negocio", 2/12/2026, D14–D17).
//
// Reemplaza a la ruta `PATCH` de agentes (T6 de "Ronda del cliente",
// 30/9/2026), que se borró: no queda una segunda puerta. Aquella ruta decidía con
// `role === "admin"` mirando la sesión; con el rol `seguridad` (D2) eso ya no
// alcanza ni es lo correcto, porque un admin NO puede tocar credenciales. Ahora
// decide la BASE: `acceso_autorizar_cuenta` llamada con la sesión de quien pide
// responde 42501 si no es una cuenta `seguridad` con `aal2` vigente (o es la
// OTRA cuenta `seguridad`, D4/D16), P0002 si la cuenta no existe, y para una
// clave deja un permiso de UN minuto y UN uso que el trigger de `auth.users`
// consume al cambiar la contraseña (D15).
//
// Orden, y por qué (T8, 2/12/2026: la contraseña va ANTES del nombre, y si GoTrue
// la rechaza se borra el permiso que quedó sin usar):
//   1. Cuerpo (tamaño, JSON, esquema) y forma del id: barato, sin tocar la base.
//   2. Quién pide: `estado_de_acceso()` con el cliente de SESIÓN (el `sub` ya lo
//      verificó PostgREST; D13). Sin sesión es 401: `acceso_autorizar_cuenta`
//      solo no lo distinguiría, porque `anon` también recibe 42501.
//   3. `acceso_autorizar_cuenta` con la misma sesión. `p_clave` solo viaja en
//      `true` si el cuerpo trae una clave: pedir el permiso de más dejaría un
//      permiso abierto un minuto que nadie va a usar.
//   4. SOLO ahora se crea el cliente admin (service_role), que salta la RLS y
//      los triggers de `agents`.
//
// La contraseña no aparece jamás en logs, respuestas ni mensajes de error: el
// log lleva los NOMBRES de los campos, y un error de GoTrue se traduce a un
// motivo propio en vez de copiar su texto.
// ---------------------------------------------------------------------------

const MAX_CUERPO_BYTES = 8 * 1024;
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

type Json = AgentAccountPatchResponse | { error: string };

function json(body: Json, status: number) {
  return NextResponse.json(body, { status, headers: SIN_CACHE });
}

const NOT_FOUND = "No existe ese asesor.";

interface AuthErrorLike {
  code?: string;
  status?: number;
}

/**
 * El motivo que ve quien cambia la clave cuando GoTrue la rechaza. Nunca se
 * copia `error.message`: es texto en inglés del proveedor (o de la base) y
 * nada garantiza que no repita lo que se le mandó.
 */
function passwordFailureReason(error: unknown): string {
  const { code, status } = (error ?? {}) as AuthErrorLike;
  switch (code) {
    case "weak_password":
      return "el servicio de acceso la considera demasiado débil.";
    case "same_password":
      return "es igual a la contraseña actual.";
    case "user_not_found":
      return "la cuenta de acceso de ese asesor no existe.";
    default:
      return typeof status === "number"
        ? `el servicio de acceso respondió con el código ${status}.`
        : "el servicio de acceso no respondió.";
  }
}

/** Texto de log de un error, con cualquier aparición de la contraseña tapada. */
function redacted(error: unknown, password: string | undefined): string {
  const text = errorText(error);
  return password ? text.split(password).join("[oculto]") : text;
}

/**
 * T8 (2/12/2026): si GoTrue rechazó la contraseña (débil, igual a la actual, un
 * corte), el permiso de UN minuto que dio `acceso_autorizar_cuenta` queda sin
 * consumir, y durante ese minuto cualquiera con la sesión de esa cuenta podría
 * cambiarse la clave por fuera de /seguridad (`auth.updateUser`). Se borra con el
 * cliente admin. Un fallo del borrado solo deja un aviso: no tapa el error
 * original que ve quien pidió el cambio.
 */
async function borrarPermisoDeClave(admin: ReturnType<typeof createAdminClient>, targetId: string, byId: string) {
  try {
    const { error } = await admin.from("acceso_permisos_clave").delete().eq("agent_id", targetId);
    if (error) log.warn("asesor_permiso_clave_no_borrado", { targetId, byId, detail: errorText(error) });
  } catch (err) {
    log.warn("asesor_permiso_clave_no_borrado", { targetId, byId, detail: errorText(err) });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id: targetId } = await context.params;

  // 1. Cuerpo e id.
  const declarado = Number(request.headers.get("content-length"));
  if (Number.isFinite(declarado) && declarado > MAX_CUERPO_BYTES) {
    return json({ error: "El cuerpo es demasiado grande." }, 413);
  }
  let texto: string;
  try {
    texto = await request.text();
  } catch {
    return json({ error: "No se pudo leer el cuerpo." }, 400);
  }
  if (Buffer.byteLength(texto, "utf8") > MAX_CUERPO_BYTES) {
    return json({ error: "El cuerpo es demasiado grande." }, 413);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(texto);
  } catch {
    return json({ error: "El cuerpo de la petición no es JSON válido." }, 400);
  }
  const parsed = agentAccountPatchSchema.safeParse(raw);
  if (!parsed.success) return json({ error: firstIssueMessage(parsed.error) }, 400);
  const { displayName, password } = parsed.data;

  // Un id que no es UUID haría que la base responda 22P02 (un 500 que no dice
  // nada): para quien pide, esa cuenta no existe.
  if (!z.uuid().safeParse(targetId).success) return json({ error: NOT_FOUND }, 404);

  // 2. Quién pide, según la base.
  const supabase = await createClient();
  const lectura = await leerEstadoDeSesion(supabase);
  if (!lectura.ok) return json({ error: lectura.error }, lectura.status);
  const byId = lectura.estado.agent_id;

  // La cuenta de seguridad que se cambia a SÍ MISMA la clave exige 12, como el
  // script del servidor: es la única que abre desde cualquier sitio. Va ANTES de
  // pedir el permiso (que dura un minuto y no debe gastarse en algo rechazado) y
  // compara los ids normalizados: un UUID en mayúsculas es el mismo UUID.
  if (
    password !== undefined &&
    lectura.estado.rol === "seguridad" &&
    targetId.toLowerCase() === byId.toLowerCase() &&
    password.length < PASSWORD_MIN_SEGURIDAD
  ) {
    return json({ error: MSG_PASSWORD_SHORT_SEGURIDAD }, 400);
  }

  // 3. La base autoriza. El permiso de clave dura un minuto y es de un solo uso.
  const { error: authError } = await supabase.rpc("acceso_autorizar_cuenta", {
    p_agent_id: targetId,
    p_nombre: displayName !== undefined,
    p_clave: password !== undefined,
  });
  if (authError) {
    if (faltaLaMigracion(authError)) {
      log.error("acceso_sin_migracion", { rpc: "acceso_autorizar_cuenta", detail: errorText(authError) });
      return json({ error: ERROR_SIN_MIGRACION }, 503);
    }
    if (authError.code === "42501") {
      log.warn("asesor_edicion_rechazada", { targetId, byId, motivo: "sin_permiso" });
      return json({ error: "Solo la cuenta de seguridad, con su código vigente, puede cambiar cuentas." }, 403);
    }
    if (authError.code === "P0002") return json({ error: NOT_FOUND }, 404);
    log.error("asesor_edicion_autorizacion_fallida", { targetId, byId, detail: errorText(authError) });
    return json({ error: "No se pudo verificar el permiso." }, 500);
  }

  // 4. Recién ahora el cliente admin.
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (err) {
    log.error("asesor_edicion_sin_cliente_admin", { targetId, byId, detail: errorText(err) });
    return json({ error: "No se pudo guardar el cambio." }, 500);
  }

  const failures: string[] = [];
  let nameUpdated = false;
  let passwordUpdated = false;

  // 5. Contraseña, PRIMERO (T8, 2/12/2026): el permiso de la base vence al minuto
  // y, con el nombre antes, una llamada lenta a `agents` se ponía entre la
  // autorización y este paso. Cambiarla cierra las sesiones de esa cuenta (GoTrue
  // las borra) y, desde T8, también los tokens ya emitidos (la base anota el
  // cambio en `acceso_claves_cambiadas`).
  if (password !== undefined) {
    let passwordError: unknown = null;
    try {
      const { error } = await admin.auth.admin.updateUserById(targetId, { password });
      passwordError = error;
    } catch (err) {
      passwordError = err;
    }
    if (passwordError) {
      log.error("asesor_clave_no_cambiada", { targetId, byId, detail: redacted(passwordError, password) });
      failures.push(`No se pudo cambiar la contraseña: ${passwordFailureReason(passwordError)}`);
      await borrarPermisoDeClave(admin, targetId, byId);
    } else {
      passwordUpdated = true;
    }
  }

  // 6. Nombre visible. La UI muestra siempre `agents.display_name`; el
  // metadata de auth solo lo lee `handle_new_agent` al crear el usuario, así
  // que sincronizarlo es un extra: se hace al FINAL, después de la clave.
  if (displayName !== undefined) {
    const { data: rows, error: nameError } = await admin
      .from("agents")
      .update({ display_name: displayName })
      .eq("id", targetId)
      .select("id");
    if (nameError || !rows || rows.length === 0) {
      log.error("asesor_nombre_no_cambiado", {
        targetId,
        byId,
        detail: nameError ? errorText(nameError) : "el UPDATE no afectó ninguna fila",
      });
      failures.push("No se pudo cambiar el nombre visible.");
    } else {
      nameUpdated = true;
    }
  }

  // 7. El metadata del nombre, aparte y sin contraseña. Un fallo no invalida
  // el nombre: queda un aviso y nada más.
  if (nameUpdated) {
    try {
      const { error: metaError } = await admin.auth.admin.updateUserById(targetId, {
        user_metadata: { display_name: displayName },
      });
      if (metaError) {
        log.warn("asesor_metadata_nombre_no_sincronizado", { targetId, detail: errorText(metaError) });
      }
    } catch (err) {
      log.warn("asesor_metadata_nombre_no_sincronizado", { targetId, detail: errorText(err) });
    }
  }

  const campos = [nameUpdated && "nombre", passwordUpdated && "contraseña"].filter(Boolean).join(",");
  if (campos) log.info("asesor_editado", { targetId, byId, campos });

  if (failures.length === 0) return json({ ok: true, nameUpdated, passwordUpdated }, 200);

  // Nunca un «guardado» a medias en silencio: 207 si algo quedó, 500 si nada.
  const status = nameUpdated || passwordUpdated ? 207 : 500;
  return json({ ok: false, nameUpdated, passwordUpdated, error: failures.join(" ") }, status);
}
