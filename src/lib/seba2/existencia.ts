// ---------------------------------------------------------------------------
// ¿El texto afirma o niega que hay existencia de un repuesto? (T1 del plan «Seba
// v2 entrena 48 h en la sombra», 29/11/2026).
//
// Hueco que cierra: ninguna guarda frenaba «sí lo tenemos» / «hay disponible»
// cuando el turno NO había encontrado nada con stock (p. ej. el plan «texto»,
// donde el modelo contesta sin haber buscado). La regla del operador es que
// Seba solo afirma existencia si la búsqueda DE ESE TURNO la encontró; este
// módulo solo reconoce la afirmación, la decisión la toma `guardas.ts`.
//
// Módulo PURO (sin imports): comparar sin tildes ni mayúsculas, oración por
// oración. Una pregunta («¿hay algo más…?») no afirma ni niega, y lo negado
// («no tenemos», «ya no queda») tampoco afirma. Las excepciones —«tenemos
// envío», «hay que…», «estoy disponible para ayudarte»— están fijadas con
// casos en `existencia.test.ts`: lo que nombra un servicio de la tienda no es
// existencia de un producto.
// ---------------------------------------------------------------------------

const MARCAS_COMBINANTES = /[̀-ͯ]/g;

function plano(texto: string): string {
  return texto.normalize("NFD").replace(MARCAS_COMBINANTES, "").toLowerCase();
}

interface Oracion {
  /** El trozo del texto ORIGINAL. */
  original: string;
  esPregunta: boolean;
}

/**
 * Parte el texto en oraciones por `.`, `!`, `?` y saltos de línea. Un punto
 * entre dígitos («$12.50») no parte. Dentro de una oración, lo que sigue a un
 * «¿» es una pregunta y lo que lo precede («Sí lo tenemos, ¿para qué moto
 * es?») es una afirmación aparte: una pregunta de seguimiento no puede
 * esconder la afirmación que la antecede.
 */
function oraciones(texto: string): Oracion[] {
  const salida: Oracion[] = [];
  for (const linea of texto.split(/\n+/)) {
    for (const segmento of linea.split(/(?<=[.!?])\s+/)) {
      if (segmento.trim() === "") continue;
      const trozos = segmento.split("¿");
      trozos.forEach((trozo, i) => {
        if (trozo.trim() === "") return;
        const esPrimero = i === 0;
        // Todo trozo posterior a un «¿» es pregunta; el primero lo es solo si termina en «?» (pregunta sin «¿»).
        const esPregunta = !esPrimero || /\?\s*$/.test(trozo);
        salida.push({ original: trozo, esPregunta });
      });
    }
  }
  return salida;
}

// Lo que sigue a «tenemos»/«contamos con»/«hay» y NO es un producto: un
// servicio, una forma de pago, un trámite («tenemos que…», «hay que…»).
const NO_ES_PRODUCTO = String.raw`(?:(?:el|un|una|nuestro|nuestra)\s+)?(?:servicio\s+de\s+)?(?:envios?|delivery|domicilio|tienda|local|sucursal|horarios?|pagos?|pago\s+movil|transferencias?|zelle|binance|cashea|formas?\s+de\s+pago|metodos?\s+de\s+pago|opciones\s+de\s+pago|garantia|redes|promociones?|descuentos?)\b|que\b`;

// «hay» a secas afirma («hay 3», «hay en azul»), salvo estas construcciones.
const NO_ES_EXISTENCIA_TRAS_HAY = String.raw`(?:${NO_ES_PRODUCTO})|(?:algo|alguna|alguno|alguien|dudas?|problema|inconveniente|forma|manera|otra|otro)\b`;

