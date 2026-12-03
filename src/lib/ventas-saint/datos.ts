import type { SupabaseClient } from "@supabase/supabase-js";
import type { Bloque } from "@/lib/paneles-data";
import type { RangoDias } from "./periodos";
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

// FIRMAS DEL CONTRATO (V-T4 las implementa). `RangoDias.hasta` es INCLUSIVO; las
// funciones SQL reciben `[p_desde, p_hasta)`: la conversión (+1 día) vive acá y solo acá.

function pendiente<T>(): Promise<Bloque<T>> {
  return Promise.resolve({ ok: false, motivo: "no_disponible", detalle: "Falta conectar las ventas de SAINT." });
}

/* eslint-disable @typescript-eslint/no-unused-vars */
/** `corte` es `HH:MM:SS` de Caracas: excluye lo posterior a esa hora en cada día del rango. */
export const fetchTotales = (sb: SupabaseClient, rango: RangoDias, corte?: string) => pendiente<FacturadoTotales>();
export const fetchOnline = (sb: SupabaseClient, rango: RangoDias) => pendiente<FacturadoOnline>();
export const fetchTienda = (sb: SupabaseClient, rango: RangoDias) => pendiente<FacturadoTienda>();
export const fetchProductos = (sb: SupabaseClient, rango: RangoDias, modulo?: ModuloVenta, limite?: number) =>
  pendiente<ProductoVendido[]>();
export const fetchPedidos = (sb: SupabaseClient, rango: RangoDias, filtro?: FiltroPedidos) => pendiente<PaginaPedidos>();
export const fetchPedidoProductos = (sb: SupabaseClient, borradorId: string) => pendiente<ProductoDelPedido[]>();
export const fetchAlertas = (sb: SupabaseClient) => pendiente<AlertaPedidos[]>();
