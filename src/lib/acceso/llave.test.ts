import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearReto, verificarReto } from "./reto";
import { verificarFirma } from "./firma";
import { ErrorDeVinculo, obtenerLlave, vincularEsteEquipo } from "./llave";

/**
 * T2, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): el
 * lado del NAVEGADOR de la prueba del equipo. Sin dependencias: un IndexedDB
 * falso escrito a mano (lo mínimo que `llave.ts` usa) y la WebCrypto REAL de
 * Node. La ronda completa firma en `llave.ts` y verifica con `firma.ts`/`reto.ts`
 * del servidor, así que el formato de la firma queda atado de punta a punta.
 */

const SESION = "22222222-2222-4222-8222-222222222222";
const UA_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// --- IndexedDB falso -------------------------------------------------------

interface PedidoFalso<T = unknown> {
  result?: T;
  error?: { name: string; message: string } | null;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

function crearIndexedDbFalso() {
  const bases = new Map<string, Map<string, Map<string, unknown>>>();
  const registro = { aperturas: 0, add: 0 };

  function pedido<T>(ejecutar: () => { ok: true; valor: T } | { ok: false; nombre: string }): PedidoFalso<T> {
    const p: PedidoFalso<T> = { onsuccess: null, onerror: null };
    setTimeout(() => {
      const r = ejecutar();
      if (r.ok) {
        p.result = r.valor;
        p.onsuccess?.({ target: p });
      } else {
        p.error = { name: r.nombre, message: r.nombre };
        p.onerror?.({ target: p, preventDefault() {} });
      }
    }, 0);
    return p;
  }

  return {
    registro,
    open(nombre: string) {
      registro.aperturas++;
      const p: PedidoFalso<unknown> & { onupgradeneeded: ((ev: unknown) => void) | null } = {
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      setTimeout(() => {
        const nueva = !bases.has(nombre);
        if (nueva) bases.set(nombre, new Map());
        const almacenes = bases.get(nombre)!;
        const db = {
          objectStoreNames: { contains: (n: string) => almacenes.has(n) },
          createObjectStore(n: string) {
            almacenes.set(n, new Map());
          },
          close() {},
          transaction(n: string) {
            const datos = almacenes.get(n)!;
            const tx: { oncomplete: (() => void) | null; onerror: (() => void) | null; onabort: (() => void) | null; objectStore: () => unknown } = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                get: (k: string) => pedido(() => ({ ok: true as const, valor: datos.get(k) })),
                add: (v: unknown, k: string) => {
                  registro.add++;
                  const req = pedido(() => {
                    if (datos.has(k)) return { ok: false as const, nombre: "ConstraintError" };
                    datos.set(k, v);
                    return { ok: true as const, valor: k };
                  });
                  return req;
                },
              }),
            };
            // La transacción termina un tick después de sus pedidos.
            setTimeout(() => tx.oncomplete?.(), 5);
            return tx;
          },
        };
        p.result = db;
        if (nueva) p.onupgradeneeded?.({ target: p });
        p.onsuccess?.({ target: p });
      }, 0);
      return p;
    },
  };
}

// --- El "servidor" del otro lado del fetch ----------------------------------

interface Servidor {
  llamadas: { url: string; cuerpo: Record<string, unknown> | null }[];
  vinculado: boolean | null;
}

function instalarFetch(servidor: Servidor, opciones: { estadoVincular?: Record<string, unknown> } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      const cuerpo = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      servidor.llamadas.push({ url, cuerpo });
      if (url === "/api/acceso/reto") {
        return new Response(JSON.stringify({ reto: crearReto(SESION), sessionId: SESION }), { status: 200 });
      }
      // Vincular: verifica con el código REAL del servidor.
      const reto = cuerpo?.reto as string;
      const retoOk = verificarReto(reto, SESION);
      const firmaOk = await verificarFirma({ llave: cuerpo?.llavePublica, firma: cuerpo?.firma, sessionId: SESION, reto });
      servidor.vinculado = retoOk && firmaOk;
      return new Response(
        JSON.stringify(
          opciones.estadoVincular ?? {
            agent_id: "11111111-1111-4111-8111-111111111111",
            session_id: SESION,
            rol: "agent",
            exigir: true,
            permitido: false,
            motivo: "pendiente",
            codigo: "K7F3QM",
            valido_hasta: null,
          },
        ),
        { status: 200 },
      );
    }),
  );
}

