import type { SupabaseClient } from "@supabase/supabase-js";
import { rolDeAppMetadata } from "@/lib/supabase/claims-del-token";
import { leerEstadoDeAcceso } from "./leer-estado";
import type { EstadoDeAcceso } from "./tipos";
import { urlDeEquipo } from "./volver";

// ---------------------------------------------------------------------------
// La guardia de equipo (T3, plan "El CRM solo abre en las computadoras del
// negocio", 2/12/2026, sección 6.3). Corre en el NAVEGADOR de quien tiene
// sesión y hace dos cosas:
//
//   1. Vincula el equipo (`vincularEsteEquipo`: firma un reto con la llave que
//      no se puede exportar) al empezar y cada hora, para que la base renueve
//      la prueba de 12 h.
//   2. Pregunta cada 45 s —y al volver a la pestaña— si esa sesión sigue
//      pudiendo entrar. Si la base responde que NO, recarga en `/equipo`: una
//      recarga completa, para que nada de lo ya pintado quede a la vista.
//
// Solo expulsa una respuesta VÁLIDA de la base. Un error de red, un 503 (la
// migración todavía no está), un navegador sin soporte o un token vencido NO
// expulsan: la guardia es navegación, y quien niega los datos es la base.
// Con la exigencia apagada es silenciosa: `permitido` es `true`, no hay nada
// que mostrar ni que avisar.
//
// Esto es TypeScript plano (sin React) para poder probar el ciclo entero con
// timers falsos; `components/acceso/guardia-de-equipo.tsx` es el envoltorio.
// ---------------------------------------------------------------------------

/** 45 s y no 60: con 60 exactos la salida se midió en 62 s y el plan promete un minuto como máximo. */
export const INTERVALO_DE_ESTADO_MS = 45_000;
export const INTERVALO_DE_VINCULO_MS = 60 * 60_000;
/** Dos señales seguidas (visibilitychange + focus, o el reloj justo después) no repiten la consulta. */
const MINIMO_ENTRE_CONSULTAS_MS = 5_000;

export interface DependenciasDeGuardia {
  supabase: Pick<SupabaseClient, "auth" | "rpc">;
  /** `vincularEsteEquipo` de `llave.ts` (se inyecta para poder probar el ciclo). */
  vincular: () => Promise<EstadoDeAcceso>;
  /** `window.location.replace`: navegación COMPLETA, sin dejar la página anterior en el historial. */
  reemplazar: (url: string) => void;
  /** Ruta y query actuales, para el `volver` de `/equipo`. */
  rutaActual: () => string;
  documento?: Document;
  ventana?: Window;
  ahora?: () => number;
}

/** Las pantallas donde la guardia no actúa: no hay sesión que vigilar (`/login`) o es la propia salida (`/equipo`, `/seguridad`). */
export function esRutaSinGuardia(pathname: string | null): boolean {
  if (!pathname) return false;
  return ["/login", "/equipo", "/seguridad"].some((base) => pathname === base || pathname.startsWith(`${base}/`));
}

