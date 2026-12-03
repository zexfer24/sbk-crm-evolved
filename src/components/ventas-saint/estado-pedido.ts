import { CRM_TIME_ZONE } from "@/lib/time-zone";
import type {
  CursorPedidos,
  EstadoPedido,
  FiltroPedidos,
  PaginaPedidos,
  PedidoSaint,
  ProductoDelPedido,
  TipoAlerta,
} from "@/lib/ventas-saint/tipos";

/**
 * Reglas puras de la lista de pedidos de «Ventas SAINT» (plan del 2/12/2026, V-T7):
 * cómo se llama cada estado, qué pide cada filtro, cómo se mezclan las páginas que
 * llegan y qué se dice de una diferencia entre lo pedido y lo facturado. Sin React
 * ni red, para probarlas sin levantar nada.
 */

const SIN_DATO = "—";

// ---------------------------------------------------------------------------
// Estado de un pedido
// ---------------------------------------------------------------------------

export type TonoEstado = "bien" | "alerta" | "critico" | "neutro";

const ESTADOS: Record<EstadoPedido, { texto: string; tono: TonoEstado }> = {
  en_espera: { texto: "En espera", tono: "neutro" },
  por_confirmar: { texto: "Por confirmar", tono: "alerta" },
  facturada: { texto: "Facturado", tono: "bien" },
  descartada: { texto: "Descartado sin factura", tono: "alerta" },
  error: { texto: "Error al crear", tono: "critico" },
};

/** Cómo se rotula y se pinta cada estado: el color nunca va solo, siempre con el texto. */
export function etiquetaEstado(estado: EstadoPedido): { texto: string; tono: TonoEstado } {
  return ESTADOS[estado];
}

