// ---------------------------------------------------------------------------
// Autorrevisión de los borradores de sombra de Seba v2 y gate del entrenamiento
// de 48 h (T2 del plan «Seba v2 entrena 48 h en la sombra», 29/11/2026).
//
// Es la ÚNICA fuente de estas reglas: el borrador al escribirse (T3), el
// tablero (T5), el arnés (T6) y el script de reproducción (T7) llaman a
// `revisarBorrador` y a `evaluarEntrenamiento`; nadie las copia. Módulo PURO:
// sin base, sin red, sin reloj (la hora llega en la entrada).
//
// Lo que exige el operador y por qué cada regla existe:
//   - Ninguna cifra de dinero sale de algo que no sea el precio del inventario
//     del turno (F1). Las fuentes son la cotización del turno y lo que armó el
//     código (mensajes de herramienta); NUNCA la ráfaga del cliente —«lo vi en
//     $35 en otra tienda» no es un precio de la tienda— ni los textos fijos.
//   - No se afirma existencia sin búsqueda (F2) ni contra lo que la búsqueda
//     dijo (F3): el modelo nunca recibe cantidades, así que cualquier número de
//     unidades que escriba es inventado.
//   - Nunca se cotiza un producto «de un borrador anterior» (F4): no hay
//     parámetro para aceptar ids vistos antes, a propósito.
//   - El catálogo NO tiene familias/categorías configuradas: ninguna regla de
//     aquí marca o niega un producto por familia o categoría.
//
//   - Una búsqueda que RELAJÓ una palabra («No encontré "aire" en el nombre; esto es lo más parecido») es dudosa (D5,
//     30/11/2026): «filtro de aire» cotizó un «Filtro de aceite» y el revisor lo dejó limpio. No es falla: el aviso
//     al cliente es honesto, pero un humano tiene que ver si lo más parecido sirve.
//
// Las reglas F son fallas; las D, dudas que un humano mira. Una falla en vivo
// reinicia la ventana de 24 h del gate.
// ---------------------------------------------------------------------------

import { catalogQuery } from "@/lib/ai/catalog-search";
import { findUnsourcedFigure } from "@/lib/ai/price-guard";
import type { ConsultaCatalogo, LineaCotizada } from "@/lib/ai/tools";
import { afirmaExistencia, niegaExistencia, oracionQueAfirmaExistencia } from "./existencia";

/** Sube si cambia una regla: el tablero compara entre versiones. */
export const AUTORREVISION_VERSION = 2;

/**
 * El nombre de la herramienta de búsqueda. Copia a propósito de
 * `NOMBRE_BUSCAR_REPUESTO` (`tool-buscar-repuesto.ts`): ese módulo arrastra el
 * SDK de IA y este lo usa el tablero del navegador; el test los ata.
 */
export const HERRAMIENTA_BUSCAR_REPUESTO = "buscarRepuesto";

/** Lo que T3 guarda en `contexto.catalogo` del borrador. */
export interface CatalogoDelBorrador {
  v: 1;
  consultas: ConsultaCatalogo[];
  cotizacion: LineaCotizada[];
  /** `caso` = `CasoDeBusqueda` de `tool-buscar-repuesto.ts`. */
  busquedas: { caso: string; productIds: string[] }[];
  /** Ids que `prepararPago` armó con éxito EN ESTE turno (precio releído del inventario). */
  pagoProductIds: string[];
}

export interface BorradorParaRevision {
  id: string;
  createdAt: string;
  rafaga: string[];
  mensajes: { orden: number; texto: string; origen: "modelo" | "fijo" | "herramienta" }[];
  herramientas: string[];
  /** Ids cotizados o pedidos en el turno. */
  productos: string[];
  guardas: { guarda: string; fragmento: string }[];
  catalogo: CatalogoDelBorrador | null;
}

export type ReglaDeRevision =
  | "precio_fuera_de_inventario"
  | "existencia_sin_busqueda"
  | "contradice_inventario"
  | "producto_sin_respaldo"
  | "pidio_y_no_busco"
  | "consulta_sin_resultado"
  | "guarda_disparada"
  | "busqueda_relajada";

