/** @vitest-environment jsdom */
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";
import { iniciarGuardiaDeInactividad } from "./inactividad";
import { urlDeLoginPorInactividad } from "./volver";

const ID = "11111111-1111-4111-8111-111111111111";
const OTRO_ID = "22222222-2222-4222-8222-222222222222";
const limpiar: (() => void)[] = [];

function sesionDe(id: string, iat = 1) {
  return { access_token: tokenDePrueba({ session_id: id, iat }) } as Session;
}

function respuesta(restante = 60_000, vencida = false) {
  // El servidor gobierna el plazo aunque el reloj del navegador vaya desfasado.
  const tiempoDeLaBase = Date.now() + 720_000;
  return {
    data: {
      vencida,
      ahora: new Date(tiempoDeLaBase).toISOString(),
      vence_en: new Date(tiempoDeLaBase + restante).toISOString(),
    },
    error: null,
  };
}

function crearEntorno(opciones: { nativo?: boolean; inicial?: Session | null } = {}) {
  let actual = opciones.inicial === undefined ? sesionDe(ID) : opciones.inicial;
  let oyente: (evento: AuthChangeEvent, sesion: Session | null) => void = () => {};
  const emitir = (evento: AuthChangeEvent, sesion: Session | null) => {
    actual = sesion;
    oyente(evento, sesion);
  };
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: actual }, error: null })),
    onAuthStateChange: vi.fn((cb: typeof oyente) => {
      oyente = cb;
      cb("INITIAL_SESSION", actual);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
    signOut: vi.fn(async () => {
      emitir("SIGNED_OUT", null);
      return { error: null };
    }),
  };
  const reemplazar = vi.fn();
  const consultar = vi.fn<(actividad: boolean, senal: AbortSignal) =>
    Promise<{ data: unknown; error: unknown }>>(async () => respuesta());
  const detener = iniciarGuardiaDeInactividad({
    auth: auth as unknown as Parameters<typeof iniciarGuardiaDeInactividad>[0]["auth"],
    esInteraccionReal: opciones.nativo ? undefined : () => true,
    reemplazar,
    consultar,
  });
  limpiar.push(detener);
  return { auth, reemplazar, consultar, emitir, detener };
}

function evento(tipo: string) {
  document.body.dispatchEvent(new Event(tipo, { bubbles: true }));
}

const avanzar = vi.advanceTimersByTimeAsync;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});

afterEach(() => {
  limpiar.splice(0).forEach((detener) => detener());
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("vigilancia de inactividad", () => {
  it("sin sesión no pregunta ni registra actividad", async () => {
    const e = crearEntorno({ inicial: null });
    evento("keydown");
    await avanzar(60_000);
    expect(e.consultar).not.toHaveBeenCalled();
  });

  it("excluye eventos sintéticos, desplazamiento programático y consultas pasivas", async () => {
    const e = crearEntorno({ nativo: true });
    await avanzar(1);
    evento("keydown");
    evento("scroll");
    window.dispatchEvent(new Event("focus"));
    await avanzar(30_001);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, false, false]);
  });

  it("registra interacción real y conserva la última de una ráfaga", async () => {
    const e = crearEntorno();
    await avanzar(1);
    evento("pointerdown");
    await avanzar(1_000);
    evento("keydown");
    await avanzar(1_000);
    evento("wheel");
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, true]);
    await avanzar(1_001);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, true, true]);
  });

  it("una consulta en curso deja pasar la interacción al terminar", async () => {
    const e = crearEntorno();
    let resolver: (valor: ReturnType<typeof respuesta>) => void = () => {};
    e.consultar.mockImplementationOnce(() => new Promise((res) => { resolver = res; }));
    await avanzar(1);
    evento("pointerdown");
    expect(e.consultar).toHaveBeenCalledTimes(1);
    resolver(respuesta());
    await avanzar(1);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, true]);
  });

  it("una renovación del token de la misma sesión conserva el plazo", async () => {
    const e = crearEntorno();
    e.consultar.mockResolvedValueOnce(respuesta(10_000));
    await avanzar(1);
    e.emitir("TOKEN_REFRESHED", sesionDe(ID, 2));
    await avanzar(2_000);
    expect(e.consultar).toHaveBeenCalledTimes(1);
    await avanzar(8_000);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, false]);
  });

  it("al volver de suspensión ignora una interacción pendiente antigua y consulta el vencimiento", async () => {
    const e = crearEntorno();
    await avanzar(1);
    evento("keydown");
    await avanzar(1);
    evento("wheel");
    vi.setSystemTime(Date.now() + 120_000);
    e.consultar.mockResolvedValueOnce(respuesta(0, true));
    window.dispatchEvent(new Event("pageshow"));
    await avanzar(2);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, true, false]);
    expect(e.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(e.reemplazar).toHaveBeenCalledExactlyOnceWith(urlDeLoginPorInactividad);
  });

  it("al llegar al plazo vuelve a preguntar por si otra pestaña amplió la misma sesión", async () => {
    const e = crearEntorno();
    e.consultar.mockResolvedValueOnce(respuesta(2_000)).mockResolvedValueOnce(respuesta(60_000));
    await avanzar(2_100);
    expect(e.consultar.mock.calls.map(([actividad]) => actividad)).toEqual([false, false]);
    expect(e.auth.signOut).not.toHaveBeenCalled();
  });

  it("avisa el motivo en otra pestaña cuando Auth comunica el cierre local", async () => {
    const e = crearEntorno();
    const otraPestana = crearEntorno();
    e.consultar.mockResolvedValueOnce(respuesta(0, true));
    await avanzar(2);
    otraPestana.emitir("SIGNED_OUT", null);
    await avanzar(1);
    expect(otraPestana.reemplazar).toHaveBeenCalledExactlyOnceWith(urlDeLoginPorInactividad);
    expect(otraPestana.auth.signOut).not.toHaveBeenCalled();
  });

  it("ignora la respuesta tardía de una sesión sustituida", async () => {
    const e = crearEntorno();
    let resolver: (valor: ReturnType<typeof respuesta>) => void = () => {};
    e.consultar.mockImplementationOnce(() => new Promise((res) => { resolver = res; }));
    await avanzar(1);
    e.emitir("SIGNED_IN", sesionDe(OTRO_ID));
    resolver(respuesta(0, true));
    await avanzar(2);
    expect(e.consultar.mock.calls[0][1].aborted).toBe(true);
    expect(e.consultar).toHaveBeenCalledTimes(2);
    expect(e.auth.signOut).not.toHaveBeenCalled();
    expect(e.reemplazar).not.toHaveBeenCalled();
  });

  it("reintenta un fallo de red y solo sale al recibir un vencimiento válido", async () => {
    const e = crearEntorno();
    e.consultar.mockRejectedValueOnce(new Error("Sin red")).mockResolvedValueOnce(respuesta(0, true));
    await avanzar(1);
    expect(e.reemplazar).not.toHaveBeenCalled();
    await avanzar(5_001);
    expect(e.consultar).toHaveBeenCalledTimes(2);
    expect(e.reemplazar).toHaveBeenCalledExactlyOnceWith(urlDeLoginPorInactividad);
  });
});
