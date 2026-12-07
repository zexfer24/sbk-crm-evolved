import type { SupabaseClient } from "@supabase/supabase-js";
import { claimsDelToken } from "@/lib/supabase/claims-del-token";
import { urlDeLoginPorInactividad } from "./volver";

const INTERVALO_DE_CONSULTA_MS = 30_000;
const INTERVALO_DE_ACTIVIDAD_MS = 3_000;
const EDAD_MAXIMA_DE_ACTIVIDAD_MS = 5_000;
const REINTENTO_MS = 5_000;
const MARCA_DE_CIERRE = "sbk:sesion-inactiva";
const INTERACCIONES = ["pointerdown", "click", "keydown", "wheel", "touchmove"] as const;

export function marcarCierrePorInactividad(id: string, ventana: Window = window) {
  try {
    ventana.localStorage.setItem(MARCA_DE_CIERRE, id);
  } catch {
    // El cierre de esta pestaña funciona también sin almacenamiento local.
  }
}

interface DependenciasDeInactividad {
  auth: Pick<SupabaseClient["auth"], "getSession" | "onAuthStateChange" | "signOut">;
  consultar: (actividad: boolean, senal: AbortSignal) => PromiseLike<{ data: unknown; error: unknown }>;
  reemplazar: (url: string) => void;
  documento?: Document;
  ventana?: Window;
  esInteraccionReal?: (evento: Event) => boolean;
}

interface SesionVigilada {
  id: string;
  proximaConsulta: number;
  proximaActividad: number;
  actividadPendiente: number | null;
  temporizador: ReturnType<typeof setTimeout> | undefined;
  peticion: AbortController | undefined;
  cerrando: boolean;
}

function idDeSesion(sesion: { access_token: string } | null): string | null {
  const id = claimsDelToken(sesion?.access_token)?.session_id;
  return typeof id === "string" && id !== "" ? id : null;
}

function leerPlazo(data: unknown): { vencida: boolean; consultarEn: number } | null {
  if (!data || typeof data !== "object") return null;
  const { vencida, vence_en: venceEn, ahora } = data as Record<string, unknown>;
  if (typeof vencida !== "boolean" || typeof ahora !== "string") return null;
  const relojDeLaBase = Date.parse(ahora);
  if (!Number.isFinite(relojDeLaBase)) return null;
  if (venceEn === null) return { vencida, consultarEn: INTERVALO_DE_CONSULTA_MS };
  if (typeof venceEn !== "string") return null;
  const restante = Date.parse(venceEn) - relojDeLaBase;
  if (!Number.isFinite(restante)) return null;
  return { vencida, consultarEn: Math.max(500, Math.min(restante, INTERVALO_DE_CONSULTA_MS)) };
}

