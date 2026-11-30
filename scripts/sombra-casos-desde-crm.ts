// ---------------------------------------------------------------------------
// Casos del arnés de turnos desde chats REALES del CRM (T6 de «Seba v2 entrena 48 h en
// la sombra», 29/11/2026).
//
// Qué hace. Arma casos de `privado/seba-v2/crm-<fecha>.jsonl` —el mismo formato que
// parsea `arnes-turnos-v2.caso.ts`— para que el arnés de turnos corra el turno REAL de
// Seba v2 sobre lo que de verdad pidieron los clientes:
//
//   - `venta`: una conversación que terminó en un envío a SAINT (un borrador `creado`,
//     de un carrito o de un presupuesto). El producto del borrador es la respuesta
//     correcta (`esperado.productosValidos` = sus `saint_code`). El caso se corta en la
//     PRIMERA ráfaga del cliente, dentro de las 72 h previas a `creado_en`, que habla de
//     lo que se vendió: lo que el cliente dijo todavía sin que nadie le hubiera
//     respondido.
//   - `sin_atender`: un chat abierto, esperando respuesta, cuya última ráfaga pide un
//     producto. Sin `esperado`: sirve para ver qué haría Seba y medirlo con las reglas
//     de `autorrevision.ts`.
//
// Los casos NO llevan `categoria`: el catálogo no tiene familias configuradas y nada se
// niega por familia. El id es `venta-<hash>` / `sin-atender-<hash>`: nunca el teléfono ni
// el id de la conversación (el hash es de uno o dos ids y no se puede invertir a ojo).
// El texto de los clientes SOLO vive en el `.jsonl` (`privado/`, ignorado por git).
//
// Solo lectura sobre la base (`lector` es el espía del arnés en la corrida real). Módulo
// sin `server-only` ni lectura de entorno: se prueba en la suite normal con un cliente
// falso (`sombra-casos-desde-crm.test.ts`); el punto de entrada real es
// `sombra-casos-desde-crm.run.test.ts`.
//
// Fuente de las ventas: SAINT (`liminal.saint_borradores` en estado `creado`), por la RPC
// `ventas_saint_para_reproduccion(p_desde)` (migración `20261130010000`, 30/11/2026).
// PostgREST no expone `liminal`, y la RPC `borradores_saint` no sirve: devuelve el último
// envío de cada origen SIN sus renglones. `orders`/`order_items` NO se usan: están vacías
// en producción desde siempre (reporte del VPS del 29/11/2026), así que la primera versión
// de este generador no tenía una sola venta que reproducir. Ojo: un borrador `creado` es una
// factura EN ESPERA en SAINT, no cobrada; es lo más parecido a una venta que existe. Esta RPC
// es la única que el cliente de la corrida real (`sombra-casos-desde-crm.run.test.ts`) tiene
// permitida.
// ---------------------------------------------------------------------------
import { createHash } from "node:crypto";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CUSTOMER_BURST_GAP_MINUTES } from "@/lib/ai/history-line";
import type { Database } from "@/lib/supabase/database.types";
import { nombreContieneTermino, terminosDeProducto } from "./arnes-turnos-v2.chequeos";

type Cliente = SupabaseClient<Database>;

const MIN_MS = 60_000;
const HORA_MS = 3_600_000;
const DIA_MS = 86_400_000;
/** Cuánto antes de la compra se busca la ráfaga que pidió lo vendido. */
export const VENTANA_DE_VENTA_HORAS = 72;
/** Un chat «sin atender» solo cuenta si el cliente escribió en los últimos 7 días. */
export const VENTANA_SIN_ATENDER_DIAS = 7;
/** Mensajes de historial que se guardan en un caso (los más cercanos al corte). */
export const MAX_HISTORIAL = 40;
/** Cuántos mensajes de una conversación se leen (los más recientes hasta el límite). */
const MAX_MENSAJES_LEIDOS = 400;
const TAMANO_DE_PAGINA = 500;
const TAMANO_DE_LOTE = 100;
/** Caracas es UTC-4 todo el año (sin horario de verano). */
const CARACAS_MS = -4 * HORA_MS;

// ------------------------------- Entorno ------------------------------------

