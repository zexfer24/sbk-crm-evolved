import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";

/**
 * El portón de las páginas, y lo que cuesta abrirlo.
 *
 * Preguntarle a GoTrue por el usuario en cada petición costaba ~841 ms
 * medidos, y se hacía también para las rutas /api/*, donde no se decide
 * nada: el healthcheck cada 30 s, cada mensaje entrante de WhatsApp y cada
 * vuelta del cron pagaban esa llamada para nada.
 */

const getSessionMock = vi.fn(async () => ({ data: { session: null as unknown } }));
const getUserMock = vi.fn(async () => ({ data: { user: null as unknown } }));

// `estado_de_acceso()` (T3, 2/12/2026): `rpc(...)` devuelve un builder con `abortSignal`, como postgrest-js.
type RespuestaRpc = { data: unknown; error: unknown };
const abortSignalMock = vi.fn<(senal: AbortSignal) => Promise<RespuestaRpc>>(() => Promise.resolve({ data: null, error: null }));
const rpcMock = vi.fn<(nombre: string) => { abortSignal: (senal: AbortSignal) => Promise<RespuestaRpc> }>(() => ({
  abortSignal: (senal: AbortSignal) => abortSignalMock(senal),
}));
let opcionesDelCliente: { cookies: { setAll: (c: { name: string; value: string; options?: object }[]) => void } } | null = null;

const createServerClientMock = vi.fn<(...args: unknown[]) => object>(() => ({
  auth: { getSession: getSessionMock, getUser: getUserMock },
  rpc: rpcMock,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => {
    opcionesDelCliente = args[2] as typeof opcionesDelCliente;
    return createServerClientMock(...args);
  },
}));

const logWarnMock = vi.fn();
vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), warn: (...a: unknown[]) => logWarnMock(...a), error: vi.fn() },
  errorText: (e: unknown) => String(e),
}));

const { updateSession, rutaPermitidaParaCaja, reiniciarAvisoDeAcceso } = await import("@/lib/supabase/middleware");

function pedir(path: string, opciones: { cookieSupabase?: boolean; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opciones.headers };
  if (opciones.cookieSupabase) headers.cookie = "sb-crm-auth-token=abc";
  return updateSession(new NextRequest(new URL(`https://crm.example${path}`), { headers }));
}

const conSesion = { data: { session: { user: { id: "agent-1" } } } };
// La cuenta de caja (13/10/2026) viaja con `app_metadata.role = 'caja'` en el JWT.
const conSesionCaja = {
  data: {
    session: {
      // T0 (2/12/2026): el rol sale del access_token firmado, no de `session.user` (editable en la cookie).
      access_token: tokenDePrueba({ sub: "22222222-2222-4222-8222-222222222222", app_metadata: { role: "caja" } }),
      user: { id: "caja-1", app_metadata: { role: "caja" } },
    },
  },
};
// Una caja que se quitó la marca editando el `user` de su cookie; el token sigue diciendo `caja`.
const cajaConUserEditado = {
  data: { session: { ...conSesionCaja.data.session, user: { id: "caja-1", app_metadata: {} } } },
};

