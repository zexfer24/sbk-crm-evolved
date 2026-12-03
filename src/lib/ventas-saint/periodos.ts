import { shiftDayKey, todayKey } from "@/lib/sales-day";

/**
 * Períodos de «Ventas SAINT» (plan del 2/12/2026). A diferencia de los paneles
 * de lo ENVIADO (`paneles/periodos.ts`, que trabaja con instantes y un piso en
 * el 16/11), acá todo son DÍAS de Caracas `YYYY-MM-DD` con `hasta` INCLUSIVO,
 * porque las funciones `facturado_*` reciben fechas y SAINT factura por día.
 * Sin piso: la sección lee las vistas de SAINT, que traen historia anterior.
 *
 * La medianoche de Caracas sale de `todayKey` (`sales-day.ts`), la misma pieza
 * que usa la bandeja: no se recalcula la zona horaria acá. Puro y sin React:
 * siempre recibe `ahora` para que ningún test lea el reloj real.
 */

export type PeriodoVentas = "hoy" | "7d" | "30d" | "mes" | "anio" | "rango";

export const PERIODOS_VENTAS: { id: PeriodoVentas; etiqueta: string }[] = [
  { id: "hoy", etiqueta: "Hoy" },
  { id: "7d", etiqueta: "7 días" },
  { id: "30d", etiqueta: "30 días" },
  { id: "mes", etiqueta: "Este mes" },
  { id: "anio", etiqueta: "Este año" },
  { id: "rango", etiqueta: "Del–al" },
];

/** El rango libre más largo que se acepta, contando ambos extremos (tope de las funciones SQL). */
export const MAX_DIAS_RANGO = 400;

/**
 * V6 del plan: antes del 3/12/2026 un pedido del CRM cobrado en caja contaría
 * como Tienda, así que no se comparan Online y Tienda hacia atrás de esta fecha
 * (el total sí se muestra). La pantalla escribe la fecha; vive en una constante.
 */
export const INICIO_COMPARACION_POR_MODULO = "2026-12-03";

/** `false` si el período arranca antes de que Online y Tienda se puedan comparar. */
export function comparacionPorModuloValida(desde: string): boolean {
  return desde >= INICIO_COMPARACION_POR_MODULO;
}

export interface RangoDias {
  desde: string;
  hasta: string;
}

export interface PeriodoResuelto {
  periodo: PeriodoVentas;
  desde: string;
  hasta: string;
  anterior: RangoDias;
  /** Presente solo si un rango libre era inválido y se cayó a «hoy». */
  error?: string;
}

const CLAVE_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Una fecha `YYYY-MM-DD` real del calendario (ni 30/2 ni 29/2 de un año no bisiesto). */
function esFechaReal(clave: string | undefined): clave is string {
  if (typeof clave !== "string") return false;
  const m = CLAVE_DIA.exec(clave);
  if (!m) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(anio, mes - 1, dia));
  return f.getUTCFullYear() === anio && f.getUTCMonth() === mes - 1 && f.getUTCDate() === dia;
}

