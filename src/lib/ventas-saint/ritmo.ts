import type { Vista } from "@/lib/paneles/canal";
import type { FacturadoTotales, ModuloVenta } from "./tipos";

/**
 * El ritmo de lo FACTURADO hoy (V-T15, 3/12/2026): lo que dibuja la gráfica de la tarjeta «Facturado hoy»
 * del Dashboard. Antes el ritmo salía de lo ENVIADO a SAINT (`acumuladoPorHora`, `calculos.ts`); el operador
 * pidió una sola medición de dinero, la facturada, y la meta y la gráfica pasaron a ser UNA tarjeta.
 *
 * Todo es divisa, la misma unidad de la meta diaria (`metas_venta.monto_usd`). La serie de un solo día
 * (`facturado_totales`, grano `hora`) trae la divisa por módulo en cada punto.
 */

const MODULOS_DE_VISTA: Record<Vista, readonly ModuloVenta[]> = {
  resumen: ["online", "tienda", "por_clasificar"],
  online: ["online"],
  tienda: ["tienda"],
};

/**
 * Lo facturado en divisa hasta el cierre de cada hora 0..`horaActual` (un valor por hora). En «Resumen» cada
 * punto es la suma de los tres módulos. Una hora que no viene en la serie cuenta 0; un acumulado puede bajar
 * (una devolución resta). Devuelve `null` —nunca ceros— si la serie no es por hora o si algún punto trae la
 * divisa en `null` para esa vista: el llamador avisa «El detalle por hora no está disponible».
 */
export function acumuladoFacturadoPorHora(totales: FacturadoTotales, vista: Vista, horaActual: number): number[] | null {
  if (totales.grano !== "hora") return null;
  const modulos = MODULOS_DE_VISTA[vista];

  const porHora = Array<number>(horaActual + 1).fill(0);
  for (const punto of totales.serie) {
    let suma = 0;
    for (const modulo of modulos) {
      const divisa = punto.divisa[modulo];
      if (divisa === null) return null;
      suma += divisa;
    }
    const hora = Number(punto.clave);
    if (Number.isInteger(hora) && hora >= 0 && hora <= horaActual) porHora[hora] += suma;
  }

  let corrido = 0;
  return porHora.map((v) => (corrido += v));
}

/**
 * La meta acumulada al cierre de cada hora (24 valores): 0 antes de abrir, lineal mientras la tienda está
 * abierta y la meta completa desde que cierra. `ventana` son horas fraccionales (8,5 = 8:30).
 */
export function metaAcumuladaPorHora(meta: number, ventana: { desde: number; hasta: number }): number[] {
  const { desde, hasta } = ventana;
  return Array.from({ length: 24 }, (_, hora) => {
    // Una ventana vacía (cierra al abrir) no se puede repartir: la meta entera cuenta desde la apertura.
    if (!(hasta > desde)) return hora >= desde ? meta : 0;
    const fraccion = Math.min(1, Math.max(0, (hora + 1 - desde) / (hasta - desde)));
    return meta * fraccion;
  });
}
