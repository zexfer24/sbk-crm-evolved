/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";
import { ErrorDeVinculo } from "./llave";
import { iniciarGuardia, INTERVALO_DE_ESTADO_MS, INTERVALO_DE_VINCULO_MS } from "./guardia";
import type { EstadoDeAcceso } from "./tipos";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): la
 * guardia que corre en cada página con sesión. Lo que más importa: quien pierde
 * el acceso sale en 60 s o menos, y NADIE sale por un fallo que no es una
 * respuesta válida de la base (red, 503, navegador sin soporte).
 *
 * Timers falsos de vitest, sin `waitFor` (que con timers falsos se cuelga):
 * `advanceTimersByTimeAsync` cede la cola de microtareas entre cada paso.
 */

const ASESOR = "11111111-1111-4111-8111-111111111111";

function estado(extra: Partial<EstadoDeAcceso> = {}): EstadoDeAcceso {
  return {
    agent_id: ASESOR,
    session_id: "22222222-2222-4222-8222-222222222222",
    rol: "agent",
    exigir: true,
    permitido: true,
    motivo: "ok",
    codigo: null,
    valido_hasta: null,
    ...extra,
  };
}

function sesionDe(rol: string | null) {
  return {
    access_token: tokenDePrueba({ sub: ASESOR, ...(rol ? { app_metadata: { role: rol } } : {}) }),
    user: { id: ASESOR },
  };
}

type OyenteAuth = (evento: string, sesion: unknown) => void;

function crearEntorno(opciones: { sesion?: unknown; ruta?: string } = {}) {
  const sesion = opciones.sesion === undefined ? sesionDe("agent") : opciones.sesion;
  let oyente: OyenteAuth | null = null;
  const desuscribir = vi.fn();
  const rpc = vi.fn<(nombre: string) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: estado(), error: null }));
  const signOut = vi.fn<(opciones?: unknown) => Promise<{ error: unknown }>>(async () => ({ error: null }));
  const supabase = {
    rpc,
    auth: {
      getSession: vi.fn(async () => ({ data: { session: sesion } })),
      onAuthStateChange: vi.fn((cb: OyenteAuth) => {
        oyente = cb;
        return { data: { subscription: { unsubscribe: desuscribir } } };
      }),
      signOut,
    },
  };
  const vincular = vi.fn(async () => estado());
  const reemplazar = vi.fn();
  const rutaActual = vi.fn(() => opciones.ruta ?? "/inbox?filtro=hoy");

  const detener = iniciarGuardia({
    supabase: supabase as never,
    vincular,
    reemplazar,
    rutaActual,
  });

  return {
    supabase,
    rpc,
    signOut,
    vincular,
    reemplazar,
    detener,
    desuscribir,
    emitir: (evento: string, s: unknown) => oyente?.(evento, s),
    responde: (e: EstadoDeAcceso | null, error: unknown = null) =>
      rpc.mockImplementation(async () => ({ data: e as unknown, error })),
  };
}

/** Deja correr el arranque (getSession + el setTimeout(0) del callback de auth + el primer vínculo). */
async function arrancar() {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("el intervalo deja margen para salir en un minuto como máximo (literal, no el símbolo)", () => {
  expect(INTERVALO_DE_ESTADO_MS).toBe(45_000);
});

describe("guardia — arranque", () => {
  it("con sesión: vincula al montar, sin consultar todavía el estado", async () => {
    const e = crearEntorno();
    await arrancar();

    expect(e.vincular).toHaveBeenCalledTimes(1);
    expect(e.rpc).not.toHaveBeenCalled();
    expect(e.reemplazar).not.toHaveBeenCalled();
    e.detener();
  });

  it("sin sesión: no hace nada", async () => {
    const e = crearEntorno({ sesion: null });
    await arrancar();
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 3);

    expect(e.vincular).not.toHaveBeenCalled();
    expect(e.rpc).not.toHaveBeenCalled();
    e.detener();
  });

  it("la cuenta de seguridad no vincula ni consulta", async () => {
    const e = crearEntorno({ sesion: sesionDe("seguridad") });
    await arrancar();
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 3);

    expect(e.vincular).not.toHaveBeenCalled();
    expect(e.rpc).not.toHaveBeenCalled();
    e.detener();
  });

  it("un `seguridad` puesto a mano en `user.app_metadata` (cookie) no cuenta: el rol sale del token", async () => {
    const sesion = { ...sesionDe("agent"), user: { id: ASESOR, app_metadata: { role: "seguridad" } } };
    const e = crearEntorno({ sesion });
    await arrancar();

    expect(e.vincular).toHaveBeenCalledTimes(1);
    e.detener();
  });
});

