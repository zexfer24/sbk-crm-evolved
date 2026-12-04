import { CANAL_TIENDA_VISIBLE } from "./canal-config";
import type { CanalId } from "./parse";

/**
 * Las vistas por canal de los paneles (plan "Paneles", 13/11/2026).
 * "Online" = ventas armadas desde el chat; "En tienda" = ventas del flujo de
 * Inventario (caja); "Resumen" = las dos juntas. El canal de cada venta lo
 * guarda `ventas_saint.canal` al enviarla a SAINT: nunca se recalcula al leer.
 *
 * Desde el 21/11/2026 (D1) el canal "tienda" está oculto mientras el mostrador
 * no pase por el CRM (`CANAL_TIENDA_VISIBLE`, `canal-config.ts`). Con la tienda
 * oculta, "Resumen" sigue siendo el TOTAL de los dos canales —no se pierde
 * ninguna venta— pintado como una sola cifra, sin desglose. Los componentes
 * NUNCA comparan contra la constante por su cuenta: usan las funciones de aquí.
 */
export type Vista = "resumen" | "online" | "tienda";

export { CANAL_TIENDA_VISIBLE };

/** ¿Se pinta el canal «tienda»? Una sola fuente para todos los paneles. */
export function tiendaVisible(): boolean {
  return CANAL_TIENDA_VISIBLE;
}

/**
 * ¿Se pinta la fila/columna/opción «Tienda (caja)» del EQUIPO en ventas activas?
 * Con la tienda oculta (D1) solo si hay algo que mostrar (`cantidad > 0`: un
 * presupuesto hecho por una caja no puede desaparecer); con la tienda visible,
 * siempre, aunque sea 0. No confundir equipo (rol de quien armó la venta) con
 * canal (flujo): ese lo decide `tiendaVisible()`.
 */
export function mostrarEquipoTienda(cantidad: number): boolean {
  return CANAL_TIENDA_VISIBLE || cantidad > 0;
}

/** Los canales que se pintan, en orden. */
export function canalesVisibles(): CanalId[] {
  return CANAL_TIENDA_VISIBLE ? ["online", "tienda"] : ["online"];
}

const TODAS_LAS_VISTAS: { id: Vista; etiqueta: string; contexto: string }[] = [
  { id: "resumen", etiqueta: "Resumen", contexto: "Online y tienda juntos" },
  { id: "online", etiqueta: "Online", contexto: "Envíos armados desde el chat por los asesores" },
  { id: "tienda", etiqueta: "En tienda", contexto: "Envíos del flujo de Inventario (caja)" },
];

const CONTEXTO_RESUMEN_SIN_TIENDA = "Envíos armados desde el chat (el mostrador no pasa por el CRM)";

/** Las vistas que se ofrecen: las tres, o solo Resumen y Online con la tienda oculta. */
export const VISTAS: { id: Vista; etiqueta: string; contexto: string }[] = CANAL_TIENDA_VISIBLE
  ? TODAS_LAS_VISTAS
  : [{ ...TODAS_LAS_VISTAS[0], contexto: CONTEXTO_RESUMEN_SIN_TIENDA }, TODAS_LAS_VISTAS[1]];

/**
 * La vista que viene en `?vista=`; cualquier valor desconocido es "resumen" (y
 * `tienda` también mientras el canal está oculto). Gobierna el desglose de lo
 * ENVIADO a SAINT (`VISTAS`); el selector de la pantalla usa `vistaDelSelector`.
 */
export function vistaDesdeParam(valor: string | undefined): Vista {
  return VISTAS.find((v) => v.id === valor)?.id ?? "resumen";
}

/**
 * Las tres vistas que ofrece SIEMPRE el selector «Resumen · Online · En tienda» de
 * Dashboard y Analíticas (3/12/2026, plan «Ventas SAINT», V-T13). Pedido del operador:
 * «a juro tiene que verse el "en tienda"». Hay DOS «tiendas» y no se confunden: la de
 * `VISTAS` es lo ENVIADO a SAINT desde Inventario (siempre ~$0 desde el 11/11, por eso
 * `CANAL_TIENDA_VISIBLE` sigue en `false` y sigue gobernando ese desglose); la de este
 * selector, al elegirla, pinta lo FACTURADO en el mostrador (lectura de SAINT, la misma
 * de «Ventas SAINT»). Resumen es la suma de online y tienda. `VISTAS` y `vistaDesdeParam`
 * no cambian: lo enviado sigue sin canal «tienda».
 */
export const VISTAS_DEL_SELECTOR: { id: Vista; etiqueta: string }[] = [
  { id: "resumen", etiqueta: "Resumen" },
  { id: "online", etiqueta: "Online" },
  { id: "tienda", etiqueta: "En tienda" },
];

/** La vista del selector que viene en `?vista=`; cualquier valor desconocido es "resumen". */
export function vistaDelSelector(valor: string | undefined): Vista {
  return VISTAS_DEL_SELECTOR.find((v) => v.id === valor)?.id ?? "resumen";
}

/**
 * Cuántos envíos de tienda hay que avisar que el total ya incluye: con el
 * canal oculto, los que trae el período; con el canal visible, ninguno (se ven
 * en su propio desglose).
 */
export function enviosDeTiendaOcultos(envios: number): number {
  return CANAL_TIENDA_VISIBLE ? 0 : envios;
}

/**
 * El texto del chip de alerta de envíos de tienda dentro del total. Hasta el 2/12/2026
 * decía «(el canal está oculto)»; desde V-T13 «En tienda» sí se ve (lo facturado), así que
 * el chip nombra el ORIGEN de esos envíos —Inventario— en vez de decir que algo está oculto.
 */
export function textoTiendaOculta(n: number): string {
  return n === 1
    ? "1 envío desde Inventario incluido en el total"
    : `${n} envíos desde Inventario incluidos en el total`;
}

/**
 * El chip de la tarjeta «Ventas activas» cuando el canal de lo enviado está oculto (D1) pero
 * una caja armó presupuestos: el equipo «Tienda (caja)» no puede desaparecer del desglose.
 * Desde V-T13 ya no dice «(la tienda está oculta)»: «En tienda» se ve en el selector.
 */
export function textoEquipoTiendaOculto(n: number): string {
  return n === 1 ? "1 armado por la caja" : `${n} armados por la caja`;
}
