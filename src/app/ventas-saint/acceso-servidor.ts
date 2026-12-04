import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchCurrentAgent } from "@/lib/data";
import { puedeVerPaneles } from "@/lib/paneles/acceso";

/**
 * Candado de servidor de «Ventas SAINT» (plan del 2/12/2026, V2), mismo patrón que
 * `src/app/panel/acceso-servidor.ts`. A diferencia de `/panel`, esta ruta la abre
 * también un asesor —ve SOLO «Mis pedidos»—, así que no hay un layout que decida por
 * todos: la página llama a esta función ANTES de leer nada (un layout se renderiza en
 * paralelo con su página y no se vuelve a ejecutar al navegar entre hermanas).
 *
 * - sin sesión → `/login`;
 * - caja → `/inventario` (el middleware ya la frena; esto es la segunda barrera);
 * - un rol que no es asesor, supervisor ni admin → `/recorrido` (falla cerrado);
 * - `esGerencia` (supervisor/admin) decide qué se lee y qué se pinta.
 *
 * La puerta definitiva es la base: las funciones `facturado_*` vuelven a comprobar el
 * alcance (`facturado_alcance()`), así que un asesor no lee lo ajeno ni llamando a la
 * API directamente. `cache` hace que lo que se llame dentro del mismo request comparta
 * una sola consulta del agente.
 */
const ROLES_CON_ACCESO = ["agent", "supervisor", "admin"];

export const exigirAccesoVentasSaint = cache(async () => {
  const supabase = await createClient();
  const agente = await fetchCurrentAgent(supabase);

  if (!agente) redirect("/login");
  if (agente.role === "caja") redirect("/inventario");
  if (!ROLES_CON_ACCESO.includes(agente.role)) redirect("/recorrido");

  return { supabase, agente, esGerencia: puedeVerPaneles(agente.role) };
});
