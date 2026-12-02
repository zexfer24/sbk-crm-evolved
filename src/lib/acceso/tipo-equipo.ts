// ---------------------------------------------------------------------------
// ¿Qué equipo es, según lo que declara el navegador? (T2, plan "El CRM solo
// abre en las computadoras del negocio", 2/12/2026, D9.)
//
// Puro: lo usa el navegador (para mandar `navegador`, `sistema` y `movil`) y el
// servidor (que lo vuelve a calcular con el User-Agent de la petición). Un
// teléfono o tableta se registra como `movil` y la base rechaza aprobarlo.
//
// La detección es por lo que el navegador DECLARA: se puede burlar, y por eso
// el filtro de verdad es el código de D7 (los dueños aprueban el pedido cuyo
// código ven en esa computadora). Esto solo evita aprobar un teléfono por
// descuido.
// ---------------------------------------------------------------------------

export type TipoDeEquipo = "computadora" | "movil";

export interface EquipoDescrito {
  tipo: TipoDeEquipo;
  navegador: string;
  sistema: string;
}

export interface EntradaDeEquipo {
  userAgent: string;
  /** `navigator.maxTouchPoints`. Solo desambigua al iPad que se presenta como Mac. */
  maxTouchPoints?: number;
  /** `navigator.userAgentData.mobile`, donde el navegador lo expone. */
  uaMovil?: boolean;
  /** `await navigator.brave?.isBrave()`: Brave no se distingue de Chrome por el User-Agent. */
  brave?: boolean;
}

function sistemaDe(ua: string, maxTouchPoints: number): string {
  if (/iPhone|iPod/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  // Desde iPadOS 13 Safari se presenta como un Mac: lo que lo delata es la
  // pantalla táctil. Un Mac de verdad no tiene puntos táctiles.
  if (/Macintosh/i.test(ua)) return maxTouchPoints > 1 ? "iPad" : "macOS";
  if (/Android/i.test(ua)) return "Android";
  if (/CrOS/i.test(ua)) return "ChromeOS";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Linux|X11/i.test(ua)) return "Linux";
  return "Otro";
}

function navegadorDe(ua: string, brave: boolean): string {
  if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
  if (/OPR\/|Opera|OPiOS/.test(ua)) return "Opera";
  if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) return brave ? "Brave" : "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Otro";
}

export function describirEquipo(entrada: EntradaDeEquipo): EquipoDescrito {
  const ua = typeof entrada.userAgent === "string" ? entrada.userAgent : "";
  const toques = typeof entrada.maxTouchPoints === "number" ? entrada.maxTouchPoints : 0;
  const sistema = sistemaDe(ua, toques);

  // Una PC Windows táctil sigue siendo computadora: la pantalla táctil solo
  // cuenta para el iPad disfrazado de Mac (resuelto arriba en `sistemaDe`).
  const movil = sistema === "Android" || sistema === "iPhone" || sistema === "iPad" || entrada.uaMovil === true;

  return {
    tipo: movil ? "movil" : "computadora",
    navegador: navegadorDe(ua, entrada.brave === true),
    sistema,
  };
}
