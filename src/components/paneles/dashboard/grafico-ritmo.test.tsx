/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { GraficoRitmo } from "./grafico-ritmo";

/**
 * 15/11/2026: el gráfico de ritmo por hora tenía el mismo defecto que
 * `LineaArea` (viewBox fijo de 600 px estirado al contenedor: el texto de los
 * ejes escalaba con el ancho). Ahora el `viewBox` mide lo que el contenedor.
 */
describe("GraficoRitmo", () => {
  const observadores: Array<(entradas: unknown[]) => void> = [];

  class FakeResizeObserver {
    constructor(callback: (entradas: unknown[]) => void) {
      observadores.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  beforeEach(() => {
    observadores.length = 0;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const meta = Array.from({ length: 24 }, (_, h) => (h + 1) * 100);
  const real = Array.from({ length: 11 }, (_, h) => h * 80);
  const dibujar = () =>
    render(<GraficoRitmo real={real} meta={meta} desdeHora={0} hastaHora={23} horaActual={10} ariaLabel="Ritmo del día" />);
  const medir = (ancho: number) =>
    act(() => {
      for (const callback of observadores) callback([{ contentRect: { width: ancho } }]);
    });

  it("el viewBox toma el ancho medido del contenedor", () => {
    const { container } = dibujar();
    medir(390);
    expect(container.querySelector("svg.pn-svg")?.getAttribute("viewBox")).toMatch(/^0 0 390 \d+$/);
  });

  it("a 390 px no se muestran las 24 horas (se encimarían) y a 1440 sí caben más", () => {
    const { container } = dibujar();
    const horas = () => Array.from(container.querySelectorAll(".pd-ritmo__rejilla text")).filter((t) => /^\d\d$/.test(t.textContent ?? ""));
    medir(390);
    const angosto = horas().length;
    expect(angosto).toBeLessThan(24);
    expect(angosto * 24).toBeLessThanOrEqual(390);
    medir(1440);
    expect(horas().length).toBeGreaterThan(angosto);
  });

  // 2/12/2026 (V-T8a): la meta salió de /panel; el ritmo por hora se dibuja igual con solo lo acumulado real.
  it("sin `meta` dibuja solo la línea real: ni trazo de meta ni «meta» en la lectura", () => {
    const { container } = render(
      <GraficoRitmo real={real} desdeHora={0} hastaHora={23} horaActual={10} ariaLabel="Ritmo del día" />
    );
    medir(390);
    expect(container.querySelector(".pd-ritmo__real")).not.toBeNull();
    expect(container.querySelector(".pd-ritmo__meta")).toBeNull();
    expect(container.querySelector(".pd-ritmo__rejilla")).not.toBeNull();
  });

  it("la lectura por teclado dice solo lo real cuando no hay meta", () => {
    const { container, getByRole } = render(
      <GraficoRitmo real={real} desdeHora={0} hastaHora={23} horaActual={10} ariaLabel="Ritmo del día" />
    );
    medir(390);
    act(() => {
      getByRole("img", { name: "Ritmo del día" }).focus();
    });
    fireEvent.keyDown(getByRole("img", { name: "Ritmo del día" }), { key: "ArrowRight" });
    const lectura = container.querySelector(".pd-ritmo__lectura");
    expect(lectura).toHaveTextContent("00:00. Real $0,00.");
    expect(lectura).not.toHaveTextContent(/meta/i);
  });
});
