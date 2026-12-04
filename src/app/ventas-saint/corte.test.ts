import { describe, expect, it } from "vitest";
import { corteDeCaracas } from "./corte";

// V7 del plan «Ventas SAINT» (2/12/2026): «Hoy contra la semana pasada» corta en la hora
// del último documento copiado, en hora de Caracas (UTC−4, sin horario de verano).
describe("corteDeCaracas", () => {
  it("convierte el instante a HH:MM:SS de Caracas", () => {
    expect(corteDeCaracas("2026-12-02T17:05:09Z", "2026-12-02")).toBe("13:05:09");
  });

  it("la medianoche de Caracas es 00:00:00, no 24:00:00", () => {
    expect(corteDeCaracas("2026-12-02T04:00:00Z", "2026-12-02")).toBe("00:00:00");
  });

  it("un minuto antes de la medianoche de Caracas (ya es otro día en UTC) es 23:59:59", () => {
    expect(corteDeCaracas("2026-12-03T03:59:59Z", "2026-12-02")).toBe("23:59:59");
  });

  it("acepta un instante con desfase explícito", () => {
    expect(corteDeCaracas("2026-12-02T09:20:00-04:00", "2026-12-02")).toBe("09:20:00");
  });

  it.each([null, "", "no es una fecha"])("«%s» no da corte", (valor) => {
    expect(corteDeCaracas(valor, "2026-12-02")).toBeNull();
  });

  // Con la copia parada desde ayer, la hora de ayer cortaría la semana pasada a las 18:00
  // y la compararía contra un hoy vacío: «−100 %» de mentira.
  it.each([
    ["de ayer", "2026-12-01T22:00:00Z"],
    ["de mañana (reloj de SAINT mal puesto)", "2026-12-03T14:00:00Z"],
  ])("un último documento %s no da corte", (_caso, instante) => {
    expect(corteDeCaracas(instante, "2026-12-02")).toBeNull();
  });
});
