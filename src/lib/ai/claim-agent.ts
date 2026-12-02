import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { Area } from "@/lib/seba-v2-config";

export interface ClaimedAgent {
  id: string;
  displayName: string;
}

/**
 * Elige y "reclama" atómicamente al asesor con `last_assigned_at` más
 * antiguo. Antes, `escalateConversation` solo hacía un SELECT del
 * candidato y recién actualizaba `last_assigned_at` más tarde (vía trigger
 * al asignar la conversación) — dos escalamientos casi simultáneos podían
 * leer el mismo candidato antes de que ninguno lo hubiera "marcado", y
 * ambos le caían al mismo asesor en vez de repartirse.
 *
 * El reclamo usa un UPDATE...WHERE condicionado al valor de
 * `last_assigned_at` que se vio al leer (optimistic concurrency): si otra
 * llamada ya lo reclamó primero, el UPDATE no afecta ninguna fila y se
 * prueba con el siguiente candidato del pool.
 *
 * `excluir` (T10b-2, 29/9/2026, "Nadie sin atender"): ids de asesores que NO
 * pueden recibir el caso — el dueño actual y los que ya rotaron en el mismo
 * episodio de demora. Sin él, el reparto por round-robin podía devolverle la
 * conversación al mismo asesor que llevaba 15 minutos sin contestar. Se
 * filtra en memoria, no en la consulta, y el pool crece en `excluir.length`
 * (5 + excluidos) para que un pool de 5 lleno de excluidos no oculte a un
 * asesor elegible más allá del quinto puesto. Un excluido nunca se "marca"
 * con `last_assigned_at`: no recibió nada, su turno de reparto sigue igual.
 * Nunca reparte al rol `caja` ni al rol `seguridad` (filtros en la consulta,
 * no en memoria).
 * Si todos los activos están excluidos devuelve `null`, igual que sin
 * asesores. Sin `excluir` (o vacío) el comportamiento es el de siempre.
 *
 * `area` (S6, Seba v2, 17/11/2026): solo compiten los asesores que atienden esa
 * área (`agents.areas @> {area}`, filtro en la consulta, no en memoria: así el
 * límite del pool cuenta solo candidatos válidos). Sin `area` no se filtra por
 * áreas y el reparto es exactamente el de antes. Si nadie del área está
 * disponible devuelve `null`; reintentar sin área es decisión de quien llama
 * (`escalateConversation`).
 */
export async function claimNextAvailableAgent(
  supabase: SupabaseClient<Database>,
  opciones: { excluir?: string[]; area?: Area } = {}
): Promise<ClaimedAgent | null> {
  const excluidos = new Set(opciones.excluir ?? []);
  let consulta = supabase
    .from("agents")
    .select("id, display_name, last_assigned_at")
    .eq("is_active", true)
    // La caja (13/10/2026) solo ve el Inventario: en la base `is_agent()` le da
    // false y no puede abrir conversaciones. Una cuenta de caja nace
    // `is_active = false`, pero si alguien la activa, repartirle una escalada
    // de WhatsApp la dejaría asignada a quien no puede leerla (lead invisible).
    .neq("role", "caja")
    // La cuenta de los dueños (2/12/2026, D2) tampoco es un asesor: aunque alguien
    // le ponga `is_active = true`, nunca recibe un chat (la base le niega leerlo).
    .neq("role", "seguridad");
  if (opciones.area) consulta = consulta.contains("areas", [opciones.area]);
  const { data: candidates } = await consulta
    .order("last_assigned_at", { ascending: true, nullsFirst: true })
    .limit(5 + excluidos.size);

  const elegibles = (candidates ?? []).filter((c) => !excluidos.has(c.id)).slice(0, 5);

  for (const candidate of elegibles) {
    const now = new Date().toISOString();
    const query = supabase.from("agents").update({ last_assigned_at: now }).eq("id", candidate.id);
    const { data: claimed } =
      candidate.last_assigned_at === null
        ? await query.is("last_assigned_at", null).select("id, display_name")
        : await query.eq("last_assigned_at", candidate.last_assigned_at).select("id, display_name");

    if (claimed && claimed.length > 0) {
      return { id: claimed[0].id, displayName: claimed[0].display_name };
    }
    // Otra llamada reclamó este candidato primero — se prueba el siguiente.
  }

  return null;
}
