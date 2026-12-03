import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { crearEquipoDePrueba, type EquipoDePrueba } from "@/lib/acceso/equipo-de-prueba";
import { huellaDeLlave } from "@/lib/acceso/firma";
import { crearReto } from "@/lib/acceso/reto";

/**
 * T2, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026):
 * `POST /api/acceso/vincular`. Criptografía REAL (WebCrypto de Node): el reto
 * lo crea `crearReto` y la firma la hace `equipo-de-prueba.ts` con el mismo
 * formato que `llave.ts`. Solo la base está simulada.
 *
 * El cliente admin (service_role) NO se crea en ningún 4xx: es lo que impide
 * que un cuerpo hostil toque la base antes de probar quién es.
 */

const SESION = "22222222-2222-4222-8222-222222222222";
const OTRA_SESION = "33333333-3333-4333-8333-333333333333";
const AGENTE = "11111111-1111-4111-8111-111111111111";

const UA_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UA_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const rpcSesion = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc: (...args: unknown[]) => rpcSesion(...args) })),
}));

const adminRpc = vi.fn();
const createAdminClientMock = vi.fn(() => ({ rpc: (...args: unknown[]) => adminRpc(...args) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClientMock(),
}));

function estado(extra: Record<string, unknown> = {}) {
  return {
    agent_id: AGENTE,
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

let POST: (request: Request) => Promise<Response>;
let llaveOriginal: string | undefined;
let equipo: EquipoDePrueba;

beforeAll(async () => {
  ({ POST } = await import("./route"));
});

beforeEach(async () => {
  llaveOriginal = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "llave-de-servicio-de-prueba";
  rpcSesion.mockReset();
  adminRpc.mockReset();
  createAdminClientMock.mockClear();
  rpcSesion.mockResolvedValue({ data: estado(), error: null });
  adminRpc.mockResolvedValue({ data: estado({ permitido: true, motivo: "ok" }), error: null });
  equipo = await crearEquipoDePrueba();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (llaveOriginal === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = llaveOriginal;
});

interface Opciones {
  sesion?: string;
  reto?: string;
  llavePublica?: unknown;
  firmaDe?: EquipoDePrueba;
  firmaSesion?: string;
  firma?: string;
  extra?: Record<string, unknown>;
  headers?: Record<string, string>;
  movil?: boolean;
  navegador?: string;
  sistema?: string;
}

/** Un cuerpo bueno por omisión; cada test cambia solo lo que prueba. */
async function cuerpoBueno(o: Opciones = {}) {
  const reto = o.reto ?? crearReto(o.sesion ?? SESION);
  const firma = o.firma ?? (await (o.firmaDe ?? equipo).firmar(o.firmaSesion ?? o.sesion ?? SESION, reto));
  return {
    reto,
    llavePublica: o.llavePublica ?? equipo.llavePublica,
    firma,
    navegador: o.navegador ?? "Chrome",
    sistema: o.sistema ?? "Windows",
    movil: o.movil ?? false,
    ...o.extra,
  };
}

function pedirCrudo(texto: string, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/acceso/vincular", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": UA_WINDOWS, ...headers },
      body: texto,
    }),
  );
}

async function vincular(o: Opciones = {}) {
  return pedirCrudo(JSON.stringify(await cuerpoBueno(o)), o.headers);
}

function sinAdmin() {
  expect(createAdminClientMock).not.toHaveBeenCalled();
  expect(adminRpc).not.toHaveBeenCalled();
}

describe("camino feliz", () => {
  it("vincula con el session_id y el agent_id de estado_de_acceso(), la huella del servidor y la llave de 4 campos", async () => {
    const res = await vincular();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(estado({ permitido: true, motivo: "ok" }));

    expect(adminRpc).toHaveBeenCalledTimes(1);
    const [nombre, args] = adminRpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(nombre).toBe("vincular_equipo");
    expect(args).toEqual({
      p_session_id: SESION,
      p_agent_id: AGENTE,
      p_huella: huellaDeLlave(equipo.llavePublica),
      p_llave: equipo.llavePublica,
      p_tipo: "computadora",
      p_navegador: "Chrome",
      p_sistema: "Windows",
      p_ip: null,
    });
  });

  it("responde 200 con el estado aunque permitido sea false (equipo pendiente)", async () => {
    adminRpc.mockResolvedValue({ data: estado(), error: null });
    const res = await vincular();
    expect(res.status).toBe(200);
    expect((await res.json()).permitido).toBe(false);
  });

  it("el reto vence a los 2 minutos y uno con 20 segundos de margen todavía sirve", async () => {
    const reto = crearReto(SESION, Date.now() - 100_000);
    expect((await vincular({ reto })).status).toBe(200);
  });
});

