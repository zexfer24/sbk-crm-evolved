/**
 * Formato de dinero de «Ventas SAINT» (plan del 2/12/2026): bolívares como
 * moneda PRINCIPAL y la divisa debajo, en pequeño. Cuál es cuál vive en estas
 * dos constantes para poder invertirlas sin recorrer las pantallas.
 *
 * Los bolívares son NATIVOS de SAINT (lo que se facturó): no pasan por
 * `usdFromBs` (`usd-price.ts`) ni llevan el recargo del 16 % de
 * `recargo-precio.ts`, que solo valen para los precios del CRM. La divisa
 * también viene de SAINT ya calculada; este módulo solo la FORMATEA.
 *
 * El formato se arma a mano y no con `Intl`/`toLocaleString`: la ICU de Node 22
 * (CI) y la de Node 26 (esta máquina) no siempre coinciden en el espacio y el
 * signo, y un texto de dinero no puede cambiar según dónde corra.
 */

export const MONEDA_PRINCIPAL = "bs";
export const MONEDA_SECUNDARIA = "divisa";

const SIN_DATO = "—";
const MENOS = "−";

/** Agrupa de a tres con punto: `1234567` → `1.234.567`. */
function conMiles(entero: string): string {
  return entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** `Bs 1.234.567,00`; negativo `−Bs …`; `null` o no finito, `—` (nunca 0). */
export function formatoBs(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return SIN_DATO;
  const [entero, decimales] = Math.abs(n).toFixed(2).split(".");
  const texto = `Bs ${conMiles(entero)},${decimales}`;
  // Un negativo que redondea a cero no se pinta como «−Bs 0,00».
  return n < 0 && Number(`${entero}.${decimales}`) !== 0 ? `${MENOS}${texto}` : texto;
}

/** `$ 4.980` desde 100 (sin decimales) y `$ 59,00` por debajo; negativo `−$ …`; `null`/no finito, `—`. */
export function formatoDivisa(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return SIN_DATO;
  const abs = Math.abs(n);
  // El umbral se mide sobre el valor ya redondeado a centavos: 99,999 es «$ 100», no «$ 100,00».
  const enteros = Math.round(abs * 100) >= 10_000;
  const [entero, decimales] = (enteros ? Math.round(abs).toFixed(0) : abs.toFixed(2)).split(".");
  const texto = enteros ? `$ ${conMiles(entero)}` : `$ ${conMiles(entero)},${decimales}`;
  const esCero = Number(enteros ? entero : `${entero}.${decimales}`) === 0;
  return n < 0 && !esCero ? `${MENOS}${texto}` : texto;
}