describe("guardia — el ciclo", () => {
  it("consulta el estado cada 60 s", async () => {
    const e = crearEntorno();
    await arrancar();

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);
    expect(e.rpc).toHaveBeenCalledTimes(1);
    expect(e.rpc).toHaveBeenCalledWith("estado_de_acceso");
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);
    expect(e.rpc).toHaveBeenCalledTimes(2);
    e.detener();
  });

  it("vincula de nuevo cada hora", async () => {
    const e = crearEntorno();
    await arrancar();
    expect(e.vincular).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_VINCULO_MS);
    expect(e.vincular).toHaveBeenCalledTimes(2);
    e.detener();
  });

  it("quien pierde el acceso sale en 60 s o menos, a /equipo con su ruta", async () => {
    const e = crearEntorno({ ruta: "/inbox?filtro=hoy" });
    await arrancar();
    e.responde(estado({ permitido: false, motivo: "revocado", codigo: "K7F3QM" }));

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);

    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    expect(e.reemplazar).toHaveBeenCalledWith("/equipo?volver=%2Finbox%3Ffiltro%3Dhoy");
    e.detener();
  });

  it("sale UNA sola vez aunque la base siga diciendo que no", async () => {
    const e = crearEntorno();
    await arrancar();
    e.responde(estado({ permitido: false, motivo: "revocado" }));

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 4);

    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("si al vincular ya no puede entrar, sale en el acto", async () => {
    const e = crearEntorno();
    e.vincular.mockResolvedValue(estado({ permitido: false, motivo: "pendiente", codigo: "K7F3QM" }));
    await arrancar();

    expect(e.reemplazar).toHaveBeenCalledWith("/equipo?volver=%2Finbox%3Ffiltro%3Dhoy");
    e.detener();
  });

  it("la sesión de otro equipo cierra la sesión local y sale", async () => {
    const e = crearEntorno();
    await arrancar();
    e.responde(estado({ permitido: false, motivo: "sesion_de_otro_equipo" }));

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);

    expect(e.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("T8: una sesión cerrada por un cambio de contraseña cierra la sesión local y va a /login, no a /equipo", async () => {
    const e = crearEntorno();
    await arrancar();
    // También con la exigencia apagada: `permitido` ya viene en false.
    e.responde(estado({ permitido: false, motivo: "sesion_cerrada", exigir: false }));

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);

    expect(e.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    expect(e.reemplazar).toHaveBeenCalledWith("/login");
    e.detener();
  });

  it("una cuenta bloqueada sale sin cerrar la sesión", async () => {
    const e = crearEntorno();
    await arrancar();
    e.responde(estado({ permitido: false, motivo: "cuenta_bloqueada" }));

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);

    expect(e.signOut).not.toHaveBeenCalled();
    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    e.detener();
  });
});

describe("guardia — solo una respuesta VÁLIDA expulsa", () => {
  it.each([
    ["un error de la base", { code: "XX000", message: "boom" }],
    ["la RPC inexistente (503 / sin migración)", { code: "PGRST202", message: "no existe" }],
    ["un token vencido", { code: "PGRST301", message: "JWT expired" }],
  ])("%s no expulsa", async (_nombre, error) => {
    const e = crearEntorno();
    await arrancar();
    e.responde(null, error);

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 3);

    expect(e.rpc).toHaveBeenCalledTimes(3);
    expect(e.reemplazar).not.toHaveBeenCalled();
    e.detener();
  });

  it("una petición que lanza (sin red) no expulsa", async () => {
    const e = crearEntorno();
    await arrancar();
    e.rpc.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 2);

    expect(e.reemplazar).not.toHaveBeenCalled();
    e.detener();
  });

  it.each([
    ["red", new ErrorDeVinculo("red", 0, "sin conexión")],
    ["503", new ErrorDeVinculo("servidor", 503, "sin migración")],
    ["sin soporte", new ErrorDeVinculo("sin_soporte", 0, "navegador viejo")],
    ["un error cualquiera", new Error("raro")],
  ])("si vincular falla por %s, no expulsa", async (_nombre, fallo) => {
    const e = crearEntorno();
    e.vincular.mockRejectedValue(fallo);
    await arrancar();
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_VINCULO_MS);

    expect(e.reemplazar).not.toHaveBeenCalled();
    expect(e.vincular).toHaveBeenCalledTimes(2);
    e.detener();
  });

  it("con la exigencia apagada es silenciosa: ni navega, ni escribe en la consola", async () => {
    const consola = vi.spyOn(console, "error").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const e = crearEntorno();
    e.responde(estado({ exigir: false, permitido: true, motivo: "pendiente", codigo: "K7F3QM" }));
    await arrancar();
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 3);

    expect(e.reemplazar).not.toHaveBeenCalled();
    expect(consola).not.toHaveBeenCalled();
    expect(aviso).not.toHaveBeenCalled();
    e.detener();
    consola.mockRestore();
    aviso.mockRestore();
  });
});