/** Cuántos días hay entre dos claves, contando ambos extremos. */
function diasEntre(desde: string, hasta: string): number {
  const [a1, m1, d1] = desde.split("-").map(Number);
  const [a2, m2, d2] = hasta.split("-").map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000) + 1;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function ultimoDiaDelMes(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

/** El período anterior de la misma cantidad de días, justo antes (7d, 30d y rango). */
function anteriorContiguo(desde: string, hasta: string): RangoDias {
  const n = diasEntre(desde, hasta);
  return { desde: shiftDayKey(desde, -n), hasta: shiftDayKey(desde, -1) };
}

function anteriorDeMes(hoy: string): RangoDias {
  const [anio, mes, dia] = hoy.split("-").map(Number);
  const [anioAnt, mesAnt] = mes === 1 ? [anio - 1, 12] : [anio, mes - 1];
  // Si el mes pasado es más corto (31/3 contra febrero) se recorta a su último día.
  const tope = Math.min(dia, ultimoDiaDelMes(anioAnt, mesAnt));
  return { desde: `${anioAnt}-${pad(mesAnt)}-01`, hasta: `${anioAnt}-${pad(mesAnt)}-${pad(tope)}` };
}

function anteriorDeAnio(hoy: string): RangoDias {
  const [anio, mes, dia] = hoy.split("-").map(Number);
  // 29/2 contra el año pasado (no bisiesto) → 28/2.
  const tope = Math.min(dia, ultimoDiaDelMes(anio - 1, mes));
  return { desde: `${anio - 1}-01-01`, hasta: `${anio - 1}-${pad(mes)}-${pad(tope)}` };
}

function resolverNombrado(periodo: Exclude<PeriodoVentas, "rango">, hoy: string): PeriodoResuelto {
  const [anio, mes] = hoy.split("-").map(Number);
  switch (periodo) {
    case "hoy": {
      // Contra el mismo día de la semana pasada.
      const previo = shiftDayKey(hoy, -7);
      return { periodo, desde: hoy, hasta: hoy, anterior: { desde: previo, hasta: previo } };
    }
    case "7d": {
      const desde = shiftDayKey(hoy, -6);
      return { periodo, desde, hasta: hoy, anterior: anteriorContiguo(desde, hoy) };
    }
    case "30d": {
      const desde = shiftDayKey(hoy, -29);
      return { periodo, desde, hasta: hoy, anterior: anteriorContiguo(desde, hoy) };
    }
    case "mes":
      return { periodo, desde: `${anio}-${pad(mes)}-01`, hasta: hoy, anterior: anteriorDeMes(hoy) };
    case "anio":
      return { periodo, desde: `${anio}-01-01`, hasta: hoy, anterior: anteriorDeAnio(hoy) };
  }
}

function caeAHoy(hoy: string, error: string): PeriodoResuelto {
  return { ...resolverNombrado("hoy", hoy), error };
}

/**
 * Lo que viene de `?periodo=&desde=&hasta=`, resuelto contra `ahora`. Nunca
 * lanza: un período desconocido es «hoy» sin aviso (como en los paneles) y un
 * rango libre inválido —fecha imposible, invertido, en el futuro, de más de
 * 400 días o incompleto— cae a «hoy» con un `error` en español para mostrarlo.
 * `desde`/`hasta` solo se leen con `periodo=rango`.
 */
export function resolverPeriodo(
  params: { periodo?: string; desde?: string; hasta?: string },
  ahora: Date
): PeriodoResuelto {
  const hoy = todayKey(ahora);
  if (params.periodo !== "rango") {
    const nombrado = PERIODOS_VENTAS.find((p) => p.id !== "rango" && p.id === params.periodo);
    return resolverNombrado((nombrado?.id ?? "hoy") as Exclude<PeriodoVentas, "rango">, hoy);
  }

  const { desde, hasta } = params;
  if (desde === undefined || hasta === undefined) {
    return caeAHoy(hoy, "Elige la fecha de inicio y la de fin del rango.");
  }
  if (!esFechaReal(desde) || !esFechaReal(hasta)) {
    return caeAHoy(hoy, "Alguna fecha del rango no es válida; se muestra hoy.");
  }
  if (desde > hasta) {
    return caeAHoy(hoy, "La fecha de inicio es posterior a la de fin; se muestra hoy.");
  }
  if (hasta > hoy) {
    return caeAHoy(hoy, "El rango llega a una fecha en el futuro; se muestra hoy.");
  }
  if (diasEntre(desde, hasta) > MAX_DIAS_RANGO) {
    return caeAHoy(hoy, `El rango no puede pasar de ${MAX_DIAS_RANGO} días; se muestra hoy.`);
  }
  return { periodo: "rango", desde, hasta, anterior: anteriorContiguo(desde, hasta) };
}

/**
 * La URL de una selección de período sobre `base` (que puede traer otros
 * parámetros, como `?vista=`). `desde`/`hasta` solo viajan en rango: con un
 * período con nombre se descartan los que hubiera, para no arrastrar fechas
 * viejas al cambiar de «Del–al» a «30 días».
 */
export function hrefPeriodo(base: string, seleccion: { periodo: PeriodoVentas; desde?: string; hasta?: string }): string {
  const [ruta, consulta = ""] = base.split("?");
  const params = new URLSearchParams(consulta);
  params.delete("periodo");
  params.delete("desde");
  params.delete("hasta");
  params.set("periodo", seleccion.periodo);
  if (seleccion.periodo === "rango") {
    if (seleccion.desde) params.set("desde", seleccion.desde);
    if (seleccion.hasta) params.set("hasta", seleccion.hasta);
  }
  return `${ruta}?${params.toString()}`;
}
