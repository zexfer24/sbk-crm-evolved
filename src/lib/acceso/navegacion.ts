import type { EstadoDeAcceso } from "./tipos";
import { urlDeEquipo, urlDeLoginPorInactividad, volverSeguro } from "./volver";

// ---------------------------------------------------------------------------
// A qué página va cada quien (T3, plan "El CRM solo abre en las computadoras
// del negocio", 2/12/2026, sección 6.3). Es la tabla de decisiones del proxy
// (`lib/supabase/middleware.ts`) sacada a una función pura: sin red, sin Next,
// y por eso se puede recorrer entera en un test (rol × motivo × exigencia ×
// ruta) para demostrar que ninguna combinación rebota entre dos pantallas.
//
// Esto es NAVEGACIÓN, no autorización: quien niega es la base (`acceso_ok()`
// dentro de cada política de RLS). Una redirección que se equivoca solo manda a
// alguien a otra pantalla; no abre ni cierra ningún dato.
//
// Se llama en dos pasadas con la misma entrada: sin estado (`undefined`) decide
// todo lo que NO necesita preguntarle nada a la base y, si falta, devuelve
// `consultar`; con el estado (`null` = la consulta falló o venció) termina.
// ---------------------------------------------------------------------------

export interface EntradaDeNavegacion {
  pathname: string;
  /** Con el `?` incluido, o vacío. */
  search: string;
  haySesion: boolean;
  /** `app_metadata.role` de las claims del token (nunca de la cookie editable). */
  rol: string | null;
  /** Una precarga de enlace: el estado de acceso no se pregunta (costaría una consulta por cada enlace a la vista). */
  prefetch?: boolean;
}

export type Decision =
  | { tipo: "pasa" }
  | { tipo: "consultar" }
  | { tipo: "redirige"; destino: string };

/** Prefijos de ruta de los estáticos que cualquier cuenta con sesión puede pedir. */
export const PREFIJOS_ESTATICOS = ["/_next/", "/favicon", "/manifest", "/icon", "/apple-icon"];

export function esRutaOSubruta(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

function esEstatico(pathname: string): boolean {
  return PREFIJOS_ESTATICOS.some((prefijo) => pathname.startsWith(prefijo));
}

/**
 * ¿Puede una cuenta de caja pedir esta PÁGINA? Solo `/inventario` (y sus
 * subrutas), `/login` y los estáticos. Un prefijo parecido (`/inventarioX`) NO
 * cuenta. Las rutas `/api/*` no pasan por acá: para caja son siempre 403
 * (salvo `/api/acceso/*`). `/equipo` NO está acá a propósito: la caja también
 * tiene que aprobar su computadora (D5), pero esa excepción la hace
 * `decidirNavegacion`, no esta lista de secciones.
 */
export function rutaPermitidaParaCaja(pathname: string): boolean {
  if (esRutaOSubruta(pathname, "/inventario") || esRutaOSubruta(pathname, "/login")) return true;
  return esEstatico(pathname);
}

/** El inicio de cada rol: adónde va quien ya puede entrar. */
export function inicioDelRol(rol: string | null): string {
  if (rol === "caja") return "/inventario";
  if (rol === "seguridad") return "/seguridad";
  return "/";
}

function redirige(destino: string): Decision {
  return { tipo: "redirige", destino };
}

/** El `volver` de `/equipo?volver=…` si es una ruta interna que este rol puede abrir; si no, el inicio del rol. */
function destinoDeRegreso(search: string, rol: string | null): string {
  const crudo = new URLSearchParams(search).get("volver");
  if (crudo === null) return inicioDelRol(rol);
  const volver = volverSeguro(crudo);
  const [ruta] = volver.split("?");
  if (rol === "caja" && !rutaPermitidaParaCaja(ruta)) return inicioDelRol(rol);
  return volver;
}

/**
 * La decisión de navegación para una PÁGINA (las rutas `/api` no pasan por
 * acá). Ver el encabezado del archivo por las dos pasadas.
 */
export function decidirNavegacion(entrada: EntradaDeNavegacion, estado: EstadoDeAcceso | null | undefined): Decision {
  const { pathname, search, haySesion, rol } = entrada;
  const esLogin = pathname.startsWith("/login");
  const esEquipo = esRutaOSubruta(pathname, "/equipo");

  if (!haySesion) return esLogin ? { tipo: "pasa" } : redirige("/login");

  if (esEstatico(pathname)) return { tipo: "pasa" };

  if (estado?.motivo === "sesion_inactiva") {
    return esLogin ? { tipo: "pasa" } : redirige(urlDeLoginPorInactividad);
  }

  // La cuenta de seguridad entra desde cualquier equipo y ve SOLO su panel (D2):
  // no depende del estado de EQUIPO, así que ni se le pregunta por él. Una sola
  // cosa sí se mira (T8, 2/12/2026): si su contraseña cambió después de emitirse
  // este token (`sesion_cerrada`). Solo en las dos páginas que se pueden MOSTRAR
  // (/seguridad y /login): lo demás redirige a /seguridad sin gastar la consulta.
  // Con `sesion_cerrada`, /seguridad va a /login y /login se muestra: sin esa
  // regla /seguridad -> /login -> /seguridad sería un bucle. Si el estado no se
  // pudo leer (D10), todo sigue como antes de T8.
  if (rol === "seguridad") {
    const enPanel = esRutaOSubruta(pathname, "/seguridad");
    const comoAntes: Decision = enPanel ? { tipo: "pasa" } : redirige("/seguridad");
    if (!enPanel && !esLogin) return comoAntes;
    if (estado === undefined) return entrada.prefetch ? comoAntes : { tipo: "consultar" };
    if (estado?.motivo === "sesion_cerrada") return esLogin ? { tipo: "pasa" } : redirige("/login");
    return comoAntes;
  }

  // Nadie más entra al panel de seguridad. La caja vuelve a su inventario.
  if (esRutaOSubruta(pathname, "/seguridad")) return redirige(inicioDelRol(rol));

  // La caja solo ve su inventario: lo demás la devuelve ahí sin gastar una
  // consulta (el estado se mira recién en la página que sí puede abrir).
  if (rol === "caja" && !esEquipo && !rutaPermitidaParaCaja(pathname)) return redirige("/inventario");

  if (estado === undefined) {
    // Una precarga de enlace no paga la consulta: lo que importa es la página real.
    return entrada.prefetch ? { tipo: "pasa" } : { tipo: "consultar" };
  }

  // D10: el proxy es navegación, la base es la que niega. Si no se pudo leer
  // el estado, la página pasa, y /login y /equipo se muestran (no redirigen:
  // un `/` que manda a /login que manda a `/` sería el bucle).
  if (estado === null) return { tipo: "pasa" };

  // T8: la contraseña cambió después de emitirse este token. No hay equipo que
  // probar ni código que mostrar: a /login (que se muestra, sin devolver a nadie
  // al CRM), rija o no la exigencia.
  if (estado.motivo === "sesion_cerrada") return esLogin ? { tipo: "pasa" } : redirige("/login");

  if (!estado.permitido) return esEquipo ? { tipo: "pasa" } : redirige(urlDeEquipo(`${pathname}${search}`));

  if (esEquipo) return redirige(destinoDeRegreso(search, rol));
  if (esLogin) return redirige(inicioDelRol(rol));
  return { tipo: "pasa" };
}
