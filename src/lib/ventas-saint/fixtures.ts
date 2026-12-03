import type { Bloque } from "@/lib/paneles-data";
import type {
  AlertaPedidos,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  ModuloVenta,
  PaginaPedidos,
  PedidoSaint,
  ProductoDelPedido,
  ProductoVendido,
  PuntoSerie,
  ResumenModulo,
} from "./tipos";

/**
 * Datos de ejemplo de «Ventas SAINT» (plan del 2/12/2026): inventados pero con
 * la forma exacta de `tipos.ts`, para que las pruebas de `parse.ts`, `datos.ts`
 * y las pantallas (V-T6, V-T7) hablen de los mismos números. Nada de acá viene
 * de una base real: los nombres, códigos y montos son de mentira.
 *
 * Los dos invariantes que las pruebas dan por ciertos: los módulos suman el
 * total, y `cuadre.detalle` es esa misma suma.
 */

function resumen(parte: Omit<ResumenModulo, "ticketBase" | "ticketDivisa"> & { ticketBase?: number | null; ticketDivisa?: number | null }): ResumenModulo {
  return {
    ticketBase: parte.facturas > 0 && parte.base !== null ? Math.round((parte.base / parte.facturas) * 100) / 100 : null,
    ticketDivisa: parte.facturas > 0 && parte.divisa !== null ? Math.round((parte.divisa / parte.facturas) * 100) / 100 : null,
    ...parte,
  };
}

const online = resumen({ base: 6_480_000, iva: 1_036_800, total: 7_516_800, divisa: 2_940, facturas: 36, devoluciones: 2 });
const tienda = resumen({ base: 3_990_500, iva: 638_480, total: 4_628_980, divisa: 1_810, facturas: 44, devoluciones: 1 });
const porClasificar = resumen({ base: 312_000, iva: 49_920, total: 361_920, divisa: 141.5, facturas: 4, devoluciones: 0 });

export const totalesEjemplo: FacturadoTotales = {
  modulos: { online, tienda, por_clasificar: porClasificar },
  total: resumen({ base: 10_782_500, iva: 1_725_200, total: 12_507_700, divisa: 4_891.5, facturas: 84, devoluciones: 3 }),
  grano: "dia",
  serie: [
    { clave: "2026-12-03", online: 2_100_000, tienda: 1_250_000, porClasificar: 0, divisa: { online: 980, tienda: 560, por_clasificar: 0 } },
    { clave: "2026-12-04", online: 2_240_000, tienda: 1_340_500, porClasificar: 312_000, divisa: { online: 1_050, tienda: 620, por_clasificar: 141.5 } },
    // Un día con más devoluciones que ventas: el punto de Online es negativo.
    { clave: "2026-12-05", online: -180_000, tienda: 1_400_000, porClasificar: 0, divisa: { online: -90, tienda: 630, por_clasificar: 0 } },
    { clave: "2026-12-06", online: 2_320_000, tienda: 0, porClasificar: 0, divisa: { online: 1_000, tienda: 0, por_clasificar: 0 } },
  ],
  cuadre: { diaria: 10_782_500, detalle: 10_782_500, diferencia: 0 },
  porClasificarDetalle: [
    { estacion: "CAJA02", usuario: "MPEREZ", facturas: 3, base: 240_000 },
    { estacion: null, usuario: null, facturas: 1, base: 72_000 },
  ],
  origenComparable: true,
  ultimoDocumentoEn: "2026-12-06T18:42:10.000Z",
};