const FICHAS: readonly RegExp[] = [
  new RegExp(String.raw`\btenemos\b(?!\s+(?:${NO_ES_PRODUCTO}))`, "g"),
  new RegExp(String.raw`\bcontamos\s+con\b(?!\s+(?:${NO_ES_PRODUCTO}))`, "g"),
  new RegExp(String.raw`\bhay\b(?!\s+(?:${NO_ES_EXISTENCIA_TRAS_HAY}))`, "g"),
  /\b(?:lo|la|los|las)\s+tengo\b/g,
  // «estoy/estamos disponible(s) para ayudarte» es disponibilidad de la persona, no del producto.
  /(?<!\b(?:estoy|estamos|estaremos|estare|seguimos|quedamos|quedo)\s+(?:siempre\s+)?)\bdisponibles?\b(?!\s+para\b)/g,
  /\ben\s+existencia\b/g,
  // «queda(n)» solo cuando le sigue una cantidad: «queda pendiente» o «queda confirmado» no hablan de stock.
  /\bqueda(?:n)?\b(?=\s+(?:\d|un\b|una\b|uno\b|unos\b|unas\b|solo\b|solamente\b|apenas\b|poc\w+|unic\w+|ultim\w+|existencia\b|stock\b|disponibles?\b))/g,
  /\bnos\s+(?:llego|llegaron)\b/g,
  /\b(?:lo|la|los|las)\s+manejamos\b/g,
];

// «no» (o «nunca»/«jamás») hasta tres palabras antes del calce: «no lo tenemos», «no hay ninguno disponible».
const NEGADO_ANTES = /\b(?:no|nunca|jamas)\b(?:\s+\S+){0,3}\s*$/;

// «te confirmo si lo tenemos», «voy a revisar si hay»: condicional, no afirma. Sin tilde («si») y con ella («sí»)
// se ven igual una vez normalizado el texto, así que lo que los separa es el verbo de verificar que lo precede.
const CONDICIONAL_ANTES =
  /\b(?:confirm\w*|saber|sabes|sepa\w*|ver|veo|vea\w*|revis\w*|verific\w*|consult\w*|pregunt\w*|avis\w*|averigu\w*|mir\w*|chequ\w*)\b(?:\s+\S+){0,4}?\s+si\s+(?:(?:lo|la|los|las|nos|te)\s+)*$/;

// Una oración se evalúa por cláusulas: «no tenemos el rojo, pero sí lo tenemos en azul» afirma lo segundo.
const SEPARADOR_DE_CLAUSULAS = /[,;:]|\b(?:pero|sino|aunque)\b/;

function afirmaLaOracion(original: string): boolean {
  for (const clausula of plano(original).split(SEPARADOR_DE_CLAUSULAS)) {
    for (const ficha of FICHAS) {
      for (const calce of clausula.matchAll(new RegExp(ficha.source, ficha.flags))) {
        const antes = clausula.slice(0, calce.index);
        if (NEGADO_ANTES.test(antes)) continue;
        if (CONDICIONAL_ANTES.test(antes)) continue;
        return true;
      }
    }
  }
  return false;
}

/** La primera oración (texto ORIGINAL, sin la coma final) que afirma que hay existencia, o `null`. */
export function oracionQueAfirmaExistencia(texto: string): string | null {
  for (const oracion of oraciones(texto)) {
    if (oracion.esPregunta) continue;
    if (afirmaLaOracion(oracion.original)) return oracion.original.trim().replace(/[,;:\s]+$/, "");
  }
  return null;
}

export function afirmaExistencia(texto: string): boolean {
  return oracionQueAfirmaExistencia(texto) !== null;
}

const NEGACIONES: readonly RegExp[] = [
  /\bno\s+(?:(?:lo|la|los|las|nos)\s+)?(?:tenemos|tengo|hay|manejamos)\b/,
  /\bagotad[oa]s?\b/,
  /\bno\s+(?:nos\s+)?quedan?\b/,
  /\bno\s+esta(?:n)?\s+disponibles?\b/,
  /\bsin\s+existencia\b/,
];

/** ¿Alguna oración (no pregunta) dice que NO hay existencia? */
export function niegaExistencia(texto: string): boolean {
  return oraciones(texto).some(
    (oracion) => !oracion.esPregunta && NEGACIONES.some((patron) => patron.test(plano(oracion.original)))
  );
}
