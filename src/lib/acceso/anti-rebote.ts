// ---------------------------------------------------------------------------
// Tope a las salidas AUTOMÁTICAS de `/equipo` (T3, plan "El CRM solo abre en
// las computadoras del negocio", 2/12/2026).
//
// `/equipo` sale sola hacia `volver` cuando la base dice que ya hay acceso, y
// también cuando el control todavía no está disponible (503). Si el proxy y la
// base discreparan (una carrera, una migración a medias), esa salida podría
// volver a caer en `/equipo` una y otra vez. Este contador deja salir como
// mucho `maximo` veces por ventana y después deja la pantalla quieta con un
// botón manual: peor un clic de más que un bucle que nadie puede cortar.
//
// Vive en `sessionStorage` porque la salida es una navegación COMPLETA
// (`location.replace`): la memoria del módulo se pierde, la pestaña no. Si el
// almacenamiento no está disponible (navegación privada estricta, política del
// navegador), cuenta en memoria: no hay bucle sin storage, solo sin memoria
// entre recargas.
// ---------------------------------------------------------------------------

const PREFIJO = "sbk-equipo-salidas:";
const enMemoria = new Map<string, number[]>();

function leer(clave: string): number[] {
  let crudo: string | null | undefined;
  try {
    crudo = globalThis.sessionStorage?.getItem(PREFIJO + clave);
  } catch {
    // Sin almacenamiento utilizable: lo único que hay es la memoria del módulo.
    return enMemoria.get(clave) ?? [];
  }
  if (crudo === undefined) return enMemoria.get(clave) ?? [];
  if (!crudo) return [];
  try {
    const valor: unknown = JSON.parse(crudo);
    if (Array.isArray(valor)) return valor.filter((n): n is number => typeof n === "number");
  } catch {
    /* corrupto: se trata como vacío */
  }
  return [];
}

function guardar(clave: string, marcas: number[]) {
  enMemoria.set(clave, marcas);
  try {
    globalThis.sessionStorage?.setItem(PREFIJO + clave, JSON.stringify(marcas));
  } catch {
    /* sin almacenamiento: queda en memoria */
  }
}

/**
 * `true` si esta salida automática está permitida (y la anota); `false` si ya
 * se hicieron `maximo` en los últimos `ventanaMs`.
 */
export function registrarSalidaAutomatica(clave: string, maximo: number, ventanaMs: number, ahora: number = Date.now()): boolean {
  const vigentes = leer(clave).filter((t) => ahora - t < ventanaMs);
  if (vigentes.length >= maximo) return false;
  guardar(clave, [...vigentes, ahora]);
  return true;
}

/** Solo para pruebas y para cuando el acceso se confirma de verdad. */
export function olvidarSalidasAutomaticas(opciones: { soloMemoria?: boolean } = {}) {
  enMemoria.clear();
  if (opciones.soloMemoria) return;
  try {
    const almacen = globalThis.sessionStorage;
    if (!almacen) return;
    for (let i = almacen.length - 1; i >= 0; i--) {
      const nombre = almacen.key(i);
      if (nombre?.startsWith(PREFIJO)) almacen.removeItem(nombre);
    }
  } catch {
    /* nada que olvidar */
  }
}
