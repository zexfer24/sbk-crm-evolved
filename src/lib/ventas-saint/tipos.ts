/**
 * Contrato de datos de «Ventas SAINT» (plan del 2/12/2026): lo que devuelven las
 * siete funciones `facturado_*` ya convertido a TypeScript. Es la ÚNICA fuente de
 * estas formas: la migración, `parse.ts`, los fixtures y las pantallas las siguen.
 *
 * Los montos son NATIVOS de SAINT: no llevan el recargo del 16 % del CRM ni pasan
 * por `usdFromBs`. Un monto que la base no dio es `null` y se pinta «—», nunca 0.
 */

export type ModuloVenta = "online" | "tienda" | "por_clasificar";

export interface Montos {
  /** Bolívares sin IVA, netos de devoluciones. */
  base: number | null;
  iva: number | null;
  total: number | null;
  /** Divisa; que sea con o sin IVA lo confirma el reporte del VPS. */
  divisa: number | null;
}

export interface ResumenModulo extends Montos {
  facturas: number;
  devoluciones: number;
  /** `base / facturas`; `null` sin facturas. */
  ticketBase: number | null;
  ticketDivisa: number | null;
}

/**
 * Un tramo de la serie de `facturado_totales`. El grano lo decide la base con UNA
 * regla (V-T8b, 3/12/2026, para que la pantalla sepa qué esperar): un solo día →
 * `hora`; hasta 92 días → `dia`; más de 92 → `mes`. En `dia` y `mes` la serie trae
 * TODOS los días (o meses) del rango, también los que están en 0: un día que falte
 * en la serie es un dato que no llegó, nunca un cero. La meta de hoy y el
 * calendario de metas leen la serie de los últimos 45 días (grano `dia`).
 */
export interface PuntoSerie {
  /** `HH` (00–23), `YYYY-MM-DD` o `YYYY-MM`, según `grano`. */
  clave: string;
  /** Venta sin IVA en Bs; puede ser negativa (más devoluciones que ventas). */
  online: number;
  tienda: number;
  porClasificar: number;
  /**
   * Lo facturado del tramo en divisa, por módulo (jsonb `divisa: {online, tienda,
   * por_clasificar}`). `null` = la base no dio ese dato: se pinta «—», nunca 0.
   * Es lo que se mide contra la meta diaria (V8).
   */
  divisa: Record<ModuloVenta, number | null>;
}

export interface FacturadoTotales {
  modulos: Record<ModuloVenta, ResumenModulo>;
  total: ResumenModulo;
  grano: "hora" | "dia" | "mes";
  serie: PuntoSerie[];
  /** `venta_diaria` frente a la suma de los módulos; `diferencia` ≠ 0 se avisa en pantalla. */
  cuadre: { diaria: number | null; detalle: number | null; diferencia: number | null };
  porClasificarDetalle: { estacion: string | null; usuario: string | null; facturas: number; base: number }[];
  /** Falso si el rango empieza antes del 3/12/2026: Online y Tienda no se comparan (V6). */
  origenComparable: boolean;
  /** ISO del último documento copiado de SAINT; `null` si no hay ninguno. */
  ultimoDocumentoEn: string | null;
}

export interface VentaPorNombre {
  id: string;
  nombre: string;
  facturas: number;
  base: number;
  divisa: number | null;
}

export interface FacturadoOnline {
  /** Pedidos del CRM facturados, por quien los envió. */
  porAsesor: VentaPorNombre[];
  /** Facturado de pedidos del CRM que no se pudo atribuir: se muestra, nunca se esconde (V10). */
  crmSinAsignar: { facturas: number; base: number; divisa: number | null };
  /** Facturado directo en SAINT por un usuario asesor. OTRA lista: no se une por nombre. */
  directoPorUsuario: VentaPorNombre[];
  crm: Montos;
  directo: Montos;
}

export interface FacturadoTienda {
  porCaja: VentaPorNombre[];
  porCajero: VentaPorNombre[];
  /** 24 posiciones, venta sin IVA en Bs por hora de Caracas. */
  porHora: number[];
}

export interface ProductoVendido {
  codigo: string;
  descripcion: string;
  cantidad: number;
  base: number;
}

export type EstadoPedido = "en_espera" | "por_confirmar" | "facturada" | "descartada" | "error";

export interface PedidoSaint {
  borradorId: string;
  creadoEn: string;
  numeroEspera: string | null;
  cliente: string | null;
  asesorId: string | null;
  asesor: string | null;
  estado: EstadoPedido;
  errorTexto: string | null;
  facturaNumero: string | null;
  facturadaEn: string | null;
  facturaMonto: number | null;
  /** Quién lo facturó en SAINT. */
  facturadoPor: string | null;
  productosConDiferencia: number;
}

export interface CursorPedidos {
  en: string;
  id: string;
}

export interface PaginaPedidos {
  filas: PedidoSaint[];
  hayMas: boolean;
  /** Cuenta del período por estado, sin el filtro de estado. */
  porEstado: Record<EstadoPedido, number> & { conDiferencia: number };
}

export interface FiltroPedidos {
  estados?: EstadoPedido[];
  asesorId?: string;
  conDiferencia?: boolean;
  limite?: number;
  cursor?: CursorPedidos;
}

export interface ProductoDelPedido {
  codigo: string;
  descripcion: string;
  pedido: number;
  /**
   * Lo que SAINT facturó de este producto. `null` = la factura no trae renglones emparejados
   * (SAINT todavía no los envió): no es lo mismo que 0 («se pidió y no se facturó»). Solo un
   * pedido facturado puede traer `null` (C3, 3/12/2026); sin facturar, nada facturado es 0.
   */
  facturado: number | null;
}

export type TipoAlerta = "en_espera_24h" | "descartado_sin_factura" | "productos_distintos" | "error_al_crear";

export interface AlertaPedidos {
  tipo: TipoAlerta;
  cuenta: number;
  /** Hasta 50; `cuenta` es el total real. */
  filas: PedidoSaint[];
}
