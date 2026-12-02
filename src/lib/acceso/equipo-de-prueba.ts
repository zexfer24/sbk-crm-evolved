/**
 * Solo para tests (T2, plan "El CRM solo abre en las computadoras del negocio",
 * 2/12/2026): un "navegador" de verdad —par ECDSA P-256 de la WebCrypto de
 * Node— que firma con el MISMO formato que `llave.ts`: ECDSA/SHA-256 sobre el
 * UTF-8 de `sbk-acceso:v1:<session_id>:<reto>`, r||s crudo en base64url. Vive
 * aparte de los tests para que `firma`, las rutas y `llave` no repitan la
 * criptografía (y para que una prueba nunca finja la firma).
 */
export interface EquipoDePrueba {
  /** La llave pública como la exporta `crypto.subtle.exportKey("jwk")` (solo los 4 campos). */
  llavePublica: { kty: string; crv: string; x: string; y: string };
  /** Lo mismo más `d`: lo que NUNCA debe llegar a la base. */
  llaveConPrivada: Record<string, string>;
  firmar(sessionId: string, reto: string): Promise<string>;
}

export function aBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
}

export async function crearEquipoDePrueba(): Promise<EquipoDePrueba> {
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publica = await crypto.subtle.exportKey("jwk", par.publicKey);
  const privada = await crypto.subtle.exportKey("jwk", par.privateKey);
  return {
    llavePublica: { kty: publica.kty as string, crv: publica.crv as string, x: publica.x as string, y: publica.y as string },
    llaveConPrivada: { ...(privada as Record<string, string>) },
    async firmar(sessionId, reto) {
      const datos = new TextEncoder().encode(`sbk-acceso:v1:${sessionId}:${reto}`);
      const firma = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, par.privateKey, datos);
      return aBase64Url(firma);
    },
  };
}
