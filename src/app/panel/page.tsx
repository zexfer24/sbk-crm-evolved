import { exigirAccesoPaneles } from "./acceso-servidor";
import { leerDashboard } from "@/app/ventas-saint/leer";
import { fetchBusinessHours } from "@/lib/data";
import { bloqueConTopeAntesDelInicio, fetchPanelConversaciones, fetchPanelVentasActivas } from "@/lib/paneles-data";
import { vistaDelSelector } from "@/lib/paneles/canal";
import { esRangoVacio, periodoDesdeParam } from "@/lib/paneles/periodos";
import { rangosDelDashboard } from "@/lib/paneles/rangos";
import type { PanelConversaciones } from "@/lib/paneles/parse";
import { DashboardView } from "@/components/paneles/dashboard-view";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { primero, type ParametrosDePagina } from "./params";

/**
 * Dashboard (plan "Paneles", 13/11/2026; reescrito el 3/12/2026, plan «Ventas SAINT», V-T15). El Dashboard
 * mide el dinero UNA sola vez, con lo FACTURADO en SAINT: `leerDashboard` (el mismo código de totales, anterior
 * con corte y metas que usa «Ventas SAINT») trae el período, el día de hoy por hora, las metas y lo propio de
 * cada vista. Hasta V-T13 la página además leía lo ENVIADO desde el CRM (`panel_ventas` de hoy, del período
 * previo, de la historia de 40 días y del año) y la tasa BCV: ese bloque entero se retiró, junto con «Enviado
 * a SAINT», la proyección y el tablero mensual. De lo enviado solo queda la cuenta de «pedidos sin facturar»,
 * que ya viene dentro de `fetchPedidos`.
 *
 * Lo que sigue leyéndose de los paneles es lo que no es dinero: las ventas EN CURSO (presupuestos y carritos
 * todavía sin enviar) y las conversaciones (conversión). Cada lectura degrada por su cuenta (`Bloque`): una
 * que falle pinta "No disponible" solo en su bloque.
 *
 * Antes de leer nada verifica el rol (`exigirAccesoPaneles`, 15/11/2026): el layout se renderiza en paralelo
 * con esta página, así que sin esto un asesor disparaba las lecturas igual. Las RPC lo vuelven a verificar
 * (42501, que SÍ se relanza y atrapa `error.tsx`).
 *
 * 21/11/2026: las conversaciones nunca arrancan antes del piso de datos de los paneles; un rango vacío NO llama
 * a su RPC y la vista recibe `bloqueConTopeAntesDelInicio()`.
 *
 * `?vista=tienda` (V-T13/V-T15): la tienda ya no tiene presupuestos ni conversaciones propias (la caja no pasa
 * por el CRM), así que NO se llama a ninguna RPC `panel_*`; se lee solo lo facturado y el horario. Todo, en UN
 * solo `Promise.all`.
 */
export default async function PanelDashboardPage({ searchParams }: { searchParams: ParametrosDePagina }) {
  const { supabase } = await exigirAccesoPaneles();
  const params = await searchParams;
  const periodo = periodoDesdeParam(primero(params.periodo));
  const vista = vistaDelSelector(primero(params.vista));

  const ahora = new Date();
  // El MISMO período con el que lee «Ventas SAINT»: los ids de los paneles son un subconjunto de los suyos.
  const periodoVentas = resolverPeriodo({ periodo }, ahora);

  if (vista === "tienda") {
    const [lectura, horario] = await Promise.all([
      leerDashboard(supabase, { periodo: periodoVentas, vista, ahora }),
      fetchBusinessHours(supabase),
    ]);
    return <DashboardView periodo={periodo} vista={vista} ahora={ahora} lectura={lectura} horario={horario} />;
  }

  const rangoDeConversaciones = rangosDelDashboard(periodo, ahora).periodo;
  const [lectura, horario, ventasActivas, conversaciones] = await Promise.all([
    leerDashboard(supabase, { periodo: periodoVentas, vista, ahora }),
    fetchBusinessHours(supabase),
    fetchPanelVentasActivas(supabase),
    esRangoVacio(rangoDeConversaciones)
      ? Promise.resolve(bloqueConTopeAntesDelInicio<PanelConversaciones>())
      : fetchPanelConversaciones(supabase, rangoDeConversaciones.desde, rangoDeConversaciones.hasta),
  ]);

  return (
    <DashboardView
      periodo={periodo}
      vista={vista}
      ahora={ahora}
      lectura={lectura}
      horario={horario}
      ventasActivas={ventasActivas}
      conversaciones={conversaciones}
    />
  );
}
