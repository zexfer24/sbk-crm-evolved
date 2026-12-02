import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

// ---------------------------------------------------------------------------
// El reto de la prueba del equipo (T2, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026, sección 6.2).
//
// `expira.hmac`: HMAC-SHA256 de `session_id|expira` con una llave derivada por
// HKDF de `SUPABASE_SERVICE_ROLE_KEY` (etiqueta `sbk-acceso-reto-v1`). Sin
// estado y sin variable de entorno nueva: el servidor no guarda nada, solo
// vuelve a calcular. Vigencia de 2 minutos medida con el reloj DEL SERVIDOR,
// nunca con el de la PC. El `session_id` va dentro del HMAC: un reto pedido
// por una sesión no sirve en otra.
// ---------------------------------------------------------------------------

export const VIGENCIA_DEL_RETO_MS = 2 * 60 * 1000;

const ETIQUETA = "sbk-acceso-reto-v1";
const FORMA = /^(\d{1,16})\.([A-Za-z0-9_-]{43})$/;

function llaveDelReto(): Buffer {
  const secreto = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secreto) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY: no hay con qué firmar el reto de acceso.");
  return Buffer.from(hkdfSync("sha256", secreto, Buffer.alloc(0), ETIQUETA, 32));
}

function hmacDe(sessionId: string, expira: string): Buffer {
  return createHmac("sha256", llaveDelReto()).update(`${sessionId}|${expira}`, "utf8").digest();
}

/** Un reto nuevo para esa sesión. `ahora` solo existe para los tests. */
export function crearReto(sessionId: string, ahora: number = Date.now()): string {
  const expira = String(ahora + VIGENCIA_DEL_RETO_MS);
  return `${expira}.${hmacDe(sessionId, expira).toString("base64url")}`;
}

/**
 * ¿Es un reto auténtico, de ESTA sesión, y vigente? Un `expira` ya pasado o a
 * más de 2 minutos en el futuro se rechaza. Basura da `false`; solo lanza si
 * falta el secreto del servidor (un error de despliegue, no del cliente).
 */
export function verificarReto(reto: string, sessionId: string, ahora: number = Date.now()): boolean {
  llaveDelReto(); // lanza aquí, y no se disfraza de "reto inválido", si falta el secreto
  if (typeof reto !== "string") return false;
  const partes = FORMA.exec(reto);
  if (!partes) return false;
  const [, expira, hmac] = partes;

  const recibido = Buffer.from(hmac, "base64url");
  // Una codificación no canónica (bits sobrantes distintos de cero) decodifica
  // a los mismos bytes: se rechaza para que cada reto tenga una sola forma.
  if (recibido.toString("base64url") !== hmac) return false;
  const calculado = hmacDe(sessionId, expira);
  if (recibido.length !== calculado.length || !timingSafeEqual(recibido, calculado)) return false;

  const vence = Number(expira);
  return vence > ahora && vence <= ahora + VIGENCIA_DEL_RETO_MS;
}