export interface EntornoDeCasos {
  url: string;
  llave: string;
  dias: number;
  maxCasos: number;
  maxSinAtender: number;
}

function enteroPositivo(env: Record<string, string | undefined>, nombre: string, porOmision: number): number {
  const crudo = env[nombre]?.trim();
  if (crudo === undefined || crudo === "") return porOmision;
  if (!/^[0-9]+$/.test(crudo) || Number(crudo) < 1) throw new Error(`${nombre} tiene que ser un entero positivo (llegó «${crudo}»).`);
  return Number(crudo);
}

/**
 * Lee el entorno. Sin la URL o la llave FALLA, nunca se salta: un entrenamiento sin casos reales no puede
 * parecer «verde». Un valor numérico mal escrito también lanza (se ignoraría en silencio y la corrida leería
 * más o menos de lo que se pidió).
 */
export function leerEntornoDeCasos(env: Record<string, string | undefined>): EntornoDeCasos {
  const faltan = ["SOMBRA_SUPABASE_URL", "SOMBRA_SUPABASE_KEY"].filter((nombre) => !env[nombre]);
  if (faltan.length > 0) {
    throw new Error(
      `Falta ${faltan.join(" y ")} en el entorno: el generador de casos no puede correr sin la URL de la base y la ` +
        `llave service_role. Ver la cabecera de scripts/sombra-casos-desde-crm.run.test.ts.`
    );
  }
  return {
    url: env.SOMBRA_SUPABASE_URL as string,
    llave: env.SOMBRA_SUPABASE_KEY as string,
    dias: enteroPositivo(env, "SOMBRA_DIAS", 30),
    maxCasos: enteroPositivo(env, "SOMBRA_MAX_CASOS", 150),
    maxSinAtender: enteroPositivo(env, "SOMBRA_MAX_SIN_ATENDER", 50),
  };
}

// ------------------------------- Formato ------------------------------------

/** `crm-AAAA-MM-DD-HHmm.jsonl` con la hora de Caracas (la misma convención que `autorrevision-*.md`). */
export function nombreDeArchivo(ahora: Date): string {
  const c = new Date(ahora.getTime() + CARACAS_MS).toISOString();
  return `crm-${c.slice(0, 10)}-${c.slice(11, 13)}${c.slice(14, 16)}.jsonl`;
}

function hashCorto(...partes: string[]): string {
  return createHash("sha256").update(partes.join(":")).digest("hex").slice(0, 10);
}

// ------------------------------- Ráfagas ------------------------------------

/** Un mensaje del chat ya reducido a lo que el generador usa (sin notas internas ni eventos de sistema). */
export interface MensajeDeCrm {
  ms: number;
  de: "cliente" | "asesor" | "seba";
  /** `null` = no trae texto (una foto sin pie, una reacción): cuenta para agrupar, no aporta línea. */
  texto: string | null;
}

export interface RafagaDeCliente {
  /** Índices (inclusivos) del primer y el último mensaje del cliente de la ráfaga. */
  desde: number;
  hasta: number;
  msInicio: number;
  msFin: number;
  /** Las líneas con texto, en orden. */
  textos: string[];
}

/**
 * Las ráfagas del cliente: mensajes entrantes consecutivos SIN una respuesta saliente en medio y con un hueco de a
 * lo sumo `CUSTOMER_BURST_GAP_MINUTES` (10) entre uno y el siguiente — la misma regla de `customerBurst`
 * (`history-line.ts`), para que el caso reproduzca exactamente la ráfaga que el turno derivaría. Recibe los mensajes
 * en orden cronológico.
 */
export function agruparRafagas(mensajes: readonly MensajeDeCrm[]): RafagaDeCliente[] {
  const rafagas: RafagaDeCliente[] = [];
  let actual: RafagaDeCliente | null = null;
  mensajes.forEach((m, i) => {
    if (m.de !== "cliente") {
      actual = null;
      return;
    }
    if (actual !== null && m.ms - actual.msFin <= CUSTOMER_BURST_GAP_MINUTES * MIN_MS) {
      actual.hasta = i;
      actual.msFin = m.ms;
      if (m.texto !== null) actual.textos.push(m.texto);
      return;
    }
    actual = { desde: i, hasta: i, msInicio: m.ms, msFin: m.ms, textos: m.texto !== null ? [m.texto] : [] };
    rafagas.push(actual);
  });
  return rafagas;
}

