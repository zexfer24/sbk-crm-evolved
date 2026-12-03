import { describe, expect, it } from "vitest";
import { codigoParaLector, formatearCodigo } from "./codigo";

describe("formatearCodigo", () => {
  it("pone el guion en la mitad", () => {
    expect(formatearCodigo("K7F3QM")).toBe("K7F-3QM");
  });

  it("acepta minúsculas y un guion ya puesto", () => {
    expect(formatearCodigo("k7f-3qm")).toBe("K7F-3QM");
  });

  it("lo que no es un código de seis caracteres se devuelve tal cual, en mayúsculas", () => {
    expect(formatearCodigo("AB")).toBe("AB");
  });
});

describe("codigoParaLector", () => {
  it("separa cada carácter para que el lector de pantalla los deletree", () => {
    expect(codigoParaLector("K7F3QM")).toBe("K, 7, F, 3, Q, M");
  });
});
