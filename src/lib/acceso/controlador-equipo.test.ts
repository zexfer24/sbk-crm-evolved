/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorDeVinculo } from "./llave";
import { crearControladorDeEquipo, INTERVALO_DE_COMPROBACION_MS, type VistaDeEquipo } from "./controlador-equipo";
import { olvidarSalidasAutomaticas } from "./anti-rebote";
import type { EstadoDeAcceso } from "./tipos";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): el
 * motor de la pantalla `/equipo`. Vincula al abrir, comprueba cada 10 s sin
 * solapar llamadas, sale sola hacia `volver` cuando la base dice que sí y, sobre
 * todo, NUNCA entra en un bucle: toda salida automática tiene un tope.
 */

const SESION = "22222222-2222-4222-8222-222222222222";

function estado(extra: Partial<EstadoDeAcceso> = {}): EstadoDeAcceso {
  return {
    agent_id: "11111111-1111-4111-8111-111111111111",
    session_id: SESION,
    rol: "agent",
    exigir: true,
    permitido: false,
    motivo: "pendiente",
    codigo: "K7F3QM",
    valido_hasta: null,
    ...extra,
  };
}

function montar(opciones: { vincula?: () => Promise<EstadoDeAcceso>; volver?: string } = {}) {
  const vistas: VistaDeEquipo[] = [];
  const rpc = vi.fn<(nombre: string) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: estado(), error: null }));
  const signOut = vi.fn<(opciones?: unknown) => Promise<{ error: unknown }>>(async () => ({ error: null }));
  const vincular = vi.fn(opciones.vincula ?? (async () => estado()));
  const ir = vi.fn();
  const controlador = crearControladorDeEquipo({
    volver: opciones.volver ?? "/inbox?x=1",
    supabase: { rpc, auth: { signOut } } as never,
    vincular,
    ir,
    alCambiar: (v) => vistas.push(v),
  });
  return {
    controlador,
    vistas,
    rpc,
    signOut,
    vincular,
    ir,
    ultima: () => vistas[vistas.length - 1],
    responde: (e: EstadoDeAcceso | null, error: unknown = null) =>
      rpc.mockImplementation(async () => ({ data: e as unknown, error })),
  };
}

async function correr(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  olvidarSalidasAutomaticas();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("al abrir", () => {
  it("vincula esta computadora y, si queda permitida, vuelve a `volver` con navegación completa", async () => {
    const m = montar({ vincula: async () => estado({ permitido: true, motivo: "ok", codigo: null }) });
    await correr();

    expect(m.vincular).toHaveBeenCalledTimes(1);
    expect(m.ir).toHaveBeenCalledTimes(1);
    expect(m.ir).toHaveBeenCalledWith("/inbox?x=1");
    m.controlador.detener();
  });

  it("empieza en `comprobando`", async () => {
    const m = montar();
    expect(m.vistas[0]).toEqual({ tipo: "comprobando" });
    await correr();
    m.controlador.detener();
  });

  it("pendiente: muestra el código y NO sale", async () => {
    const m = montar();
    await correr();

    expect(m.ultima()).toEqual({ tipo: "no_autorizada", estado: estado() });
    expect(m.ir).not.toHaveBeenCalled();
    m.controlador.detener();
  });

  it.each(["revocado", "movil", "cuenta_bloqueada", "demasiados_pendientes"] as const)("%s: muestra la pantalla, sin salir", async (motivo) => {
    const m = montar({ vincula: async () => estado({ motivo }) });
    await correr();

    expect(m.ultima()).toMatchObject({ tipo: "no_autorizada", estado: { motivo } });
    expect(m.ir).not.toHaveBeenCalled();
    m.controlador.detener();
  });
});

describe("mientras no está aprobada", () => {
  it("comprueba cada 10 s con la lectura (no vuelve a vincular) y sale cuando la base dice que sí", async () => {
    const m = montar();
    await correr();
    expect(m.rpc).not.toHaveBeenCalled();

    await correr(INTERVALO_DE_COMPROBACION_MS);
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith("estado_de_acceso");
    expect(m.vincular).toHaveBeenCalledTimes(1);
    expect(m.ir).not.toHaveBeenCalled();

    m.responde(estado({ permitido: true, motivo: "ok", codigo: null }));
    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.ir).toHaveBeenCalledTimes(1);
    expect(m.ir).toHaveBeenCalledWith("/inbox?x=1");
    // Y deja de preguntar.
    await correr(INTERVALO_DE_COMPROBACION_MS * 3);
    expect(m.rpc).toHaveBeenCalledTimes(2);
    m.controlador.detener();
  });

  it("no solapa llamadas: con una lectura en vuelo, el reloj no abre otra", async () => {
    const m = montar();
    await correr();
    let liberar: () => void = () => {};
    m.rpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberar = () => resolve({ data: estado(), error: null });
        })
    );

    await correr(INTERVALO_DE_COMPROBACION_MS * 3);
    expect(m.rpc).toHaveBeenCalledTimes(1);

    liberar();
    await correr(INTERVALO_DE_COMPROBACION_MS);
    expect(m.rpc).toHaveBeenCalledTimes(2);
    m.controlador.detener();
  });

  it("al volver a la pestaña comprueba en el acto (una sola vez aunque lleguen dos señales)", async () => {
    const m = montar();
    await correr();

    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await correr();

    expect(m.rpc).toHaveBeenCalledTimes(1);
    m.controlador.detener();
  });

  it("`comprobar()` (el botón «Volver a comprobar») vuelve a vincular", async () => {
    const m = montar();
    await correr();

    m.controlador.comprobar();
    await correr();

    expect(m.vincular).toHaveBeenCalledTimes(2);
    m.controlador.detener();
  });

  it("un error de la lectura no cambia lo que se ve: avisa y reintenta", async () => {
    const m = montar();
    await correr();
    m.responde(null, { code: "XX000", message: "boom" });

    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.ultima()).toMatchObject({ tipo: "no_autorizada", sinConexion: true });
    expect(m.ir).not.toHaveBeenCalled();

    m.responde(estado());
    await correr(INTERVALO_DE_COMPROBACION_MS);
    expect(m.ultima()).toEqual({ tipo: "no_autorizada", estado: estado() });
    m.controlador.detener();
  });
});

