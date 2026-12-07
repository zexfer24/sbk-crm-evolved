// ---------------------------------------------------------------------------
// La ruta de regreso de `/equipo?volver=…` (T3, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026).
//
// El parámetro lo escribe cualquiera —es una URL—, así que solo se acepta una
// ruta INTERNA: un `volver=https://sitio-ajeno` convertiría la pantalla de
// acceso en un redireccionador abierto, justo en la pantalla donde la gente
// espera a que le aprueben la computadora. Todo lo que no sea una ruta interna
// limpia vuelve a la raíz.
//
// Puro (sin `server-only`): lo usan el proxy, la pantalla `/equipo` y la guardia.
// ---------------------------------------------------------------------------

/** Origen ficticio contra el que se resuelve la ruta: nada que venga de afuera puede calzar con él. */
export const urlDeLoginPorInactividad = "/login?motivo=inactividad";

const ORIGEN = "https://sbk-crm.invalid";
const LARGO_MAXIMO = 2000;

/** Pantallas a las que `volver` jamás apunta: un regreso ahí sería un bucle o una puerta de servicio. */
const RUTAS_PROHIBIDAS = ["/equipo", "/login", "/api", "/seguridad"];

// Controles C0 y DEL: el navegador los descarta dentro de una URL (`/in\tbox`,
// `/\n/x`), de modo que `//x` se puede esconder detrás de ellos.
const CARACTERES_DE_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function esRutaProhibida(rutaNormalizada: string): boolean {
  const ruta = rutaNormalizada.toLowerCase();
  return RUTAS_PROHIBIDAS.some((base) => ruta === base || ruta.startsWith(`${base}/`));
}

/**
 * Devuelve `valor` si es una ruta interna segura (con su query; sin el
 * fragmento, que el servidor nunca ve) y `"/"` en cualquier otro caso. Nunca lanza.
 */
export function volverSeguro(valor: unknown): string {
  if (typeof valor !== "string") return "/";
  if (valor === "" || valor.length > LARGO_MAXIMO) return "/";
  // Empieza por una sola `/`: `//x` y `/\x` los navegadores los leen como otro host.
  if (!valor.startsWith("/") || valor.startsWith("//") || valor.startsWith("/\\")) return "/";
  if (CARACTERES_DE_CONTROL.test(valor)) return "/";
  // Ningún `\` en ninguna parte: los navegadores lo leen como `/` en una URL web.
  if (valor.includes("\\")) return "/";

  let url: URL;
  try {
    url = new URL(valor, ORIGEN);
  } catch {
    return "/";
  }
  if (url.origin !== ORIGEN) return "/";

  // La ruta ya normalizada por el parser (`/./`, `/../`) y, aparte, decodificada:
  // `/%5cx` y `/%2f%2fx` son `\x` y `//x` una vez que algo los decodifica.
  let decodificada: string;
  try {
    decodificada = decodeURIComponent(url.pathname);
  } catch {
    return "/";
  }
  if (decodificada.startsWith("//") || decodificada.includes("\\") || CARACTERES_DE_CONTROL.test(decodificada)) {
    return "/";
  }
  if (esRutaProhibida(url.pathname) || esRutaProhibida(decodificada)) return "/";

  return `${url.pathname}${url.search}`;
}

/** `/equipo?volver=<ruta interna>`: el destino de quien no puede entrar desde `rutaActual`. */
export function urlDeEquipo(rutaActual: string): string {
  return `/equipo?volver=${encodeURIComponent(volverSeguro(rutaActual))}`;
}
