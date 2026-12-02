/**
 * Solo para tests (T0, plan "Acceso por equipo autorizado", 2/12/2026): arma
 * un JWT con el payload dado, SIN firma real —ningún código del CRM verifica
 * la firma acá, la verifica PostgREST—. Base64url con UTF-8, igual que GoTrue.
 * Vive aparte de `claims-del-token.test.ts` porque importar un archivo de
 * test desde otro vuelve a registrar sus `describe`.
 */
export function tokenDePrueba(payload: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binario = "";
  for (const b of bytes) binario += String.fromCharCode(b);
  const b64url = btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `eyJhbGciOiJIUzI1NiJ9.${b64url}.firma`;
}
