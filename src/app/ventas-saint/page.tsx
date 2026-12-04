import { exigirAccesoVentasSaint } from "./acceso-servidor";
import { leerGerencia } from "./leer";
import { primero } from "@/app/panel/params";
import type { ParametrosDePagina } from "@/app/panel/params";
import { VentasSaintView } from "@/components/ventas-saint/ventas-saint-view";
import { vistaVentasSaintDesdeParam } from "@/components/ventas-saint/vistas";
import { fetchAlertas, fetchPedidos } from "@/lib/ventas-saint/datos";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";

/**
 * «Ventas SAINT» (plan del 2/12/2026), V-T5. Server component: comprueba el rol ANTES de
 * leer nada (`exigirAccesoVentasSaint`: el layout, si lo hubiera, se renderizaría en
 * paralelo) y después lee SOLO los bloques de la pestaña activa, en un `Promise.all`.
 * Cada lectura degrada por su cuenta (`Bloque`): una caída pinta «No disponible» en su
 * bloque y los demás siguen.
 *
 * - Asesor: únicamente sus pedidos y sus alertas, con CUALQUIER `?vista=`: ni totales, ni
 *   online, ni tienda, ni productos. El alcance lo vuelve a decidir la base.
 * - Gerencia: Resumen = totales + productos; Tienda = totales + tienda + productos de la
 *   tienda; Online = totales + online + pedidos + alertas.
 * - El período anterior se lee junto al actual. Con «hoy» (V7) se compara contra el mismo
 *   día de la semana pasada CORTADO a la hora del último documento copiado, así que
 *   primero hace falta el total actual: si no trae `ultimoDocumentoEn`, o el bloque
 *   falló, el anterior no se pide y la comparación queda `null`. Lo mismo vale para todo
 *   período que termina hoy (C1, 3/12/2026): el último día del anterior se corta a esa hora
 *   y los anteriores entran enteros; sin hora de hoy, `00:00:00` deja fuera ese último día.
 *
 * - (V-T8b) Solo gerencia lee, además, las metas diarias, el horario de la tienda y la serie
 *   de los últimos 45 días terminando HOY (`recientes`): una lectura APARTE del período
 *   elegido, porque la meta de hoy y su calendario no cambian con «30 días». Cada bloque
 *   degrada por su cuenta. El asesor no pide ninguno de los tres.
 *
 * Por ahora `fetchPedidos` se pide sin filtro (todos los estados, primera página): V-T7
 * le dará filtros y paginación por la URL.
 *
 * 3/12/2026 (V-T13): las lecturas de gerencia (totales, anterior con corte, metas, serie de 45
 * días, horario) se mudaron a `leer.ts` (`leerGerencia`) para que el Dashboard y Analíticas
 * lean lo facturado con el mismo código. Esta página solo decide quién entra y qué ve cada rol.
 */
export default async function VentasSaintPage({ searchParams }: { searchParams: ParametrosDePagina }) {
  const { supabase, esGerencia } = await exigirAccesoVentasSaint();
  const params = await searchParams;
  const ahora = new Date();
  const periodo = resolverPeriodo(
    { periodo: primero(params.periodo), desde: primero(params.desde), hasta: primero(params.hasta) },
    ahora
  );
  const vista = vistaVentasSaintDesdeParam(primero(params.vista));

  if (!esGerencia) {
    const rango = { desde: periodo.desde, hasta: periodo.hasta };
    const [pedidos, alertas] = await Promise.all([fetchPedidos(supabase, rango), fetchAlertas(supabase)]);
    return <VentasSaintView ahora={ahora} periodo={periodo} vista={vista} esGerencia={false} pedidos={pedidos} alertas={alertas} />;
  }

  const lectura = await leerGerencia(supabase, { periodo, vista, ahora });

  return <VentasSaintView ahora={ahora} periodo={periodo} vista={vista} esGerencia {...lectura} />;
}