// ------------------------------- Lecturas -----------------------------------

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
async function leerPaginado<T>(que: string, leer: (desde: number, hasta: number) => PromiseLike<ResultadoDeLectura<T[]>>): Promise<T[]> {
  const filas: T[] = [];
  for (let desde = 0; ; desde += TAMANO_DE_PAGINA) {
    const { data, error } = await leer(desde, desde + TAMANO_DE_PAGINA - 1);
    if (error) throw new Error(`No se pudo leer ${que}: ${error.message}`);
    const pagina = data ?? [];
    filas.push(...pagina);
    if (pagina.length < TAMANO_DE_PAGINA) return filas;
  }
}

/** Una fila de `ventas_saint_para_reproduccion`: un borrador SAINT `creado` con sus renglones. */
interface FilaDeVenta {
  id: string;
  creado_en: string;
  origen: string;
  conversation_id: string | null;
  contact_id: string | null;
  items: { codprod?: unknown; cantidad?: unknown }[] | null;
}

/** Los `codprod` de un borrador: strings no vacíos, recortados y sin repetir. */
function codigosDe(venta: FilaDeVenta): string[] {
  if (!Array.isArray(venta.items)) return [];
  const codigos = venta.items.map((i) => (typeof i?.codprod === "string" ? i.codprod.trim() : "")).filter((c) => c !== "");
  return [...new Set(codigos)];
}

interface FilaDeMensaje {
  id: string;
  created_at: string;
  direction: string;
  sender_type: string;
  content: string | null;
  message_type: string;
  is_internal_note: boolean;
}

/**
 * Los mensajes de una conversación en orden cronológico, sin notas internas, eventos de sistema ni `unsupported`
 * (el turno tampoco los ve: `historyLine` los descarta). `hasta` (ISO) corta lo posterior a la venta (`creado_en`).
 */
async function leerMensajes(lector: Cliente, conversacion: string, hasta: string | null): Promise<MensajeDeCrm[]> {
  let consulta = lector
    .from("messages")
    .select("id, created_at, direction, sender_type, content, message_type, is_internal_note")
    .eq("conversation_id", conversacion);
  if (hasta !== null) consulta = consulta.lte("created_at", hasta);
  const { data, error } = (await consulta
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MAX_MENSAJES_LEIDOS)) as unknown as ResultadoDeLectura<FilaDeMensaje[]>;
  if (error) throw new Error(`No se pudieron leer los mensajes de una conversación: ${error.message}`);

  const salida: MensajeDeCrm[] = [];
  for (const fila of [...(data ?? [])].reverse()) {
    if (fila.is_internal_note || fila.sender_type === "system" || fila.message_type === "unsupported") continue;
    const de: MensajeDeCrm["de"] = fila.direction === "inbound" ? "cliente" : fila.sender_type === "ai" ? "seba" : "asesor";
    const texto = fila.content?.trim() ? fila.content.trim() : null;
    salida.push({ ms: Date.parse(fila.created_at), de, texto });
  }
  return salida;
}

// ------------------------------- Armado de casos ----------------------------

interface CasoGenerado {
  id: string;
  fuente: "venta" | "sin_atender";
  historial: { de: "cliente" | "asesor" | "seba"; texto: string; haceMin: number }[];
  rafaga: string[];
  estado: null;
  esperado: { productosValidos?: string[] };
}

/**
 * Todo lo anterior a la ráfaga (hasta `MAX_HISTORIAL` mensajes con texto, los más cercanos al corte), con
 * `haceMin` medido desde el INICIO de la ráfaga —que el arnés fecha «ahora»—. Mínimo 1: el arnés rechaza menos.
 * El hueco de más de 10 minutos con el último mensaje del cliente lo garantiza el propio agrupado, así que el
 * historial nunca se fusiona con la ráfaga.
 */