/** Lo que devuelve la base en `estado_de_acceso()`; por defecto, quien puede entrar. */
function estadoDeAcceso(extra: Record<string, unknown> = {}) {
  return {
    agent_id: "11111111-1111-4111-8111-111111111111",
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

function baseResponde(estado: unknown) {
  abortSignalMock.mockImplementation(() => Promise.resolve({ data: estado, error: null }));
}

beforeEach(() => {
  createServerClientMock.mockClear();
  getSessionMock.mockClear();
  getUserMock.mockClear();
  rpcMock.mockClear();
  abortSignalMock.mockReset();
  logWarnMock.mockClear();
  reiniciarAvisoDeAcceso();
  opcionesDelCliente = null;
  getSessionMock.mockResolvedValue({ data: { session: null } });
  baseResponde(estadoDeAcceso());
});

describe("updateSession — las rutas de API no pasan por acá", () => {
  it("no mira la sesión en /api: cada ruta se autentica sola", async () => {
    const response = await pedir("/api/health");

    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(getSessionMock).not.toHaveBeenCalled();
    // Sigue de largo: nada de redirigir el webhook de Meta a /login.
    expect(response.status).toBe(200);
  });

  it("tampoco en el webhook, que no tiene sesión de usuario", async () => {
    await pedir("/api/webhooks/whatsapp");
    expect(createServerClientMock).not.toHaveBeenCalled();
  });
});

describe("updateSession — el portón de las páginas sigue cerrado", () => {
  it("sin sesión, una página manda a /login", async () => {
    const response = await pedir("/inbox");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
  });

  it("con sesión, la página se sirve", async () => {
    getSessionMock.mockResolvedValue(conSesion);

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("sin sesión, /login se muestra en vez de redirigir a sí misma", async () => {
    const response = await pedir("/login");
    expect(response.status).toBe(200);
  });

  it("con sesión, /login devuelve al CRM", async () => {
    getSessionMock.mockResolvedValue(conSesion);

    const response = await pedir("/login");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/");
  });

  /**
   * `getSession()` renueva el token cuando venció y escribe la cookie nueva;
   * `getUser()` además le preguntaba a GoTrue por el usuario en cada
   * petición, que es la llamada de 841 ms que se quitó.
   */
  it("no le pregunta a GoTrue por el usuario", async () => {
    getSessionMock.mockResolvedValue(conSesion);

    await pedir("/inbox");

    expect(getUserMock).not.toHaveBeenCalled();
  });
});

describe("updateSession — el rol caja solo ve el Inventario", () => {
  it("caja en /inbox: redirige a /inventario", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/inbox");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/inventario");
  });

  it("caja en la raíz (Recorrido): redirige a /inventario", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/inventario");
  });

  it("caja en /inventario?page=3: pasa, sin redirigir", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/inventario?page=3");

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("caja en /login con sesión: la manda a /inventario, no a /", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/login");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/inventario");
  });

  it("un asesor sigue entrando a /inbox", async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: tokenDePrueba({ sub: "a1", app_metadata: { role: "agent" } }),
          user: { id: "a1", app_metadata: { role: "agent" } },
        },
      },
    });

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });

  it("un asesor en /login sigue yendo a /", async () => {
    getSessionMock.mockResolvedValue(conSesion);

    const response = await pedir("/login");

    expect(new URL(response.headers.get("location")!).pathname).toBe("/");
  });
});

describe("updateSession — el rol sale del token, no de la cookie editable", () => {
  it("caja con user.app_metadata editado: en /api sigue siendo 403", async () => {
    getSessionMock.mockResolvedValue(cajaConUserEditado);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(403);
  });

  it("caja con user.app_metadata editado: en /inbox sigue yendo a /inventario", async () => {
    getSessionMock.mockResolvedValue(cajaConUserEditado);

    const response = await pedir("/inbox");

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/inventario");
  });

  it("un asesor que se pone app_metadata.role=caja en su cookie NO queda como caja", async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: tokenDePrueba({ sub: "a1", app_metadata: { role: "agent" } }),
          user: { id: "a1", app_metadata: { role: "caja" } },
        },
      },
    });

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });
});

