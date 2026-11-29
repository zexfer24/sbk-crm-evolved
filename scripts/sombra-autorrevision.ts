// ---------------------------------------------------------------------------
// Autorrevisión periódica de los borradores de sombra de Seba v2 (T7 de «Seba v2
// entrena 48 h en la sombra», 29/11/2026).
//
// Qué hace. El Claude del VPS lo corre cada 6 h durante el entrenamiento: vuelve a
// revisar TODOS los borradores desde el inicio del entrenamiento con las reglas
// ACTUALES (`revisarBorrador`; un borrador viejo se juzga con la versión de hoy, no
// con la que traía guardada), los contrasta con lo que se vendió después en ese chat
// (`contrastarConVenta`), escribe un reporte de triaje en `privado/seba-v2/` (con
// texto de clientes: se queda en el VPS, ignorado por git) y deja UNA fila de
// resumen en `seba_entrenamiento_corridas` (solo conteos: sin ráfagas, sin ids de
// conversación, sin teléfonos) que el tablero «Entrenamiento» lee por la RPC.
//
// Solo lectura sobre la base. El `lector` es el espía del arnés
// (`crearEspiaDeSoloLectura(cliente, { rpcPermitidas: [] })`): cualquier escritura
// lanza. La ÚNICA escritura es `escritor.insertarCorrida`, que en la corrida real es
// un cliente service_role aparte, usado solo para esa tabla.
//
// Módulo sin `server-only` ni lectura de entorno: se prueba en la suite normal con
// un cliente falso (`sombra-autorrevision.test.ts`). El punto de entrada real es
// `sombra-autorrevision.run.test.ts`.
// ---------------------------------------------------------------------------
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import {
  AUTORREVISION_VERSION,
  contrastarConVenta,
  enMuestraHumana,
  evaluarEntrenamiento,
  paraRevisar,
  revisarBorrador,
  type BorradorParaRevision,
  type CatalogoDelBorrador,
  type EntradaDeEntrenamiento,
  type EstadoDeEntrenamiento,
  type Hallazgo,
  type RevisionAutomatica,
} from "@/lib/seba2/autorrevision";

type Cliente = SupabaseClient<Database>;

const TAMANO_DE_PAGINA = 500;
const TAMANO_DE_LOTE = 100;
/** Cuánto tiempo después del borrador una venta del mismo contacto cuenta como «lo que se vendió». */
export const VENTANA_DE_VENTA_DIAS = 7;
const DIA_MS = 86_400_000;
const MAX_IDS_DE_DUDOSOS = 50;
const MAX_CONSULTAS_EN_REPORTE = 50;
/** Caracas es UTC-4 todo el año (sin horario de verano). */
const CARACAS_MS = -4 * 3_600_000;

export interface FilaDeCorrida {
  tipo: "autorrevision";
  resumen: ResumenDeAutorrevision;
  costo_usd: number | null;
}

/** Lo que se guarda en `seba_entrenamiento_corridas.resumen`: conteos, sin ningún texto. */
export interface ResumenDeAutorrevision {
  version: number;
  desde: string;
  hasta: string;
  borradores: number;
  aplica: number;
  limpio: number;
  dudoso: number;
  falla: number;
  /** Hallazgos por regla (como `sombra_entrenamiento`: cuenta hallazgos, no borradores). */
  porRegla: Record<string, number>;
  venta: { aciertos: number; discrepancias: number };
  /** Borradores LIMPIOS que caen en la muestra humana del 25 % (`enMuestraHumana`). */
  muestra: number;
  /** Revisiones humanas (`shadow_reviews`) de los borradores de búsqueda. */
  humanas: number;
}

export interface ResultadoDeAutorrevision {
  resumen: ResumenDeAutorrevision;
  estado: EstadoDeEntrenamiento;
  /** Ruta con la que se llamó a `escribirArchivo`. */
  archivo: string;
  costoUsd: number | null;
  borradores: number;
}

