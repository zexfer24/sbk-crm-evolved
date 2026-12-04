import type { SupabaseClient } from "@supabase/supabase-js";
import { corteDeCaracas } from "./corte";
import type { VistaVentasSaint } from "@/components/ventas-saint/vistas";
import type { BusinessHours } from "@/lib/business-hours";
import { fetchBusinessHours } from "@/lib/data";
import { fetchMetasVenta, type Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import { shiftDayKey, todayKey } from "@/lib/sales-day";
import {
  fetchAlertas,
  fetchOnline,
  fetchPedidos,
  fetchProductos,
  fetchTienda,
  fetchTotales,
} from "@/lib/ventas-saint/datos";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type {
  AlertaPedidos,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  PaginaPedidos,
  ProductoVendido,
} from "@/lib/ventas-saint/tipos";

/**
 * Las lecturas de gerencia de «Ventas SAINT», sacadas de `page.tsx` el 3/12/2026 (V-T13) para
 * que el Dashboard y Analíticas (`/panel`) lean lo FACTURADO con el MISMO código de totales,
 * anterior con corte y meta: dos copias de esa lógica acabarían contando distinto. La
 * lógica y los porqués no cambian; solo se mudaron de archivo. Las páginas llaman a
 * `exigirAcceso…` ANTES de pasarle a esto su cliente: nada de aquí comprueba el rol.
 */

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
 * El total del período y el anterior con el que se compara. Con «hoy» (V7) se compara contra
 * el mismo día de la semana pasada CORTADO a la hora del último documento copiado, así que
 * primero hace falta el total actual: si no trae `ultimoDocumentoEn`, o el bloque falló, el
 * anterior no se pide y la comparación queda `null`. Lo mismo vale para todo período que
 * termina hoy (C1, 3/12/2026): el último día del anterior se corta a esa hora y los
 * anteriores entran enteros; sin hora de hoy, `00:00:00` deja fuera ese último día.
 *
 * El actual se pide PRIMERO (antes que cualquier otra lectura de la página): el orden de las
 * llamadas es parte de lo que prueban los tests.
 */
function totalesConAnterior(supabase: SupabaseClient, periodo: PeriodoResuelto, hoy: string) {
  const rango = { desde: periodo.desde, hasta: periodo.hasta };
  const rangoAnterior = { desde: periodo.anterior.desde, hasta: periodo.anterior.hasta };
  const totalesActual = fetchTotales(supabase, rango);
  // C1 (3/12/2026): TODO período que termina hoy compara un día a medias contra uno entero
  // (el día 1 del mes daba −90 %). Con corte, la base recorta SOLO el último día del anterior
  // —el que corresponde a hoy— y deja los demás enteros. El corte es la hora del último
  // documento copiado; si hoy todavía no hay (`null`), «hoy» (un solo día) no tiene con qué
  // compararse y los demás períodos usan `00:00:00`, que deja fuera ese último día. Un período
  // que no termina hoy se compara entero contra entero, sin corte. Si el total actual falló no
  // se pide el anterior, en ningún caso.
  const terminaHoy = periodo.hasta === hoy;
  const unSoloDia = periodo.desde === periodo.hasta;
  const anterior = !terminaHoy
    ? fetchTotales(supabase, rangoAnterior)
    : totalesActual.then((t) => {
        if (!t.ok) return null;
        const corte = corteDeCaracas(t.dato.ultimoDocumentoEn, hoy);
        if (corte !== null) return fetchTotales(supabase, rangoAnterior, corte);
        return unSoloDia ? null : fetchTotales(supabase, rangoAnterior, "00:00:00");
      });
  return { totalesActual, anterior };
}

/**
 * (V-T8b) Las metas diarias y la serie de los últimos 45 días terminando HOY (`recientes`): una
 * lectura APARTE del período elegido, porque la meta de hoy y su calendario no cambian con
 * «30 días». Cada bloque degrada por su cuenta.
 */
function lecturasDeLaMeta(supabase: SupabaseClient, hoy: string) {
  const rangoDeLaMeta = { desde: shiftDayKey(hoy, -(DIAS_PARA_LA_META - 1)), hasta: hoy };
  return { metas: fetchMetasVenta(supabase), recientes: fetchTotales(supabase, rangoDeLaMeta) };
}

export interface GerenciaLeida {
  totales: Bloque<FacturadoTotales>;
  /** `null`: no se pudo pedir el período anterior (sin último documento o total caído). */
  anterior: Bloque<FacturadoTotales> | null;
  productos: Bloque<ProductoVendido[]>;
  online: Bloque<FacturadoOnline> | undefined;
  tienda: Bloque<FacturadoTienda> | undefined;
  pedidos: Bloque<PaginaPedidos> | undefined;
  alertas: Bloque<AlertaPedidos[]> | undefined;
  metas: Bloque<MetaVenta[]>;
  recientes: Bloque<FacturadoTotales>;
  horario: BusinessHours;
}

/**
 * Gerencia: Resumen = totales + productos; Tienda = totales + tienda + productos de la
 * tienda; Online = totales + online + pedidos + alertas. Además, siempre, las metas, el
 * horario de la tienda y la serie de los últimos 45 días terminando HOY. Un solo `Promise.all`;
 * cada lectura degrada por su cuenta (`Bloque`).
 *
 * Por ahora `fetchPedidos` se pide sin filtro (todos los estados, primera página): V-T7 le dio
 * filtros y paginación por la URL.
 */
export async function leerGerencia(
  supabase: SupabaseClient,
  { periodo, vista, ahora }: { periodo: PeriodoResuelto; vista: VistaVentasSaint; ahora: Date }
): Promise<GerenciaLeida> {
  const rango = { desde: periodo.desde, hasta: periodo.hasta };
  const hoy = todayKey(ahora);
  const { totalesActual, anterior } = totalesConAnterior(supabase, periodo, hoy);
  const lecturasMeta = lecturasDeLaMeta(supabase, hoy);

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
    lecturasMeta.metas,
    lecturasMeta.recientes,
    fetchBusinessHours(supabase),
  ]);

  return {
    totales,
    anterior: anteriorLeido,
    productos,
    online,
    tienda,
    pedidos,
    alertas,
    metas,
    recientes,
    horario,
  };
}

