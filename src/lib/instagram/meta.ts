import "server-only";

const VERSION_PREDETERMINADA = "v27.0";
const TIEMPO_ESPERA_ENVIO = 12_000;
const TIEMPO_ESPERA_PERFIL = 3_000;

interface CredencialesInstagram {
  cuentaId: string;
  token: string;
  version: string;
}

export function esIdInstagram(valor: unknown): valor is string {
  return typeof valor === "string" && /^\d{1,32}$/.test(valor);
}

export function credencialesInstagram(): CredencialesInstagram | null {
  const cuentaId = process.env.INSTAGRAM_ACCOUNT_ID?.trim();
  const token = process.env.INSTAGRAM_ACCESS_TOKEN?.trim();
  const version = process.env.INSTAGRAM_GRAPH_VERSION?.trim() || VERSION_PREDETERMINADA;
  if (!esIdInstagram(cuentaId) || !token || !/^v\d+\.\d+$/.test(version)) return null;
  return { cuentaId, token, version };
}

export class ErrorEnvioInstagram extends Error {
  constructor(
    readonly estado: number | null,
    readonly codigo: number | null = null,
  ) {
    super(estado === null ? "Instagram no confirmó el envío." : `Instagram devolvió HTTP ${estado}.`);
  }

  get rechazoConfirmado() {
    // Un corte o una respuesta 5xx no prueba que Meta haya dejado de enviar.
    return this.estado !== null && this.estado >= 400 && this.estado < 500 && this.estado !== 408;
  }
}

export async function enviarTextoInstagram(
  credenciales: CredencialesInstagram,
  destinatarioId: string,
  texto: string,
): Promise<string> {
  // Instagram no ofrece una clave idempotente para este POST. Cuando no hay
  // confirmación, solo el eco puede aclarar el resultado sin duplicarlo.
  const respuesta = await fetch(
    `https://graph.instagram.com/${credenciales.version}/${credenciales.cuentaId}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${credenciales.token}`, "Content-Type": "application/json" },
      redirect: "error",
      body: JSON.stringify({ recipient: { id: destinatarioId }, message: { text: texto } }),
      signal: AbortSignal.timeout(TIEMPO_ESPERA_ENVIO),
    },
  );
  const cuerpo = await respuesta.json().catch(() => null);
  if (!respuesta.ok) {
    const codigo = typeof cuerpo?.error?.code === "number" ? cuerpo.error.code : null;
    throw new ErrorEnvioInstagram(respuesta.status, codigo);
  }
  if (typeof cuerpo?.message_id !== "string" || !cuerpo.message_id.trim()) {
    throw new ErrorEnvioInstagram(null);
  }
  return cuerpo.message_id;
}

export async function consultarPerfilInstagram(
  credenciales: CredencialesInstagram,
  usuarioId: string,
): Promise<{ nombre: string | null; usuario: string } | null> {
  if (!esIdInstagram(usuarioId)) return null;
  const url = new URL(`https://graph.instagram.com/${credenciales.version}/${usuarioId}`);
  url.searchParams.set("fields", "name,username");

  const respuesta = await fetch(url, {
    headers: { Authorization: `Bearer ${credenciales.token}` },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(TIEMPO_ESPERA_PERFIL),
  });
  if (!respuesta.ok) return null;
  const perfil = await respuesta.json();
  if (typeof perfil?.username !== "string" || !/^[a-zA-Z0-9_.]{1,30}$/.test(perfil.username)) return null;
  const nombre = typeof perfil.name === "string" ? perfil.name.trim().slice(0, 200) || null : null;
  return { nombre, usuario: perfil.username };
}