let servidor: Servidor;
let idb: ReturnType<typeof crearIndexedDbFalso>;
let llaveOriginal: string | undefined;

beforeEach(() => {
  llaveOriginal = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "llave-de-servicio-de-prueba";
  idb = crearIndexedDbFalso();
  vi.stubGlobal("indexedDB", idb);
  vi.stubGlobal("navigator", { userAgent: UA_WINDOWS, maxTouchPoints: 0 });
  servidor = { llamadas: [], vinculado: null };
  instalarFetch(servidor);
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (llaveOriginal === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = llaveOriginal;
});

async function xDe(par: CryptoKeyPair): Promise<string> {
  return ((await crypto.subtle.exportKey("jwk", par.publicKey)) as { x: string }).x;
}

describe("obtenerLlave", () => {
  it("crea una llave ECDSA P-256 cuya privada NO se puede exportar", async () => {
    const par = await obtenerLlave();
    expect(par.privateKey.extractable).toBe(false);
    expect(par.privateKey.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
    await expect(crypto.subtle.exportKey("jwk", par.privateKey)).rejects.toThrow();
    const publica = (await crypto.subtle.exportKey("jwk", par.publicKey)) as Record<string, unknown>;
    expect(publica.kty).toBe("EC");
    expect(publica.d).toBeUndefined();
  });

  it("la segunda vez devuelve la MISMA llave guardada", async () => {
    const a = await obtenerLlave();
    const b = await obtenerLlave();
    expect(await xDe(b)).toBe(await xDe(a));
    expect(idb.registro.add).toBe(1);
  });

  it("dos pestañas a la vez terminan con la MISMA llave (add + relee)", async () => {
    const [a, b, c] = await Promise.all([obtenerLlave(), obtenerLlave(), obtenerLlave()]);
    const xa = await xDe(a);
    expect(await xDe(b)).toBe(xa);
    expect(await xDe(c)).toBe(xa);
    // Más de un intento de escribir (todas generaron una llave), pero una sola ganó.
    expect(idb.registro.add).toBeGreaterThan(1);
    expect(await xDe(await obtenerLlave())).toBe(xa);
  });

  it("pide almacenamiento persistente sin esperarlo y sin que un fallo lo rompa", async () => {
    const persist = vi.fn(() => Promise.reject(new Error("denegado")));
    vi.stubGlobal("navigator", { userAgent: UA_WINDOWS, maxTouchPoints: 0, storage: { persist } });
    await expect(obtenerLlave()).resolves.toBeDefined();
    expect(persist).toHaveBeenCalledTimes(1);

    vi.stubGlobal("navigator", { userAgent: UA_WINDOWS, maxTouchPoints: 0, storage: { persist: () => { throw new Error("explota"); } } });
    idb = crearIndexedDbFalso();
    vi.stubGlobal("indexedDB", idb);
    await expect(obtenerLlave()).resolves.toBeDefined();
  });

  it("sin crypto.subtle responde sin_soporte", async () => {
    vi.stubGlobal("crypto", {});
    await expect(obtenerLlave()).rejects.toMatchObject({ name: "ErrorDeVinculo", code: "sin_soporte" });
  });

  it("sin IndexedDB responde sin_soporte", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(obtenerLlave()).rejects.toMatchObject({ code: "sin_soporte" });
  });

  it("un IndexedDB que falla al abrir (modo privado de algunos navegadores) responde sin_soporte", async () => {
    vi.stubGlobal("indexedDB", {
      open() {
        const p: { onerror: ((e: unknown) => void) | null; onsuccess: null; error: { name: string } } = { onerror: null, onsuccess: null, error: { name: "SecurityError" } };
        setTimeout(() => p.onerror?.({}), 0);
        return p;
      },
    });
    await expect(obtenerLlave()).rejects.toMatchObject({ code: "sin_soporte" });
  });
});

describe("vincularEsteEquipo", () => {
  it("pide el reto, firma con la llave del equipo y manda lo que el servidor puede verificar", async () => {
    const estado = await vincularEsteEquipo();
    expect(estado).toMatchObject({ permitido: false, motivo: "pendiente", codigo: "K7F3QM" });
    expect(servidor.vinculado).toBe(true);

    expect(servidor.llamadas.map((l) => l.url)).toEqual(["/api/acceso/reto", "/api/acceso/vincular"]);
    const cuerpo = servidor.llamadas[1].cuerpo!;
    expect(Object.keys(cuerpo).sort()).toEqual(["firma", "llavePublica", "movil", "navegador", "reto", "sistema"]);
    expect(cuerpo.navegador).toBe("Chrome");
    expect(cuerpo.sistema).toBe("Windows");
    expect(cuerpo.movil).toBe(false);
    // Nunca viaja una llave privada ni un session_id elegido por el navegador.
    expect(Object.keys(cuerpo.llavePublica as object).sort()).toEqual(["crv", "kty", "x", "y"]);
    expect(JSON.stringify(cuerpo)).not.toContain(SESION);
  });

  it("siempre vincula con la misma llave (misma x) entre llamadas", async () => {
    await vincularEsteEquipo();
    await vincularEsteEquipo();
    const x1 = (servidor.llamadas[1].cuerpo!.llavePublica as { x: string }).x;
    const x2 = (servidor.llamadas[3].cuerpo!.llavePublica as { x: string }).x;
    expect(x2).toBe(x1);
  });

  it("declara movil cuando el navegador lo dice", async () => {
    vi.stubGlobal("navigator", { userAgent: UA_WINDOWS, maxTouchPoints: 0, userAgentData: { mobile: true } });
    await vincularEsteEquipo();
    expect(servidor.llamadas[1].cuerpo!.movil).toBe(true);
  });

  it("detecta Brave por navigator.brave", async () => {
    vi.stubGlobal("navigator", { userAgent: UA_WINDOWS, maxTouchPoints: 0, brave: { isBrave: async () => true } });
    await vincularEsteEquipo();
    expect(servidor.llamadas[1].cuerpo!.navegador).toBe("Brave");
  });

  it("un permitido:false NO es un error: se devuelve el estado", async () => {
    const estado = await vincularEsteEquipo();
    expect(estado.permitido).toBe(false);
  });

  it("sesion_cerrada (T8): el reto llega como un estado y se devuelve sin firmar ni vincular", async () => {
    const cerrada = {
      agent_id: "11111111-1111-4111-8111-111111111111",
      session_id: SESION,
      rol: "agent",
      exigir: true,
      permitido: false,
      motivo: "sesion_cerrada",
      codigo: null,
      valido_hasta: null,
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(cerrada), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const estado = await vincularEsteEquipo();
    expect(estado).toMatchObject({ permitido: false, motivo: "sesion_cerrada" });
    // Una sola llamada (el reto): no se firmó ni se pidió vincular.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sin red lanza ErrorDeVinculo con code red", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const error = await vincularEsteEquipo().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDeVinculo);
    expect(error).toMatchObject({ code: "red", status: 0 });
  });

  it("una respuesta no-2xx del servidor lanza ErrorDeVinculo con code servidor y su status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Sin sesión." }), { status: 401 })));
    const error = await vincularEsteEquipo().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDeVinculo);
    expect(error).toMatchObject({ code: "servidor", status: 401 });

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 503 })));
    await expect(vincularEsteEquipo()).rejects.toMatchObject({ code: "servidor", status: 503 });
  });

  it("una respuesta 200 que no es un estado, o un reto sin forma, es un error del servidor", async () => {
    servidor = { llamadas: [], vinculado: null };
    instalarFetch(servidor, { estadoVincular: { cualquier: "cosa" } });
    await expect(vincularEsteEquipo()).rejects.toMatchObject({ code: "servidor" });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ reto: 5 }), { status: 200 })));
    await expect(vincularEsteEquipo()).rejects.toMatchObject({ code: "servidor" });
  });

  it("sin soporte de criptografía lanza sin_soporte ANTES de llamar al servidor", async () => {
    vi.stubGlobal("crypto", {});
    await expect(vincularEsteEquipo()).rejects.toMatchObject({ code: "sin_soporte" });
    expect(servidor.llamadas).toEqual([]);
  });
});

describe("ErrorDeVinculo", () => {
  it("es un Error con status y code", () => {
    const e = new ErrorDeVinculo("red", 0, "sin red");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ErrorDeVinculo");
    expect([e.code, e.status, e.message]).toEqual(["red", 0, "sin red"]);
  });
});