describe("el session_id jamás sale del cuerpo", () => {
  it("un session_id/sessionId metido en el cuerpo se ignora: se firma y se vincula la sesión verificada", async () => {
    const res = await vincular({ extra: { session_id: OTRA_SESION, sessionId: OTRA_SESION, agent_id: "9".repeat(8) + "-0000-4000-8000-000000000000" } });
    expect(res.status).toBe(200);
    const args = adminRpc.mock.calls[0][1] as Record<string, unknown>;
    expect(args.p_session_id).toBe(SESION);
    expect(args.p_agent_id).toBe(AGENTE);
  });

  it("una firma hecha para la sesión del cuerpo (otra) no pasa: 403 y sin cliente admin", async () => {
    const reto = crearReto(OTRA_SESION);
    const res = await vincular({ reto, firmaSesion: OTRA_SESION, extra: { session_id: OTRA_SESION } });
    expect(res.status).toBe(403);
    sinAdmin();
  });
});

describe("reto y firma inválidos = 403, sin tocar la base", () => {
  it("reto vencido", async () => {
    const reto = crearReto(SESION, Date.now() - 10 * 60 * 1000);
    const res = await vincular({ reto });
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    sinAdmin();
  });

  it("reto alterado", async () => {
    const reto = crearReto(SESION);
    const [expira, hmac] = reto.split(".");
    const alterado = `${expira}.${hmac.startsWith("A") ? "B" : "A"}${hmac.slice(1)}`;
    expect((await vincular({ reto: alterado })).status).toBe(403);
    sinAdmin();
  });

  it("reto de otra sesión", async () => {
    expect((await vincular({ reto: crearReto(OTRA_SESION) })).status).toBe(403);
    sinAdmin();
  });

  it("firma de otra llave", async () => {
    const intruso = await crearEquipoDePrueba();
    expect((await vincular({ firmaDe: intruso })).status).toBe(403);
    sinAdmin();
  });

  it("firma hecha para otra sesión", async () => {
    expect((await vincular({ firmaSesion: OTRA_SESION })).status).toBe(403);
    sinAdmin();
  });

  it("firma basura", async () => {
    expect((await vincular({ firma: "AAAA" })).status).toBe(403);
    sinAdmin();
  });

  it("una llave pública de otro equipo con la firma del primero", async () => {
    const otro = await crearEquipoDePrueba();
    expect((await vincular({ llavePublica: otro.llavePublica })).status).toBe(403);
    sinAdmin();
  });
});

describe("la llave pública", () => {
  it("un JWK con el campo privado d llega a la base SOLO con kty, crv, x e y", async () => {
    const res = await vincular({ llavePublica: equipo.llaveConPrivada });
    expect(res.status).toBe(200);
    const args = adminRpc.mock.calls[0][1] as { p_llave: Record<string, unknown>; p_huella: string };
    expect(Object.keys(args.p_llave).sort()).toEqual(["crv", "kty", "x", "y"]);
    expect(JSON.stringify(args)).not.toContain(equipo.llaveConPrivada.d);
    expect(args.p_huella).toBe(huellaDeLlave(equipo.llavePublica));
  });

  it("una llave que no es EC P-256 es un cuerpo inválido (400)", async () => {
    expect((await vincular({ llavePublica: { kty: "RSA", n: "x", e: "AQAB" } })).status).toBe(400);
    expect((await vincular({ llavePublica: "texto" })).status).toBe(400);
    sinAdmin();
  });
});