/** Arranca la guardia y devuelve la función que la detiene y limpia todo. */
export function iniciarGuardia(deps: DependenciasDeGuardia): () => void {
  const documento = deps.documento ?? document;
  const ventana = deps.ventana ?? window;
  const ahora = deps.ahora ?? (() => Date.now());

  let activa = true;
  let vigilando = false;
  let expulsada = false;
  let consultando = false;
  let vinculando = false;
  let ultimaConsulta = 0;
  let temporizadorDeEstado: ReturnType<typeof setInterval> | null = null;
  let temporizadorDeVinculo: ReturnType<typeof setInterval> | null = null;

  async function expulsar(estado: EstadoDeAcceso) {
    if (!activa || expulsada) return;
    // La guardia de inactividad coordina la salida en todas las pestañas.
    if (estado.motivo === "sesion_inactiva") return;
    expulsada = true;
    detenerVigilancia();
    if (estado.motivo === "sesion_de_otro_equipo") {
      // Esta pestaña tiene una sesión que pertenece a OTRO equipo: se cierra
      // solo la sesión local (la de este navegador), no las del resto.
      try {
        await deps.supabase.auth.signOut({ scope: "local" });
      } catch {
        /* igual se sale: la base ya no le abre nada a esta sesión */
      }
    }
    if (estado.motivo === "sesion_cerrada") {
      // T8 (2/12/2026): la contraseña cambió después de emitirse el token de esta
      // pestaña. No hay equipo que mostrar: se cierra la sesión local (el token ya
      // no sirve en la base) y se va a /login, también con la exigencia apagada.
      try {
        await deps.supabase.auth.signOut({ scope: "local" });
      } catch {
        /* igual se sale */
      }
      deps.reemplazar("/login");
      return;
    }
    deps.reemplazar(urlDeEquipo(deps.rutaActual()));
  }

  async function consultar() {
    if (!vigilando || consultando || expulsada) return;
    const t = ahora();
    if (t - ultimaConsulta < MINIMO_ENTRE_CONSULTAS_MS) return;
    consultando = true;
    ultimaConsulta = t;
    try {
      const lectura = await leerEstadoDeAcceso(deps.supabase);
      if (!vigilando) return;
      if (lectura.tipo === "ok" && !lectura.estado.permitido) await expulsar(lectura.estado);
    } finally {
      consultando = false;
    }
  }

  async function vincular() {
    if (!vigilando || vinculando || expulsada) return;
    vinculando = true;
    try {
      const estado = await deps.vincular();
      if (!vigilando) return;
      if (!estado.permitido) await expulsar(estado);
    } catch {
      // Sin red, 503, navegador sin soporte, reto vencido… nada de eso es "no
      // puede entrar": se reintenta en la próxima vuelta.
    } finally {
      vinculando = false;
    }
  }

  function alVolver() {
    if (documento.visibilityState === "hidden") return;
    void consultar();
  }

  function empezarVigilancia() {
    if (vigilando || !activa) return;
    vigilando = true;
    void vincular();
    temporizadorDeEstado = setInterval(() => void consultar(), INTERVALO_DE_ESTADO_MS);
    temporizadorDeVinculo = setInterval(() => void vincular(), INTERVALO_DE_VINCULO_MS);
    documento.addEventListener("visibilitychange", alVolver);
    ventana.addEventListener("focus", alVolver);
  }

  function detenerVigilancia() {
    vigilando = false;
    if (temporizadorDeEstado) clearInterval(temporizadorDeEstado);
    if (temporizadorDeVinculo) clearInterval(temporizadorDeVinculo);
    temporizadorDeEstado = null;
    temporizadorDeVinculo = null;
    documento.removeEventListener("visibilitychange", alVolver);
    ventana.removeEventListener("focus", alVolver);
  }

  /** La cuenta de seguridad no necesita equipo (D2): no se vincula ni se vigila. */
  function alCambiarLaSesion(sesion: { access_token?: string | null } | null) {
    if (!activa) return;
    if (sesion && rolDeAppMetadata(sesion.access_token) !== "seguridad") empezarVigilancia();
    else detenerVigilancia();
  }

  deps.supabase.auth
    .getSession()
    .then(({ data }) => alCambiarLaSesion(data.session))
    .catch(() => {
      /* sin sesión legible no hay nada que vigilar */
    });

  // El callback de `onAuthStateChange` no debe llamar a otras funciones de
  // Supabase de forma síncrona (la documentación avisa de bloqueos): se difiere.
  const { data: suscripcion } = deps.supabase.auth.onAuthStateChange((_evento, sesion) => {
    setTimeout(() => alCambiarLaSesion(sesion), 0);
  });

  return () => {
    activa = false;
    detenerVigilancia();
    suscripcion.subscription.unsubscribe();
  };
}