export interface DepsDeAutorrevision {
  lector: SupabaseClient;
  escritor: { insertarCorrida(fila: FilaDeCorrida): Promise<void> };
  ahora: Date;
  escribirArchivo(ruta: string, contenido: string): Promise<void>;
  /** ISO. Fuerza desde cuándo revisar (`SOMBRA_DESDE`); sin él, `agent_settings.entrenamiento_inicio`. */
  desde?: string;
}

// ------------------------------ Lecturas ------------------------------------

interface ResultadoDeLectura<T> {
  data: T | null;
  error: { message: string } | null;
}

function lotes<T>(lista: readonly T[], tamano: number): T[][] {
  const salida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) salida.push(lista.slice(i, i + tamano));
  return salida;
}

/** Pagina con `.range()` hasta que una página vuelva incompleta (PostgREST corta en 1.000 sin avisar). */
async function leerPaginado<T>(
  que: string,
  leer: (desde: number, hasta: number) => PromiseLike<ResultadoDeLectura<T[]>>
): Promise<T[]> {
  const filas: T[] = [];
  for (let desde = 0; ; desde += TAMANO_DE_PAGINA) {
    const { data, error } = await leer(desde, desde + TAMANO_DE_PAGINA - 1);
    if (error) throw new Error(`No se pudo leer ${que}: ${error.message}`);
    const pagina = data ?? [];
    filas.push(...pagina);
    if (pagina.length < TAMANO_DE_PAGINA) return filas;
  }
}

interface FilaDeBorradorLeida {
  id: string;
  conversation_id: string;
  created_at: string;
  rafaga: unknown;
  mensajes: unknown;
  herramientas: unknown;
  productos: string[] | null;
  guardas: unknown;
  contexto: unknown;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

const COLUMNAS_DE_BORRADOR =
  "id, conversation_id, created_at, rafaga, mensajes, herramientas, productos, guardas, contexto, model, input_tokens, output_tokens";

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function arreglo(valor: unknown): unknown[] {
  return Array.isArray(valor) ? valor : [];
}

/** El `contexto.catalogo` que T3 guarda; ausente o con otra forma → `null` (los borradores viejos no lo traen). */
function leerCatalogo(contexto: unknown): CatalogoDelBorrador | null {
  if (!esObjeto(contexto) || !esObjeto(contexto.catalogo)) return null;
  const c = contexto.catalogo;
  return {
    v: 1,
    consultas: arreglo(c.consultas) as CatalogoDelBorrador["consultas"],
    cotizacion: arreglo(c.cotizacion) as CatalogoDelBorrador["cotizacion"],
    busquedas: arreglo(c.busquedas) as CatalogoDelBorrador["busquedas"],
    pagoProductIds: arreglo(c.pagoProductIds).filter((x): x is string => typeof x === "string"),
  };
}

function aBorrador(fila: FilaDeBorradorLeida): BorradorParaRevision {
  return {
    id: fila.id,
    createdAt: fila.created_at,
    rafaga: arreglo(fila.rafaga).filter((x): x is string => typeof x === "string"),
    mensajes: arreglo(fila.mensajes).filter(esObjeto).map((m) => ({
      orden: Number(m.orden),
      texto: typeof m.texto === "string" ? m.texto : "",
      origen: (m.origen === "fijo" || m.origen === "herramienta" ? m.origen : "modelo") as "modelo" | "fijo" | "herramienta",
    })),
    herramientas: arreglo(fila.herramientas).filter((x): x is string => typeof x === "string"),
    productos: fila.productos ?? [],
    guardas: arreglo(fila.guardas).filter(esObjeto).map((g) => ({
      guarda: String(g.guarda ?? ""),
      fragmento: String(g.fragmento ?? ""),
    })),
    catalogo: leerCatalogo(fila.contexto),
  };
}

interface FilaDeOrden {
  id: string;
  contact_id: string;
  purchased_at: string;
  order_items: { product_id: string | null }[] | null;
}

interface OrdenDeContacto {
  compradaMs: number;
  productIds: string[];
}

/** Costo igual que `shadow_spend_today()` (20261117010000): tarifa por modelo EXACTO; sin tarifa no suma. */
function costoDelBorrador(fila: FilaDeBorradorLeida, tarifas: Map<string, { entrada: number; salida: number }>): number {
  if (fila.model === null) return 0;
  const tarifa = tarifas.get(fila.model);
  if (!tarifa) return 0;
  return ((fila.input_tokens ?? 0) / 1_000_000) * tarifa.entrada + ((fila.output_tokens ?? 0) / 1_000_000) * tarifa.salida;
}

// ------------------------------ Formato -------------------------------------

function caracas(fecha: Date): string {
  return new Date(fecha.getTime() + CARACAS_MS).toISOString();
}

/** `autorrevision-AAAA-MM-DD-HHmm.md` con la hora de Caracas. */
export function nombreDeArchivo(ahora: Date): string {
  const c = caracas(ahora);
  return `autorrevision-${c.slice(0, 10)}-${c.slice(11, 13)}${c.slice(14, 16)}.md`;
}

function horaCaracas(iso: string): string {
  const c = caracas(new Date(iso));
  return `${c.slice(0, 10)} ${c.slice(11, 16)}`;
}

function recortar(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, " ").trim();
  return limpio.length <= max ? limpio : `${limpio.slice(0, max - 1)}…`;
}