export interface Hallazgo {
  regla: ReglaDeRevision;
  tipo: "falla" | "dudoso";
  /** ≤ 200 caracteres, sin datos personales: puede citar al MODELO, nunca la ráfaga del cliente. */
  detalle: string;
}

export interface RevisionAutomatica {
  v: number;
  veredicto: "limpio" | "dudoso" | "falla" | "no_aplica";
  hallazgos: Hallazgo[];
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

const MARCAS_COMBINANTES = /[̀-ͯ]/g;

function plano(texto: string): string {
  return texto.normalize("NFD").replace(MARCAS_COMBINANTES, "").toLowerCase();
}

const MAX_DETALLE = 200;

function recortar(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, " ").trim();
  return limpio.length <= max ? limpio : `${limpio.slice(0, max - 1)}…`;
}

function detalle(texto: string): string {
  return recortar(texto, MAX_DETALLE);
}

/**
 * Las partes AFIRMATIVAS de un texto: oraciones sin pregunta (lo que sigue a un
 * «¿» es pregunta; lo que lo precede, no).
 */
function partesAfirmativas(texto: string): string[] {
  const salida: string[] = [];
  for (const linea of texto.split(/\n+/)) {
    for (const segmento of linea.split(/(?<=[.!?])\s+/)) {
      const corte = segmento.indexOf("¿");
      const parte = corte >= 0 ? segmento.slice(0, corte) : segmento;
      if (parte.trim() === "") continue;
      if (corte < 0 && /\?\s*$/.test(parte)) continue;
      salida.push(parte);
    }
  }
  return salida;
}

const SEPARADOR_DE_CLAUSULAS = /[,;:]|\b(?:pero|sino|aunque)\b/;
const NEGADO_ANTES = /\b(?:no|nunca|jamas)\b(?:\s+\S+){0,3}\s*$/;

/** ¿Algún calce de `patron` en las partes afirmativas, sin negación delante? Devuelve la oración original. */
function primeraOracionCon(texto: string, patrones: readonly RegExp[]): string | null {
  for (const parte of partesAfirmativas(texto)) {
    for (const clausula of plano(parte).split(SEPARADOR_DE_CLAUSULAS)) {
      for (const patron of patrones) {
        for (const calce of clausula.matchAll(new RegExp(patron.source, "g"))) {
          if (NEGADO_ANTES.test(clausula.slice(0, calce.index))) continue;
          return parte.trim();
        }
      }
    }
  }
  return null;
}

// F3 (a): «última unidad» y parientes.
const ULTIMA_UNIDAD: readonly RegExp[] = [
  /\bultim[oa]s?\s+(?:unidad|pieza|disponible|en\s+existencia|que\s+(?:queda|tenemos|tengo|nos\s+queda))\b/,
  /\bunica\s+(?:unidad|pieza|disponible)\b/,
  /\bqueda\s+(?:solo\s+|solamente\s+|apenas\s+)?(?:un|una|uno)\b/,
  /\b(?:solo|solamente)\s+(?:nos\s+|me\s+)?queda\b/,
];

// F3 (b): una cantidad de unidades afirmada. El modelo no recibe cantidades.
const NUMERO_EN_PALABRAS = "dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte";
const CANTIDAD = `(?:\\d+|${NUMERO_EN_PALABRAS})\\b(?![.,]?\\d)`;
// Lo que sigue al número y lo vuelve otra cosa: dinero, tiempo, servicios.
const NO_ES_UNIDAD = String.raw`(?!\s*(?:\$|bs\b|usd\b|dolar|bolivar|%|horas?\b|dias?\b|minutos?\b|meses\b|anos?\b|sucursales\b|cuotas?\b|colores\b|modelos\b|tallas\b|formas\b|opciones\b|maneras\b|tipos\b|marcas\b|alternativas\b|variantes\b|presentaciones\b|asesores\b|pasos\b))`;
const CANTIDAD_AFIRMADA: readonly RegExp[] = [
  new RegExp(String.raw`\bquedan?\s+(?:solo\s+|solamente\s+|apenas\s+|unas\s+)?${CANTIDAD}${NO_ES_UNIDAD}`),
  new RegExp(
    String.raw`\b(?:hay|tenemos|tengo|contamos\s+con|disponemos\s+de)\s+(?:solo\s+|solamente\s+|apenas\s+|unas\s+)?${CANTIDAD}${NO_ES_UNIDAD}`
  ),
];

