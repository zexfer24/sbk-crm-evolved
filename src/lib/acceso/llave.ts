import { describirEquipo } from "./tipo-equipo";
import { parseEstadoDeAcceso, type EstadoDeAcceso } from "./tipos";

// ---------------------------------------------------------------------------
// La llave del equipo, en el NAVEGADOR (T2, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026, sección 6.2).
//
// Cada navegador genera UNA vez un par ECDSA P-256 cuya llave privada es no
// extraíble (`extractable: false`): ni el propio JavaScript de la página puede
// leerla, solo firmar con ella. El par vive en IndexedDB (`sbk-acceso` /
// `llaves` / `equipo`). La huella que identifica al equipo es la de la llave
// PÚBLICA y la calcula el servidor; el servidor también decide si una sesión
// queda vinculada a ese equipo. Este archivo solo demuestra "yo tengo la
// privada de esta pública" firmando un reto fresco del servidor.
//
// Solo corre en el navegador: no importa nada `server-only`.
// ---------------------------------------------------------------------------

const BASE_DE_DATOS = "sbk-acceso";
const ALMACEN = "llaves";
const CLAVE = "equipo";

export type CodigoDeErrorDeVinculo = "sin_soporte" | "red" | "servidor";

/**
 * Por qué no se pudo vincular. Es DISTINTO de una respuesta válida con
 * `permitido: false` (un equipo pendiente o revocado no es un error: la
 * pantalla muestra su código). `status` es el HTTP del servidor, o 0 si no
 * hubo respuesta (`red`) o no se llegó a pedir (`sin_soporte`).
 */
export class ErrorDeVinculo extends Error {
  readonly status: number;
  readonly code: CodigoDeErrorDeVinculo;

  constructor(code: CodigoDeErrorDeVinculo, status: number, message: string) {
    super(message);
    this.name = "ErrorDeVinculo";
    this.code = code;
    this.status = status;
  }
}

function sinSoporte(detalle: string): ErrorDeVinculo {
  return new ErrorDeVinculo("sin_soporte", 0, `Este navegador no puede guardar la llave del equipo (${detalle}).`);
}

function comprobarSoporte(): void {
  if (typeof crypto === "undefined" || !crypto.subtle || typeof crypto.subtle.generateKey !== "function") {
    throw sinSoporte("sin crypto.subtle");
  }
  if (typeof indexedDB === "undefined" || !indexedDB) throw sinSoporte("sin IndexedDB");
}

// --- IndexedDB, lo mínimo ---------------------------------------------------

function abrirBase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let pedido: IDBOpenDBRequest;
    try {
      pedido = indexedDB.open(BASE_DE_DATOS, 1);
    } catch {
      reject(sinSoporte("no se pudo abrir IndexedDB"));
      return;
    }
    pedido.onupgradeneeded = () => {
      const db = pedido.result;
      if (!db.objectStoreNames.contains(ALMACEN)) db.createObjectStore(ALMACEN);
    };
    pedido.onsuccess = () => resolve(pedido.result);
    pedido.onerror = () => reject(sinSoporte("IndexedDB rechazó abrirse"));
  });
}

function esUnPar(valor: unknown): valor is CryptoKeyPair {
  const v = valor as Partial<CryptoKeyPair> | null | undefined;
  return !!v && typeof v === "object" && !!v.privateKey && !!v.publicKey;
}

function leerPar(db: IDBDatabase): Promise<CryptoKeyPair | null> {
  return new Promise((resolve, reject) => {
    const pedido = db.transaction(ALMACEN, "readonly").objectStore(ALMACEN).get(CLAVE);
    pedido.onsuccess = () => resolve(esUnPar(pedido.result) ? pedido.result : null);
    pedido.onerror = () => reject(sinSoporte("no se pudo leer la llave guardada"));
  });
}

/** `true` si se guardó; `false` si otra pestaña ya había guardado una (`ConstraintError`). */
function guardarPar(db: IDBDatabase, par: CryptoKeyPair): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ALMACEN, "readwrite");
    let existia = false;
    // `add` (no `put`): si dos pestañas generan una llave a la vez, la segunda
    // NO pisa a la primera; relee y se queda con la ganadora.
    const pedido = tx.objectStore(ALMACEN).add(par, CLAVE);
    pedido.onerror = (ev) => {
      if (pedido.error?.name === "ConstraintError") {
        existia = true;
        ev.preventDefault?.();
        return;
      }
      reject(sinSoporte("no se pudo guardar la llave"));
    };
    tx.oncomplete = () => resolve(!existia);
    tx.onabort = () => (existia ? resolve(false) : reject(sinSoporte("no se pudo guardar la llave")));
    tx.onerror = () => {
      /* lo resuelve onabort/oncomplete */
    };
  });
}

function pedirAlmacenamientoPersistente(): void {
  // Sin esperarlo y sin que un fallo lo note: en Chrome se concede solo, en
  // Firefox puede preguntar. Reduce las ganas del navegador de borrar la llave.
  try {
    const resultado = navigator.storage?.persist?.();
    if (resultado && typeof resultado.catch === "function") resultado.catch(() => {});
  } catch {
    /* nada que hacer */
  }
}