describe("vencido y sin_equipo: vuelve a vincular, sin machacar", () => {
  it("vencido -> vincula otra vez en la próxima vuelta", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "vencido", permitido: false, codigo: null }) });
    await correr();
    expect(m.vincular).toHaveBeenCalledTimes(1);

    m.responde(estado({ motivo: "vencido", codigo: null }));
    await correr(INTERVALO_DE_COMPROBACION_MS * 3);

    // Una vez por vuelta tras 30 s, no cada 10 s.
    expect(m.vincular.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(m.vincular.mock.calls.length).toBeLessThanOrEqual(2);
    m.controlador.detener();
  });

  it("sin_equipo con perfil -> también vuelve a vincular", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sin_equipo", codigo: null }) });
    await correr();
    m.responde(estado({ motivo: "sin_equipo", codigo: null }));

    await correr(INTERVALO_DE_COMPROBACION_MS * 4);

    expect(m.vincular.mock.calls.length).toBe(2);
    m.controlador.detener();
  });

  it("sin_equipo SIN perfil de asesor (rol null): no hay nada que vincular, no se insiste", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sin_equipo", rol: null, codigo: null }) });
    await correr();
    m.responde(estado({ motivo: "sin_equipo", rol: null, codigo: null }));

    await correr(INTERVALO_DE_COMPROBACION_MS * 6);

    expect(m.vincular).toHaveBeenCalledTimes(1);
    expect(m.ultima()).toMatchObject({ tipo: "no_autorizada", estado: { rol: null } });
    m.controlador.detener();
  });
});

describe("cuando no se puede vincular", () => {
  it("sin conexión: lo dice y reintenta vinculando (todavía no hay estado)", async () => {
    let falla = true;
    const m = montar({
      vincula: async () => {
        if (falla) throw new ErrorDeVinculo("red", 0, "sin conexión");
        return estado();
      },
    });
    await correr();
    expect(m.ultima()).toEqual({ tipo: "red" });

    falla = false;
    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.vincular).toHaveBeenCalledTimes(2);
    expect(m.ultima()).toEqual({ tipo: "no_autorizada", estado: estado() });
    m.controlador.detener();
  });

  it("un error del servidor distinto de 503: lo dice y reintenta", async () => {
    const m = montar({
      vincula: async () => {
        throw new ErrorDeVinculo("servidor", 500, "falló");
      },
    });
    await correr();

    expect(m.ultima()).toEqual({ tipo: "servidor" });
    expect(m.ir).not.toHaveBeenCalled();
    await correr(INTERVALO_DE_COMPROBACION_MS);
    expect(m.vincular).toHaveBeenCalledTimes(2);
    m.controlador.detener();
  });

  it("navegador sin soporte: lo dice y deja de insistir", async () => {
    const m = montar({
      vincula: async () => {
        throw new ErrorDeVinculo("sin_soporte", 0, "sin crypto");
      },
    });
    await correr();

    expect(m.ultima()).toEqual({ tipo: "sin_soporte" });
    await correr(INTERVALO_DE_COMPROBACION_MS * 5);
    expect(m.vincular).toHaveBeenCalledTimes(1);
    expect(m.rpc).not.toHaveBeenCalled();
    m.controlador.detener();
  });

  it("401 (sin sesión): lleva al login", async () => {
    const m = montar({
      vincula: async () => {
        throw new ErrorDeVinculo("servidor", 401, "sin sesión");
      },
    });
    await correr();

    expect(m.ir).toHaveBeenCalledWith("/login");
    m.controlador.detener();
  });
});