function normalizarConsulta(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------ Reporte -------------------------------------

export interface FilaDeReporte {
  borrador: BorradorParaRevision;
  revision: RevisionAutomatica;
  venta: "acierto" | "discrepancia" | "no_aplica";
  idsVendidos: string[];
  revisar: boolean;
}

export interface DatosDelReporte {
  generadoEn: Date;
  desde: string;
  hasta: string;
  filas: FilaDeReporte[];
  resumen: ResumenDeAutorrevision;
  estado: EstadoDeEntrenamiento;
  /** `id` de producto → nombre, para nombrar lo vendido en las discrepancias. */
  nombresDeProductos: Record<string, string>;
  costoUsd: number | null;
}

function textoDelModelo(b: BorradorParaRevision): string {
  return b.mensajes
    .filter((m) => m.origen === "modelo")
    .map((m) => m.texto)
    .join(" | ");
}

function lineasDeHallazgos(hallazgos: Hallazgo[]): string[] {
  return hallazgos.map((h) => `  - \`${h.regla}\` (${h.tipo}): ${h.detalle}`);
}

function bloqueDeBorrador(f: FilaDeReporte): string[] {
  const reglas = [...new Set(f.revision.hallazgos.map((h) => h.regla))].join(", ") || "—";
  return [
    `### ${f.borrador.id} — ${horaCaracas(f.borrador.createdAt)} (Caracas)`,
    `- Reglas: ${reglas}`,
    ...lineasDeHallazgos(f.revision.hallazgos),
    `- Ráfaga: ${recortar(f.borrador.rafaga.join(" | "), 200) || "—"}`,
    `- Modelo: ${recortar(textoDelModelo(f.borrador), 300) || "—"}`,
    "",
  ];
}

function agrupar(claves: string[]): [string, number][] {
  const cuenta = new Map<string, number>();
  for (const clave of claves) cuenta.set(clave, (cuenta.get(clave) ?? 0) + 1);
  return [...cuenta.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function reporteMarkdown(d: DatosDelReporte): string {
  const { resumen, estado, filas } = d;
  const m = estado.metricas;
  const fmt = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1).replace(".", ",")} %`);
  const l: string[] = [];

  l.push(`# Autorrevisión de borradores de sombra — ${horaCaracas(d.generadoEn.toISOString())} (Caracas)`, "");
  l.push(
    `Reglas v${resumen.version}. Período: ${horaCaracas(d.desde)} → ${horaCaracas(d.hasta)} (Caracas). ` +
      `${resumen.borradores} borradores, ${resumen.aplica} de búsqueda: ${resumen.limpio} limpios, ${resumen.dudoso} dudosos, ${resumen.falla} fallas.`,
    ""
  );

  l.push("## Estado del entrenamiento", "");
  l.push(`- Estado: **${estado.estado}**`);
  l.push(`- Horas desde el inicio: ${m.horasDesdeInicio.toFixed(1)} de 48`);
  l.push(`- Ventana limpia desde: ${estado.ventanaDesde === null ? "—" : horaCaracas(estado.ventanaDesde)} (${m.horasVentana.toFixed(1)} h de 24)`);
  l.push(`- Búsquedas en vivo (24 h): ${m.busquedasVivo24h}; fallas: ${m.fallasVivo24h}; dudosos: ${m.dudososVivo24h}`);
  l.push(`- Revisiones humanas (24 h): ${m.humanas24h}; acierto humano: ${fmt(m.aciertoHumano)}`);
  l.push(`- Acierto contra ventas (reproducción): ${fmt(m.aciertoVenta)}; descartes: ${fmt(m.descartes)}`);
  l.push(`- Última falla: ${m.ultimaFalla === null ? "—" : horaCaracas(m.ultimaFalla)}`, "");
  l.push("### Lo que falta", "");
  if (estado.faltan.length === 0) l.push("- Nada: se cumplen todas las puertas.");
  for (const f of estado.faltan) l.push(`- ${f}`);
  l.push("");

  l.push("### Conteos por regla", "");
  const reglas = Object.entries(resumen.porRegla).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (reglas.length === 0) l.push("Ningún hallazgo.");
  else {
    l.push("| Regla | Hallazgos |", "|---|---|");
    for (const [regla, n] of reglas) l.push(`| \`${regla}\` | ${n} |`);
  }
  l.push("");

  const fallas = filas.filter((f) => f.revision.veredicto === "falla");
  l.push(`## Fallas (${fallas.length})`, "");
  if (fallas.length === 0) l.push("Ninguna.", "");
  for (const f of fallas) l.push(...bloqueDeBorrador(f));

  const discrepancias = filas.filter((f) => f.venta === "discrepancia");
  l.push(`## Discrepancias con ventas (${discrepancias.length})`, "");
  l.push(`Ventas aciertos: ${resumen.venta.aciertos}; discrepancias: ${resumen.venta.discrepancias} (venta del mismo contacto dentro de ${VENTANA_DE_VENTA_DIAS} días del borrador).`, "");
  for (const f of discrepancias) {
    const cotizados = (f.borrador.catalogo?.cotizacion ?? []).map((x) => x.nombre);
    const vendidos = f.idsVendidos.map((id) => d.nombresDeProductos[id] ?? id);
    l.push(...bloqueDeBorrador(f));
    l.push(`- Cotizó: ${cotizados.join("; ") || f.borrador.productos.join(", ") || "—"}`);
    l.push(`- Se vendió: ${vendidos.join("; ") || "—"}`, "");
  }

  const dudosos = filas.filter((f) => f.revision.veredicto === "dudoso");
  l.push(`## Dudosos (${dudosos.length})`, "");
  const porReglaDudosa = agrupar(dudosos.flatMap((f) => f.revision.hallazgos.filter((h) => h.tipo === "dudoso").map((h) => h.regla)));
  if (dudosos.length === 0) l.push("Ninguno.");
  for (const [regla, n] of porReglaDudosa) l.push(`- \`${regla}\`: ${n}`);
  if (dudosos.length > 0) {
    l.push("", `Ids (hasta ${MAX_IDS_DE_DUDOSOS}):`);
    for (const f of dudosos.slice(0, MAX_IDS_DE_DUDOSOS)) l.push(`- ${f.borrador.id}`);
  }
  l.push("");

  const revisar = filas.filter((f) => f.revisar);
  l.push(`## Para revisión humana (${revisar.length})`, "");
  l.push("Fallas, dudosos, discrepancias con ventas y la muestra del 25 % de los limpios, en orden cronológico.", "");
  if (revisar.length === 0) l.push("Ninguno.");
  for (const f of revisar) l.push(`- ${f.borrador.id} — ${f.revision.veredicto}${f.venta === "discrepancia" ? " + discrepancia con venta" : ""}`);
  l.push("");

  const sinResultado = agrupar(
    filas.flatMap((f) =>
      (f.borrador.catalogo?.consultas ?? []).filter((c) => c.resultado === "sin_resultados").map((c) => normalizarConsulta(String(c.query ?? "")))
    )
  );
  l.push("## Consultas sin resultado", "");
  if (sinResultado.length === 0) l.push("Ninguna.");
  for (const [consulta, n] of sinResultado.slice(0, MAX_CONSULTAS_EN_REPORTE)) l.push(`- «${consulta}» — ${n}`);
  l.push("");

  const correcciones = agrupar(
    filas.flatMap((f) =>
      (f.borrador.catalogo?.consultas ?? []).flatMap((c) => (c.corregido ?? []).map((x) => `${x.original} → ${x.corregido}`))
    )
  );
  l.push("## Correcciones del corrector", "");
  if (correcciones.length === 0) l.push("Ninguna.");
  for (const [par, n] of correcciones.slice(0, MAX_CONSULTAS_EN_REPORTE)) l.push(`- ${par} — ${n}`);
  l.push("");

  l.push("## Costo", "");
  l.push(
    d.costoUsd === null
      ? "No se pudo calcular (no se leyó `model_pricing`)."
      : `Costo de la sombra en el período: ${d.costoUsd.toFixed(4)} USD (tarifa exacta por modelo, igual que \`shadow_spend_today()\`; un modelo sin tarifa no suma).`,
    ""
  );
  return l.join("\n");
}

// ------------------------------ La corrida ----------------------------------

export async function correrAutorrevision(deps: DepsDeAutorrevision): Promise<ResultadoDeAutorrevision> {
  const lector = deps.lector as unknown as Cliente;
  const hasta = deps.ahora.toISOString();

  // --- Desde cuándo -------------------------------------------------------
  const ajustes = await lector.from("agent_settings").select("entrenamiento_inicio, entrenamiento_reinicios").eq("id", true).maybeSingle();
  if (ajustes.error) throw new Error(`No se pudo leer agent_settings: ${ajustes.error.message}`);
  const inicio = ajustes.data?.entrenamiento_inicio ?? null;
  const desde = deps.desde ?? inicio;
  if (desde === null) throw new Error("El entrenamiento no está iniciado (Control IA → Entrenamiento)");
  const reinicios = ajustes.data?.entrenamiento_reinicios ?? [];

  // --- Borradores, desde el inicio, de a 500 -------------------------------
  const filasLeidas = await leerPaginado<FilaDeBorradorLeida>("los borradores de sombra", (a, b) =>
    lector
      .from("agent_shadow_drafts")
      .select(COLUMNAS_DE_BORRADOR)
      .gte("created_at", desde)
      .lte("created_at", hasta)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(a, b) as unknown as PromiseLike<ResultadoDeLectura<FilaDeBorradorLeida[]>>
  );
  const borradores = filasLeidas.map(aBorrador);

  // --- Revisiones humanas, en lotes de 100 ---------------------------------
  const reviews: { draft_id: string; veredicto: string; error_tipo: string | null; reviewed_at: string }[] = [];
  for (const lote of lotes(
    borradores.map((b) => b.id),
    TAMANO_DE_LOTE
  )) {
    const { data, error } = await lector.from("shadow_reviews").select("draft_id, veredicto, error_tipo, reviewed_at").in("draft_id", lote);
    if (error) throw new Error(`No se pudieron leer las revisiones humanas: ${error.message}`);
    reviews.push(...(data ?? []));
  }

  // --- Ventas: conversación → contacto → órdenes ---------------------------
  const contactoDe = new Map<string, string>();
  for (const lote of lotes([...new Set(filasLeidas.map((f) => f.conversation_id))], TAMANO_DE_LOTE)) {
    const { data, error } = await lector.from("conversations").select("id, contact_id").in("id", lote);
    if (error) throw new Error(`No se pudieron leer las conversaciones: ${error.message}`);
    for (const c of data ?? []) if (c.contact_id) contactoDe.set(c.id, c.contact_id);
  }
  const ordenesDe = new Map<string, OrdenDeContacto[]>();
  const primerBorrador = filasLeidas[0]?.created_at ?? null;
  if (primerBorrador !== null) {
    for (const lote of lotes([...new Set(contactoDe.values())], TAMANO_DE_LOTE)) {
      const ordenes = await leerPaginado<FilaDeOrden>("las órdenes", (a, b) =>
        lector
          .from("orders")
          .select("id, contact_id, purchased_at, order_items(product_id)")
          .in("contact_id", lote)
          .gte("purchased_at", primerBorrador)
          .order("purchased_at", { ascending: true })
          .order("id", { ascending: true })
          .range(a, b) as unknown as PromiseLike<ResultadoDeLectura<FilaDeOrden[]>>
      );
      for (const o of ordenes) {
        const lista = ordenesDe.get(o.contact_id) ?? [];
        lista.push({
          compradaMs: Date.parse(o.purchased_at),
          productIds: (o.order_items ?? []).map((i) => i.product_id).filter((x): x is string => typeof x === "string"),
        });
        ordenesDe.set(o.contact_id, lista);
      }
    }
  }

  // --- Revisión de cada borrador -------------------------------------------
  const filas: FilaDeReporte[] = borradores.map((borrador, i) => {
    const contacto = contactoDe.get(filasLeidas[i].conversation_id);
    const inicioMs = Date.parse(borrador.createdAt);
    const vendidos = new Set<string>();
    for (const o of ordenesDe.get(contacto ?? "") ?? []) {
      if (o.compradaMs >= inicioMs && o.compradaMs <= inicioMs + VENTANA_DE_VENTA_DIAS * DIA_MS) for (const id of o.productIds) vendidos.add(id);
    }
    const revision = revisarBorrador(borrador);
    const venta = contrastarConVenta(borrador, vendidos);
    return { borrador, revision, venta, idsVendidos: [...vendidos], revisar: paraRevisar(revision, borrador.id, venta) };
  });

  // --- Resumen (sin textos) -------------------------------------------------
  const porRegla: Record<string, number> = {};
  for (const f of filas) for (const h of f.revision.hallazgos) porRegla[h.regla] = (porRegla[h.regla] ?? 0) + 1;
  const cuenta = (veredicto: RevisionAutomatica["veredicto"]) => filas.filter((f) => f.revision.veredicto === veredicto).length;
  const idsDeBusqueda = new Set(filas.filter((f) => f.revision.veredicto !== "no_aplica").map((f) => f.borrador.id));
  const humanasDeBusqueda = reviews.filter((r) => idsDeBusqueda.has(r.draft_id));
  const resumen: ResumenDeAutorrevision = {
    version: AUTORREVISION_VERSION,
    desde,
    hasta,
    borradores: filas.length,
    aplica: idsDeBusqueda.size,
    limpio: cuenta("limpio"),
    dudoso: cuenta("dudoso"),
    falla: cuenta("falla"),
    porRegla,
    venta: {
      aciertos: filas.filter((f) => f.venta === "acierto").length,
      discrepancias: filas.filter((f) => f.venta === "discrepancia").length,
    },
    muestra: filas.filter((f) => f.revision.veredicto === "limpio" && enMuestraHumana(f.borrador.id)).length,
    humanas: humanasDeBusqueda.length,
  };

  // --- Estado del entrenamiento --------------------------------------------
  const creadoEn = new Map(filas.map((f) => [f.borrador.id, f.borrador.createdAt]));
  const corridas = await lector
    .from("seba_entrenamiento_corridas")
    .select("created_at, resumen")
    .eq("tipo", "reproduccion")
    .order("created_at", { ascending: false })
    .limit(1);
  if (corridas.error) throw new Error(`No se pudo leer la última reproducción: ${corridas.error.message}`);
  const entrada: EntradaDeEntrenamiento = {
    inicio: inicio ?? desde,
    reinicios,
    ahora: hasta,
    vivo: filas.map((f) => ({ createdAt: f.borrador.createdAt, veredicto: f.revision.veredicto })),
    reproduccion: leerReproduccion(corridas.data?.[0]),
    humanas: humanasDeBusqueda.map((r) => ({
      draftCreatedAt: creadoEn.get(r.draft_id) ?? hasta,
      veredicto: r.veredicto as "igual" | "cambio_menor" | "no",
      errorTipo: r.error_tipo,
    })),
  };
  const estado = evaluarEntrenamiento(entrada);

  // --- Costo ----------------------------------------------------------------
  let costoUsd: number | null = null;
  const precios = await lector.from("model_pricing").select("model, input_price_per_million, output_price_per_million");
  if (!precios.error && precios.data) {
    const tarifas = new Map(
      precios.data.map((p) => [p.model, { entrada: Number(p.input_price_per_million), salida: Number(p.output_price_per_million) }])
    );
    costoUsd = Math.round(filasLeidas.reduce((suma, f) => suma + costoDelBorrador(f, tarifas), 0) * 10_000) / 10_000;
  }

  // --- Nombres de lo vendido en las discrepancias (lectura; si falla, quedan los ids) -----
  const nombresDeProductos: Record<string, string> = {};
  const idsAMirar = [...new Set(filas.filter((f) => f.venta === "discrepancia").flatMap((f) => f.idsVendidos))].slice(0, 200);
  for (const lote of lotes(idsAMirar, TAMANO_DE_LOTE)) {
    const { data } = await lector.from("products").select("id, name").in("id", lote);
    for (const p of data ?? []) nombresDeProductos[p.id] = p.name;
  }

  // --- Reporte y fila de resumen ---------------------------------------------
  const archivo = path.join("privado", "seba-v2", nombreDeArchivo(deps.ahora));
  await deps.escribirArchivo(
    archivo,
    reporteMarkdown({ generadoEn: deps.ahora, desde, hasta, filas, resumen, estado, nombresDeProductos, costoUsd })
  );
  await deps.escritor.insertarCorrida({ tipo: "autorrevision", resumen, costo_usd: costoUsd });

  return { resumen, estado, archivo, costoUsd, borradores: filas.length };
}

/** Mapea el `resumen` de la última corrida `reproduccion`; una forma inesperada → `null` (el gate pide una nueva). */
function leerReproduccion(fila: { created_at: string; resumen: unknown } | undefined): EntradaDeEntrenamiento["reproduccion"] {
  if (!fila || !esObjeto(fila.resumen)) return null;
  const r = fila.resumen;
  const numero = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const fallas = numero(r.fallas);
  const casosVenta = numero(r.casosVenta);
  const ventaCotizados = numero(r.ventaCotizados);
  const ventaAciertos = numero(r.ventaAciertos);
  const descartados = numero(r.descartados);
  if (fallas === null || casosVenta === null || ventaCotizados === null || ventaAciertos === null || descartados === null) return null;
  return { createdAt: fila.created_at, fallas, casosVenta, ventaCotizados, ventaAciertos, descartados };
}
