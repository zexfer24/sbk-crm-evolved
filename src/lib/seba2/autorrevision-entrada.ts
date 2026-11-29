import type { BorradorParaRevision, CatalogoDelBorrador } from "./autorrevision";
import type { MensajeDeTurno, ResumenDeTurno } from "./tipos";

/**
 * Del resumen de un turno a lo que necesita `revisarBorrador` (T3 del plan «Seba v2 entrena 48 h en la sombra»,
 * 29/11/2026). Módulo PURO y sin imports de servidor: lo usan el borrador al escribirse (`effects-sombra.ts`), el
 * arnés y el script de reproducción, para que los tres armen la misma entrada y nadie la copie.
 */

/**
 * El catálogo que se guarda en `contexto.catalogo`. `null` SOLO si el turno no consultó el catálogo, no cotizó,
 * no buscó, no armó un pago y no tocó productos: si hay productos y el catálogo es `null`, F4 de la revisión
 * marca falla por «producto sin respaldo», así que ante cualquier rastro se guarda.
 */
export function catalogoDelResumen(r: ResumenDeTurno): CatalogoDelBorrador | null {
  const consultas = r.consultasCatalogo ?? [];
  const cotizacion = r.cotizacion ?? [];
  const busquedas = r.busquedas ?? [];
  const pagoProductIds = r.pagoProductIds ?? [];
  const sinNada =
    consultas.length === 0 &&
    cotizacion.length === 0 &&
    busquedas.length === 0 &&
    pagoProductIds.length === 0 &&
    r.productos.length === 0;
  if (sinNada) return null;
  return { v: 1, consultas, cotizacion, busquedas, pagoProductIds };
}

export function borradorParaRevision(args: {
  id: string;
  createdAt: string;
  resumen: ResumenDeTurno;
  mensajes: { orden: number; texto: string; origen: MensajeDeTurno["origen"] }[];
}): BorradorParaRevision {
  const { resumen } = args;
  return {
    id: args.id,
    createdAt: args.createdAt,
    rafaga: resumen.rafaga,
    mensajes: args.mensajes.map((m) => ({ orden: m.orden, texto: m.texto, origen: m.origen })),
    herramientas: resumen.herramientas,
    productos: resumen.productos,
    guardas: resumen.guardas,
    catalogo: catalogoDelResumen(resumen),
  };
}