describe("503: el control todavía no está disponible", () => {
  const sinMigracion = async () => {
    throw new ErrorDeVinculo("servidor", 503, "sin migración");
  };

  it("deja entrar volviendo a `volver` UNA vez", async () => {
    const m = montar({ vincula: sinMigracion });
    await correr();

    expect(m.ir).toHaveBeenCalledTimes(1);
    expect(m.ir).toHaveBeenCalledWith("/inbox?x=1");
    m.controlador.detener();
  });

  it("si rebota de vuelta (otra carga de /equipo), NO sale otra vez: queda el aviso", async () => {
    const primera = montar({ vincula: sinMigracion });
    await correr();
    primera.controlador.detener();

    // Otra carga completa de la pantalla (el sessionStorage sigue).
    const segunda = montar({ vincula: sinMigracion });
    await correr();

    expect(segunda.ir).not.toHaveBeenCalled();
    expect(segunda.ultima()).toEqual({ tipo: "no_disponible" });
    segunda.controlador.detener();
  });

  it("la lectura que dice que la RPC no existe se trata igual", async () => {
    const m = montar();
    await correr();
    m.responde(null, { code: "PGRST202", message: "no existe" });

    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.ir).toHaveBeenCalledTimes(1);
    m.controlador.detener();
  });
});

describe("sin bucles", () => {
  it("si la base dice que sí pero el proxy devuelve aquí una y otra vez, a la tercera se queda quieta", async () => {
    const permitido = async () => estado({ permitido: true, motivo: "ok", codigo: null });

    const uno = montar({ vincula: permitido });
    await correr();
    uno.controlador.detener();
    const dos = montar({ vincula: permitido });
    await correr();
    dos.controlador.detener();
    const tres = montar({ vincula: permitido });
    await correr();

    expect(uno.ir).toHaveBeenCalledTimes(1);
    expect(dos.ir).toHaveBeenCalledTimes(1);
    expect(tres.ir).not.toHaveBeenCalled();
    expect(tres.ultima()).toEqual({ tipo: "aprobada_sin_salida" });
    tres.controlador.detener();
  });
});

describe("sesión de otro equipo", () => {
  it("cierra la sesión local y lleva al login", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sesion_de_otro_equipo", codigo: null }) });
    await correr();

    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.ir).toHaveBeenCalledWith("/login");
    expect(m.ultima()).toEqual({ tipo: "otro_equipo" });
    m.controlador.detener();
  });

  it("aunque cerrar la sesión falle, igual va al login", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sesion_de_otro_equipo", codigo: null }) });
    m.signOut.mockRejectedValue(new Error("x"));
    await correr();

    expect(m.ir).toHaveBeenCalledWith("/login");
    m.controlador.detener();
  });
});

describe("demasiados_pendientes (T8)", () => {
  it("se muestra y NO se pisa con el «sin_equipo» que ve la comprobación periódica", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "demasiados_pendientes", codigo: null }) });
    await correr();
    expect(m.ultima()).toMatchObject({ tipo: "no_autorizada", estado: { motivo: "demasiados_pendientes" } });

    // La sesión no tiene equipo en la base: `estado_de_acceso()` dice sin_equipo.
    m.responde(estado({ motivo: "sin_equipo", codigo: null }));
    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.ultima()).toMatchObject({ tipo: "no_autorizada", estado: { motivo: "demasiados_pendientes" } });
    m.controlador.detener();
  });
});

describe("sesión cerrada por un cambio de contraseña (T8)", () => {
  it("al vincular: cierra la sesión local, avisa y lleva al login", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sesion_cerrada", codigo: null }) });
    await correr();

    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.ir).toHaveBeenCalledWith("/login");
    expect(m.ir).not.toHaveBeenCalledWith(expect.stringContaining("/equipo"));
    expect(m.ultima()).toEqual({ tipo: "sesion_cerrada" });
    m.controlador.detener();
  });

  it("también cuando la comprobación periódica lo descubre (la exigencia apagada no lo salva)", async () => {
    const m = montar();
    await correr();
    m.rpc.mockResolvedValue({ data: estado({ motivo: "sesion_cerrada", permitido: false, exigir: false, codigo: null }), error: null });
    await correr(INTERVALO_DE_COMPROBACION_MS);

    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.ir).toHaveBeenCalledWith("/login");
    expect(m.ultima()).toEqual({ tipo: "sesion_cerrada" });
    m.controlador.detener();
  });

  it("aunque cerrar la sesión falle, igual va al login", async () => {
    const m = montar({ vincula: async () => estado({ motivo: "sesion_cerrada", codigo: null }) });
    m.signOut.mockRejectedValue(new Error("x"));
    await correr();

    expect(m.ir).toHaveBeenCalledWith("/login");
    m.controlador.detener();
  });
});

describe("limpieza", () => {
  it("detener() cancela el reloj y los oyentes", async () => {
    const m = montar();
    await correr();

    m.controlador.detener();
    expect(vi.getTimerCount()).toBe(0);

    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await correr(INTERVALO_DE_COMPROBACION_MS * 3);
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("detener() antes de que termine el primer vínculo: la respuesta tardía no cambia nada", async () => {
    let liberar: (e: EstadoDeAcceso) => void = () => {};
    const m = montar({
      vincula: () =>
        new Promise((resolve) => {
          liberar = resolve;
        }),
    });
    m.controlador.detener();

    liberar(estado({ permitido: true, motivo: "ok", codigo: null }));
    await correr();

    expect(m.ir).not.toHaveBeenCalled();
  });
});
