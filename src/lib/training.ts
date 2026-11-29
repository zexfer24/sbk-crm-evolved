// ---------------------------------------------------------------------------
// Tablero «Entrenamiento» de Control IA (T5 de «Seba v2 entrena 48 h en la
// sombra», 29/11/2026). Módulo PURO: sin React ni Supabase. Convierte lo que
// devuelve la RPC `sombra_entrenamiento` (migración 20261129010000) en tipos
// del tablero y en la `EntradaDeEntrenamiento` de `seba2/autorrevision.ts`, que
// es la ÚNICA fuente del criterio de «terminado»: aquí no se reimplementa.
//
// Tolerante a jsonb raro, igual que `shadow.ts`: una clave que no es lo que se
// espera se lee como vacía, nunca lanza. Un número que falta es `null` y el
// tablero pinta «—», nunca un cero que parezca medido.
// ---------------------------------------------------------------------------

import type { EntradaDeEntrenamiento } from "@/lib/seba2/autorrevision";
import { CRM_TIME_ZONE } from "@/lib/time-zone";

export type VeredictoDeBorrador = "limpio" | "dudoso" | "falla";

export interface HoraDeEntrenamiento {
  /** Inicio de la hora (UTC), tal como la entrega la base. */
  hora: string;
  busqueda: number;
  limpio: number;
  dudoso: number;
  falla: number;
}

export interface ReglaContada {
  regla: string;
  tipo: "falla" | "dudoso";
  n: number;
}

export interface UltimoDeEntrenamiento {
  id: string;
  conversationId: string;
  createdAt: string;
  veredicto: "falla" | "dudoso";
  reglas: string[];
}

export interface HumanaDeEntrenamiento {
  draftId: string;
  draftCreatedAt: string;
  reviewedAt: string;
  veredicto: "igual" | "cambio_menor" | "no";
  errorTipo: string | null;
}

export interface CorridaDeEntrenamiento {
  tipo: "reproduccion" | "autorrevision";
  createdAt: string;
  /** El jsonb tal cual lo dejó el script; el tablero solo lee números sueltos de él. */
  resumen: Record<string, unknown> | null;
  costoUsd: number | null;
}

export interface DatosDeEntrenamiento {
  inicio: string | null;
  reinicios: string[];
  porHora: HoraDeEntrenamiento[];
  porRegla: ReglaContada[];
  ultimos: UltimoDeEntrenamiento[];
  fallasAt: string[];
  humanas: HumanaDeEntrenamiento[];
  corridas: CorridaDeEntrenamiento[];
  gastoHoy: number | null;
  topeDiario: number | null;
}

// ------------------------------- Lectura -----------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

const HUMAN_VERDICTS = ["igual", "cambio_menor", "no"] as const;

export function datosDeEntrenamientoFromRpc(raw: unknown): DatosDeEntrenamiento {
  const r = isRecord(raw) ? raw : {};

  const porHora: HoraDeEntrenamiento[] = [];
  for (const h of records(r.por_hora)) {
    const hora = asString(h.hora);
    if (hora === null || Number.isNaN(Date.parse(hora))) continue;
    porHora.push({
      hora,
      busqueda: asNumber(h.busqueda) ?? 0,
      limpio: asNumber(h.limpio) ?? 0,
      dudoso: asNumber(h.dudoso) ?? 0,
      falla: asNumber(h.falla) ?? 0,
    });
  }

  const porRegla: ReglaContada[] = [];
  for (const x of records(r.por_regla)) {
    const regla = asString(x.regla);
    if (regla === null || (x.tipo !== "falla" && x.tipo !== "dudoso")) continue;
    porRegla.push({ regla, tipo: x.tipo, n: asNumber(x.n) ?? 0 });
  }

  const ultimos: UltimoDeEntrenamiento[] = [];
  for (const u of records(r.ultimos)) {
    const id = asString(u.id);
    const createdAt = asString(u.created_at);
    if (id === null || createdAt === null || (u.veredicto !== "falla" && u.veredicto !== "dudoso")) continue;
    ultimos.push({
      id,
      conversationId: asString(u.conversation_id) ?? "",
      createdAt,
      veredicto: u.veredicto,
      reglas: asStringList(u.reglas),
    });
  }

  const humanas: HumanaDeEntrenamiento[] = [];
  for (const h of records(r.humanas)) {
    const veredicto = HUMAN_VERDICTS.find((v) => v === h.veredicto);
    const draftCreatedAt = asString(h.draft_created_at);
    if (!veredicto || draftCreatedAt === null) continue;
    humanas.push({
      draftId: asString(h.draft_id) ?? "",
      draftCreatedAt,
      reviewedAt: asString(h.reviewed_at) ?? "",
      veredicto,
      errorTipo: asString(h.error_tipo),
    });
  }

  const corridas: CorridaDeEntrenamiento[] = [];
  for (const c of records(r.corridas)) {
    const createdAt = asString(c.created_at);
    if ((c.tipo !== "reproduccion" && c.tipo !== "autorrevision") || createdAt === null) continue;
    corridas.push({
      tipo: c.tipo,
      createdAt,
      resumen: isRecord(c.resumen) ? c.resumen : null,
      costoUsd: asNumber(c.costo_usd),
    });
  }

  return {
    inicio: asString(r.inicio),
    reinicios: asStringList(r.reinicios),
    porHora,
    porRegla,
    ultimos,
    fallasAt: asStringList(r.fallas_at),
    humanas,
    corridas,
    gastoHoy: asNumber(r.gasto_hoy),
    topeDiario: asNumber(r.tope_diario),
  };
}

