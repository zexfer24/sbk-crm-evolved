import { describe, expect, it, vi } from "vitest";
import { leerEstadoDeAcceso } from "./leer-estado";

const ESTADO = {
  agent_id: "11111111-1111-4111-8111-111111111111",
  session_id: "22222222-2222-4222-8222-222222222222",
  rol: "agent",
  exigir: true,
  permitido: false,
  motivo: "pendiente",
  codigo: "K7F3QM",
  valido_hasta: null,
};

function clienteCon(resultado: () => Promise<{ data: unknown; error: unknown }>) {
  return { rpc: vi.fn(() => resultado()) } as unknown as Parameters<typeof leerEstadoDeAcceso>[0];
}

describe("leerEstadoDeAcceso", () => {
  it("devuelve el estado de una respuesta válida, aunque diga permitido:false", async () => {
    const supabase = clienteCon(async () => ({ data: ESTADO, error: null }));

    const lectura = await leerEstadoDeAcceso(supabase);

    expect(lectura).toEqual({ tipo: "ok", estado: ESTADO });
    expect((supabase.rpc as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe("estado_de_acceso");
  });

  it.each(["PGRST202", "42883"])("el código %s (la RPC no existe) es `sin_migracion`", async (code) => {
    const lectura = await leerEstadoDeAcceso(clienteCon(async () => ({ data: null, error: { code, message: "x" } })));

    expect(lectura).toEqual({ tipo: "sin_migracion" });
  });

  it("cualquier otro error de la base es `error`, no una orden de expulsar", async () => {
    const lectura = await leerEstadoDeAcceso(clienteCon(async () => ({ data: null, error: { code: "XX000", message: "boom" } })));

    expect(lectura).toEqual({ tipo: "error" });
  });

  it("una petición que lanza (sin red) es `error`", async () => {
    const lectura = await leerEstadoDeAcceso(
      clienteCon(async () => {
        throw new TypeError("fetch failed");
      })
    );

    expect(lectura).toEqual({ tipo: "error" });
  });

  it("una forma ilegible es `error`", async () => {
    const lectura = await leerEstadoDeAcceso(clienteCon(async () => ({ data: { permitido: "sí" }, error: null })));

    expect(lectura).toEqual({ tipo: "error" });
  });
});
