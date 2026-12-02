import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { crearReto, verificarReto } from "./reto";

const SESION = "22222222-2222-4222-8222-222222222222";
const OTRA_SESION = "33333333-3333-4333-8333-333333333333";
const AHORA = 1_765_000_000_000;
const DOS_MIN = 2 * 60 * 1000;

let llaveOriginal: string | undefined;

beforeEach(() => {
  llaveOriginal = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "llave-de-servicio-de-prueba";
});

afterEach(() => {
  if (llaveOriginal === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = llaveOriginal;
});

describe("crearReto / verificarReto", () => {
  it("tiene la forma expira.hmac", () => {
    const reto = crearReto(SESION, AHORA);
    const [expira, hmac, resto] = reto.split(".");
    expect(resto).toBeUndefined();
    expect(Number(expira)).toBe(AHORA + DOS_MIN);
    expect(hmac).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("un reto recién creado de la misma sesión es válido", () => {
    expect(verificarReto(crearReto(SESION, AHORA), SESION, AHORA)).toBe(true);
    expect(verificarReto(crearReto(SESION, AHORA), SESION, AHORA + DOS_MIN - 1)).toBe(true);
  });

  it("un reto vencido no vale", () => {
    const reto = crearReto(SESION, AHORA);
    expect(verificarReto(reto, SESION, AHORA + DOS_MIN)).toBe(false);
    expect(verificarReto(reto, SESION, AHORA + DOS_MIN + 1)).toBe(false);
    expect(verificarReto(reto, SESION, AHORA + 60 * 60 * 1000)).toBe(false);
  });

  it("un reto de otra sesión no vale", () => {
    expect(verificarReto(crearReto(SESION, AHORA), OTRA_SESION, AHORA)).toBe(false);
  });

  it("un reto alterado no vale (hmac o expira)", () => {
    const reto = crearReto(SESION, AHORA);
    const [expira, hmac] = reto.split(".");
    const hmacAlterado = (hmac.startsWith("A") ? "B" : "A") + hmac.slice(1);
    expect(verificarReto(`${expira}.${hmacAlterado}`, SESION, AHORA)).toBe(false);
    // Alargar la vigencia cambiando `expira` sin poder recalcular el hmac.
    expect(verificarReto(`${Number(expira) + 60_000}.${hmac}`, SESION, AHORA)).toBe(false);
  });

  it("un expira a más de 2 minutos en el futuro tampoco vale, aunque el hmac sea auténtico", () => {
    // Un reto firmado por el servidor pero con vigencia de una hora: no existe
    // en el flujo real, y el tope evita que un reto filtrado dure de más.
    const lejano = crearReto(SESION, AHORA + 60 * 60 * 1000);
    expect(verificarReto(lejano, SESION, AHORA)).toBe(false);
  });

  it("basura devuelve false y nunca lanza", () => {
    for (const malo of ["", "x", ".", "123.", ".abc", "abc.def", `${AHORA}.corto`, `${AHORA}.${"A".repeat(43)}.extra`, `-5.${"A".repeat(43)}`, 42 as unknown as string, null as unknown as string]) {
      expect(verificarReto(malo, SESION, AHORA)).toBe(false);
    }
  });

  it("depende de SUPABASE_SERVICE_ROLE_KEY: otra llave no valida el reto", () => {
    const reto = crearReto(SESION, AHORA);
    process.env.SUPABASE_SERVICE_ROLE_KEY = "otra-llave";
    expect(verificarReto(reto, SESION, AHORA)).toBe(false);
  });

  it("sin la llave de servicio lanza al crear y al verificar (no hay secreto con qué firmar)", () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(() => crearReto(SESION, AHORA)).toThrow();
    expect(() => verificarReto(`${AHORA}.${"A".repeat(43)}`, SESION, AHORA)).toThrow();
  });
});

describe("forma canónica", () => {
  it("un hmac con los bits sobrantes cambiados (mismos bytes) tampoco vale", () => {
    // El último carácter de un base64url de 32 bytes solo lleva 2 bits útiles
    // (los otros 4 son cero): sumarle 1 a su índice da OTRO texto que
    // decodifica a los MISMOS bytes.
    const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const reto = crearReto(SESION, AHORA);
    const [expira, hmac] = reto.split(".");
    const gemelo = hmac.slice(0, -1) + alfabeto[alfabeto.indexOf(hmac[hmac.length - 1]) + 1];
    expect(Buffer.from(gemelo, "base64url").equals(Buffer.from(hmac, "base64url"))).toBe(true);
    expect(verificarReto(`${expira}.${gemelo}`, SESION, AHORA)).toBe(false);
    expect(verificarReto(reto, SESION, AHORA)).toBe(true);
  });
});