export function iniciarGuardiaDeInactividad(deps: DependenciasDeInactividad): () => void {
  const documento = deps.documento ?? document;
  const ventana = deps.ventana ?? window;
  const esInteraccionReal = deps.esInteraccionReal ?? ((evento) => evento.isTrusted);
  let activa = true;
  let sesion: SesionVigilada | null = null;
  let salida: ReturnType<typeof setTimeout> | undefined;

  function detenerSesion() {
    if (!sesion) return;
    clearTimeout(sesion.temporizador);
    sesion.peticion?.abort();
    sesion = null;
  }

  function programarSalida(id: string, demora = 0) {
    clearTimeout(salida);
    salida = setTimeout(() => {
      if (activa && (!sesion || sesion.id === id)) deps.reemplazar(urlDeLoginPorInactividad);
    }, demora);
  }

  function cerradaEnOtraPestana(id: string): boolean {
    try {
      return ventana.localStorage.getItem(MARCA_DE_CIERRE) === id;
    } catch {
      return false;
    }
  }

  async function cerrar(vigilada: SesionVigilada) {
    vigilada.cerrando = true;
    try {
      // No revocar un inicio nuevo si la respuesta del servidor llegó tarde.
      const { data } = await deps.auth.getSession();
      if (sesion !== vigilada) return;
      const id = idDeSesion(data.session);
      if (id !== vigilada.id) {
        if (id === null) programarSalida(vigilada.id);
        return;
      }
      marcarCierrePorInactividad(vigilada.id, ventana);
      programarSalida(vigilada.id, REINTENTO_MS);
      await deps.auth.signOut({ scope: "local" });
    } catch {
      // El RPC ya confirmó el vencimiento aunque falle el cierre en GoTrue.
    }
    if (sesion === vigilada) programarSalida(vigilada.id);
  }

  function programar(vigilada: SesionVigilada) {
    clearTimeout(vigilada.temporizador);
    if (sesion !== vigilada || vigilada.peticion || vigilada.cerrando) return;
    const ahora = Date.now();
    if (vigilada.actividadPendiente !== null && ahora - vigilada.actividadPendiente > EDAD_MAXIMA_DE_ACTIVIDAD_MS) {
      vigilada.actividadPendiente = null;
    }
    const proximaActividad = vigilada.actividadPendiente === null ? Infinity : vigilada.proximaActividad;
    const espera = Math.min(vigilada.proximaConsulta, proximaActividad) - ahora;
    vigilada.temporizador = setTimeout(() => void consultar(vigilada), Math.max(0, espera));
  }

  async function consultar(vigilada: SesionVigilada) {
    const ahora = Date.now();
    const actividad = vigilada.actividadPendiente !== null &&
      ahora >= vigilada.proximaActividad &&
      ahora - vigilada.actividadPendiente <= EDAD_MAXIMA_DE_ACTIVIDAD_MS;
    if (actividad) {
      vigilada.actividadPendiente = null;
      vigilada.proximaActividad = ahora + INTERVALO_DE_ACTIVIDAD_MS;
    }

    const peticion = new AbortController();
    vigilada.peticion = peticion;
    const limite = setTimeout(() => peticion.abort(), REINTENTO_MS);
    let plazo: ReturnType<typeof leerPlazo> = null;
    try {
      const { data, error } = await deps.consultar(actividad, peticion.signal);
      if (!error && !peticion.signal.aborted) plazo = leerPlazo(data);
    } catch {
      // Un fallo transitorio de red se reintenta sin expulsar la cuenta.
    } finally {
      clearTimeout(limite);
      vigilada.peticion = undefined;
    }
    if (sesion !== vigilada) return;

    if (plazo?.vencida) {
      await cerrar(vigilada);
      return;
    }
    vigilada.proximaConsulta = Date.now() + (plazo?.consultarEn ?? REINTENTO_MS);
    programar(vigilada);
  }

  function alInteractuar(evento: Event) {
    if (!sesion || documento.visibilityState === "hidden" || !esInteraccionReal(evento)) return;
    sesion.actividadPendiente = Date.now();
    programar(sesion);
  }

  function alVolver() {
    if (!sesion || documento.visibilityState === "hidden") return;
    sesion.proximaConsulta = Date.now();
    programar(sesion);
  }

  for (const evento of INTERACCIONES) {
    ventana.addEventListener(evento, alInteractuar, { capture: true, passive: true });
  }
  documento.addEventListener("visibilitychange", alVolver);
  ventana.addEventListener("focus", alVolver);
  ventana.addEventListener("pageshow", alVolver);
  ventana.addEventListener("online", alVolver);

  const { data: { subscription } } = deps.auth.onAuthStateChange((evento, actual) => {
    if (!activa) return;
    const id = idDeSesion(actual);
    if (id === sesion?.id) return;
    const anterior = sesion;
    detenerSesion();
    if (!id) {
      if (evento === "SIGNED_OUT" && anterior && (anterior.cerrando || cerradaEnOtraPestana(anterior.id))) {
        programarSalida(anterior.id);
      }
      return;
    }
    clearTimeout(salida);
    sesion = {
      id,
      proximaConsulta: Date.now(),
      proximaActividad: 0,
      actividadPendiente: null,
      temporizador: undefined,
      peticion: undefined,
      cerrando: false,
    };
    // El callback de Auth conserva su bloqueo hasta retornar. El temporizador
    // difiere la llamada a Supabase y una renovación del mismo JWT conserva el reloj.
    programar(sesion);
  });

  return () => {
    activa = false;
    detenerSesion();
    clearTimeout(salida);
    subscription.unsubscribe();
    for (const evento of INTERACCIONES) ventana.removeEventListener(evento, alInteractuar, true);
    documento.removeEventListener("visibilitychange", alVolver);
    ventana.removeEventListener("focus", alVolver);
    ventana.removeEventListener("pageshow", alVolver);
    ventana.removeEventListener("online", alVolver);
  };
}
