/**
 * Las pestañas de «Ventas SAINT» (plan del 2/12/2026): Resumen · Online · En tienda, por
 * `?vista=`. Es OTRA cosa que las vistas de `lib/paneles/canal.ts`: aquella «tienda» es
 * el flujo Inventario/caja del CRM (lo ENVIADO a SAINT) y sigue oculta por
 * `CANAL_TIENDA_VISIBLE`; esta es lo FACTURADO en el mostrador. No se comparten ni
 * `CANAL_TIENDA_VISIBLE` ni `vistaDesdeParam`.
 *
 * 3/12/2026 (V-T13): la pestaña `tienda` pasó a llamarse «En tienda» (solo la etiqueta; el `id`
 * y la URL `?vista=tienda` siguen igual) para que diga lo mismo que el selector de los paneles
 * (`VISTAS_DEL_SELECTOR`, `lib/paneles/canal.ts`), que ahora también ofrece «En tienda».
 */

export type VistaVentasSaint = "resumen" | "online" | "tienda";

export const VISTAS_VENTAS_SAINT: { id: VistaVentasSaint; etiqueta: string }[] = [
  { id: "resumen", etiqueta: "Resumen" },
  { id: "online", etiqueta: "Online" },
  { id: "tienda", etiqueta: "En tienda" },
];

/** Una vista desconocida (o ausente) es «resumen»: nunca lanza ni deja la pantalla vacía. */
export function vistaVentasSaintDesdeParam(valor: string | undefined): VistaVentasSaint {
  return VISTAS_VENTAS_SAINT.find((v) => v.id === valor)?.id ?? "resumen";
}