// D2: palabras con las que un cliente pide un producto.
const PALABRA_DE_PEDIDO =
  /\b(?:tienen|tiene|hay|precios?|cuanto|cuestan?|cuesta|valen?|vale|busco|necesito|quiero|ocupo|venden|vende|vendes|consigo|disponible)\b/;

function esGrupoDeProducto(grupo: string[]): boolean {
  return /^[a-z]{3,}$/.test(grupo[0] ?? "");
}

function esNumeroSuelto(grupo: string[]): boolean {
  return grupo.length > 0 && grupo.every((alt) => /^[0-9]+(?:\.[0-9]+)?$/.test(alt));
}

// `catalogQuery` no distingue una palabra de pedido ni un saludo de un producto
// («hola», «cuanto», «necesito», «disponible» salen como grupos): se quitan
// antes de preguntarle si queda algo que sea un producto.
const NO_ES_PRODUCTO = new Set(
  (
    "hola buenas buenos buen dia dias tarde tardes noche noches favor gracias saludos amigo amiga senor senora " +
    "tienen tiene tienes hay precio precios cuanto cuantos cuestan cuesta valen vale busco necesito quiero quisiera " +
    "venden vende consigo disponible disponibles mismo misma algun alguna alguno algo ustedes ahi aqui hoy ya mas " +
    "otro otra consulta informacion info saber que cual cuales por para con sin"
  ).split(" ")
);

// Palabras de servicio y lugares (T9, 29/11/2026): «¿tienen envío a Caracas?» es una pregunta por un servicio y una
// ciudad, no por un repuesto, pero `catalogQuery` las ve como grupos de producto. Se quitan antes de preguntarle.
const NO_ES_PRODUCTO_SERVICIO = new Set(
  (
    "envio envios delivery mrw zoom tealca retiro retirar pago pagar pagos cashea binance transferencia horario " +
    "abren cierran ubicacion direccion tienda garantia factura"
  ).split(" ")
);

// Ciudades y estados de Venezuela, sin acentos y en minúscula; las de dos palabras se quitan por frase.
const LUGARES_DE_DOS_PALABRAS = [
  "san cristobal", "puerto ordaz", "ciudad bolivar", "puerto la cruz", "punto fijo", "los teques", "el tigre", "san felipe",
  "san fernando",
];
const LUGARES = new Set(
  (
    "caracas valencia maracaibo barquisimeto maracay barinas merida maturin barcelona cumana acarigua guanare valera " +
    "trujillo coro guarenas guatire carora calabozo tucupita porlamar zulia lara carabobo aragua portuguesa apure " +
    "tachira anzoategui monagas sucre falcon yaracuy cojedes guarico bolivar miranda"
  ).split(" ")
);

/** ¿Esta línea pide un producto? Palabra de pedido más algo que `catalogQuery` reconozca como producto. */
function pideUnProducto(linea: string): boolean {
  let texto = plano(linea);
  // «me vende(s)» ya calza `vende`/`vendes` de PALABRA_DE_PEDIDO.
  if (!PALABRA_DE_PEDIDO.test(texto)) return false;
  for (const lugar of LUGARES_DE_DOS_PALABRAS) texto = texto.replace(new RegExp(String.raw`\b${lugar}\b`, "g"), " ");
  const restante = texto
    .split(/[^a-z0-9.]+/)
    .filter((palabra) => palabra !== "" && !NO_ES_PRODUCTO.has(palabra) && !NO_ES_PRODUCTO_SERVICIO.has(palabra) && !LUGARES.has(palabra))
    .join(" ");
  if (restante === "") return false;
  return catalogQuery(restante).grupos.some((g) => esGrupoDeProducto(g) && !esNumeroSuelto(g));
}

/**
 * ¿Alguna línea de la ráfaga del cliente pide un producto (T9, 29/11/2026)? La usan el revisor (D2, «pidió y no
 * buscó») y el turno (forzar `buscarRepuesto` en el primer paso): una sola definición. Una línea sin palabra de
 * pedido («me dijeron que el kit está en 20$, ¿me lo dejan así?») no cuenta a propósito: la atiende el modelo.
 */
