import { describe, expect, it } from "vitest";
import { crearEquipoDePrueba } from "./equipo-de-prueba";
import { huellaDeLlave, normalizarLlavePublica, verificarFirma } from "./firma";

const SESION = "22222222-2222-4222-8222-222222222222";
const OTRA_SESION = "33333333-3333-4333-8333-333333333333";
const RETO = "1765000000000.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

// Llave de RFC 7515 apéndice A.3 (ES256). La huella se calculó APARTE, con
// Python (hashlib) y no con este código: SHA-256 en base64url de
// {"crv":"P-256","kty":"EC","x":"…","y":"…"} (RFC 7638 sección 3: miembros
// requeridos, orden lexicográfico, sin espacios).
const LLAVE_RFC = {
  kty: "EC",
  crv: "P-256",
  x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
  y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
};
const HUELLA_RFC = "oKIywvGUpTVTyxMQ3bwIIeQUudfr_CkLMjCE19ECD-U";

describe("huellaDeLlave (RFC 7638)", () => {
  it("coincide con el vector calculado a mano para una llave EC", () => {
    expect(huellaDeLlave(LLAVE_RFC)).toBe(HUELLA_RFC);
  });

  it("no depende del orden de las claves ni de campos de más", () => {
    const desordenada = { y: LLAVE_RFC.y, d: "secreto", x: LLAVE_RFC.x, crv: "P-256", kty: "EC", kid: "otra" };
    expect(huellaDeLlave(desordenada)).toBe(HUELLA_RFC);
  });

  it("llaves distintas dan huellas distintas", async () => {
    const a = await crearEquipoDePrueba();
    const b = await crearEquipoDePrueba();
    expect(huellaDeLlave(a.llavePublica)).not.toBe(huellaDeLlave(b.llavePublica));
  });
});

describe("normalizarLlavePublica", () => {
  it("devuelve SOLO kty, crv, x e y", () => {
    expect(normalizarLlavePublica({ ...LLAVE_RFC, d: "secreto", kid: "x", use: "sig", key_ops: ["verify"], ext: true })).toEqual(LLAVE_RFC);
  });

  it("rechaza lo que no es una llave EC P-256 bien formada", () => {
    const malas: unknown[] = [
      null,
      undefined,
      "texto",
      [],
      {},
      { ...LLAVE_RFC, kty: "RSA" },
      { ...LLAVE_RFC, crv: "P-384" },
      { ...LLAVE_RFC, x: "corto" },
      { ...LLAVE_RFC, x: LLAVE_RFC.x + "A" },
      { ...LLAVE_RFC, y: "!".repeat(43) },
      { ...LLAVE_RFC, x: undefined },
      { ...LLAVE_RFC, x: 123 },
    ];
    for (const mala of malas) expect(normalizarLlavePublica(mala)).toBeNull();
  });

  it("rechaza una codificación no canónica (misma llave, otra huella)", () => {
    // El último carácter de un base64url de 32 bytes solo puede llevar 2 bits
    // útiles: cambiarlo a otro valor con los mismos bytes daría otra huella.
    const x = LLAVE_RFC.x;
    const ultimo = x[x.length - 1]; // "U" = 010100 → bits bajos 00
    const alterado = x.slice(0, -1) + (ultimo === "V" ? "W" : "V");
    expect(normalizarLlavePublica({ ...LLAVE_RFC, x: alterado })).toBeNull();
  });
});

describe("verificarFirma", () => {
  it("acepta la firma de la llave sobre su sesión y su reto", async () => {
    const equipo = await crearEquipoDePrueba();
    const firma = await equipo.firmar(SESION, RETO);
    expect(await verificarFirma({ llave: equipo.llavePublica, firma, sessionId: SESION, reto: RETO })).toBe(true);
  });

  it("rechaza la firma de OTRA llave", async () => {
    const equipo = await crearEquipoDePrueba();
    const otro = await crearEquipoDePrueba();
    const firma = await otro.firmar(SESION, RETO);
    expect(await verificarFirma({ llave: equipo.llavePublica, firma, sessionId: SESION, reto: RETO })).toBe(false);
  });

  it("rechaza una firma hecha para otra sesión o para otro reto", async () => {
    const equipo = await crearEquipoDePrueba();
    const firma = await equipo.firmar(OTRA_SESION, RETO);
    expect(await verificarFirma({ llave: equipo.llavePublica, firma, sessionId: SESION, reto: RETO })).toBe(false);
    const firmaOtroReto = await equipo.firmar(SESION, RETO + "x");
    expect(await verificarFirma({ llave: equipo.llavePublica, firma: firmaOtroReto, sessionId: SESION, reto: RETO })).toBe(false);
  });

  it("devuelve false ante basura y nunca lanza", async () => {
    const equipo = await crearEquipoDePrueba();
    const buena = await equipo.firmar(SESION, RETO);
    const basura: unknown[] = ["", "no es base64url!!", "AAAA", "A".repeat(86), buena.slice(0, -2), buena + "AA", 42, null, undefined, {}];
    for (const firma of basura) {
      await expect(verificarFirma({ llave: equipo.llavePublica, firma: firma as string, sessionId: SESION, reto: RETO })).resolves.toBe(false);
    }
    const llavesMalas: unknown[] = [null, "x", {}, { ...equipo.llavePublica, kty: "RSA" }, { ...LLAVE_RFC, y: LLAVE_RFC.x }];
    for (const llave of llavesMalas) {
      await expect(verificarFirma({ llave: llave as never, firma: buena, sessionId: SESION, reto: RETO })).resolves.toBe(false);
    }
  });
});
