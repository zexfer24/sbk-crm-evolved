import { beforeEach, describe, expect, it, vi } from "vitest";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";

/**
 * T3: `/equipo` es una página de servidor mínima: valida `volver` (nunca una
 * ruta externa) y le pasa a la pantalla la cuenta que está intentando entrar,
 * leída de las claims del token firmado (solo para mostrarla; no decide nada).
 */

const getSessionMock = vi.fn(async () => ({ data: { session: null as unknown } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getSession: getSessionMock } })),
}));
vi.mock("@/components/acceso/pantalla-de-equipo", () => ({ PantallaDeEquipo: () => null }));

async function correr(volver: string | string[] | undefined) {
  const { default: Pagina } = await import("./page");
  const elemento = (await Pagina({ searchParams: Promise.resolve(volver === undefined ? {} : { volver }) })) as {
    props: { volver: string; cuenta: string | null };
  };
  return elemento.props;
}

beforeEach(() => {
  getSessionMock.mockResolvedValue({ data: { session: null } });
});

describe("página /equipo", () => {
  it("pasa `volver` cuando es una ruta interna", async () => {
    expect((await correr("/inbox?x=1")).volver).toBe("/inbox?x=1");
  });

  it.each(["https://x.example", "//x.example", "/\\x", "/%5cx", "javascript:alert(1)", "/equipo", "/login", "/seguridad"])(
    "ignora volver=%s",
    async (volver) => {
      expect((await correr(volver)).volver).toBe("/");
    }
  );

  it("sin `volver`, la raíz", async () => {
    expect((await correr(undefined)).volver).toBe("/");
  });

  it("con `volver` repetido, usa el primero", async () => {
    expect((await correr(["/clientes", "https://x.example"])).volver).toBe("/clientes");
  });

  it("la cuenta sale del correo del token, no de `session.user` (que la cookie permite editar)", async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: tokenDePrueba({ sub: "11111111-1111-4111-8111-111111111111", email: "ana@sbk.test" }),
          user: { id: "x", email: "otra@persona.test" },
        },
      },
    });

    expect((await correr("/")).cuenta).toBe("ana@sbk.test");
  });

  it("sin sesión legible, la cuenta es null", async () => {
    expect((await correr("/")).cuenta).toBeNull();
  });
});