/**
 * El par de llaves de ESTE navegador: lo lee de IndexedDB o lo crea. Dos
 * pestañas (o dos llamadas) a la vez terminan con el mismo par. Lanza
 * `ErrorDeVinculo('sin_soporte')` si el navegador no ofrece WebCrypto o
 * IndexedDB.
 */
export async function obtenerLlave(): Promise<CryptoKeyPair> {
  comprobarSoporte();
  const db = await abrirBase();
  try {
    const existente = await leerPar(db);
    if (existente) return existente;

    // `extractable: false` hace NO exportable a la privada; por especificación
    // la pública siempre se puede exportar (la necesita el servidor).
    let nuevo: CryptoKeyPair;
    try {
      nuevo = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    } catch {
      throw sinSoporte("no se pudo generar la llave");
    }

    if (await guardarPar(db, nuevo)) {
      pedirAlmacenamientoPersistente();
      return nuevo;
    }
    const ganadora = await leerPar(db);
    if (!ganadora) throw sinSoporte("la llave guardada por otra pestaña no se puede leer");
    return ganadora;
  } catch (err) {
    if (err instanceof ErrorDeVinculo) throw err;
    throw sinSoporte("IndexedDB falló");
  } finally {
    db.close();
  }
}

// --- La ronda con el servidor ------------------------------------------------

function aBase64Url(bytes: ArrayBuffer): string {
  let binario = "";
  for (const b of new Uint8Array(bytes)) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function pedirJson(url: string, cuerpo?: unknown): Promise<unknown> {
  let respuesta: Response;
  try {
    respuesta = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: cuerpo === undefined ? undefined : { "Content-Type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorDeVinculo("red", 0, "No hubo conexión con el servidor.");
  }
  if (!respuesta.ok) {
    throw new ErrorDeVinculo("servidor", respuesta.status, `El servidor respondió ${respuesta.status}.`);
  }
  try {
    return await respuesta.json();
  } catch {
    throw new ErrorDeVinculo("servidor", respuesta.status, "El servidor respondió algo ilegible.");
  }
}

async function esBrave(): Promise<boolean> {
  try {
    const brave = (navigator as unknown as { brave?: { isBrave?: () => Promise<boolean> } }).brave;
    return (await brave?.isBrave?.()) === true;
  } catch {
    return false;
  }
}

/**
 * Demuestra ante el servidor qué equipo es este navegador y devuelve el
 * estado de acceso resultante. Pide un reto, lo firma con la llave que no se
 * puede exportar (ECDSA/SHA-256 sobre el UTF-8 de
 * `sbk-acceso:v1:<session_id>:<reto>`, r||s crudo en base64url) y lo manda con
 * la llave pública. El `session_id` lo entrega el servidor junto al reto: el
 * navegador nunca lee su propio token ni elige con qué sesión se vincula.
 *
 * Una respuesta válida con `permitido: false` (equipo pendiente, revocado,
 * sesión cerrada…) se DEVUELVE, no se lanza. Lanza `ErrorDeVinculo` solo cuando no hubo respuesta
 * válida (`red`, `servidor`) o el navegador no puede (`sin_soporte`).
 */
export async function vincularEsteEquipo(): Promise<EstadoDeAcceso> {
  comprobarSoporte();

  const retoCrudo = await pedirJson("/api/acceso/reto");

  // T8 (2/12/2026): si la contraseña de la cuenta cambió después de emitirse el
  // token, el servidor no da reto: responde el estado mismo (`sesion_cerrada`).
  // Se devuelve tal cual, sin firmar ni vincular nada; quien llama cierra la
  // sesión local y va a /login.
  const estadoCerrado = parseEstadoDeAcceso(retoCrudo);
  if (estadoCerrado?.motivo === "sesion_cerrada" || estadoCerrado?.motivo === "sesion_inactiva") {
    return estadoCerrado;
  }

  const reto = retoCrudo as { reto?: unknown; sessionId?: unknown } | null;
  if (!reto || typeof reto.reto !== "string" || typeof reto.sessionId !== "string") {
    throw new ErrorDeVinculo("servidor", 200, "El servidor no entregó un reto válido.");
  }

  const par = await obtenerLlave();
  let llavePublica: { kty: string; crv: string; x: string; y: string };
  let firma: string;
  try {
    const jwk = await crypto.subtle.exportKey("jwk", par.publicKey);
    llavePublica = { kty: jwk.kty as string, crv: jwk.crv as string, x: jwk.x as string, y: jwk.y as string };
    const datos = new TextEncoder().encode(`sbk-acceso:v1:${reto.sessionId}:${reto.reto}`);
    firma = aBase64Url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, par.privateKey, datos));
  } catch {
    throw sinSoporte("no se pudo firmar");
  }

  const equipo = describirEquipo({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    uaMovil: (navigator as unknown as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile,
    brave: await esBrave(),
  });

  const respuesta = await pedirJson("/api/acceso/vincular", {
    reto: reto.reto,
    llavePublica,
    firma,
    navegador: equipo.navegador,
    sistema: equipo.sistema,
    movil: equipo.tipo === "movil",
  });

  const estado = parseEstadoDeAcceso(respuesta);
  if (!estado) throw new ErrorDeVinculo("servidor", 200, "El servidor no devolvió un estado de acceso válido.");
  return estado;
}
