import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  leerConversacion: vi.fn(),
  agenteActual: vi.fn(),
  enviarWhatsapp: vi.fn(),
  crearAdmin: vi.fn(),
  rpc: vi.fn(),
  escribirNota: vi.fn(),
}));

vi.mock("@/lib/data", () => ({ fetchCurrentAgent: mocks.agenteActual }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.crearAdmin }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (tabla: string) => tabla === "conversations"
      ? { select: () => ({ eq: () => ({ maybeSingle: mocks.leerConversacion }) }) }
      : { insert: mocks.escribirNota },
  }),
}));
vi.mock("@/lib/whatsapp/meta-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp/meta-client")>()),
  sendWhatsappText: mocks.enviarWhatsapp,
}));

import { POST } from "./route";

const cuentaId = "17841400000000001";
const clienteId = "101010100000001";
const fetchMeta = vi.fn<typeof fetch>();

function peticion(datos: Record<string, unknown> = {}) {
  return new Request("https://crm.example/api/messages/send", {
    method: "POST",
    body: JSON.stringify({ conversationId: "conversacion-1", kind: "text", content: "Tenemos repuestos.", ...datos }),
  });
}

function conversacion(datos: Record<string, unknown> = {}) {
  return {
    data: {
      id: "conversacion-1",
      status: "open",
      last_customer_message_at: new Date(Date.now() - 3_600_000).toISOString(),
      instagram_channel_id: "canal-de-la-cuenta",
      contact: { instagram_scoped_id: clienteId, phone_number: null },
      instagram: { instagram_account_id: cuentaId, status: "connected" },
      channel: null,
      ...datos,
    },
    error: null,
  };
}

describe("respuesta desde un hilo de Instagram", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("INSTAGRAM_ACCOUNT_ID", cuentaId);
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "token-de-prueba");
    vi.stubEnv("INSTAGRAM_GRAPH_VERSION", "v27.0");
    vi.stubGlobal("fetch", fetchMeta);
    mocks.leerConversacion.mockResolvedValue(conversacion());
    mocks.agenteActual.mockResolvedValue({ id: "asesor-1" });
    mocks.crearAdmin.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: "mensaje-local", error: null });
    fetchMeta.mockImplementation(async () => Response.json({ message_id: "ig.mid" }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("envía texto con la cuenta configurada y reconcilia la confirmación con el posible eco", async () => {
    const respuesta = await POST(peticion());
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ ok: true, id: "mensaje-local" });
    expect(fetchMeta).toHaveBeenCalledExactlyOnceWith(
      `https://graph.instagram.com/v27.0/${cuentaId}/messages`,
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer token-de-prueba", "Content-Type": "application/json" },
        body: JSON.stringify({ recipient: { id: clienteId }, message: { text: "Tenemos repuestos." } }),
      }),
    );
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "instagram_registrar_mensaje",
      expect.objectContaining({
        p_instagram_message_id: "ig.mid",
        p_es_salida: true,
        p_agente_id: "asesor-1",
        p_conversation_id: "conversacion-1",
      }),
    );
    expect(mocks.enviarWhatsapp).not.toHaveBeenCalled();
  });

  it("guarda una nota interna en el CRM sin llamar a Instagram", async () => {
    mocks.escribirNota.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: "nota-1" }, error: null }) }) });
    const respuesta = await POST(peticion({ isInternalNote: true }));
    expect(respuesta.status).toBe(200);
    expect(mocks.escribirNota).toHaveBeenCalledWith(expect.objectContaining({ is_internal_note: true }));
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it("protege la conversación cerrada, la ventana vencida y la cuenta no configurada", async () => {
    mocks.leerConversacion.mockResolvedValueOnce(conversacion({ status: "closed" }));
    expect((await POST(peticion())).status).toBe(422);
    mocks.leerConversacion.mockResolvedValueOnce(conversacion({ last_customer_message_at: new Date(Date.now() - 90_000_000).toISOString() }));
    expect((await POST(peticion())).status).toBe(422);
    vi.stubEnv("INSTAGRAM_ACCOUNT_ID", "99999");
    expect((await POST(peticion())).status).toBe(503);
    expect(fetchMeta).not.toHaveBeenCalled();
    expect(mocks.crearAdmin).not.toHaveBeenCalled();
  });

  it("rechaza archivos, plantillas, citas y texto en blanco antes de llamar a Meta", async () => {
    expect((await POST(peticion({ kind: "media", mediaUrl: "https://ejemplo.test/archivo" }))).status).toBe(422);
    expect((await POST(peticion({ kind: "template", templateName: "plantilla" }))).status).toBe(422);
    expect((await POST(peticion({ kind: "otro" }))).status).toBe(400);
    expect((await POST(peticion({ replyToMessageId: "msg-1" }))).status).toBe(422);
    expect((await POST(peticion({ content: " " }))).status).toBe(422);
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it("no reenvía si Meta no puede confirmar el resultado", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ error: { code: 1 } }, { status: 503 }));
    const respuesta = await POST(peticion());
    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toMatchObject({ reintentable: false });
    expect(fetchMeta).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("trata una respuesta 200 sin id como intento sin confirmación", async () => {
    fetchMeta.mockResolvedValueOnce(Response.json({ recipient_id: clienteId }));
    const respuesta = await POST(peticion());
    expect(await respuesta.json()).toMatchObject({ reintentable: false });
    expect(fetchMeta).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reintenta solo la escritura idempotente tras un fallo transitorio", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST000" } });
    const respuesta = await POST(peticion());
    expect(respuesta.status).toBe(200);
    expect(fetchMeta).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[0]).toEqual(mocks.rpc.mock.calls[1]);
  });
});
