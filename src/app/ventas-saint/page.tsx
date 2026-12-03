import { exigirAccesoVentasSaint } from "./acceso-servidor";
import { corteDeCaracas } from "./corte";
import { primero } from "@/app/panel/params";
import type { ParametrosDePagina } from "@/app/panel/params";
import { VentasSaintView } from "@/components/ventas-saint/ventas-saint-view";
import { vistaVentasSaintDesdeParam } from "@/components/ventas-saint/vistas";
import { fetchBusinessHours } from "@/lib/data";
import { fetchMetasVenta } from "@/lib/paneles-data";
import { shiftDayKey, todayKey } from "@/lib/sales-day";
import {
  fetchAlertas,
  fetchOnline,
  fetchPedidos,
  fetchProductos,
  fetchTienda,
  fetchTotales,
} from "@/lib/ventas-saint/datos";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";

/** Cuántos productos más vendidos pide cada pestaña. */
const LIMITE_PRODUCTOS = 10;

/**
 * Cuántos días (contando hoy) lee la serie que mide la meta de hoy y su calendario. Salen
 * 31 días hábiles de 30 días corridos, y el calendario muestra los últimos 30 hábiles; 45
 * cubre eso con holgura y se queda bajo el tope de 92 días en que la base cambia el grano
 * de `dia` a `mes` (V-T8b).
 */
const DIAS_PARA_LA_META = 45;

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
 *   falló, el anterior no se pide y la comparación queda `null`.
 *
 * - (V-T8b) Solo gerencia lee, además, las metas diarias, el horario de la tienda y la serie
 *   de los últimos 45 días terminando HOY (`recientes`): una lectura APARTE del período
 *   elegido, porque la meta de hoy y su calendario no cambian con «30 días». Cada bloque
 *   degrada por su cuenta. El asesor no pide ninguno de los tres.
 *
 * Por ahora `fetchPedidos` se pide sin filtro (todos los estados, primera página): V-T7
 * le dará filtros y paginación por la URL.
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
  const rango = { desde: periodo.desde, hasta: periodo.hasta };
  const rangoAnterior = { desde: periodo.anterior.desde, hasta: periodo.anterior.hasta };

  if (!esGerencia) {
    const [pedidos, alertas] = await Promise.all([fetchPedidos(supabase, rango), fetchAlertas(supabase)]);
    return <VentasSaintView ahora={ahora} periodo={periodo} vista={vista} esGerencia={false} pedidos={pedidos} alertas={alertas} />;
  }

  const totalesActual = fetchTotales(supabase, rango);
  const anterior =
    periodo.periodo === "hoy"
      ? totalesActual.then((t) => {
          const corte = t.ok ? corteDeCaracas(t.dato.ultimoDocumentoEn, periodo.desde) : null;
          return corte === null ? null : fetchTotales(supabase, rangoAnterior, corte);
        })
      : fetchTotales(supabase, rangoAnterior);

  const hoy = todayKey(ahora);
  const rangoDeLaMeta = { desde: shiftDayKey(hoy, -(DIAS_PARA_LA_META - 1)), hasta: hoy };
  // El módulo de los productos es el de la pestaña; el Resumen los pide de los tres.
  const moduloDeProductos = vista === "online" ? "online" : vista === "tienda" ? "tienda" : undefined;

  const [totales, anteriorLeido, productos, online, tienda, pedidos, alertas, metas, recientes, horario] = await Promise.all([
    totalesActual,
    anterior,
    fetchProductos(supabase, rango, moduloDeProductos, LIMITE_PRODUCTOS),
    vista === "online" ? fetchOnline(supabase, rango) : undefined,
    vista === "tienda" ? fetchTienda(supabase, rango) : undefined,
    vista === "online" ? fetchPedidos(supabase, rango) : undefined,
    vista === "online" ? fetchAlertas(supabase) : undefined,
    fetchMetasVenta(supabase),
    fetchTotales(supabase, rangoDeLaMeta),
    fetchBusinessHours(supabase),
  ]);

  return (
    <VentasSaintView
      ahora={ahora}
      periodo={periodo}
      vista={vista}
      esGerencia
      totales={totales}
      anterior={anteriorLeido}
      productos={productos}
      online={online}
      tienda={tienda}
      pedidos={pedidos}
      alertas={alertas}
      metas={metas}
      recientes={recientes}
      horario={horario}
    />
  );
}
