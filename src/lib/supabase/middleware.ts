import { createServerClient } from "@supabase/ssr";
import { rolDeAppMetadata } from "@/lib/supabase/claims-del-token";
import { decidirNavegacion, esRutaOSubruta, rutaPermitidaParaCaja, type EntradaDeNavegacion } from "@/lib/acceso/navegacion";
import { parseEstadoDeAcceso, type EstadoDeAcceso } from "@/lib/acceso/tipos";
import { errorText, log } from "@/lib/log";
import { NextResponse, type NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// Quién puede ver una página, y el refresco de la sesión.
//
// Lo que NO hace, y por qué: preguntarle a GoTrue "¿este token sigue vivo?"
// (`auth.getUser()`) en cada petición. Medido contra GoTrue directo, esa
// llamada tarda 300 ms–3,5 s y consume 53–82 % de un núcleo, mientras sus
// consultas a la base tardan 0,3–0,6 ms: el tiempo se va dentro de GoTrue.
// Eran 8,5 llamadas por minuto a 841 ms de media.
//
// La sesión que ya viaja en la cookie alcanza para las dos cosas que se
// deciden acá, y no baja el listón de seguridad:
//
//   - El token va a PostgREST en CADA consulta, que verifica su firma con el
//     JWT_SECRET y aplica RLS. Ninguna fila sale de la base sin esa
//     verificación, la haga o no la aplicación.
//   - Lo único que agregaba `getUser()` era detectar una sesión revocada
//     antes de que expire el token. Pero eso nunca protegió los datos:
//     cualquiera con ese mismo token puede pegarle a PostgREST directo. El
//     listón real es y sigue siendo la firma.
//   - Redirigir a /login no es una decisión de autorización, es de
//     navegación. Una cookie inventada pasa este portón y no consigue nada:
//     la primera consulta la rechaza PostgREST.
//
// `getSession()` sí renueva el token cuando venció (una llamada por hora, no
// una por petición) y escribe la cookie nueva, que es la otra mitad del
// trabajo de este middleware.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// El rol `caja` (13/10/2026): cuentas que solo VEN el Inventario.
//
// En la base `is_agent()` les da false (no leen conversaciones ni mensajes) y
// `can_read_inventory()` les abre solo el inventario. Acá se cierra además la
// navegación: una cuenta de caja que escriba `/inbox` en la barra aterriza en
// `/inventario` en vez de ver una bandeja vacía llena de errores de RLS. Es de
// NAVEGACIÓN, no de autorización (la autorización es la RLS, ver arriba): la
// misma razón por la que leer el rol del JWT de la cookie, sin preguntarle a
// GoTrue, alcanza. El rol viaja en `app_metadata.role` (los usuarios de caja se
// crean con la Admin API con ese metadata; `app_metadata` solo lo escribe el
// servidor, el usuario no puede cambiárselo).
//
// CORREGIDO el 2/12/2026 (T0, plan "Acceso por equipo autorizado"): `esCaja`
// leía `session.user.app_metadata`, que es JSON de la cookie y el usuario
// puede editar — una caja se quitaba la marca y llegaba a /api y a las páginas
// de conversaciones. Ahora lee `app_metadata.role` de las claims del
// `access_token` (GoTrue lo incluye en el token como claim estándar). La firma
// NO se verifica acá, y está bien: un token alterado lo rechaza PostgREST en la
// primera consulta; editar las claims no da acceso a ningún dato, solo cambia
// a qué página redirige este portón de navegación.
// ---------------------------------------------------------------------------

// `rutaPermitidaParaCaja` vive ahora en `acceso/navegacion.ts` (la tabla de
// decisiones del proxy es una función pura, T3, 2/12/2026) y se reexporta acá
// para quien ya la importaba de este archivo.
export { rutaPermitidaParaCaja };

// ---------------------------------------------------------------------------
// El equipo autorizado (T3, plan "El CRM solo abre en las computadoras del
// negocio", 2/12/2026).
//
// Después de leer la sesión, las PÁGINAS le preguntan a la BASE si esta sesión
// puede entrar (`estado_de_acceso()`) y mandan a `/equipo` a quien no. Es
// navegación, no autorización: la que niega es la base (`acceso_ok()` en cada
// política de RLS). Por eso, D10: si la consulta falla, se agota o la RPC no
// existe todavía (migración sin aplicar), la página PASA — un corte de la base
// no puede sacar a todo el negocio de la pantalla.
//
// Lo que no paga la consulta: `/api` (webhook, cron, healthcheck: ni siquiera
// leen la sesión), los estáticos, las precargas de enlace y quien no tiene
// sesión. La decisión de a dónde ir vive en `acceso/navegacion.ts`.
// ---------------------------------------------------------------------------

/** Tope de espera de `estado_de_acceso()`: pasado esto la petición se ABORTA y la página pasa. */
const LIMITE_DE_ACCESO_MS = 1500;

/** Un fallo de la consulta se avisa como mucho una vez por minuto por proceso: una base caída no inunda el registro. */
const INTERVALO_DE_AVISO_MS = 60_000;
let ultimoAvisoDeAcceso = 0;

function avisarFalloDeAcceso(evento: string, detalle: string) {
  const ahora = Date.now();
  if (ultimoAvisoDeAcceso !== 0 && ahora - ultimoAvisoDeAcceso < INTERVALO_DE_AVISO_MS) return;
  ultimoAvisoDeAcceso = ahora;
  log.warn(evento, { detail: detalle });
}

/** Solo para pruebas: olvida cuándo fue el último aviso. */
export function reiniciarAvisoDeAcceso() {
  ultimoAvisoDeAcceso = 0;
}

/** `null` = no se pudo leer (error, límite agotado, RPC inexistente, forma ilegible): quien llama deja pasar. */
async function consultarEstadoDeAcceso(supabase: ReturnType<typeof createServerClient>): Promise<EstadoDeAcceso | null> {
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), LIMITE_DE_ACCESO_MS);
  try {
    const { data, error } = await supabase.rpc("estado_de_acceso").abortSignal(controlador.signal);
    if (error) {
      avisarFalloDeAcceso(controlador.signal.aborted ? "proxy_acceso_limite" : "proxy_acceso_no_consultable", errorText(error));
      return null;
    }
    const estado = parseEstadoDeAcceso(data);
    if (!estado) {
      avisarFalloDeAcceso("proxy_acceso_ilegible", "forma inesperada");
      return null;
    }
    return estado;
  } catch (err) {
    avisarFalloDeAcceso(controlador.signal.aborted ? "proxy_acceso_limite" : "proxy_acceso_no_consultable", errorText(err));
    return null;
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * ¿Es una precarga de enlace? Next 16 quita `next-router-prefetch` de lo que ve
 * el proxy (docs de `proxy.md`, "RSC requests"), así que se mira también lo que
 * mandan los navegadores (`Purpose`, `Sec-Purpose`). Si ninguna cabecera llega,
 * la precarga paga la consulta como una navegación normal: es más caro, no
 * incorrecto.
 */
function esPrecarga(request: NextRequest): boolean {
  const h = request.headers;
  return (
    h.get("next-router-prefetch") !== null ||
    h.get("x-middleware-prefetch") !== null ||
    h.get("purpose")?.toLowerCase() === "prefetch" ||
    (h.get("sec-purpose")?.toLowerCase().startsWith("prefetch") ?? false)
  );
}

/** Las rutas de la prueba del equipo: abiertas a todo rol (también a la caja y a la cuenta de seguridad). */
function esApiDeAcceso(pathname: string): boolean {
  return esRutaOSubruta(pathname, "/api/acceso");
}

export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const esApi = pathname.startsWith("/api");

  // Las rutas /api/* manejan su propia autenticación (401 en JSON en vez de
  // redirect a /login) — el webhook de Meta en particular no tiene sesión de
  // usuario, se verifica con su propio verify_token. Acá no se decide nada
  // sobre ellas, así que no hay ninguna razón para mirar la sesión: hacerlo
  // costaba una llamada a GoTrue por healthcheck (cada 30 s), por mensaje
  // entrante de WhatsApp y por vuelta del cron. Cada route handler crea su
  // propio cliente y renueva la sesión si le hace falta.
  //
  // Única excepción (13/10/2026, rol `caja`; ampliada el 2/12/2026 a `seguridad`):
  // una petición /api CON cookie de Supabase sí se mira, para devolverle 403 a
  // una cuenta de caja o de seguridad. El webhook, el cron y el healthcheck no
  // traen cookie `sb-*`, así que siguen sin pagar nada. Y las páginas pagan UNA
  // consulta de acceso; `/api` jamás.
  if (esApi && !request.cookies.getAll().some((c) => c.name.startsWith("sb-"))) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const rol = rolDeAppMetadata(session?.access_token);
  const caja = rol === "caja";

  if (esApi) {
    // Se devuelve `supabaseResponse` y no un `next()` nuevo: si `getSession()`
    // renovó el token, la cookie nueva viaja ahí; descartarla gastaría el
    // refresh token (rota en cada uso) y la ruta fallaría al renovar el suyo.
    if ((caja || rol === "seguridad") && !esApiDeAcceso(pathname)) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    return supabaseResponse;
  }

  /**
   * Una redirección que lleva las cookies que `getSession()` acaba de
   * refrescar: `NextResponse.redirect` es una respuesta nueva y, sin copiarlas,
   * el token renovado se perdería (el refresh token rota en cada uso: la
   * petición siguiente fallaría al renovar el suyo). Se lee `supabaseResponse`
   * al llamar, no antes: `setAll` lo reemplaza.
   */
  const redirigir = (destino: string) => {
    const url = request.nextUrl.clone();
    const corte = destino.indexOf("?");
    url.pathname = corte === -1 ? destino : destino.slice(0, corte);
    url.search = corte === -1 ? "" : destino.slice(corte);
    const respuesta = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => respuesta.cookies.set(cookie));
    return respuesta;
  };

  const entrada: EntradaDeNavegacion = {
    pathname,
    search: request.nextUrl.search,
    haySesion: Boolean(session),
    rol,
    prefetch: esPrecarga(request),
  };

  let decision = decidirNavegacion(entrada, undefined);
  if (decision.tipo === "consultar") {
    decision = decidirNavegacion(entrada, await consultarEstadoDeAcceso(supabase));
  }

  if (decision.tipo === "redirige") return redirigir(decision.destino);
  return supabaseResponse;
}
