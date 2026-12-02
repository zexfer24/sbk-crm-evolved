import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchCurrentAgent } from "@/lib/data";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";

/**
 * T0, plan "Acceso por equipo autorizado" (2/12/2026): la identidad sale de
 * las claims del `access_token`, no del objeto `user` de la cookie, que el
 * usuario puede editar. El fake aplica DE VERDAD el `.eq("id", valor)`: sin
 * eso, un test no distinguiría consultar por el id editado del consultado
 * por el `sub` del token.
 */

const ASESOR = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const SEGURIDAD = "33333333-3333-4333-8333-333333333333";

const FILAS = [
  { id: ASESOR, display_name: "María", full_name: "María Pérez", avatar_url: null, role: "agent", is_active: true },
  { id: ADMIN, display_name: "Jefa", full_name: "La Jefa", avatar_url: null, role: "admin", is_active: true },
  { id: SEGURIDAD, display_name: "Dueña", full_name: null, avatar_url: null, role: "seguridad", is_active: false },
];

function fakeSupabase(session: unknown) {
  const consultas: Array<[string, unknown]> = [];
  const client = {
    auth: { getSession: async () => ({ data: { session } }) },
    from() {
      return {
        select() {
          return {
            eq(columna: string, valor: unknown) {
              consultas.push([columna, valor]);
              return {
                maybeSingle: async () => ({
                  data: (FILAS as Array<Record<string, unknown>>).find((f) => f[columna] === valor) ?? null,
                  error: null,
                }),
              };
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, consultas };
}

describe("fetchCurrentAgent — la identidad sale del token, no de la cookie editable", () => {
  it("con el user.id de la cookie editado al de un admin, devuelve al dueño del token", async () => {
    const { client, consultas } = fakeSupabase({
      access_token: tokenDePrueba({ sub: ASESOR }),
      user: { id: ADMIN },
    });

    const agente = await fetchCurrentAgent(client);

    expect(agente?.id).toBe(ASESOR);
    expect(agente?.role).toBe("agent");
    expect(consultas).toEqual([["id", ASESOR]]);
  });

  // D13 (2/12/2026): `fetchCurrentAgent` es la puerta de TODAS las rutas del CRM
  // que usan service role. Con un token válido de la cuenta de seguridad devuelve
  // null: ninguna ruta actual o futura la acepta como asesor.
  it("con el token de una cuenta seguridad devuelve null, aunque la fila exista", async () => {
    const { client, consultas } = fakeSupabase({
      access_token: tokenDePrueba({ sub: SEGURIDAD }),
      user: { id: SEGURIDAD },
    });

    expect(await fetchCurrentAgent(client)).toBeNull();
    expect(consultas).toEqual([["id", SEGURIDAD]]);
  });

  it("sin sesión devuelve null y no consulta", async () => {
    const { client, consultas } = fakeSupabase(null);
    expect(await fetchCurrentAgent(client)).toBeNull();
    expect(consultas).toHaveLength(0);
  });

  it("con un token ilegible devuelve null y no consulta, aunque user.id exista", async () => {
    const { client, consultas } = fakeSupabase({ access_token: "basura", user: { id: ADMIN } });
    expect(await fetchCurrentAgent(client)).toBeNull();
    expect(consultas).toHaveLength(0);
  });

  it("con una sesión sin access_token devuelve null y no consulta", async () => {
    const { client, consultas } = fakeSupabase({ user: { id: ADMIN } });
    expect(await fetchCurrentAgent(client)).toBeNull();
    expect(consultas).toHaveLength(0);
  });
});
