import { todayKey } from "@/lib/sales-day";
import { CRM_TIME_ZONE } from "@/lib/time-zone";

/**
 * V7 del plan «Ventas SAINT» (2/12/2026): «Hoy contra la semana pasada» corta en la hora
 * del último documento que LiminalReplicant copió, no en la hora actual. Si la copia se
 * atrasa 40 minutos, comparar hoy hasta «ahora» contra el día completo de hace una semana
 * haría parecer peor un día que no lo es.
 *
 * Devuelve `HH:MM:SS` de Caracas (lo que reciben las funciones `facturado_*` como `corte`),
 * o `null` si no hay instante, no se puede leer o NO es de `hoy` (`YYYY-MM-DD` de
 * Caracas): con la copia parada desde ayer, esa hora cortaría la semana pasada y la
 * compararía contra un hoy vacío. `hourCycle: "h23"` evita el «24:00:00»
 * que algunas versiones de ICU dan a la medianoche con `hour12: false`.
 */
const FORMATO = new Intl.DateTimeFormat("en-GB", {
  timeZone: CRM_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function corteDeCaracas(instante: string | null, hoy: string): string | null {
  if (!instante) return null;
  const fecha = new Date(instante);
  if (Number.isNaN(fecha.getTime()) || todayKey(fecha) !== hoy) return null;
  const partes = Object.fromEntries(FORMATO.formatToParts(fecha).map((p) => [p.type, p.value]));
  const { hour, minute, second } = partes;
  return hour && minute && second ? `${hour}:${minute}:${second}` : null;
}
