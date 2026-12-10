import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  crearAdmin: vi.fn(),
  rpc: vi.fn(),
  despues: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mocks.despues,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.crearAdmin }));

import { GET, POST } from "./route";

const cuentaId = "17841400000000001";
const clienteId = "101010100000001";
const secreto = "secreto-de-prueba";
const url = "https://sbk.example/api/webhooks/instagram";
const fecha = 1_797_000_000_000;

function entrante(id: string, texto: string) {
  return {
    sender: { id: clienteId },
    recipient: { id: cuentaId },
    timestamp: fecha,
    message: { mid: id, text: texto },
  };
}

function aviso(eventos: unknown[]) {
  return JSON.stringify({ object: "instagram", entry: [{ id: cuentaId, messaging: eventos }] });
}

function peticion(cuerpo: string, firma = createHmac("sha256", secreto).update(cuerpo).digest("hex")) {
  return new Request(url, {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${firma}` },
    body: cuerpo,
  });
}

describe("webhook de Instagram", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("INSTAGRAM_ACCOUNT_ID", cuentaId);
    vi.stubEnv("INSTAGRAM_APP_SECRET", secreto);
    vi.stubEnv("INSTAGRAM_VERIFY_TOKEN", "token-del-webhook");
    mocks.crearAdmin.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: "mensaje-local", error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("devuelve el reto de Meta si coincide el token", async () => {
    const respuesta = await GET(new Request(`${url}?hub.mode=subscribe&hub.verify_token=token-del-webhook&hub.challenge=41096`));
    expect(respuesta.status).toBe(200);
    expect(await respuesta.text()).toBe("41096");
    expect((await GET(new Request(`${url}?hub.mode=subscribe&hub.verify_token=otra&hub.challenge=41096`))).status).toBe(403);
  });

  it("verifica la firma sobre los bytes originales antes de persistir", async () => {
    const original = aviso([entrante("ig.mid1", "¿Tiene una línea de cascos?")]);
    const firmaOriginal = createHmac("sha256", secreto).update(original).digest("hex");
    const alterado = peticion(original.replace("cascos", "guantes"), firmaOriginal);
    expect((await POST(alterado)).status).toBe(403);
    expect(mocks.crearAdmin).not.toHaveBeenCalled();
  });

  it("registra un DM entrante en la RPC con su id y cuenta de Meta", async () => {
    const respuesta = await POST(peticion(aviso([entrante("ig.mid1", "¿Hay repuestos?")])));
    expect(respuesta.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("instagram_registrar_mensaje", {
      p_instagram_account_id: cuentaId,
      p_instagram_scoped_id: clienteId,
      p_instagram_message_id: "ig.mid1",
      p_created_at: new Date(fecha).toISOString(),
      p_content: "¿Hay repuestos?",
      p_message_type: "text",
      p_payload: null,
      p_es_salida: false,
    });
    expect(mocks.despues).toHaveBeenCalledOnce();
  });

  it("ordena primero el entrante y pasa el eco al mismo registro, como saliente", async () => {
    const eco = {
      sender: { id: cuentaId },
      recipient: { id: clienteId },
      timestamp: fecha,
      message: { mid: "ig.eco", text: "Sí, hay", is_echo: true },
    };
    const respuesta = await POST(peticion(aviso([eco, entrante("ig.entrada", "¿Hay stock?"), { read: {} }])));
    expect(respuesta.status).toBe(200);
    expect(mocks.rpc.mock.calls.map(([, mensaje]) => [mensaje.p_instagram_message_id, mensaje.p_es_salida]))
      .toEqual([["ig.entrada", false], ["ig.eco", true]]);
  });

  it("ignora avisos de otra cuenta aunque estén firmados", async () => {
    const solicitud = aviso([entrante("ig.mid", "Mensaje")]).replaceAll(cuentaId, "99999");
    expect((await POST(peticion(solicitud))).status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("un supuesto eco sin la cuenta profesional como remitente no abre un pendiente", async () => {
    const evento = entrante("ig.eco-invalido", "No es un DM nuevo");
    const eco = { ...evento, message: { ...evento.message, is_echo: true } };
    expect((await POST(peticion(aviso([eco])))).status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("muestra un adjunto como texto sin almacenar su enlace privado", async () => {
    const evento = entrante("ig.adjunto", "");
    const adjunto = {
      ...evento,
      message: {
        mid: evento.message.mid,
        attachments: [{ type: "image", payload: { url: "https://cdn.example/foto?firma=privada" } }],
      },
    };
    expect((await POST(peticion(aviso([adjunto])))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("instagram_registrar_mensaje", expect.objectContaining({
      p_content: "Imagen de Instagram",
      p_payload: { type: "image" },
    }));
  });

  it("pide reentregar el lote si una escritura falla y guarda las demás", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST000", message: "Base temporalmente caída." } });
    const solicitud = aviso([entrante("ig.1", "Primero"), entrante("ig.2", "Segundo")]);
    const respuesta = await POST(peticion(solicitud));
    expect(respuesta.status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect((await POST(peticion(solicitud))).status).toBe(200);
    expect(mocks.rpc.mock.calls.map(([, mensaje]) => mensaje.p_instagram_message_id)).toEqual(["ig.1", "ig.2", "ig.1", "ig.2"]);
  });
});