describe("cuerpo inválido = 400, sin tocar la base", () => {
  it("JSON roto, no objeto o campos faltantes", async () => {
    expect((await pedirCrudo("no es json")).status).toBe(400);
    expect((await pedirCrudo("[]")).status).toBe(400);
    expect((await pedirCrudo("null")).status).toBe(400);
    expect((await pedirCrudo("{}")).status).toBe(400);
    const bueno = await cuerpoBueno();
    for (const campo of ["reto", "llavePublica", "firma", "navegador", "sistema", "movil"] as const) {
      const sin = { ...bueno } as Record<string, unknown>;
      delete sin[campo];
      expect((await pedirCrudo(JSON.stringify(sin))).status).toBe(400);
    }
    expect((await pedirCrudo(JSON.stringify({ ...bueno, movil: "no" }))).status).toBe(400);
    expect((await pedirCrudo(JSON.stringify({ ...bueno, reto: 5 }))).status).toBe(400);
    sinAdmin();
  });

  it("un cuerpo de más de 8 KB se rechaza (por content-length y por tamaño real)", async () => {
    const grande = JSON.stringify({ ...(await cuerpoBueno()), navegador: "x".repeat(9000) });
    expect((await pedirCrudo(grande)).status).toBe(413);
    expect((await pedirCrudo(grande, { "content-length": String(grande.length) })).status).toBe(413);
    expect((await pedirCrudo("{}", { "content-length": "20000" })).status).toBe(413);
    sinAdmin();
  });
});

describe("la sesión", () => {
  it("sin sesión (42501 o PGRST301) responde 401 y no mira el reto", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "42501", message: "permission denied" } });
    expect((await vincular()).status).toBe(401);
    rpcSesion.mockResolvedValue({ data: null, error: { code: "PGRST301", message: "JWT expired" } });
    expect((await vincular()).status).toBe(401);
    sinAdmin();
  });

  it("agent_id o session_id nulos responden 401", async () => {
    rpcSesion.mockResolvedValue({ data: estado({ agent_id: null }), error: null });
    expect((await vincular()).status).toBe(401);
    rpcSesion.mockResolvedValue({ data: estado({ session_id: null }), error: null });
    expect((await vincular()).status).toBe(401);
    sinAdmin();
  });

  it("sin migración: la RPC de sesión inexistente responde 503", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    expect((await vincular()).status).toBe(503);
    sinAdmin();
  });

  it("sin migración: vincular_equipo inexistente responde 503", async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function public.vincular_equipo" } });
    expect((await vincular()).status).toBe(503);
    adminRpc.mockResolvedValue({ data: null, error: { code: "42883", message: "function does not exist" } });
    expect((await vincular()).status).toBe(503);
  });

  it("otro fallo de vincular_equipo responde 500 y se registra sin firma, reto ni llave", async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "algo se rompió" } });
    const cuerpo = await cuerpoBueno();
    const res = await pedirCrudo(JSON.stringify(cuerpo));
    expect(res.status).toBe(500);
    const registro = JSON.stringify((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls);
    expect(registro).not.toContain(cuerpo.firma);
    expect(registro).not.toContain(cuerpo.reto);
    expect(registro).not.toContain(equipo.llavePublica.x);
  });

  it("vincular_equipo con 42501 (sesión de otra cuenta) responde 403", async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Esa sesión pertenece a otra cuenta" } });
    expect((await vincular()).status).toBe(403);
  });

  it("una respuesta ilegible de vincular_equipo responde 500", async () => {
    adminRpc.mockResolvedValue({ data: { cualquier: "cosa" }, error: null });
    expect((await vincular()).status).toBe(500);
  });

  it("sin la llave de servicio responde 500 sin lanzar ni crear el cliente admin", async () => {
    const cuerpo = await cuerpoBueno();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect((await pedirCrudo(JSON.stringify(cuerpo))).status).toBe(500);
    sinAdmin();
  });
});

describe("cuentas que no se vinculan", () => {
  it("la cuenta de seguridad recibe su estado sin vincular", async () => {
    rpcSesion.mockResolvedValue({ data: estado({ rol: "seguridad", permitido: true, motivo: "ok", codigo: null }), error: null });
    const res = await vincular();
    expect(res.status).toBe(200);
    expect((await res.json()).rol).toBe("seguridad");
    sinAdmin();
  });

  it("una persona sin fila en agents recibe su estado sin vincular", async () => {
    rpcSesion.mockResolvedValue({ data: estado({ rol: null, permitido: false, motivo: "sin_equipo", codigo: null }), error: null });
    const res = await vincular();
    expect(res.status).toBe(200);
    expect((await res.json()).motivo).toBe("sin_equipo");
    sinAdmin();
  });
});

