import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan "El CRM solo abre en las computadoras del negocio" (2/12/2026), T4. La
// puerta de servidor de `/seguridad`: sesión y rol. El candado de verdad está en
// la base (`es_seguridad()` en cada RPC); esta página evita pintar un panel que
// la base va a rechazar, y NUNCA pide `acceso_panel()` (eso lo hace el cliente,
// y solo con `aal2`).

class Redireccion extends Error {
  constructor(public destino: string) {
    super(`redirect:${destino}`);
  }
}
const redirectMock = vi.fn((destino: string) => {
  throw new Redireccion(destino);
});
vi.mock("next/navigation", () => ({ redirect: (d: string) => redirectMock(d) }));

const rpc = vi.fn();
const getAal = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc, auth: { mfa: { getAuthenticatorAssuranceLevel: getAal } } })),
}));

vi.mock("@/components/seguridad/seguridad-vista", () => ({ SeguridadVista: () => null }));

function estado(extra: Record<string, unknown> = {}) {
  return {
    agent_id: "s1",
    session_id: "11111111-1111-4111-8111-111111111111",
    rol: "seguridad",
    exigir: false,
    permitido: true,
    motivo: "ok",
    codigo: null,
    valido_hasta: null,
    ...extra,
  };
}

async function correr() {
  const { default: Pagina } = await import("./page");
  return Pagina();
}

beforeEach(() => {
  vi.clearAllMocks();
  getAal.mockResolvedValue({ data: { currentLevel: "aal2" }, error: null });
});

describe("/seguridad (servidor)", () => {
  it("sin sesión va al login", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "no" } });
    await expect(correr()).rejects.toMatchObject({ destino: "/login" });
  });

  it("T8: con la sesión cerrada por un cambio de contraseña va al login y no ve el panel", async () => {
    rpc.mockResolvedValue({ data: estado({ permitido: false, motivo: "sesion_cerrada" }), error: null });
    await expect(correr()).rejects.toMatchObject({ destino: "/login" });
    expect(getAal).not.toHaveBeenCalled();
  });

  it("un rol que no es seguridad va a la raíz y nunca ve el panel", async () => {
    for (const rol of ["agent", "supervisor", "admin", "caja"]) {
      rpc.mockResolvedValue({ data: estado({ rol }), error: null });
      await expect(correr()).rejects.toMatchObject({ destino: "/" });
    }
    expect(rpc).not.toHaveBeenCalledWith("acceso_panel");
  });

  it("explica que venció por inactividad antes de pedir otro código TOTP", async () => {
    rpc.mockResolvedValue({ data: estado({ permitido: false, motivo: "sesion_inactiva" }), error: null });
    await expect(correr()).rejects.toMatchObject({ destino: "/login?motivo=inactividad" });
    expect(getAal).not.toHaveBeenCalled();
  });

  it("seguridad con aal2 abre el panel con ese nivel, sin pedir acceso_panel", async () => {
    rpc.mockResolvedValue({ data: estado(), error: null });
    const elemento = (await correr()) as { props: { nivelInicial: string } };
    expect(elemento.props.nivelInicial).toBe("aal2");
    expect(rpc).not.toHaveBeenCalledWith("acceso_panel");
  });

  it("seguridad con aal1 abre en el pedido de código", async () => {
    rpc.mockResolvedValue({ data: estado(), error: null });
    getAal.mockResolvedValue({ data: { currentLevel: "aal1" }, error: null });
    const elemento = (await correr()) as { props: { nivelInicial: string } };
    expect(elemento.props.nivelInicial).toBe("aal1");
  });

  it("si no se puede saber el nivel, pide el código (falla cerrado)", async () => {
    rpc.mockResolvedValue({ data: estado(), error: null });
    getAal.mockResolvedValue({ data: null, error: { message: "x" } });
    const elemento = (await correr()) as { props: { nivelInicial: string } };
    expect(elemento.props.nivelInicial).toBe("aal1");
  });

  it("un fallo de la base no se disfraza de otra cosa: lanza para que lo atrape error.tsx", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "caída" } });
    await expect(correr()).rejects.toThrow();
  });
});
