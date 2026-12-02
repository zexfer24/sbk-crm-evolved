import { describe, expect, it } from "vitest";
import { tokenDePrueba } from "@/lib/supabase/token-de-prueba";
import { claimsDelToken, rolDeAppMetadata, subDelToken } from "@/lib/supabase/claims-del-token";

const UUID = "3b654d2c-1a2b-4c3d-8e4f-0123456789ab";

describe("claimsDelToken", () => {
  it("devuelve el payload de un JWT bien formado", () => {
    expect(claimsDelToken(tokenDePrueba({ sub: UUID, role: "authenticated" }))).toEqual({
      sub: UUID,
      role: "authenticated",
    });
  });

  it("decodifica acentos y eñes (UTF-8, no latin1)", () => {
    const claims = claimsDelToken(tokenDePrueba({ sub: UUID, user_metadata: { nombre: "María Núñez Peña" } }));
    expect((claims?.user_metadata as { nombre: string }).nombre).toBe("María Núñez Peña");
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["vacío", ""],
    ["dos partes", "a.b"],
    ["cuatro partes", "a.b.c.d"],
    ["base64 inválido", "a.%%%%.c"],
    ["JSON inválido", `a.${btoa("no es json")}.c`],
    ["un arreglo", tokenDePrueba([1, 2])],
    ["un escalar", tokenDePrueba("hola")],
    ["null JSON", tokenDePrueba(null)],
  ])("devuelve null si el token es %s, sin lanzar", (_nombre, token) => {
    expect(claimsDelToken(token as string | null | undefined)).toBeNull();
  });
});

describe("subDelToken", () => {
  it("devuelve el sub si tiene forma de UUID", () => {
    expect(subDelToken(tokenDePrueba({ sub: UUID }))).toBe(UUID);
  });

  it("devuelve null si el sub no es un UUID, no es string o falta", () => {
    expect(subDelToken(tokenDePrueba({ sub: "admin" }))).toBeNull();
    expect(subDelToken(tokenDePrueba({ sub: 42 }))).toBeNull();
    expect(subDelToken(tokenDePrueba({}))).toBeNull();
  });

  it("devuelve null con un token ilegible", () => {
    expect(subDelToken("basura")).toBeNull();
    expect(subDelToken(undefined)).toBeNull();
  });
});

describe("rolDeAppMetadata", () => {
  it("devuelve app_metadata.role si es string", () => {
    expect(rolDeAppMetadata(tokenDePrueba({ sub: UUID, app_metadata: { role: "caja" } }))).toBe("caja");
  });

  it("ignora el `role` de primer nivel (ese es el rol de Postgres, 'authenticated')", () => {
    expect(rolDeAppMetadata(tokenDePrueba({ role: "caja" }))).toBeNull();
  });

  it("devuelve null si falta, no es string o el token es ilegible", () => {
    expect(rolDeAppMetadata(tokenDePrueba({ app_metadata: {} }))).toBeNull();
    expect(rolDeAppMetadata(tokenDePrueba({ app_metadata: { role: 3 } }))).toBeNull();
    expect(rolDeAppMetadata(tokenDePrueba({ app_metadata: "caja" }))).toBeNull();
    expect(rolDeAppMetadata("basura")).toBeNull();
  });
});
