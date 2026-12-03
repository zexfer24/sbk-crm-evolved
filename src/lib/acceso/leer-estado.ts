import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEstadoDeAcceso, type EstadoDeAcceso } from "./tipos";

// ---------------------------------------------------------------------------
// La consulta de `estado_de_acceso()` desde el NAVEGADOR (T3, plan "El CRM solo
// abre en las computadoras del negocio", 2/12/2026): la usan la pantalla
// `/equipo` (cada 10 s) y la guardia (cada 45 s). Distingue tres resultados
// para que quien la llama no confunda "la base dijo que no" con "no pude
// preguntar": solo una respuesta VÁLIDA puede expulsar a alguien.
//
// Va con el cliente de sesión del navegador: la RPC es `security definer` y
// decide por `auth.uid()` y el `session_id` del token. Nunca lanza.
// ---------------------------------------------------------------------------

export type LecturaDeEstado =
  | { tipo: "ok"; estado: EstadoDeAcceso }
  /** La RPC no existe: la migración 20261202010000 todavía no se aplicó. No es motivo para expulsar a nadie. */
  | { tipo: "sin_migracion" }
  /** Sin red, sin sesión, token vencido o una respuesta ilegible. Tampoco expulsa. */
  | { tipo: "error" };

// Copia de `faltaLaMigracion` (`estado-de-sesion.ts`, solo servidor): este
// archivo corre en el navegador y no puede importar nada `server-only`.
function faltaLaMigracion(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

export async function leerEstadoDeAcceso(supabase: Pick<SupabaseClient, "rpc">): Promise<LecturaDeEstado> {
  try {
    const { data, error } = await supabase.rpc("estado_de_acceso");
    if (error) return faltaLaMigracion(error) ? { tipo: "sin_migracion" } : { tipo: "error" };
    const estado = parseEstadoDeAcceso(data);
    return estado ? { tipo: "ok", estado } : { tipo: "error" };
  } catch {
    return { tipo: "error" };
  }
}