export interface LecturaDashboard {
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  /** `null`: no se pudo pedir el período anterior (sin último documento o total caído). */
  anterior: Bloque<FacturadoTotales> | null;
  /** Lo facturado HOY (grano `hora`): la cifra, la meta y la gráfica de «Facturado hoy». Si el período ES hoy, el mismo bloque que `totales`. */
  deHoy: Bloque<FacturadoTotales>;
  metas: Bloque<MetaVenta[]>;
  /** Solo Resumen y En tienda. */
  tienda?: Bloque<FacturadoTienda>;
  /** Solo Resumen y Online. */
  online?: Bloque<FacturadoOnline>;
  /** Solo Resumen y Online, con `{ limite: 1 }`: del pedido solo interesa la cuenta por estado. */
  pedidos?: Bloque<PaginaPedidos>;
}

/**
 * Lo que el Dashboard (`/panel`) necesita de lo FACTURADO en SAINT (V-T15, 3/12/2026, reemplaza a
 * `leerFacturadoDelPanel` de V-T13): el total del período y su anterior —con el mismo corte de arriba—,
 * lo de HOY por hora, las metas y lo propio de cada vista (online, tienda, cuenta de pedidos por estado).
 * Ya no lee la serie de 45 días (la meta se mide solo contra hoy) ni los productos (el Dashboard no los
 * pinta). Con «hoy» el día se lee UNA vez: `deHoy` es la promesa de `totales`, no una segunda llamada.
 * El horario NO se lee aquí: la página lo lee. Un solo `Promise.all`; cada lectura degrada por su cuenta.
 */
export async function leerDashboard(
  supabase: SupabaseClient,
  { periodo, vista, ahora }: { periodo: PeriodoResuelto; vista: VistaVentasSaint; ahora: Date }
): Promise<LecturaDashboard> {
  const hoy = todayKey(ahora);
  const rango = { desde: periodo.desde, hasta: periodo.hasta };
  const { totalesActual, anterior } = totalesConAnterior(supabase, periodo, hoy);
  const esHoy = periodo.desde === hoy && periodo.hasta === hoy;
  const deHoyLeido = esHoy ? totalesActual : fetchTotales(supabase, { desde: hoy, hasta: hoy });

  const [totales, anteriorLeido, deHoy, metas, online, tienda, pedidos] = await Promise.all([
    totalesActual,
    anterior,
    deHoyLeido,
    fetchMetasVenta(supabase),
    vista === "tienda" ? undefined : fetchOnline(supabase, rango),
    vista === "online" ? undefined : fetchTienda(supabase, rango),
    vista === "tienda" ? undefined : fetchPedidos(supabase, rango, { limite: 1 }),
  ]);

  return { periodo, totales, anterior: anteriorLeido, deHoy, metas, online, tienda, pedidos };
}
