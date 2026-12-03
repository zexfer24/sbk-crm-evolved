import type { Bloque } from "@/lib/paneles-data";
import type {
  AlertaPedidos,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  PaginaPedidos,
  PedidoSaint,
  ProductoVendido,
  ResumenModulo,
} from "@/lib/ventas-saint/tipos";

/**
 * Datos de ejemplo de «Ventas SAINT» para los tests de las pestañas (V-T5, 2/12/2026).
 * Cifras redondas a propósito: ninguna sale de un cálculo, así que un test que las
 * pinte las puede leer a ojo. V-T6 y V-T7 las amplían.
 */

export const ok = <T>(dato: T): Bloque<T> => ({ ok: true, dato });
export const caido = <T>(detalle = "Falta conectar las ventas de SAINT."): Bloque<T> => ({
  ok: false,
  motivo: "no_disponible",
  detalle,
});

export const modulo = (base: number, facturas: number): ResumenModulo => ({
  base,
  iva: base * 0.16,
  total: base * 1.16,
  divisa: base / 50,
  facturas,
  devoluciones: 0,
  ticketBase: facturas > 0 ? base / facturas : null,
  ticketDivisa: facturas > 0 ? base / facturas / 50 : null,
});

export function totalesDeEjemplo(parcial: Partial<FacturadoTotales> = {}): FacturadoTotales {
  return {
    modulos: {
      online: modulo(600_000, 6),
      tienda: modulo(300_000, 3),
      por_clasificar: modulo(100_000, 1),
    },
    total: modulo(1_000_000, 10),
    grano: "hora",
    serie: [],
    cuadre: { diaria: 1_000_000, detalle: 1_000_000, diferencia: 0 },
    porClasificarDetalle: [],
    origenComparable: true,
    ultimoDocumentoEn: "2026-12-04T17:05:09Z",
    ...parcial,
  };
}

export const onlineDeEjemplo = (): FacturadoOnline => ({
  porAsesor: [],
  crmSinAsignar: { facturas: 0, base: 0, divisa: null },
  directoPorUsuario: [],
  crm: { base: 500_000, iva: null, total: null, divisa: null },
  directo: { base: 100_000, iva: null, total: null, divisa: null },
});

export const tiendaDeEjemplo = (): FacturadoTienda => ({
  porCaja: [{ id: "caja-1", nombre: "Caja 1", facturas: 3, base: 300_000, divisa: null }],
  porCajero: [],
  porHora: Array.from({ length: 24 }, () => 0),
});

export const productosDeEjemplo = (): ProductoVendido[] => [
  { codigo: "A-1", descripcion: "ACEITE 20W50", cantidad: 12, base: 120_000 },
  { codigo: "B-2", descripcion: "PASTILLAS", cantidad: 5, base: 50_000 },
];

export const pedidoDeEjemplo = (parcial: Partial<PedidoSaint> = {}): PedidoSaint => ({
  borradorId: "b-1",
  creadoEn: "2026-12-04T15:00:00Z",
  numeroEspera: "E-100",
  cliente: "Cliente Uno",
  asesorId: "a-1",
  asesor: "Ana",
  estado: "en_espera",
  errorTexto: null,
  facturaNumero: null,
  facturadaEn: null,
  facturaMonto: null,
  facturadoPor: null,
  productosConDiferencia: 0,
  ...parcial,
});

export const paginaDePedidos = (filas: PedidoSaint[] = [pedidoDeEjemplo()]): PaginaPedidos => ({
  filas,
  hayMas: false,
  porEstado: {
    en_espera: filas.length,
    por_confirmar: 0,
    facturada: 0,
    descartada: 0,
    error: 0,
    conDiferencia: 0,
  },
});

export const alertasDeEjemplo = (): AlertaPedidos[] => [
  { tipo: "en_espera_24h", cuenta: 2, filas: [] },
  { tipo: "descartado_sin_factura", cuenta: 1, filas: [] },
  { tipo: "productos_distintos", cuenta: 0, filas: [] },
  { tipo: "error_al_crear", cuenta: 0, filas: [] },
];
