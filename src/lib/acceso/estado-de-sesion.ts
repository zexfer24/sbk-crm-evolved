import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { errorText, log } from "@/lib/log";
import { parseEstadoDeAcceso, type EstadoDeAcceso } from "./tipos";

// ---------------------------------------------------------------------------
// Quién es la sesión que pide, según la BASE (T2, plan "El CRM solo abre en
// las computadoras del negocio", 2/12/2026). `estado_de_acceso()` corre con el
// cliente de SESIÓN: el `session_id` y el `agent_id` que devuelve ya los
// verificó PostgREST contra la firma del token. Nunca se leen de la cookie sin
// verificar (D13) ni del cuerpo de la petición.
// ---------------------------------------------------------------------------

export type LecturaDeSesion =
  | { ok: true; estado: EstadoDeAcceso & { agent_id: string; session_id: string } }
  | { ok: false; status: 401 | 500 | 503; error: string };

/** La RPC o la tabla todavía no existen: la migración 20261202010000 no se aplicó. */
export function faltaLaMigracion(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

export const ERROR_SIN_MIGRACION = "El control de acceso por equipo todavía no está disponible.";

export async function leerEstadoDeSesion(supabase: Pick<SupabaseClient<Database>, "rpc">): Promise<LecturaDeSesion> {
  const { data, error } = await supabase.rpc("estado_de_acceso");

  if (error) {
    if (faltaLaMigracion(error)) {
      log.error("acceso_sin_migracion", { rpc: "estado_de_acceso", detail: errorText(error) });
      return { ok: false, status: 503, error: ERROR_SIN_MIGRACION };
    }
    // Sin sesión el rol `anon` no tiene permiso sobre la RPC (42501), y un
    // token vencido o alterado lo rechaza PostgREST antes (PGRST301/303).
    if (error.code === "42501" || error.code === "PGRST301" || error.code === "PGRST303") {
      return { ok: false, status: 401, error: "Sin sesión." };
    }
    log.error("acceso_estado_no_consultable", { detail: errorText(error) });
    return { ok: false, status: 500, error: "No se pudo verificar la sesión." };
  }

  const estado = parseEstadoDeAcceso(data);
  if (!estado) {
    log.error("acceso_estado_ilegible", {});
    return { ok: false, status: 500, error: "No se pudo verificar la sesión." };
  }
  if (!estado.agent_id || !estado.session_id) return { ok: false, status: 401, error: "Sin sesión." };

  return { ok: true, estado: { ...estado, agent_id: estado.agent_id, session_id: estado.session_id } };
}
