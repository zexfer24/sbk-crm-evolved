import type { SupabaseClient } from "@supabase/supabase-js";
import { aBloque, FUNCION_INEXISTENTE, type Bloque, type OpcionesBloque } from "@/lib/paneles-data";
import { shiftDayKey } from "@/lib/sales-day";
import type { RangoDias } from "./periodos";
import {
  parseAlertas,
  parseOnline,
  parsePedidoProductos,
  parsePedidos,
  parseProductos,
  parseTienda,
  parseTotales,
} from "./parse";
import type {
  AlertaPedidos,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  FiltroPedidos,
  ModuloVenta,
  PaginaPedidos,
  ProductoDelPedido,
  ProductoVendido,
} from "./tipos";

/**
 * Lecturas de «Ventas SAINT» (plan del 2/12/2026, V-T4): cada una llama a UNA
 * función `facturado_*` con el cliente Supabase que le pasen (el de sesión: la
 * función verifica el rol ella misma) y devuelve un `Bloque`, igual que los
 * paneles. Las funciones SQL llegan con la migración
 * `20261203010000_ventas_saint_facturado.sql`; mientras no estén en la base,
 * la pantalla dice «No disponible» en vez de mostrar ceros.
 *
 * Errores:
 * - `SV001` (faltan las vistas de SAINT o un permiso sobre ellas): `no_disponible`.
 * - `SV002` (falta la vista de productos por módulo) y `SV003` (la vista de productos
 *   no cuadra con las ventas): `no_disponible`, cada uno con su texto.
 * - función inexistente (`PGRST202`/`42883`): `no_disponible`, nombrando la migración.
 * - `42501`: se RELANZA (lo atrapa `error.tsx`; lo decide `aBloque`).
 * - `P0002` en `facturado_pedido_productos`: el pedido no existe o es de otro
 *   asesor — la base no distingue a propósito, el texto tampoco.
 * - cualquier otro código, un corte de red o un jsonb con otra forma: `error`.
 *
 * Sin `lib/log.ts` (`server-only`): `fetchPedidos` y `fetchPedidoProductos` se
 * llaman también desde el navegador. Los avisos van por `console.error`.
 */

const MIGRACION = "20261203010000_ventas_saint_facturado.sql";

const OPCIONES: OpcionesBloque = {
  detalleInexistente: `Falta aplicar la migración ${MIGRACION} en esta base.`,
  porCodigo: {
    SV001: { motivo: "no_disponible", detalle: "Las ventas de SAINT no están disponibles en esta base." },
    // SV002: `facturado_productos` con módulo exige la vista `ventas_por_producto_modulo`
    // (V-T3, 3/12/2026), que LiminalReplicant todavía no publica. Hasta el 3/12/2026 el texto
    // mandaba a mirarlos en Resumen; ya no: sin esa corrección (SV003, abajo) tampoco hay
    // ranking allí.
    SV002: {
      motivo: "no_disponible",
      detalle: "Los productos por pestaña necesitan una vista que LiminalReplicant todavía no tiene.",
    },
    // SV003 (3/12/2026): la vista real `ventas_por_producto` SUMA las devoluciones en vez de
    // restarlas (el VPS midió 2 × devoluciones de diferencia con `venta_base`, a veces +150 %), así
    // que `facturado_productos` no muestra el ranking mientras no cuadre con las ventas. Se cura
    // sola cuando LiminalReplicant la corrija (C2): no hay interruptor que tocar aquí.
    SV003: {
      motivo: "no_disponible",
      detalle: "La vista de productos de SAINT suma las devoluciones en vez de restarlas. Aparecerán cuando LiminalReplicant la corrija.",
    },
  },
};

const OPCIONES_PEDIDO: OpcionesBloque = {
  ...OPCIONES,
  porCodigo: {
    ...OPCIONES.porCodigo,
    P0002: { motivo: "error", detalle: "Ese pedido no existe o no es tuyo." },
  },
};

