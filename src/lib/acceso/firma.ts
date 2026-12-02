import "server-only";
import { createHash, webcrypto } from "node:crypto";

// ---------------------------------------------------------------------------
// Verificación de la prueba del equipo (T2, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026, sección 6.2).
//
// El navegador firma `sbk-acceso:v1:<session_id>:<reto>` con una llave ECDSA
// P-256 que no puede exportar; acá se comprueba esa firma contra la llave
// pública que manda y se calcula la HUELLA que identifica al equipo. La huella
// la calcula SIEMPRE el servidor: nunca se acepta una que mande el cliente.
// ---------------------------------------------------------------------------

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface LlavePublicaEC {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

/** `x`/`y` de una P-256: 32 bytes en base64url CANÓNICO (43 caracteres, bits sobrantes en cero). */
function coordenadaValida(valor: unknown): valor is string {
  if (typeof valor !== "string" || !BASE64URL_43.test(valor)) return false;
  // Sin esta comprobación, el mismo punto admite varias codificaciones y cada
  // una daría otra huella: una llave aparecería como varios equipos.
  return Buffer.from(valor, "base64url").toString("base64url") === valor;
}

/**
 * Deja solo `kty`, `crv`, `x` e `y` de una llave pública EC P-256, o `null` si
 * no lo es. Todo lo demás (`d` incluida, `kid`, `key_ops`…) se descarta: lo
 * que se guarda en la base es esto y nada más.
 */
export function normalizarLlavePublica(jwk: unknown): LlavePublicaEC | null {
  if (jwk === null || typeof jwk !== "object" || Array.isArray(jwk)) return null;
  const j = jwk as Record<string, unknown>;
  if (j.kty !== "EC" || j.crv !== "P-256") return null;
  if (!coordenadaValida(j.x) || !coordenadaValida(j.y)) return null;
  return { kty: "EC", crv: "P-256", x: j.x, y: j.y };
}

/**
 * Thumbprint RFC 7638: SHA-256 del JSON con los miembros requeridos de una
 * llave EC (`crv`, `kty`, `x`, `y`) en orden lexicográfico y sin espacios, en
 * base64url. Lanza si la llave no es una EC P-256 válida (quien llama ya la
 * normalizó).
 */
export function huellaDeLlave(jwk: unknown): string {
  const llave = normalizarLlavePublica(jwk);
  if (!llave) throw new Error("La llave pública no es una EC P-256 válida.");
  const canonico = `{"crv":"${llave.crv}","kty":"${llave.kty}","x":"${llave.x}","y":"${llave.y}"}`;
  return createHash("sha256").update(canonico, "utf8").digest("base64url");
}

/**
 * ¿La `firma` (r||s crudo, 64 bytes, base64url) es de `llave` sobre
 * `sbk-acceso:v1:<sessionId>:<reto>`? Cualquier cosa rara —firma mal formada,
 * llave que no está en la curva, error de la librería— es `false`; nunca lanza.
 */
export async function verificarFirma(entrada: {
  llave: unknown;
  firma: unknown;
  sessionId: string;
  reto: string;
}): Promise<boolean> {
  try {
    const llave = normalizarLlavePublica(entrada.llave);
    if (!llave) return false;
    if (typeof entrada.firma !== "string" || !BASE64URL.test(entrada.firma)) return false;
    const firma = Buffer.from(entrada.firma, "base64url");
    if (firma.length !== 64) return false;

    const clave = await webcrypto.subtle.importKey("jwk", llave, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const datos = new TextEncoder().encode(`sbk-acceso:v1:${entrada.sessionId}:${entrada.reto}`);
    return await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, clave, firma, datos);
  } catch {
    return false;
  }
}
