import { exigirAccesoPaneles } from "../acceso-servidor";
import { leerGerencia } from "@/app/ventas-saint/leer";
import { fetchBusinessHours, fetchLatestBcvRate } from "@/lib/data";
import {
  bloqueAntesDelInicio,
  bloqueConTopeAntesDelInicio,
  fetchPanelConversaciones,
  fetchPanelVentas,
  fetchPanelVentasActivas,
} from "@/lib/paneles-data";
import { vistaDelSelector } from "@/lib/paneles/canal";
import type { PanelConversaciones, PanelVentas } from "@/lib/paneles/parse";
import { esRangoVacio, periodoDesdeParam } from "@/lib/paneles/periodos";
import { rangosDeAnaliticas } from "@/lib/paneles/rangos";
import { AnaliticasView } from "@/components/paneles/analiticas-view";
import { TiendaFacturadaView } from "@/components/paneles/tienda-facturada-view";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { primero, type ParametrosDePagina } from "../params";

/**
 * Analíticas (plan "Paneles", 13/11/2026). Ventas y conversaciones del período
 * y del previo (para comparar), el año (tablero mensual), ventas en curso,
 * horario y tasa BCV. Desde el 2/12/2026 (V-T8a) ya no lee los últimos 40 días
 * ni las metas: el calendario de rendimiento se mudó a «Ventas SAINT».
 * Misma regla que el Dashboard: todo se lee acá, la vista no toca esta página,
 * y el rol se verifica antes de leer (`exigirAccesoPaneles`, 15/11/2026) además
 * de en el layout y en las RPC.
 *
 * 21/11/2026 (plan "Los paneles cuentan desde el lunes 16/11/2026"): igual que
 * el Dashboard, un rango vacío (todo antes del piso de datos) no llama a su RPC
 * y recibe `bloqueAntesDelInicio()`, y sin período previo comparable
 * (`rangos.previo === null`) la vista recibe `null` en los dos previos.
 *
 * 3/12/2026 (plan «Ventas SAINT», V-T13): el selector ofrece SIEMPRE «Resumen · Online · En tienda».
 * Con `?vista=tienda` NO se llama a ninguna RPC `panel_*`: se lee lo FACTURADO en el mostrador con
 * `leerGerencia` (la lectura de «Ventas SAINT») y se devuelve `TiendaFacturadaView`, después del candado.
 */
export default async function PanelAnaliticasPage({ searchParams }: { searchParams: ParametrosDePagina }) {
  const { supabase } = await exigirAccesoPaneles();
  const params = await searchParams;
  const periodo = periodoDesdeParam(primero(params.periodo));
  const vista = vistaDelSelector(primero(params.vista));

  const ahora = new Date();

  if (vista === "tienda") {
    // Los ids de período de los paneles son un subconjunto de los de «Ventas SAINT».
    const periodoVentas = resolverPeriodo({ periodo }, ahora);
    const lectura = await leerGerencia(supabase, { periodo: periodoVentas, vista: "tienda", ahora });
    return (
      <TiendaFacturadaView
        panel="analiticas"
        periodo={periodo}
        rango={periodoVentas}
        ahora={ahora}
        totales={lectura.totales}
        anterior={lectura.anterior}
        productos={lectura.productos}
        tienda={lectura.tienda}
        metas={lectura.metas}
        recientes={lectura.recientes}
        horario={lectura.horario}
      />
    );
  }

  const rangos = rangosDeAnaliticas(periodo, ahora);
  const leerVentas = (r: { desde: Date; hasta: Date }) =>
    esRangoVacio(r) ? Promise.resolve(bloqueAntesDelInicio<PanelVentas>()) : fetchPanelVentas(supabase, r.desde, r.hasta);
  const leerConversaciones = (r: { desde: Date; hasta: Date }) =>
    esRangoVacio(r)
      ? Promise.resolve(bloqueConTopeAntesDelInicio<PanelConversaciones>())
      : fetchPanelConversaciones(supabase, r.desde, r.hasta);
  const [
    ventas,
    ventasPrevio,
    conversaciones,
    conversacionesPrevio,
    ventasAnio,
    ventasActivas,
    horario,
    tasaBcv,
  ] = await Promise.all([
    leerVentas(rangos.periodo),
    rangos.previo === null ? Promise.resolve(null) : leerVentas(rangos.previo),
    leerConversaciones(rangos.periodo),
    rangos.previo === null ? Promise.resolve(null) : leerConversaciones(rangos.previo),
    leerVentas(rangos.anio),
    fetchPanelVentasActivas(supabase),
    fetchBusinessHours(supabase),
    fetchLatestBcvRate(supabase),
  ]);

  return (
    <AnaliticasView
      periodo={periodo}
      vista={vista}
      ahora={ahora}
      rangos={rangos}
      ventas={ventas}
      ventasPrevio={ventasPrevio}
      conversaciones={conversaciones}
      conversacionesPrevio={conversacionesPrevio}
      ventasAnio={ventasAnio}
      ventasActivas={ventasActivas}
      horario={horario}
      tasaBcv={tasaBcv}
    />
  );
}
