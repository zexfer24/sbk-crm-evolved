// ---------------------------------------------------------------------------
// Tipos compartidos del acceso por equipo (T2, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026). Los usan el navegador (`llave.ts`,
// la pantalla `/equipo`, el guardia) y las rutas de `/api/acceso`, así que
// este archivo es puro: sin `server-only` y sin dependencias.
//
// La forma es la que devuelve la RPC `estado_de_acceso()` (y `vincular_equipo`)
// de la migración 20261202010000.
// ---------------------------------------------------------------------------

/**
 * Los motivos que puede devolver la base. `demasiados_pendientes` (T8, 2/12/2026)
 * sale de `vincular_equipo` cuando la persona ya pidió 10 equipos nuevos en 24 h;
 * `sesion_cerrada` (T8) de `estado_de_acceso()` cuando la contraseña de la
 * cuenta cambió DESPUÉS de emitirse el token de la sesión.
 */
export const MOTIVOS_DE_ACCESO = [
  "ok",
  "sin_equipo",
  "pendiente",
  "revocado",
  "movil",
  "vencido",
  "cuenta_bloqueada",
  "sesion_de_otro_equipo",
  "demasiados_pendientes",
  "sesion_cerrada",
  "sesion_inactiva",
] as const;

export type MotivoDeAcceso = (typeof MOTIVOS_DE_ACCESO)[number];

export interface EstadoDeAcceso {
  agent_id: string | null;
  session_id: string | null;
  rol: string | null;
  exigir: boolean;
  permitido: boolean;
  motivo: MotivoDeAcceso;
  /** Código de 6 caracteres sin guion; el guion lo pone la interfaz. */
  codigo: string | null;
  valido_hasta: string | null;
}

function textoONulo(valor: unknown): string | null | undefined {
  if (valor === null || valor === undefined) return null;
  return typeof valor === "string" ? valor : undefined;
}

/**
 * Lee lo que devolvió la RPC (o la ruta) como un `EstadoDeAcceso`, o `null`
 * si no tiene la forma. Nunca lanza: quien la llama decide qué hacer con un
 * estado ilegible (el middleware, por D10, deja pasar).
 */
export function parseEstadoDeAcceso(valor: unknown): EstadoDeAcceso | null {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;

  if (typeof v.permitido !== "boolean" || typeof v.exigir !== "boolean") return null;
  if (typeof v.motivo !== "string" || !(MOTIVOS_DE_ACCESO as readonly string[]).includes(v.motivo)) return null;

  const agentId = textoONulo(v.agent_id);
  const sessionId = textoONulo(v.session_id);
  const rol = textoONulo(v.rol);
  const codigo = textoONulo(v.codigo);
  const validoHasta = textoONulo(v.valido_hasta);
  if ([agentId, sessionId, rol, codigo, validoHasta].some((t) => t === undefined)) return null;

  return {
    agent_id: agentId as string | null,
    session_id: sessionId as string | null,
    rol: rol as string | null,
    exigir: v.exigir,
    permitido: v.permitido,
    motivo: v.motivo as MotivoDeAcceso,
    codigo: codigo as string | null,
    valido_hasta: validoHasta as string | null,
  };
}