function historialAntesDe(mensajes: readonly MensajeDeCrm[], rafaga: RafagaDeCliente): CasoGenerado["historial"] {
  return mensajes
    .slice(0, rafaga.desde)
    .filter((m): m is MensajeDeCrm & { texto: string } => m.texto !== null)
    .slice(-MAX_HISTORIAL)
    .map((m) => ({
      de: m.de,
      texto: m.texto,
      haceMin: Math.max(1, Math.round(((rafaga.msInicio - m.ms) / MIN_MS) * 100) / 100),
    }));
}

/** ¿La ráfaga habla de lo vendido? Algún término de producto suyo está en el nombre de algún producto vendido. */
function hablaDeLoVendido(rafaga: RafagaDeCliente, nombres: readonly string[]): boolean {
  return terminosDeProducto(rafaga.textos).some((termino) => nombres.some((nombre) => nombreContieneTermino(nombre, termino)));
}

// ------------------------------- La corrida ---------------------------------

export interface DepsDeCasos {
  /** En la corrida real, el espía de solo lectura del arnés. */
  lector: SupabaseClient;
  ahora: Date;
  dias: number;
  maxCasos: number;
  maxSinAtender: number;
  escribirArchivo(ruta: string, contenido: string): Promise<void>;
}

export interface ResultadoDeCasos {
  /** La ruta con la que se llamó a `escribirArchivo`. */
  archivo: string;
  venta: number;
  sinAtender: number;
  /** Ventas elegibles (con algún producto reconocido y un chat) para las que ninguna ráfaga de las 72 h previas calzó. */
  ventasSinCorte: number;
  /** Ventas con algún producto reconocido pero sin `conversation_id` ni `contact_id`: no hay chat donde buscar. */
  ventasSinChat: number;
}