describe("sesion_cerrada (T8): la contraseña cambió después de emitirse el token", () => {
  it("responde 200 con el estado y NO vincula: ni cliente admin ni vincular_equipo", async () => {
    rpcSesion.mockResolvedValue({
      data: estado({ permitido: false, motivo: "sesion_cerrada", codigo: null, exigir: false }),
      error: null,
    });
    const res = await vincular();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cuerpo = await res.json();
    expect(cuerpo.motivo).toBe("sesion_cerrada");
    expect(cuerpo.permitido).toBe(false);
    sinAdmin();
    expect(adminRpc).not.toHaveBeenCalled();
  });
});

describe("tipo de equipo", () => {
  it("Windows de escritorio = computadora", async () => {
    await vincular({ headers: { "user-agent": UA_WINDOWS } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_tipo).toBe("computadora");
  });

  it("el cuerpo dice movil:false pero el User-Agent del servidor es de Android = movil", async () => {
    await vincular({ movil: false, headers: { "user-agent": UA_ANDROID } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_tipo).toBe("movil");
  });

  it("el cuerpo dice movil:true con un User-Agent de escritorio = movil", async () => {
    await vincular({ movil: true });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_tipo).toBe("movil");
  });

  it("Sec-CH-UA-Mobile: ?1 también cuenta", async () => {
    await vincular({ headers: { "user-agent": UA_WINDOWS, "sec-ch-ua-mobile": "?1" } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_tipo).toBe("movil");
  });

  it("sin User-Agent y con movil:false queda computadora", async () => {
    await vincular({ headers: { "user-agent": "" } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_tipo).toBe("computadora");
  });
});

describe("textos e IP", () => {
  it("navegador y sistema se recortan a 60 caracteres y pierden los caracteres de control", async () => {
    await vincular({ navegador: "  Chro\u0000me" + "x".repeat(100), sistema: "Win\ndows" });
    const args = adminRpc.mock.calls[0][1] as { p_navegador: string; p_sistema: string };
    expect(args.p_navegador.length).toBeLessThanOrEqual(60);
    expect(args.p_navegador.startsWith("Chro me")).toBe(true);
    expect(args.p_navegador).not.toMatch(/[\u0000-\u001f]/);
    expect(args.p_sistema).toBe("Win dows");
  });

  it("navegador o sistema vacíos se completan con lo que dice el User-Agent", async () => {
    await vincular({ navegador: "   ", sistema: "" });
    const args = adminRpc.mock.calls[0][1] as { p_navegador: string; p_sistema: string };
    expect(args.p_navegador).toBe("Chrome");
    expect(args.p_sistema).toBe("Windows");
  });

  it("la IP es el ÚLTIMO valor de x-forwarded-for", async () => {
    // T8 (2/12/2026): lo que el cliente escribe en la cabecera va al principio y
    // lo puede inventar; el proxy (Traefik) agrega al FINAL la IP que de verdad vio.
    await vincular({ headers: { "user-agent": UA_WINDOWS, "x-forwarded-for": "1.1.1.1, 190.1.2.3" } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_ip).toBe("190.1.2.3");
  });

  it("con un solo valor en x-forwarded-for, ese es la IP; los espacios sobran", async () => {
    await vincular({ headers: { "user-agent": UA_WINDOWS, "x-forwarded-for": "  190.1.2.3  " } });
    expect((adminRpc.mock.calls[0][1] as Record<string, unknown>).p_ip).toBe("190.1.2.3");
  });

  it("la IP se corta a 64 caracteres", async () => {
    await vincular({ headers: { "user-agent": UA_WINDOWS, "x-forwarded-for": "9".repeat(200) } });
    expect(((adminRpc.mock.calls[0][1] as { p_ip: string }).p_ip).length).toBe(64);
  });
});

describe("registros", () => {
  it("un rechazo 403 se registra sin firma, reto ni llave", async () => {
    const cuerpo = await cuerpoBueno({ firmaDe: await crearEquipoDePrueba() });
    const res = await pedirCrudo(JSON.stringify(cuerpo));
    expect(res.status).toBe(403);
    const todo = JSON.stringify([
      (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls,
      (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls,
    ]);
    expect(todo).not.toContain(cuerpo.firma);
    expect(todo).not.toContain(cuerpo.reto);
    expect(todo).not.toContain(equipo.llavePublica.x);
  });
});
