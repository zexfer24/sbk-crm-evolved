import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarReto } from "@/lib/acceso/reto";

/**
 * T2, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026):
 * `POST /api/acceso/reto` entrega un reto atado a la sesión que `estado_de_
 * acceso()` ya verificó. El `session_id` sale de esa RPC con el cliente de
 * SESIÓN, nunca del cuerpo ni de la cookie sin verificar.
 */

const SESION = "22222222-2222-4222-8222-222222222222";
const AGENTE = "11111111-1111-4111-8111-111111111111";

const rpcSesion = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc: (...args: unknown[]) => rpcSesion(...args) })),
}));

const createAdminClientMock = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClientMock(),
}));

function estado(extra: Record<string, unknown> = {}) {
  return {
    agent_id: AGENTE,
    session_id: SESION,
    rol: "agent",
    exigir: false,
    permitido: true,
    motivo: "pendiente",
    codigo: "K7F3QM",
    valido_hasta: null,
    ...extra,
  };
}

let POST: (request: Request) => Promise<Response>;
let llaveOriginal: string | undefined;

beforeAll(async () => {
  ({ POST } = await import("./route"));
});

beforeEach(() => {
  llaveOriginal = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "llave-de-servicio-de-prueba";
  rpcSesion.mockReset();
  createAdminClientMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (llaveOriginal === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = llaveOriginal;
});

function pedir(body?: unknown) {
  return POST(
    new Request("http://localhost/api/acceso/reto", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

describe("POST /api/acceso/reto", () => {
  it("con sesión devuelve un reto válido para ESA sesión y su sessionId, sin caché", async () => {
    rpcSesion.mockResolvedValue({ data: estado(), error: null });
    const res = await pedir();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cuerpo = (await res.json()) as { reto: string; sessionId: string };
    expect(cuerpo.sessionId).toBe(SESION);
    expect(verificarReto(cuerpo.reto, SESION)).toBe(true);
    expect(verificarReto(cuerpo.reto, "33333333-3333-4333-8333-333333333333")).toBe(false);
    expect(rpcSesion).toHaveBeenCalledWith("estado_de_acceso");
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("ignora un session_id metido en el cuerpo", async () => {
    rpcSesion.mockResolvedValue({ data: estado(), error: null });
    const res = await pedir({ sessionId: "33333333-3333-4333-8333-333333333333", session_id: "33333333-3333-4333-8333-333333333333" });
    const cuerpo = (await res.json()) as { reto: string; sessionId: string };
    expect(cuerpo.sessionId).toBe(SESION);
    expect(verificarReto(cuerpo.reto, SESION)).toBe(true);
  });

  it("sesion_cerrada (T8): responde 200 con el estado y SIN reto", async () => {
    rpcSesion.mockResolvedValue({ data: estado({ permitido: false, motivo: "sesion_cerrada", codigo: null }), error: null });
    const res = await pedir();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cuerpo = (await res.json()) as Record<string, unknown>;
    expect(cuerpo.motivo).toBe("sesion_cerrada");
    expect(cuerpo.permitido).toBe(false);
    expect(cuerpo.reto).toBeUndefined();
  });

  it("sin sesión (la RPC niega el permiso al rol anon) responde 401", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "42501", message: "permission denied for function estado_de_acceso" } });
    const res = await pedir();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("un token vencido o inválido (PGRST301) responde 401", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "PGRST301", message: "JWT expired" } });
    expect((await pedir()).status).toBe(401);
  });

  it("agent_id o session_id nulos responden 401", async () => {
    rpcSesion.mockResolvedValue({ data: estado({ agent_id: null }), error: null });
    expect((await pedir()).status).toBe(401);
    rpcSesion.mockResolvedValue({ data: estado({ session_id: null }), error: null });
    expect((await pedir()).status).toBe(401);
  });

  it("sin la migración (RPC inexistente) responde 503", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function public.estado_de_acceso" } });
    expect((await pedir()).status).toBe(503);
    rpcSesion.mockResolvedValue({ data: null, error: { code: "42883", message: "function estado_de_acceso() does not exist" } });
    expect((await pedir()).status).toBe(503);
  });

  it("otro fallo de la base responde 500 y lo registra", async () => {
    rpcSesion.mockResolvedValue({ data: null, error: { code: "57014", message: "statement timeout" } });
    const res = await pedir();
    expect(res.status).toBe(500);
    expect(console.error).toHaveBeenCalled();
  });

  it("una respuesta ilegible de la RPC responde 500", async () => {
    rpcSesion.mockResolvedValue({ data: { cualquier: "cosa" }, error: null });
    expect((await pedir()).status).toBe(500);
  });

  it("sin la llave de servicio responde 500 sin lanzar", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    rpcSesion.mockResolvedValue({ data: estado(), error: null });
    expect((await pedir()).status).toBe(500);
  });
});