export async function generarCasos(deps: DepsDeCasos): Promise<ResultadoDeCasos> {
  const lector = deps.lector as unknown as Cliente;
  const ahoraMs = deps.ahora.getTime();
  const casos: CasoGenerado[] = [];
  const conversacionesUsadas = new Set<string>();

  // --- Borradores SAINT `creado` de los últimos N días, los más recientes primero (orden de la RPC) ---
  // La RPC no está en `database.types.ts` (la migración llega con este mismo cambio): va sin el genérico.
  const { data: filasDeVenta, error: errorDeVentas } = (await deps.lector.rpc("ventas_saint_para_reproduccion", {
    p_desde: new Date(ahoraMs - deps.dias * DIA_MS).toISOString(),
  })) as unknown as ResultadoDeLectura<FilaDeVenta[]>;
  if (errorDeVentas) {
    throw new Error(
      `No se pudieron leer las ventas de SAINT: ${errorDeVentas.message}. Si la RPC no existe, falta aplicar la migración ` +
        `20261130010000_ventas_saint_para_reproduccion.sql.`
    );
  }
  const borradores = filasDeVenta ?? [];

  // --- Los productos vendidos: el `codprod` de SAINT es `products.saint_code`; el que no está se ignora ---
  const codigos = [...new Set(borradores.flatMap(codigosDe))];
  const productos = new Map<string, { saintCode: string; nombre: string }>();
  for (const lote of lotes(codigos, TAMANO_DE_LOTE)) {
    const { data, error } = await lector.from("products").select("id, saint_code, name").in("saint_code", lote);
    if (error) throw new Error(`No se pudieron leer los productos vendidos: ${error.message}`);
    for (const p of data ?? []) if (p.saint_code) productos.set(p.saint_code, { saintCode: p.saint_code, nombre: p.name });
  }
  const vendidosDe = (venta: FilaDeVenta) =>
    codigosDe(venta)
      .map((codigo) => productos.get(codigo))
      .filter((p): p is { saintCode: string; nombre: string } => p !== undefined);

  // --- Las conversaciones del contacto, solo para los borradores que no traen la suya --------------
  const contactos = [
    ...new Set(
      borradores
        .filter((b) => !b.conversation_id && b.contact_id && vendidosDe(b).length > 0)
        .map((b) => b.contact_id as string)
    ),
  ];
  const conversacionesDe = new Map<string, string[]>();
  for (const lote of lotes(contactos, TAMANO_DE_LOTE)) {
    const { data, error } = await lector.from("conversations").select("id, contact_id").in("contact_id", lote);
    if (error) throw new Error(`No se pudieron leer las conversaciones de los clientes: ${error.message}`);
    for (const c of data ?? []) {
      const lista = conversacionesDe.get(c.contact_id) ?? [];
      if (!lista.includes(c.id)) lista.push(c.id);
      conversacionesDe.set(c.contact_id, lista);
    }
  }

  // --- Casos `venta` ------------------------------------------------------------------------------
  let ventas = 0;
  let ventasSinCorte = 0;
  let ventasSinChat = 0;
  for (const venta of borradores) {
    if (ventas >= deps.maxCasos) break;
    const vendidos = vendidosDe(venta);
    if (vendidos.length === 0) continue; // sin ningún producto reconocido no hay respuesta correcta que medir

    // Su conversación si la trae; si no, las del contacto; sin ninguna de las dos no hay dónde buscar.
    let candidatas: string[];
    if (venta.conversation_id) candidatas = [venta.conversation_id];
    else if (venta.contact_id) candidatas = conversacionesDe.get(venta.contact_id) ?? [];
    else {
      ventasSinChat += 1;
      continue;
    }
    const libres = candidatas.filter((id) => !conversacionesUsadas.has(id));
    if (candidatas.length > 0 && libres.length === 0) continue; // su chat ya aportó un caso: una conversación, un caso

    const compraMs = Date.parse(venta.creado_en);
    const nombres = vendidos.map((p) => p.nombre);
    let armado = false;
    for (const conversacion of libres) {
      const mensajes = await leerMensajes(lector, conversacion, venta.creado_en);
      const corte = agruparRafagas(mensajes).find(
        (r) => r.msInicio >= compraMs - VENTANA_DE_VENTA_HORAS * HORA_MS && hablaDeLoVendido(r, nombres)
      );
      if (corte === undefined) continue;
      conversacionesUsadas.add(conversacion);
      casos.push({
        id: `venta-${hashCorto(conversacion, venta.id)}`,
        fuente: "venta",
        historial: historialAntesDe(mensajes, corte),
        rafaga: corte.textos,
        estado: null,
        esperado: { productosValidos: [...new Set(vendidos.map((p) => p.saintCode))] },
      });
      ventas += 1;
      armado = true;
      break;
    }
    if (!armado) ventasSinCorte += 1;
  }

  // --- Casos `sin_atender` -------------------------------------------------------------------------
  let sinAtender = 0;
  // `awaiting_reply` es una columna generada que `database.types.ts` aún no declara: esta consulta va sin el genérico.
  const sinTipos = deps.lector;
  const abiertas = await leerPaginado<{ id: string }>("las conversaciones sin atender", (a, b) =>
    sinTipos
      .from("conversations")
      .select("id")
      .eq("status", "open")
      .eq("awaiting_reply", true)
      .gte("last_customer_message_at", new Date(ahoraMs - VENTANA_SIN_ATENDER_DIAS * DIA_MS).toISOString())
      .order("last_customer_message_at", { ascending: false })
      .order("id", { ascending: false })
      .range(a, b) as unknown as PromiseLike<ResultadoDeLectura<{ id: string }[]>>
  );
  for (const { id: conversacion } of abiertas) {
    if (sinAtender >= deps.maxSinAtender) break;
    if (conversacionesUsadas.has(conversacion)) continue;
    const mensajes = await leerMensajes(lector, conversacion, null);
    const ultima = agruparRafagas(mensajes).at(-1);
    if (ultima === undefined || terminosDeProducto(ultima.textos).length === 0) continue;
    conversacionesUsadas.add(conversacion);
    casos.push({
      id: `sin-atender-${hashCorto(conversacion)}`,
      fuente: "sin_atender",
      historial: historialAntesDe(mensajes, ultima),
      rafaga: ultima.textos,
      estado: null,
      esperado: {},
    });
    sinAtender += 1;
  }

  const archivo = path.join("privado", "seba-v2", nombreDeArchivo(deps.ahora));
  await deps.escribirArchivo(archivo, casos.map((c) => JSON.stringify(c)).join("\n") + (casos.length > 0 ? "\n" : ""));
  return { archivo, venta: ventas, sinAtender, ventasSinCorte, ventasSinChat };
}
