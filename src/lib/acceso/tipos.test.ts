import { describe, expect, it } from "vitest";
import { parseEstadoDeAcceso } from "./tipos";

const BASE = {
  agent_id: "11111111-1111-4111-8111-111111111111",
  session_id: "22222222-2222-4222-8222-222222222222",
  rol: "agent",
  exigir: true,
  permitido: false,
  motivo: "pendiente",
  codigo: "K7F3QM",
  valido_hasta: null,
};

describe("parseEstadoDeAcceso", () => {
  it("acepta la forma que devuelve estado_de_acceso()", () => {
    expect(parseEstadoDeAcceso(BASE)).toEqual(BASE);
  });

  it("acepta los nulos de una persona sin sesión ni fila", () => {
    const vacio = { ...BASE, agent_id: null, session_id: null, rol: null, codigo: null, motivo: "sin_equipo" };
    expect(parseEstadoDeAcceso(vacio)).toEqual(vacio);
  });

  it("trata una clave ausente como nula", () => {
    const { codigo, valido_hasta, ...sinOpcionales } = BASE;
    void codigo;
    void valido_hasta;
    expect(parseEstadoDeAcceso(sinOpcionales)).toEqual({ ...BASE, codigo: null, valido_hasta: null });
  });

  it("devuelve null ante lo que no tiene la forma, sin lanzar", () => {
    for (const malo of [
      null,
      undefined,
      "texto",
      42,
      [],
      {},
      { ...BASE, permitido: "si" },
      { ...BASE, exigir: undefined },
      { ...BASE, motivo: "inventado" },
      { ...BASE, motivo: 3 },
      { ...BASE, codigo: 123456 },
      { ...BASE, agent_id: {} },
    ]) {
      expect(parseEstadoDeAcceso(malo)).toBeNull();
    }
  });

  it("no copia claves de más", () => {
    const resultado = parseEstadoDeAcceso({ ...BASE, extra: "x", llave: { d: "secreto" } });
    expect(resultado).toEqual(BASE);
  });
});