describe("updateSession — /api con y sin cookie de Supabase", () => {
  it("sin cookie sb-: pasa sin leer la sesión (webhook, cron, healthcheck)", async () => {
    const response = await pedir("/api/conversations/x");

    expect(response.status).toBe(200);
    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("con cookie sb- y una cookie ajena: sin cookie de Supabase NO cuenta", async () => {
    const response = await updateSession(
      new NextRequest(new URL("https://crm.example/api/x"), { headers: { cookie: "otra=1" } })
    );

    expect(response.status).toBe(200);
    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("con cookie y sesión de caja: 403 en JSON", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Sin permiso" });
  });

  it("con cookie y sesión de asesor: pasa", async () => {
    getSessionMock.mockResolvedValue(conSesion);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(200);
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });

  it("con cookie pero sin sesión válida: pasa (cada ruta responde su propio 401)", async () => {
    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(200);
  });
});

describe("rutaPermitidaParaCaja", () => {
  const casos: [string, boolean][] = [
    ["/inventario", true],
    ["/inventario/", true],
    ["/inventario/alguna-subruta", true],
    ["/login", true],
    ["/_next/static/chunks/a.js", true],
    ["/favicon.ico", true],
    ["/manifest.webmanifest", true],
    ["/icon.png", true],
    ["/apple-icon.png", true],
    ["/", false],
    ["/inbox", false],
    ["/clientes", false],
    ["/casos", false],
    ["/ventas", false],
    ["/agent-control", false],
    // Un prefijo parecido NO es la sección.
    ["/inventarioX", false],
    ["/inventario-otro", false],
    ["/loginx", false],
    ["/api/health", false],
  ];

  it.each(casos)("%s -> %s", (ruta, esperado) => {
    expect(rutaPermitidaParaCaja(ruta)).toBe(esperado);
  });
});

// ---------------------------------------------------------------------------
// T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): el
// proxy le pregunta a la BASE si esta sesión puede entrar (`estado_de_acceso()`),
// con un límite de 1,5 s, y manda a /equipo a quien no. La tabla de decisiones
// completa está en `acceso/navegacion.test.ts`; acá se prueba lo que solo se ve
// con el proxy real: cuántas llamadas cuesta, que el límite corta de verdad,
// que las cookies refrescadas viajan en la redirección y que un fallo deja pasar.
// ---------------------------------------------------------------------------

function sesionDe(rol: string) {
  return {
    data: {
      session: {
        access_token: tokenDePrueba({ sub: "11111111-1111-4111-8111-111111111111", app_metadata: { role: rol } }),
        user: { id: "11111111-1111-4111-8111-111111111111" },
      },
    },
  };
}
const conSesionAsesor = sesionDe("agent");
const conSesionSeguridad = sesionDe("seguridad");

function destino(response: Response): string {
  const url = new URL(response.headers.get("location")!);
  return `${url.pathname}${url.search}`;
}

describe("updateSession — el costo de preguntar", () => {
  it.each(["/api/health", "/api/webhooks/whatsapp", "/api/cron/process-queue", "/api/conversations/x"])(
    "%s sin cookie: ni cliente, ni sesión, ni consulta de acceso",
    async (ruta) => {
      await pedir(ruta);

      expect(createServerClientMock).not.toHaveBeenCalled();
      expect(getSessionMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    }
  );

  it("/api con cookie de un asesor: lee la sesión pero NO paga la consulta de acceso", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(200);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("una página con sesión paga UNA consulta, a estado_de_acceso", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    await pedir("/inbox");

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("estado_de_acceso");
  });

  it("sin sesión no consulta nada", async () => {
    await pedir("/inbox");

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("un estático (manifest) no consulta nada", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    const response = await pedir("/manifest.webmanifest");

    expect(response.status).toBe(200);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([
    { purpose: "prefetch" },
    { "sec-purpose": "prefetch;prerender" },
    { "next-router-prefetch": "1" },
    { "x-middleware-prefetch": "1" },
  ])("una precarga de enlace (%j) no consulta nada y pasa", async (headers) => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "pendiente" }));

    const response = await pedir("/inbox", { headers });

    expect(response.status).toBe(200);
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("updateSession — quien no puede entrar va a /equipo", () => {
  it("permitido:false -> /equipo?volver=<ruta con query>", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "pendiente", codigo: "K7F3QM" }));

    const response = await pedir("/inbox?filtro=hoy");

    expect(response.status).toBe(307);
    expect(destino(response)).toBe("/equipo?volver=%2Finbox%3Ffiltro%3Dhoy");
  });

  it("la redirección conserva las cookies que getSession() acaba de refrescar", async () => {
    getSessionMock.mockImplementation(async () => {
      // Lo que hace @supabase/ssr al renovar el token: pide escribir las cookies nuevas.
      opcionesDelCliente!.cookies.setAll([{ name: "sb-crm-auth-token", value: "renovado", options: { path: "/" } }]);
      return conSesionAsesor;
    });
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "revocado" }));

    const response = await pedir("/inbox");

    expect(response.status).toBe(307);
    expect(response.cookies.get("sb-crm-auth-token")?.value).toBe("renovado");
  });

  it("también en las redirecciones de siempre (caja a /inventario, /login al CRM)", async () => {
    getSessionMock.mockImplementation(async () => {
      opcionesDelCliente!.cookies.setAll([{ name: "sb-crm-auth-token", value: "renovado", options: { path: "/" } }]);
      return conSesionCaja;
    });

    const response = await pedir("/inbox");

    expect(response.status).toBe(307);
    expect(response.cookies.get("sb-crm-auth-token")?.value).toBe("renovado");
  });

  it("/equipo se muestra al que no puede entrar", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "pendiente" }));

    const response = await pedir("/equipo?volver=%2Finbox");

    expect(response.status).toBe(200);
  });

  it("/equipo con permitido:true vuelve a `volver`", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    const response = await pedir("/equipo?volver=%2Finbox%3Fx%3D1");

    expect(destino(response)).toBe("/inbox?x=1");
  });

  it("/equipo con un `volver` externo va al inicio", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    const response = await pedir("/equipo?volver=https%3A%2F%2Fx.example");

    expect(destino(response)).toBe("/");
  });

  it("/equipo sin sesión va a /login", async () => {
    const response = await pedir("/equipo");

    expect(destino(response)).toBe("/login");
  });

  it("la caja también ve /equipo cuando no está aprobada", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "pendiente", rol: "caja" }));

    const response = await pedir("/equipo?volver=%2Finventario");

    expect(response.status).toBe(200);
  });

  it("/login con sesión y estado legible pero sin permiso: a /equipo, no al CRM", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    baseResponde(estadoDeAcceso({ permitido: false, motivo: "pendiente" }));

    const response = await pedir("/login");

    expect(destino(response)).toBe("/equipo?volver=%2F");
  });
});

