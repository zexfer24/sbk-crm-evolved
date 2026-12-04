import { describe, expect, it } from "vitest";
import { formatoBs, formatoDivisa, MONEDA_PRINCIPAL, MONEDA_SECUNDARIA } from "./moneda";

describe("moneda principal y secundaria", () => {
  it("Bs es la principal y la divisa la secundaria (una sola constante para invertirlas)", () => {
    expect(MONEDA_PRINCIPAL).toBe("bs");
    expect(MONEDA_SECUNDARIA).toBe("divisa");
  });
});

describe("formatoBs", () => {
  it("miles con punto, decimales con coma, siempre dos decimales", () => {
    expect(formatoBs(1234567)).toBe("Bs 1.234.567,00");
    expect(formatoBs(12300.5)).toBe("Bs 12.300,50");
    expect(formatoBs(0)).toBe("Bs 0,00");
    expect(formatoBs(999.99)).toBe("Bs 999,99");
    expect(formatoBs(1000)).toBe("Bs 1.000,00");
  });

  it("redondea a centavos", () => {
    expect(formatoBs(0.004)).toBe("Bs 0,00");
    expect(formatoBs(1234.567)).toBe("Bs 1.234,57");
  });

  it("un negativo lleva el signo «−» delante de todo", () => {
    expect(formatoBs(-1234.5)).toBe("−Bs 1.234,50");
  });

  it("un negativo que redondea a cero no se pinta como «−Bs 0,00»", () => {
    expect(formatoBs(-0.001)).toBe("Bs 0,00");
  });

  it("null o no finito es «—», nunca 0", () => {
    expect(formatoBs(null)).toBe("—");
    expect(formatoBs(Number.NaN)).toBe("—");
    expect(formatoBs(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatoBs(Number.NEGATIVE_INFINITY)).toBe("—");
  });

  it("no depende de la ICU del entorno: usa el espacio normal, no el no separable", () => {
    expect(formatoBs(1)).not.toMatch(/[\u00a0\u202f]/);
  });
});

describe("formatoDivisa", () => {
  it("desde 100 sin decimales, con miles con punto", () => {
    expect(formatoDivisa(4980)).toBe("$ 4.980");
    expect(formatoDivisa(100)).toBe("$ 100");
    expect(formatoDivisa(1234567.4)).toBe("$ 1.234.567");
  });

  it("por debajo de 100, dos decimales", () => {
    expect(formatoDivisa(59)).toBe("$ 59,00");
    expect(formatoDivisa(0)).toBe("$ 0,00");
    expect(formatoDivisa(99.5)).toBe("$ 99,50");
  });

  it("negativos con «−», y el umbral se mide por valor absoluto", () => {
    expect(formatoDivisa(-4980)).toBe("−$ 4.980");
    expect(formatoDivisa(-59)).toBe("−$ 59,00");
  });

  it("null o no finito es «—»", () => {
    expect(formatoDivisa(null)).toBe("—");
    expect(formatoDivisa(Number.NaN)).toBe("—");
  });
});
