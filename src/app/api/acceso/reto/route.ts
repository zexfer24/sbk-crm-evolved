import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { errorText, log } from "@/lib/log";
import { crearReto } from "@/lib/acceso/reto";
import { leerEstadoDeSesion } from "@/lib/acceso/estado-de-sesion";

// ---------------------------------------------------------------------------
// POST /api/acceso/reto (T2, plan "El CRM solo abre en las computadoras del
// negocio", 2/12/2026, sección 6.2): el primer paso de la prueba del equipo.
//
// Devuelve `{ reto, sessionId }`. El `session_id` sale de `estado_de_acceso()`
// con el cliente de SESIÓN —ya verificado por PostgREST—, jamás del cuerpo ni
// de la cookie sin verificar; se le devuelve al navegador para que firme sobre
// `sbk-acceso:v1:<sessionId>:<reto>` sin tener que leer su propio token.
// El reto no guarda nada en el servidor: es `expira.hmac` (ver `reto.ts`).
//
// Abierto a todo rol (también `seguridad` y `caja`): el middleware no lo
// bloquea. No usa el cliente admin: no hace falta ningún privilegio.
// ---------------------------------------------------------------------------

const SIN_CACHE = { "Cache-Control": "no-store" } as const;

function responder(cuerpo: object, status: number) {
  return NextResponse.json(cuerpo, { status, headers: SIN_CACHE });
}

export async function POST() {
  const supabase = await createClient();
  const lectura = await leerEstadoDeSesion(supabase);
  if (!lectura.ok) return responder({ error: lectura.error }, lectura.status);

  // T8: contraseña cambiada después de emitirse el token. No hay reto que
  // entregar (no se va a vincular nada): se devuelve el estado y `vincularEsteEquipo`
  // lo entrega tal cual, para que el navegador cierre su sesión y vaya a /login.
  if (lectura.estado.motivo === "sesion_cerrada" || lectura.estado.motivo === "sesion_inactiva") {
    return responder(lectura.estado, 200);
  }

  try {
    const reto = crearReto(lectura.estado.session_id);
    return responder({ reto, sessionId: lectura.estado.session_id }, 200);
  } catch (err) {
    // Falta SUPABASE_SERVICE_ROLE_KEY: un error de despliegue, no del cliente.
    log.error("acceso_reto_no_creado", { detail: errorText(err) });
    return responder({ error: "No se pudo crear el reto." }, 500);
  }
}