/**
 * `RangoDias.hasta` es INCLUSIVO y `p_hasta` de las funciones es EXCLUSIVO
 * (`[p_desde, p_hasta)`): esta es la ÚNICA conversión, no repetirla en otro sitio.
 */
function parametrosRango(rango: RangoDias): { p_desde: string; p_hasta: string } {
  return { p_desde: rango.desde, p_hasta: shiftDayKey(rango.hasta, 1) };
}

function leer<T>(
  sb: SupabaseClient,
  funcion: string,
  etiqueta: string,
  parametros: Record<string, unknown> | undefined,
  parsear: (json: unknown) => T,
  opciones: OpcionesBloque = OPCIONES
): Promise<Bloque<T>> {
  return aBloque(
    etiqueta,
    FUNCION_INEXISTENTE,
    async () => (parametros === undefined ? sb.rpc(funcion) : sb.rpc(funcion, parametros)),
    parsear,
    opciones
  );
}

/**
 * `corte` es `HH:MM:SS` de Caracas y excluye lo posterior a esa hora SOLO en el último día del
 * rango (el que corresponde a hoy); los días anteriores del rango entran completos (C1,
 * 3/12/2026: antes cortaba cada día, y un «mes hasta hoy» salía mal comparado).
 */
export function fetchTotales(sb: SupabaseClient, rango: RangoDias, corte?: string): Promise<Bloque<FacturadoTotales>> {
  return leer(sb, "facturado_totales", "las ventas facturadas", { ...parametrosRango(rango), p_corte: corte ?? null }, parseTotales);
}

export function fetchOnline(sb: SupabaseClient, rango: RangoDias): Promise<Bloque<FacturadoOnline>> {
  return leer(sb, "facturado_online", "las ventas Online", parametrosRango(rango), parseOnline);
}

export function fetchTienda(sb: SupabaseClient, rango: RangoDias): Promise<Bloque<FacturadoTienda>> {
  return leer(sb, "facturado_tienda", "las ventas de la Tienda", parametrosRango(rango), parseTienda);
}

export function fetchProductos(
  sb: SupabaseClient,
  rango: RangoDias,
  modulo?: ModuloVenta,
  limite?: number
): Promise<Bloque<ProductoVendido[]>> {
  return leer(
    sb,
    "facturado_productos",
    "los productos más vendidos",
    { ...parametrosRango(rango), p_modulo: modulo ?? null, p_limite: limite ?? null },
    parseProductos
  );
}

export function fetchPedidos(sb: SupabaseClient, rango: RangoDias, filtro: FiltroPedidos = {}): Promise<Bloque<PaginaPedidos>> {
  return leer(
    sb,
    "facturado_pedidos",
    "los pedidos",
    {
      ...parametrosRango(rango),
      // Una lista vacía es «sin filtro», igual que no pasarla.
      p_estados: filtro.estados && filtro.estados.length > 0 ? filtro.estados : null,
      p_creado_por: filtro.asesorId ?? null,
      p_con_diferencia: filtro.conDiferencia ?? null,
      p_limite: filtro.limite ?? null,
      p_cursor_en: filtro.cursor?.en ?? null,
      p_cursor_id: filtro.cursor?.id ?? null,
    },
    parsePedidos
  );
}

export function fetchPedidoProductos(sb: SupabaseClient, borradorId: string): Promise<Bloque<ProductoDelPedido[]>> {
  return leer(
    sb,
    "facturado_pedido_productos",
    "los productos del pedido",
    { p_borrador_id: borradorId },
    parsePedidoProductos,
    OPCIONES_PEDIDO
  );
}

export function fetchAlertas(sb: SupabaseClient): Promise<Bloque<AlertaPedidos[]>> {
  return leer(sb, "facturado_alertas", "las alertas de pedidos", undefined, parseAlertas);
}
