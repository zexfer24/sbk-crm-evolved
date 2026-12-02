// ---------------------------------------------------------------------------
// Las claims del `access_token`: la única identidad que el servidor cree.
//
// Hotfix T0 del plan "Acceso por equipo autorizado" (2/12/2026). `getSession()`
// devuelve `session.user` TAL COMO VIENE en el JSON de la cookie, y esa cookie
// la puede editar quien la tiene: un asesor con su propio token legítimo y el
// `user.id` cambiado al de un admin hacía que `fetchCurrentAgent` devolviera al
// admin (la política `agents_select_all` le deja leer todas las filas), y las
// rutas con service role (p. ej. cambiar contraseñas) lo obedecían. Los
// comentarios que decían "no es más débil" eran ciertos para la consulta que
// viaja con el token, pero falsos para `user.id`, que no viaja firmado.
//
// La regla: la identidad y el rol salen de las claims del `access_token`, que
// está firmado. Acá NO se verifica esa firma (eso costaría la llamada a GoTrue
// de ~841 ms que se quitó): la verifica PostgREST en la consulta que sigue,
// con el mismo token, y rechaza uno alterado. Si alguien edita las claims, la
// firma deja de calzar y no vuelve ninguna fila.
//
// Módulo puro: lo importan el navegador, el servidor y el middleware, así que
// sin `server-only` ni `Buffer` (`atob` + `TextDecoder` para base64url UTF-8).
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El payload (segunda parte) de un JWT, o `null` si no es legible. Nunca lanza. */
export function claimsDelToken(accessToken: string | null | undefined): Record<string, unknown> | null {
  if (typeof accessToken !== "string") return null;
  const partes = accessToken.split(".");
  if (partes.length !== 3) return null;

  try {
    const base64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const relleno = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binario = atob(relleno);
    const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (claims === null || typeof claims !== "object" || Array.isArray(claims)) return null;
    return claims as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** El `sub` del token si es un UUID; si no, `null`. */
export function subDelToken(accessToken: string | null | undefined): string | null {
  const sub = claimsDelToken(accessToken)?.sub;
  return typeof sub === "string" && UUID.test(sub) ? sub : null;
}

/**
 * `app_metadata.role` del token (el rol `caja` viaja ahí, 13/10/2026). El
 * `role` de primer nivel NO es este: es el rol de Postgres (`authenticated`).
 * GoTrue copia `app_metadata` al access token como claim estándar; solo el
 * servidor lo escribe, y como va dentro del token firmado, editarlo en la
 * cookie no sirve.
 */
export function rolDeAppMetadata(accessToken: string | null | undefined): string | null {
  const meta = claimsDelToken(accessToken)?.app_metadata;
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) return null;
  const rol = (meta as Record<string, unknown>).role;
  return typeof rol === "string" ? rol : null;
}