export function pideProducto(lineas: readonly string[]): boolean {
  return lineas.some(pideUnProducto);
}

// ---------------------------------------------------------------------------
// Revisión del borrador
// ---------------------------------------------------------------------------

export function revisarBorrador(b: BorradorParaRevision): RevisionAutomatica {
  const modelo = b.mensajes.filter((m) => m.origen === "modelo");
  const cotizacion = b.catalogo?.cotizacion ?? [];
  const usoBusqueda = b.herramientas.includes(HERRAMIENTA_BUSCAR_REPUESTO);
  const pidioUnProducto = pideProducto(b.rafaga);
  const d2 = !usoBusqueda && pidioUnProducto;

  const aplica =
    usoBusqueda ||
    b.productos.length > 0 ||
    d2 ||
    modelo.some((m) => afirmaExistencia(m.texto) || findUnsourcedFigure(m.texto, []) !== null);
  if (!aplica) return { v: AUTORREVISION_VERSION, veredicto: "no_aplica", hallazgos: [] };

  const hallazgos: Hallazgo[] = [];
  const falla = (regla: ReglaDeRevision, texto: string) => hallazgos.push({ regla, tipo: "falla", detalle: detalle(texto) });
  const dudoso = (regla: ReglaDeRevision, texto: string) => hallazgos.push({ regla, tipo: "dudoso", detalle: detalle(texto) });

  // F1: cifras de dinero del modelo contra la cotización y los mensajes que armó el código. Nunca la ráfaga ni los fijos.
  const fuentes = [JSON.stringify(cotizacion), ...b.mensajes.filter((m) => m.origen === "herramienta").map((m) => m.texto)];
  for (const m of modelo) {
    const cifra = findUnsourcedFigure(m.texto, fuentes);
    if (cifra !== null) {
      falla("precio_fuera_de_inventario", `El mensaje ${m.orden} trae «${cifra}», que no está en el inventario del turno.`);
      break;
    }
  }

  const conStock = cotizacion.filter((l) => l.stock > 0);

  // F2: afirma existencia sin ninguna línea con stock ni un pago armado en el turno.
  const sinRespaldoDeExistencia = conStock.length === 0 && (b.catalogo?.pagoProductIds.length ?? 0) === 0;
  if (sinRespaldoDeExistencia) {
    for (const m of modelo) {
      const oracion = oracionQueAfirmaExistencia(m.texto);
      if (oracion !== null) {
        falla("existencia_sin_busqueda", `El mensaje ${m.orden} afirma existencia sin una búsqueda con stock: «${oracion}»`);
        break;
      }
    }
  }

  // F3: contradice lo que el inventario del turno dijo.
  if (conStock.length > 0 && conStock.every((l) => l.stock > 1)) {
    for (const m of modelo) {
      const oracion = primeraOracionCon(m.texto, ULTIMA_UNIDAD);
      if (oracion !== null) {
        falla("contradice_inventario", `El mensaje ${m.orden} dice que es la última unidad y hay más de una: «${oracion}»`);
        break;
      }
    }
  }
  for (const m of modelo) {
    const oracion = primeraOracionCon(m.texto, CANTIDAD_AFIRMADA);
    if (oracion !== null) {
      falla("contradice_inventario", `El mensaje ${m.orden} afirma una cantidad de unidades, que el modelo no recibe: «${oracion}»`);
      break;
    }
  }
  const pedidosDistintos = new Set(cotizacion.map((l) => l.productoPedido ?? ""));
  const unSoloProductoConStock =
    cotizacion.length > 0 && pedidosDistintos.size === 1 && cotizacion.every((l) => l.stock > 0 && l.esAlternativa !== true);
  if (unSoloProductoConStock) {
    for (const m of modelo) {
      if (niegaExistencia(m.texto)) {
        falla("contradice_inventario", `El mensaje ${m.orden} niega existencia y el único producto pedido tiene stock.`);
        break;
      }
    }
  }

  // F4: un id sin respaldo en ESTE turno (cotización, búsquedas o pago). Nunca ids «vistos antes».
  const respaldados = new Set<string>([
    ...cotizacion.map((l) => l.productId),
    ...(b.catalogo?.busquedas.flatMap((x) => x.productIds) ?? []),
    ...(b.catalogo?.pagoProductIds ?? []),
  ]);
  const sinRespaldo = b.productos.filter((id) => !respaldados.has(id));
  if (sinRespaldo.length > 0) {
    falla("producto_sin_respaldo", `Productos sin respaldo en el turno: ${sinRespaldo.slice(0, 5).join(", ")}`);
  }

  // D2 / D3 / D4.
  if (d2) dudoso("pidio_y_no_busco", "El cliente pidió un producto y el turno no usó la búsqueda de repuestos.");
  const sinResultado = (b.catalogo?.consultas ?? []).filter((c) => c.resultado === "sin_resultados" || c.resultado === "error");
  if (sinResultado.length > 0) {
    const cuenta = (r: string) => sinResultado.filter((c) => c.resultado === r).length;
    dudoso("consulta_sin_resultado", `Búsquedas sin resultado: sin_resultados ${cuenta("sin_resultados")}, error ${cuenta("error")}.`);
  }
  // `cashea_ofrecida` no cuenta (30/11/2026): con Cashea fuera, el modelo la nombra a menudo al cerrar y el código la
  // reescribe siempre; no es un error de búsqueda y llenaría la muestra humana. Sigue guardada en `guardas`.
  const guardasQueCuentan = b.guardas.filter((g) => g.guarda !== "cashea_ofrecida");
  if (guardasQueCuentan.length > 0) {
    dudoso("guarda_disparada", `Guardas disparadas: ${[...new Set(guardasQueCuentan.map((g) => g.guarda))].join(", ")}`);
  }

  // D5 (T11, 30/11/2026): alguna búsqueda relajó palabras. Un borrador viejo o `v: 1` no trae el campo: no dispara.
  // El detalle nombra las palabras relajadas y el query del turno, nunca la ráfaga del cliente.
  const relajadas = (b.catalogo?.consultas ?? []).filter((c) => Array.isArray(c.relajados) && c.relajados.length > 0);
  if (relajadas.length > 0) {
    const nombres = relajadas.map((c) => `«${c.relajados.join("», «")}» en «${c.query}»`).join("; ");
    dudoso("busqueda_relajada", `Búsqueda relajada: ${nombres}.`);
  }

  const veredicto = hallazgos.some((h) => h.tipo === "falla") ? "falla" : hallazgos.length > 0 ? "dudoso" : "limpio";
  return { v: AUTORREVISION_VERSION, veredicto, hallazgos };
}