// ------------------------- Hacia el criterio de T2 -------------------------

/** Las cinco cifras que `evaluarEntrenamiento` pide de una reproducción; si falta o no es número, `null`. */
function reproduccionDe(corridas: readonly CorridaDeEntrenamiento[]): EntradaDeEntrenamiento["reproduccion"] {
  const corrida = corridas.find((c) => c.tipo === "reproduccion");
  const resumen = corrida?.resumen;
  if (!corrida || !resumen) return null;
  const fallas = typeof resumen.fallas === "number" ? resumen.fallas : null;
  const casosVenta = typeof resumen.casosVenta === "number" ? resumen.casosVenta : null;
  const ventaCotizados = typeof resumen.ventaCotizados === "number" ? resumen.ventaCotizados : null;
  const ventaAciertos = typeof resumen.ventaAciertos === "number" ? resumen.ventaAciertos : null;
  const descartados = typeof resumen.descartados === "number" ? resumen.descartados : null;
  if (
    fallas === null ||
    casosVenta === null ||
    ventaCotizados === null ||
    ventaAciertos === null ||
    descartados === null
  ) {
    return null;
  }
  return { createdAt: corrida.createdAt, fallas, casosVenta, ventaCotizados, ventaAciertos, descartados };
}

/**
 * Arma la entrada del criterio. Granularidad de `vivo`: HORARIA para los
 * conteos (la RPC agrega por hora: cada `limpio`/`dudoso` de una hora se fecha
 * al inicio de esa hora, así que entra o sale de la ventana de 24 h hasta una
 * hora antes o después de lo exacto) y EXACTA para las fallas (la RPC entrega
 * `fallas_at` con cada instante, y la ventana limpia se reinicia en el
 * segundo de la falla). La columna `falla` de `por_hora` NO se cuenta: ya
 * está en `fallas_at`, y contarla dos veces inflaría `fallasVivo24h`.
 */
export function entradaDeEntrenamiento(datos: DatosDeEntrenamiento, ahora: string): EntradaDeEntrenamiento {
  const vivo: EntradaDeEntrenamiento["vivo"] = [];
  for (const h of datos.porHora) {
    for (let i = 0; i < h.limpio; i++) vivo.push({ createdAt: h.hora, veredicto: "limpio" });
    for (let i = 0; i < h.dudoso; i++) vivo.push({ createdAt: h.hora, veredicto: "dudoso" });
  }
  for (const at of datos.fallasAt) vivo.push({ createdAt: at, veredicto: "falla" });

  return {
    inicio: datos.inicio,
    reinicios: datos.reinicios,
    ahora,
    vivo,
    reproduccion: reproduccionDe(datos.corridas),
    humanas: datos.humanas.map((h) => ({
      draftCreatedAt: h.draftCreatedAt,
      veredicto: h.veredicto,
      errorTipo: h.errorTipo,
    })),
  };
}

// ------------------------------ Gráfico ------------------------------------

const HORA_MS = 3_600_000;

/** Las últimas `horas` horas (la actual incluida), alineadas a la hora en punto UTC y con ceros donde no hubo borradores. */
export function serieHoraria(
  datos: DatosDeEntrenamiento,
  ahora: string,
  horas = 48
): { hora: string; limpio: number; dudoso: number; falla: number }[] {
  const actual = Math.floor(Date.parse(ahora) / HORA_MS) * HORA_MS;
  const porInicio = new Map<number, HoraDeEntrenamiento>();
  for (const h of datos.porHora) porInicio.set(Math.floor(Date.parse(h.hora) / HORA_MS) * HORA_MS, h);

  const serie: { hora: string; limpio: number; dudoso: number; falla: number }[] = [];
  for (let i = horas - 1; i >= 0; i--) {
    const inicio = actual - i * HORA_MS;
    const h = porInicio.get(inicio);
    serie.push({
      hora: new Date(inicio).toISOString(),
      limpio: h?.limpio ?? 0,
      dudoso: h?.dudoso ?? 0,
      falla: h?.falla ?? 0,
    });
  }
  return serie;
}

// ------------------------------ Formatos -----------------------------------

const DASH = "—";

/** Coma decimal sin depender de la ICU de quien corre esto. */
function decimal(value: number, digits: number): string {
  return value.toFixed(digits).replace(".", ",");
}

export function porcentajeTexto(razon: number | null): string {
  return razon === null ? DASH : `${decimal(razon * 100, 1)} %`;
}

export function horasTexto(horas: number): string {
  return `${decimal(horas, 1)} h`;
}

export function usdTexto(value: number | null, digits = 2): string {
  return value === null ? DASH : `$${decimal(value, digits)}`;
}

/** «30 nov, 14:05» en la hora de Caracas (la del negocio, no la del navegador). */
export function fechaHoraCaracas(iso: string): string {
  return new Date(iso).toLocaleString("es-VE", {
    timeZone: CRM_TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Solo la hora de Caracas, para los ejes del gráfico. */
export function horaCaracas(iso: string): string {
  return new Date(iso).toLocaleString("es-VE", { timeZone: CRM_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
}