describe("guardia — al volver a la pestaña", () => {
  it("visibilitychange a visible consulta el estado", async () => {
    const e = crearEntorno();
    await arrancar();
    e.responde(estado({ permitido: false, motivo: "revocado" }));

    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(e.rpc).toHaveBeenCalledTimes(1);
    expect(e.reemplazar).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("visibilitychange a oculta no consulta", async () => {
    const e = crearEntorno();
    await arrancar();

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(e.rpc).not.toHaveBeenCalled();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    e.detener();
  });

  it("visibilitychange y focus a la vez (lo normal al volver) hacen UNA sola consulta", async () => {
    const e = crearEntorno();
    await arrancar();

    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);

    expect(e.rpc).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("no solapa: con una consulta en vuelo, otra señal no abre una segunda", async () => {
    const e = crearEntorno();
    await arrancar();
    let liberar: () => void = () => {};
    e.rpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberar = () => resolve({ data: estado(), error: null });
        })
    );

    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);
    expect(e.rpc).toHaveBeenCalledTimes(1);

    liberar();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);
    expect(e.rpc).toHaveBeenCalledTimes(2);
    e.detener();
  });
});

describe("guardia — la sesión cambia en la misma pestaña", () => {
  it("al iniciar sesión (SIGNED_IN) empieza", async () => {
    const e = crearEntorno({ sesion: null });
    await arrancar();
    expect(e.vincular).not.toHaveBeenCalled();

    e.emitir("SIGNED_IN", sesionDe("agent"));
    await vi.advanceTimersByTimeAsync(0);

    expect(e.vincular).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("un SIGNED_IN repetido (cambio de pestaña, refresco de token) no duplica nada", async () => {
    const e = crearEntorno();
    await arrancar();

    e.emitir("SIGNED_IN", sesionDe("agent"));
    e.emitir("TOKEN_REFRESHED", sesionDe("agent"));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS);

    expect(e.vincular).toHaveBeenCalledTimes(1);
    expect(e.rpc).toHaveBeenCalledTimes(1);
    e.detener();
  });

  it("al cerrar sesión (SIGNED_OUT) deja de consultar", async () => {
    const e = crearEntorno();
    await arrancar();

    e.emitir("SIGNED_OUT", null);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_ESTADO_MS * 3);

    expect(e.rpc).not.toHaveBeenCalled();
    e.detener();
  });
});

describe("guardia — limpieza", () => {
  it("detener() cancela los temporizadores, los oyentes y la suscripción", async () => {
    const e = crearEntorno();
    await arrancar();

    e.detener();
    expect(e.desuscribir).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(INTERVALO_DE_VINCULO_MS);
    expect(e.rpc).not.toHaveBeenCalled();
    expect(e.vincular).toHaveBeenCalledTimes(1);
  });

  it("detener() mientras arranca (StrictMode monta, desmonta y vuelve a montar) no deja nada vivo", async () => {
    const primero = crearEntorno();
    primero.detener();
    const segundo = crearEntorno();
    await arrancar();

    expect(primero.vincular).not.toHaveBeenCalled();
    expect(segundo.vincular).toHaveBeenCalledTimes(1);
    segundo.detener();
    expect(vi.getTimerCount()).toBe(0);
  });
});
