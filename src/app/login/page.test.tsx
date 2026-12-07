import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): la
 * página de login ya NO redirige a quien trae sesión. Esa decisión (¿al CRM, a
 * /equipo, a /seguridad?) la toma el proxy mirando el estado de acceso de la
 * base; si el proxy dejó pasar a alguien con sesión hasta `/login`, es porque no
 * pudo leer ese estado, y mandarlo a `/` desde acá armaba el bucle `/` →
 * `/login` → `/` (`/` manda a `/login` cuando no puede leer al agente).
 */

class Redireccion extends Error {
  constructor(public destino: string) {
    super(`redirect:${destino}`);
  }
}

const redirectMock = vi.fn((destino: string) => {
  throw new Redireccion(destino);
});
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => redirectMock(destino),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// Una sesión viva en la cookie: lo que antes disparaba `redirect("/")`.
const getSessionMock = vi.fn(async () => ({ data: { session: { user: { id: "a1" } } as unknown } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getSession: getSessionMock } })),
}));

vi.mock("@/components/auth/login-form", () => ({
  LoginForm: () => null,
}));

beforeEach(() => {
  redirectMock.mockClear();
  getSessionMock.mockClear();
});

const paginaSinMotivo = { params: Promise.resolve({}), searchParams: Promise.resolve({}) };

describe("página /login", () => {
  it("con sesión muestra el formulario: no redirige a ninguna parte", async () => {
    const { default: LoginPage } = await import("./page");

    const resultado = await LoginPage(paginaSinMotivo);

    expect(redirectMock).not.toHaveBeenCalled();
    expect(resultado).toBeTruthy();
  });

  it("sin sesión también muestra el formulario", async () => {
    getSessionMock.mockResolvedValueOnce({ data: { session: null } });
    const { default: LoginPage } = await import("./page");

    expect(await LoginPage(paginaSinMotivo)).toBeTruthy();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("no lee la sesión: esa decisión es del proxy", async () => {
    const { default: LoginPage } = await import("./page");

    await LoginPage(paginaSinMotivo);

    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("pasa al formulario el motivo del cierre por inactividad", async () => {
    const { default: LoginPage } = await import("./page");
    const resultado = await LoginPage({
      ...paginaSinMotivo,
      searchParams: Promise.resolve({ motivo: "inactividad" }),
    });

    expect(resultado.props.porInactividad).toBe(true);
  });
});