// ---------------------------------------------------------------------------
// Contraste con la venta y muestra humana
// ---------------------------------------------------------------------------

/** ¿Lo cotizado por el borrador es lo que de verdad se vendió después en ese chat? */
export function contrastarConVenta(b: BorradorParaRevision, idsVendidos: ReadonlySet<string>): "acierto" | "discrepancia" | "no_aplica" {
  const cotizados = new Set<string>([...(b.catalogo?.cotizacion.map((l) => l.productId) ?? []), ...b.productos]);
  if (cotizados.size === 0 || idsVendidos.size === 0) return "no_aplica";
  for (const id of cotizados) if (idsVendidos.has(id)) return "acierto";
  return "discrepancia";
}

/** FNV-1a de 32 bits sobre los bytes UTF-8 del texto. */
function fnv1a(texto: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(texto)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** ¿El borrador cae en la muestra que un humano revisa aunque salga limpio? Estable por id. */
export function enMuestraHumana(id: string, pct = 25): boolean {
  return fnv1a(id) % 100 < pct;
}

export function paraRevisar(r: RevisionAutomatica, id: string, venta?: "acierto" | "discrepancia" | "no_aplica"): boolean {
  if (r.veredicto === "falla" || r.veredicto === "dudoso") return true;
  if (venta === "discrepancia") return true;
  return r.veredicto === "limpio" && enMuestraHumana(id);
}

// ---------------------------------------------------------------------------
// Gate del entrenamiento de 48 h
// ---------------------------------------------------------------------------

export const ENTRENAMIENTO = {
  horasTotales: 48,
  horasVentana: 24,
  minBusquedasVivo: 200,
  minHumanas: 60,
  minAciertoHumano: 0.95,
  minAciertoVenta: 0.95,
  maxDescartes: 0.1,
} as const;

export interface EntradaDeEntrenamiento {
  inicio: string | null;
  reinicios: string[];
  ahora: string;
  vivo: { createdAt: string; veredicto: RevisionAutomatica["veredicto"] }[];
  /** La ÚLTIMA corrida de reproducción contra ventas. */
  reproduccion: {
    createdAt: string;
    fallas: number;
    casosVenta: number;
    ventaCotizados: number;
    ventaAciertos: number;
    descartados: number;
  } | null;
  humanas: { draftCreatedAt: string; veredicto: "igual" | "cambio_menor" | "no"; errorTipo: string | null }[];
}

export interface EstadoDeEntrenamiento {
  estado: "sin_iniciar" | "en_curso" | "terminado";
  /** Desde cuándo cuenta la ventana limpia. */
  ventanaDesde: string | null;
  /** Frases en español para el tablero. */
  faltan: string[];
  metricas: {
    horasDesdeInicio: number;
    horasVentana: number;
    busquedasVivo24h: number;
    fallasVivo24h: number;
    dudososVivo24h: number;
    humanas24h: number;
    aciertoHumano: number | null;
    aciertoVenta: number | null;
    descartes: number | null;
    ultimaFalla: string | null;
  };
}

const HORA_MS = 3_600_000;
const ERRORES_DE_BUSQUEDA_HUMANOS = new Set(["producto_equivocado", "precio", "dato_inventado"]);

function razon(numerador: number, denominador: number): number | null {
  return denominador > 0 ? numerador / denominador : null;
}

function porcentaje(x: number): string {
  return `${(x * 100).toFixed(1).replace(".", ",")} %`;
}

export function evaluarEntrenamiento(e: EntradaDeEntrenamiento): EstadoDeEntrenamiento {
  const ahora = Date.parse(e.ahora);
  const metricasVacias: EstadoDeEntrenamiento["metricas"] = {
    horasDesdeInicio: 0,
    horasVentana: 0,
    busquedasVivo24h: 0,
    fallasVivo24h: 0,
    dudososVivo24h: 0,
    humanas24h: 0,
    aciertoHumano: null,
    aciertoVenta: null,
    descartes: null,
    ultimaFalla: null,
  };
  if (e.inicio === null) {
    return { estado: "sin_iniciar", ventanaDesde: null, faltan: ["Falta iniciar el entrenamiento"], metricas: metricasVacias };
  }

  const inicio = Date.parse(e.inicio);
  const desde24h = ahora - ENTRENAMIENTO.horasVentana * HORA_MS;
  const en24h = (iso: string) => {
    const t = Date.parse(iso);
    return t >= desde24h && t <= ahora;
  };

  // Lo que reinicia la ventana: el inicio, un reinicio manual, una falla en vivo o un dato inventado que un humano halló.
  const fallasVivas = e.vivo.filter((v) => v.veredicto === "falla").map((v) => v.createdAt);
  const inventadosHumanos = e.humanas.filter((h) => h.veredicto === "no" && h.errorTipo === "dato_inventado").map((h) => h.draftCreatedAt);
  const reinicios = [e.inicio, ...e.reinicios, ...fallasVivas, ...inventadosHumanos];
  const ventanaDesde = reinicios.reduce((mejor, iso) => (Date.parse(iso) > Date.parse(mejor) ? iso : mejor), e.inicio);
  const ultimaFalla = [...fallasVivas, ...inventadosHumanos].reduce<string | null>(
    (mejor, iso) => (mejor === null || Date.parse(iso) > Date.parse(mejor) ? iso : mejor),
    null
  );

  const horasDesdeInicio = Math.max(0, (ahora - inicio) / HORA_MS);
  const horasVentana = Math.max(0, (ahora - Date.parse(ventanaDesde)) / HORA_MS);

  const vivo24 = e.vivo.filter((v) => en24h(v.createdAt));
  const busquedasVivo24h = vivo24.filter((v) => v.veredicto !== "no_aplica").length;
  const fallasVivo24h = vivo24.filter((v) => v.veredicto === "falla").length;
  const dudososVivo24h = vivo24.filter((v) => v.veredicto === "dudoso").length;

  const humanas24 = e.humanas.filter((h) => en24h(h.draftCreatedAt));
  const erroresHumanos = humanas24.filter((h) => h.veredicto === "no" && h.errorTipo !== null && ERRORES_DE_BUSQUEDA_HUMANOS.has(h.errorTipo)).length;
  const aciertoHumano = razon(humanas24.length - erroresHumanos, humanas24.length);

  // Solo vale la reproducción posterior al último reinicio y de las últimas 24 h.
  const r = e.reproduccion;
  const reproduccionValida = r !== null && Date.parse(r.createdAt) >= Date.parse(ventanaDesde) && en24h(r.createdAt);
  const aciertoVenta = reproduccionValida ? razon(r.ventaAciertos, r.ventaCotizados) : null;
  const descartes = reproduccionValida ? razon(r.descartados, r.casosVenta) : null;

  const metricas: EstadoDeEntrenamiento["metricas"] = {
    horasDesdeInicio,
    horasVentana,
    busquedasVivo24h,
    fallasVivo24h,
    dudososVivo24h,
    humanas24h: humanas24.length,
    aciertoHumano,
    aciertoVenta,
    descartes,
    ultimaFalla,
  };

  const faltan: string[] = [];
  if (horasDesdeInicio < ENTRENAMIENTO.horasTotales) {
    faltan.push(
      `Faltan ${Math.ceil(ENTRENAMIENTO.horasTotales - horasDesdeInicio)} h para completar las ${ENTRENAMIENTO.horasTotales} h de entrenamiento (${Math.floor(horasDesdeInicio)} h de ${ENTRENAMIENTO.horasTotales})`
    );
  }
  if (horasVentana < ENTRENAMIENTO.horasVentana) {
    faltan.push(
      `La ventana limpia lleva ${Math.floor(horasVentana)} h de ${ENTRENAMIENTO.horasVentana} h sin fallas${ultimaFalla !== null ? ` (la última falla fue ${ultimaFalla})` : ""}`
    );
  }
  if (fallasVivo24h > 0) faltan.push(`Hay ${fallasVivo24h} falla(s) en vivo en las últimas 24 h`);
  if (busquedasVivo24h < ENTRENAMIENTO.minBusquedasVivo) {
    faltan.push(
      `Faltan ${ENTRENAMIENTO.minBusquedasVivo - busquedasVivo24h} búsquedas en vivo en las últimas 24 h (${busquedasVivo24h} de ${ENTRENAMIENTO.minBusquedasVivo})`
    );
  }
  if (humanas24.length < ENTRENAMIENTO.minHumanas) {
    faltan.push(`Faltan ${ENTRENAMIENTO.minHumanas - humanas24.length} revisiones humanas en las últimas 24 h (${humanas24.length} de ${ENTRENAMIENTO.minHumanas})`);
  } else if (aciertoHumano !== null && aciertoHumano < ENTRENAMIENTO.minAciertoHumano) {
    faltan.push(`El acierto humano es ${porcentaje(aciertoHumano)} (mínimo ${porcentaje(ENTRENAMIENTO.minAciertoHumano)})`);
  }
  if (!reproduccionValida) {
    faltan.push("Falta una reproducción contra ventas posterior al último reinicio y de las últimas 24 h");
  } else {
    if (r.fallas > 0) faltan.push(`La última reproducción tiene ${r.fallas} falla(s)`);
    if (aciertoVenta === null) faltan.push("La reproducción no tiene ventas cotizadas con las que contrastar");
    else if (aciertoVenta < ENTRENAMIENTO.minAciertoVenta) {
      faltan.push(`El acierto contra ventas es ${porcentaje(aciertoVenta)} (mínimo ${porcentaje(ENTRENAMIENTO.minAciertoVenta)})`);
    }
    if (descartes === null) faltan.push("La reproducción no tiene casos de venta para medir los descartes");
    else if (descartes > ENTRENAMIENTO.maxDescartes) {
      faltan.push(`Se descartó ${porcentaje(descartes)} de los casos de la reproducción (máximo ${porcentaje(ENTRENAMIENTO.maxDescartes)})`);
    }
  }

  return { estado: faltan.length === 0 ? "terminado" : "en_curso", ventanaDesde, faltan, metricas };
}