/** «3 con cambios» si el pedido facturado trae productos distintos a los pedidos; si no, nada. */
export function marcaCambios(productosConDiferencia: number): string | null {
  if (productosConDiferencia <= 0) return null;
  return `${productosConDiferencia} con ${productosConDiferencia === 1 ? "cambio" : "cambios"}`;
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

export type FiltroPedidosId = "todos" | EstadoPedido | "con_cambios";

export const FILTROS_PEDIDOS: { id: FiltroPedidosId; etiqueta: string }[] = [
  { id: "todos", etiqueta: "Todos" },
  { id: "en_espera", etiqueta: "En espera" },
  { id: "por_confirmar", etiqueta: "Por confirmar" },
  { id: "facturada", etiqueta: "Facturados" },
  { id: "descartada", etiqueta: "Descartados" },
  { id: "error", etiqueta: "Con error" },
  { id: "con_cambios", etiqueta: "Con cambios" },
];

/** Lo que `fetchPedidos` recibe por cada filtro. «Con cambios» NO es un estado: es su propia marca. */
export function parametrosDeFiltro(id: FiltroPedidosId): Pick<FiltroPedidos, "estados" | "conDiferencia"> {
  if (id === "todos") return {};
  if (id === "con_cambios") return { conDiferencia: true };
  return { estados: [id] };
}

/** El número de cada píldora. «Todos» suma los cinco estados; «Con cambios» cruza varios y no suma a nadie. */
export function conteoDeFiltro(porEstado: PaginaPedidos["porEstado"], id: FiltroPedidosId): number {
  if (id === "todos") {
    return porEstado.en_espera + porEstado.por_confirmar + porEstado.facturada + porEstado.descartada + porEstado.error;
  }
  if (id === "con_cambios") return porEstado.conDiferencia;
  return porEstado[id];
}

// ---------------------------------------------------------------------------
// Mezcla de páginas
// ---------------------------------------------------------------------------

/**
 * Agrega `nuevas` al final de `actuales` sin repetir ningún `borradorId`. Si una fila
 * ya estaba, se queda en su sitio pero con los datos más nuevos (el estado puede haber
 * cambiado entre dos lecturas). También limpia repetidos dentro de la misma lista.
 */
export function unirFilas(actuales: PedidoSaint[], nuevas: PedidoSaint[]): PedidoSaint[] {
  const resultado: PedidoSaint[] = [];
  const posicion = new Map<string, number>();
  for (const fila of [...actuales, ...nuevas]) {
    const previa = posicion.get(fila.borradorId);
    if (previa === undefined) {
      posicion.set(fila.borradorId, resultado.length);
      resultado.push(fila);
    } else {
      resultado[previa] = fila;
    }
  }
  return resultado;
}

/** Cambia las filas que ya se ven por su versión más nueva; las que no se veían, no entran. */
export function actualizarEnSitio(actuales: PedidoSaint[], nuevas: PedidoSaint[]): PedidoSaint[] {
  const porId = new Map(nuevas.map((fila) => [fila.borradorId, fila]));
  return actuales.map((fila) => porId.get(fila.borradorId) ?? fila);
}

/** El cursor para pedir lo que sigue: la fecha y el id de la última fila. */
export function cursorDe(filas: PedidoSaint[]): CursorPedidos | undefined {
  const ultima = filas[filas.length - 1];
  return ultima ? { en: ultima.creadoEn, id: ultima.borradorId } : undefined;
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** `04/12/2026 11:05`, en la hora de Caracas y en 24 h, sin depender de cómo escriba el ICU del equipo. */
export function fechaHoraCaracas(iso: string): string {
  const instante = new Date(iso);
  if (Number.isNaN(instante.getTime())) return SIN_DATO;
  const partes = new Map(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: CRM_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instante)
      .map((p) => [p.type, p.value])
  );
  return `${partes.get("day")}/${partes.get("month")}/${partes.get("year")} ${partes.get("hour")}:${partes.get("minute")}`;
}

/** La línea de cada alerta, con el número delante y el sustantivo en singular o plural. */
export function textoAlerta(tipo: TipoAlerta, cuenta: number): string {
  const uno = cuenta === 1;
  switch (tipo) {
    case "en_espera_24h":
      return `${cuenta} en espera hace más de 24 h`;
    case "descartado_sin_factura":
      return `${cuenta} ${uno ? "descartado" : "descartados"} sin factura`;
    case "productos_distintos":
      return `${cuenta} ${uno ? "facturado" : "facturados"} con productos distintos`;
    case "error_al_crear":
      return `${cuenta} con error al crear`;
  }
}

/** Hasta cuántas filas muestra la hoja de una alerta (la base ya entrega como mucho 50). */
export const MAX_FILAS_ALERTA = 50;

/** Una cantidad sin ceros de más y con coma decimal: `2,5`, no `2.50`. */
export function cantidadTexto(n: number): string {
  if (!Number.isFinite(n)) return SIN_DATO;
  return String(Math.round(n * 100) / 100).replace(".", ",");
}

/**
 * Qué se dice de un producto cuando lo pedido y lo facturado no coinciden. Siempre es
 * TEXTO («faltan 2», «no se pidió»), porque el color solo no lo lee quien no distingue
 * colores ni un lector de pantalla. `null` si coinciden.
 */
export function diferenciaProducto(p: ProductoDelPedido): { texto: string; tono: TonoEstado } | null {
  // Sin renglones de la factura (`null`, C3) no se sabe qué se facturó: no se inventa «no se facturó».
  if (p.facturado === null) return null;
  if (p.pedido === p.facturado) return null;
  if (p.pedido <= 0) return { texto: "no se pidió", tono: "alerta" };
  if (p.facturado <= 0) return { texto: "no se facturó", tono: "critico" };
  if (p.facturado < p.pedido) {
    const falta = p.pedido - p.facturado;
    return { texto: `${falta === 1 ? "falta" : "faltan"} ${cantidadTexto(falta)}`, tono: "critico" };
  }
  return { texto: `sobra ${cantidadTexto(p.facturado - p.pedido)}`, tono: "alerta" };
}