describe("updateSession — D10: un fallo de la consulta deja pasar", () => {
  it("error de la base: la página pasa y se avisa", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    abortSignalMock.mockImplementation(() => Promise.resolve({ data: null, error: { code: "XX000", message: "boom" } }));

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
    expect(logWarnMock).toHaveBeenCalledTimes(1);
  });

  it("la RPC no existe (migración sin aplicar): pasa", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    abortSignalMock.mockImplementation(() =>
      Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })
    );

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });

  it("un error de red (la petición lanza): pasa", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    abortSignalMock.mockImplementation(() => Promise.reject(new TypeError("fetch failed")));

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });

  it("una respuesta con una forma rara: pasa", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    baseResponde({ permitido: "quizás" });

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });

  it("/login con sesión y consulta fallida: se muestra el login (no hay bucle /↔/login)", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    abortSignalMock.mockImplementation(() => Promise.resolve({ data: null, error: { code: "XX000", message: "boom" } }));

    const response = await pedir("/login");

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("el aviso no inunda: dos fallos en el mismo minuto, un solo log.warn", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);
    abortSignalMock.mockImplementation(() => Promise.resolve({ data: null, error: { code: "XX000", message: "boom" } }));

    await pedir("/inbox");
    await pedir("/clientes");
    await pedir("/ventas");

    expect(logWarnMock).toHaveBeenCalledTimes(1);
  });

  describe("el límite de 1,5 s", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("aborta DE VERDAD la petición y deja pasar la página", async () => {
      vi.useFakeTimers();
      getSessionMock.mockResolvedValue(conSesionAsesor);
      let senalRecibida: AbortSignal | null = null;
      // Una base que nunca contesta: solo el abort la suelta.
      abortSignalMock.mockImplementation((senal: AbortSignal) => {
        senalRecibida = senal;
        return new Promise<RespuestaRpc>((resolve) => {
          senal.addEventListener("abort", () => resolve({ data: null, error: { message: "AbortError" } }));
        });
      });

      const pendiente = pedir("/inbox");
      await vi.advanceTimersByTimeAsync(1499);
      expect(senalRecibida!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      const response = await pendiente;

      expect(senalRecibida!.aborted).toBe(true);
      expect(response.status).toBe(200);
    });

    it("una respuesta a tiempo no deja el temporizador vivo", async () => {
      vi.useFakeTimers();
      getSessionMock.mockResolvedValue(conSesionAsesor);

      await pedir("/inbox");

      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe("updateSession — el rol seguridad solo ve /seguridad", () => {
  it.each(["/", "/inbox", "/inventario", "/equipo"])("%s redirige a /seguridad sin consultar el estado", async (ruta) => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);

    const response = await pedir(ruta);

    expect(response.status).toBe(307);
    expect(destino(response)).toBe("/seguridad");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  // T8 (2/12/2026): en las dos páginas que se pueden mostrar se mira UNA cosa, si
  // su contraseña cambió después de emitirse el token; el equipo no se consulta.
  it("/login con la sesión vigente redirige a /seguridad (consulta el estado)", async () => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);
    baseResponde(estadoDeAcceso({ rol: "seguridad", exigir: false }));

    const response = await pedir("/login");

    expect(destino(response)).toBe("/seguridad");
    expect(rpcMock).toHaveBeenCalledWith("estado_de_acceso");
  });

  it("/seguridad con la sesión vigente pasa", async () => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);
    baseResponde(estadoDeAcceso({ rol: "seguridad", exigir: false }));

    const response = await pedir("/seguridad");

    expect(response.status).toBe(200);
  });

  it("con la sesión cerrada por un cambio de contraseña, /seguridad va a /login y /login se muestra (sin bucle)", async () => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);
    baseResponde(estadoDeAcceso({ rol: "seguridad", exigir: false, permitido: false, motivo: "sesion_cerrada" }));

    const aSeguridad = await pedir("/seguridad");
    expect(destino(aSeguridad)).toBe("/login");

    const login = await pedir("/login");
    expect(login.status).toBe(200);
  });

  it("si el estado no se puede leer, todo sigue como antes: /seguridad pasa y /login redirige", async () => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);
    abortSignalMock.mockImplementation(() => Promise.resolve({ data: null, error: { message: "caída" } }));

    expect((await pedir("/seguridad")).status).toBe(200);
    expect(destino(await pedir("/login"))).toBe("/seguridad");
  });

  it("un asesor que pide /seguridad vuelve al inicio", async () => {
    getSessionMock.mockResolvedValue(conSesionAsesor);

    const response = await pedir("/seguridad");

    expect(destino(response)).toBe("/");
  });

  it("la caja que pide /seguridad vuelve a /inventario", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/seguridad");

    expect(destino(response)).toBe("/inventario");
  });

  it("su /api es 403", async () => {
    getSessionMock.mockResolvedValue(conSesionSeguridad);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(403);
  });

  it("un rol `seguridad` puesto a mano en la cookie, con un token de asesor, no cuenta", async () => {
    getSessionMock.mockResolvedValue({
      data: { session: { ...conSesionAsesor.data.session, user: { id: "a1", app_metadata: { role: "seguridad" } } } },
    });

    const response = await pedir("/inbox");

    expect(response.status).toBe(200);
  });
});

describe("updateSession — /api/acceso/* queda abierto a todo rol", () => {
  it.each([
    ["caja", conSesionCaja],
    ["seguridad", conSesionSeguridad],
    ["asesor", conSesionAsesor],
  ] as const)("%s en /api/acceso/vincular: pasa", async (_rol, sesion) => {
    getSessionMock.mockResolvedValue(sesion);

    const response = await pedir("/api/acceso/vincular", { cookieSupabase: true });

    expect(response.status).toBe(200);
  });

  it("un prefijo parecido (/api/accesoX) sigue siendo 403 para la caja", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/api/accesoX/y", { cookieSupabase: true });

    expect(response.status).toBe(403);
  });

  it("el resto de /api sigue siendo 403 para la caja", async () => {
    getSessionMock.mockResolvedValue(conSesionCaja);

    const response = await pedir("/api/messages/send", { cookieSupabase: true });

    expect(response.status).toBe(403);
  });
});
