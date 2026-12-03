import { exigirAccesoVentasSaint } from "./acceso-servidor";
import { corteDeCaracas } from "./corte";
import { primero } from "@/app/panel/params";
import type { ParametrosDePagina } from "@/app/panel/params";
import { VentasSaintView } from "@/components/ventas-saint/ventas-saint-view";
import { vistaVentasSaintDesdeParam } from "@/components/ventas-saint/vistas";
import {
  fetchAlertas,
  fetchOnline,
  fetchPedidos,
  fetchProductos,
  fetchTienda,
  fetchTotales,
} from "@/lib/ventas-saint/datos";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";

/** Cuántos productos más vendidos pide el Resumen y la Tienda. */
const LIMITE_PRODUCTOS = 10;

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

  const [totales, anteriorLeido, productos, online, tienda, pedidos, alertas] = await Promise.all([
    totalesActual,
    anterior,
    vista === "online" ? undefined : fetchProductos(supabase, rango, vista === "tienda" ? "tienda" : undefined, LIMITE_PRODUCTOS),
    vista === "online" ? fetchOnline(supabase, rango) : undefined,
    vista === "tienda" ? fetchTienda(supabase, rango) : undefined,
    vista === "online" ? fetchPedidos(supabase, rango) : undefined,
    vista === "online" ? fetchAlertas(supabase) : undefined,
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
    />
  );
}