export const totalesSinFacturasEjemplo: FacturadoTotales = {
  modulos: {
    online: resumen({ base: 0, iva: 0, total: 0, divisa: 0, facturas: 0, devoluciones: 0 }),
    tienda: resumen({ base: 0, iva: 0, total: 0, divisa: 0, facturas: 0, devoluciones: 0 }),
    por_clasificar: resumen({ base: 0, iva: 0, total: 0, divisa: 0, facturas: 0, devoluciones: 0 }),
  },
  total: resumen({ base: 0, iva: 0, total: 0, divisa: 0, facturas: 0, devoluciones: 0 }),
  grano: "hora",
  serie: Array.from({ length: 24 }, (_, hora) => ({
    clave: String(hora).padStart(2, "0"),
    online: 0,
    tienda: 0,
    porClasificar: 0,
    divisa: { online: 0, tienda: 0, por_clasificar: 0 },
  })),
  cuadre: { diaria: null, detalle: 0, diferencia: null },
  porClasificarDetalle: [],
  origenComparable: false,
  ultimoDocumentoEn: null,
};

export const onlineEjemplo: FacturadoOnline = {
  porAsesor: [
    { id: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e01", nombre: "Carla Mendoza", facturas: 14, base: 2_650_000, divisa: 1_080 },
    { id: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e02", nombre: "José Rondón", facturas: 11, base: 1_920_000, divisa: null },
    { id: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e03", nombre: "Andrea Salas", facturas: 6, base: 1_040_000, divisa: 420 },
  ],
  crmSinAsignar: { facturas: 2, base: 310_000, divisa: 126.5 },
  directoPorUsuario: [{ id: "JMARTINEZ", nombre: "JMARTINEZ", facturas: 3, base: 560_000, divisa: 228 }],
  crm: { base: 5_920_000, iva: 947_200, total: 6_867_200, divisa: 2_400 },
  directo: { base: 560_000, iva: 89_600, total: 649_600, divisa: 228 },
};

export const tiendaEjemplo: FacturadoTienda = {
  porCaja: [
    { id: "CAJA01", nombre: "Caja 1", facturas: 26, base: 2_410_500, divisa: 980 },
    { id: "CAJA02", nombre: "Caja 2", facturas: 18, base: 1_580_000, divisa: 830 },
  ],
  porCajero: [
    { id: "LGOMEZ", nombre: "Luisa Gómez", facturas: 25, base: 2_300_000, divisa: 940 },
    { id: "RPAEZ", nombre: "Rafael Páez", facturas: 19, base: 1_690_500, divisa: 870 },
  ],
  porHora: [0, 0, 0, 0, 0, 0, 0, 0, 120_000, 410_000, 530_000, 610_500, 380_000, 150_000, 275_000, 460_000, 520_000, 390_000, 144_000, 0, 0, 0, 0, 0],
};

export const productosEjemplo: ProductoVendido[] = [
  { codigo: "ACE-0012", descripcion: "ACEITE 20W50 4T 1L", cantidad: 48, base: 864_000 },
  { codigo: "CAU-0310", descripcion: "CAUCHO 90/90-18 TRASERO", cantidad: 12, base: 1_020_000 },
  { codigo: "PAS-0075", descripcion: "PASTILLAS DE FRENO DELANTERAS", cantidad: 31, base: 713_000 },
];

export const pedidoFacturado: PedidoSaint = {
  borradorId: "a0000000-0000-4000-8000-000000000001",
  creadoEn: "2026-12-04T14:05:00.000Z",
  numeroEspera: "E-001245",
  cliente: "Moto Taller El Sol",
  asesorId: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e01",
  asesor: "Carla Mendoza",
  estado: "facturada",
  errorTexto: null,
  facturaNumero: "F-0098213",
  facturadaEn: "2026-12-04T15:20:00.000Z",
  facturaMonto: 412_500.5,
  facturadoPor: "LGOMEZ",
  productosConDiferencia: 1,
};

export const pedidoEnEspera: PedidoSaint = {
  borradorId: "a0000000-0000-4000-8000-000000000002",
  creadoEn: "2026-12-05T09:12:00.000Z",
  numeroEspera: "E-001251",
  cliente: null,
  asesorId: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e02",
  asesor: "José Rondón",
  estado: "en_espera",
  errorTexto: null,
  facturaNumero: null,
  facturadaEn: null,
  facturaMonto: null,
  facturadoPor: null,
  productosConDiferencia: 0,
};

export const pedidoConError: PedidoSaint = {
  borradorId: "a0000000-0000-4000-8000-000000000003",
  creadoEn: "2026-12-05T11:40:00.000Z",
  numeroEspera: null,
  cliente: "Repuestos La Esquina",
  asesorId: null,
  asesor: null,
  estado: "error",
  errorTexto: "SAINT rechazó el producto ACE-0099: sin existencia.",
  facturaNumero: null,
  facturadaEn: null,
  facturaMonto: null,
  facturadoPor: null,
  productosConDiferencia: 0,
};

export const paginaPedidosEjemplo: PaginaPedidos = {
  filas: [pedidoConError, pedidoEnEspera, pedidoFacturado],
  hayMas: true,
  porEstado: { en_espera: 7, por_confirmar: 2, facturada: 41, descartada: 3, error: 1, conDiferencia: 5 },
};

export const productosDelPedidoEjemplo: ProductoDelPedido[] = [
  { codigo: "ACE-0012", descripcion: "ACEITE 20W50 4T 1L", pedido: 4, facturado: 4 },
  { codigo: "PAS-0075", descripcion: "PASTILLAS DE FRENO DELANTERAS", pedido: 2, facturado: 1 },
  { codigo: "FIL-0021", descripcion: "FILTRO DE AIRE", pedido: 0, facturado: 1 },
];

/** C3: una factura que SAINT todavía no envió con sus renglones (`facturado: null`, no 0). */
export const productosDeFacturaSinRenglonesEjemplo: ProductoDelPedido[] = [
  { codigo: "ACE-0012", descripcion: "ACEITE 20W50 4T 1L", pedido: 4, facturado: null },
  { codigo: "PAS-0075", descripcion: "PASTILLAS DE FRENO DELANTERAS", pedido: 2, facturado: null },
];

export const alertasEjemplo: AlertaPedidos[] = [
  { tipo: "en_espera_24h", cuenta: 4, filas: [pedidoEnEspera] },
  { tipo: "descartado_sin_factura", cuenta: 1, filas: [] },
  { tipo: "productos_distintos", cuenta: 2, filas: [pedidoFacturado] },
  { tipo: "error_al_crear", cuenta: 1, filas: [pedidoConError] },
];

// ---------------------------------------------------------------------------
// Ayudas de las pantallas (V-T8b, 3/12/2026): bloques, un pedido a la medida y la
// serie diaria de los últimos 45 días que miden la meta de hoy y su calendario.
// ---------------------------------------------------------------------------

export const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
export const caido = <T,>(detalle = "Falta conectar las ventas de SAINT."): Bloque<T> => ({
  ok: false,
  motivo: "no_disponible",
  detalle,
});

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
  porEstado: { en_espera: filas.length, por_confirmar: 0, facturada: 0, descartada: 0, error: 0, conDiferencia: 0 },
});

/**
 * La serie diaria de los 45 días que terminan en `hasta` (`YYYY-MM-DD`), todos en cero salvo
 * los días que se pisen en `especiales` (divisa por módulo). Es lo que daría `facturado_totales`
 * con grano `dia`: trae TODOS los días del rango, también los que están en 0.
 */
export function serieDiariaEjemplo(
  hasta: string,
  especiales: Record<string, Record<ModuloVenta, number | null>> = {}
): PuntoSerie[] {
  const fin = new Date(`${hasta}T12:00:00Z`);
  return Array.from({ length: 45 }, (_, i) => {
    const d = new Date(fin);
    d.setUTCDate(fin.getUTCDate() - (44 - i));
    const clave = d.toISOString().slice(0, 10);
    return { clave, online: 0, tienda: 0, porClasificar: 0, divisa: especiales[clave] ?? { online: 0, tienda: 0, por_clasificar: 0 } };
  });
}
