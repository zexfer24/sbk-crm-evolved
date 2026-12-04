/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { totalesEjemplo, totalesSinFacturasEjemplo, tiendaEjemplo } from "@/lib/ventas-saint/fixtures";
import type { PuntoSerie } from "@/lib/ventas-saint/tipos";
import { categoriasDeSerie, formatoBsCorto, GraficoPorHora, GraficoVentas } from "./grafico-ventas";

describe("formatoBsCorto", () => {
  it("acorta miles y millones con coma decimal, y respeta el signo", () => {
    expect(formatoBsCorto(0)).toBe("0");
    expect(formatoBsCorto(850)).toBe("850");
    expect(formatoBsCorto(12_500)).toBe("12,5 mil");
    expect(formatoBsCorto(2_100_000)).toBe("2,1 M");
    expect(formatoBsCorto(-180_000)).toBe("−180 mil");
    expect(formatoBsCorto(1_250_000_000)).toBe("1.250 M");
  });
});

describe("categoriasDeSerie", () => {
  const punto = (clave: string, o = 0, t = 0, p = 0): PuntoSerie => ({
    clave,
    online: o,
    tienda: t,
    porClasificar: p,
    divisa: { online: null, tienda: null, por_clasificar: null },
  });

  it("hora: «8 h»; día: «3/12»; mes: «dic»", () => {
    expect(categoriasDeSerie([punto("08")], "hora", "todos")[0].etiqueta).toBe("8 h");
    expect(categoriasDeSerie([punto("2026-12-03")], "dia", "todos")[0].etiqueta).toBe("3/12");
    expect(categoriasDeSerie([punto("2026-12")], "mes", "todos")[0].etiqueta).toBe("dic");
  });

  it("si los meses cruzan de año, el año se anota", () => {
    const cats = categoriasDeSerie([punto("2025-12"), punto("2026-01")], "mes", "todos");
    expect(cats.map((c) => c.etiqueta)).toEqual(["dic 25", "ene 26"]);
  });

  it("todos: online, tienda y por clasificar, en ese orden; un módulo: solo el suyo", () => {
    const s = [punto("2026-12-03", 1, 2, 3)];
    expect(categoriasDeSerie(s, "dia", "todos")[0].valores).toEqual([1, 2, 3]);
    expect(categoriasDeSerie(s, "dia", "online")[0].valores).toEqual([1]);
    expect(categoriasDeSerie(s, "dia", "tienda")[0].valores).toEqual([2]);
  });
});

describe("GraficoVentas", () => {
  it("la gráfica tiene su ariaLabel con las cifras principales", () => {
    render(<GraficoVentas serie={totalesEjemplo.serie} grano="dia" modulo="todos" />);

    const img = screen.getByRole("img", { name: /Venta sin IVA por día/ });
    const nombre = img.getAttribute("aria-label")!;
    expect(nombre).toContain("Online Bs 6.480.000,00");
    expect(nombre).toContain("En tienda Bs 3.990.500,00");
    expect(nombre).toContain("Por clasificar Bs 312.000,00");
    expect(nombre).toContain("total Bs 10.782.500,00");
  });

  it("con varias series trae su leyenda; con una sola (Online o Tienda) no", () => {
    const { rerender } = render(<GraficoVentas serie={totalesEjemplo.serie} grano="dia" modulo="todos" />);
    const leyenda = screen.getByRole("list", { name: "Leyenda del gráfico" });
    expect(leyenda).toHaveTextContent("Online");
    expect(leyenda).toHaveTextContent("En tienda");
    expect(leyenda).toHaveTextContent("Por clasificar");

    rerender(<GraficoVentas serie={totalesEjemplo.serie} grano="dia" modulo="tienda" />);
    expect(screen.queryByRole("list", { name: "Leyenda del gráfico" })).toBeNull();
    expect(screen.getByRole("img", { name: /En tienda Bs 3\.990\.500,00/})).toBeInTheDocument();
  });

  it("en una pestaña de un módulo, el aria-label solo habla de ese módulo", () => {
    render(<GraficoVentas serie={totalesEjemplo.serie} grano="dia" modulo="online" />);
    const nombre = screen.getByRole("img", { name: /Venta sin IVA por día/ }).getAttribute("aria-label")!;
    expect(nombre).toContain("Online");
    expect(nombre).not.toContain("Tienda");
    expect(nombre).not.toContain("Por clasificar");
  });

  it("un día con más devoluciones que ventas (negativo) no rompe y el aria-label lo dice", () => {
    render(<GraficoVentas serie={totalesEjemplo.serie} grano="dia" modulo="todos" />);
    // Online del 5/12 es −180.000: el mínimo se anuncia con su signo.
    expect(screen.getByRole("img", { name: /−Bs 180\.000,00/ })).toBeInTheDocument();
    expect(document.querySelector('rect[data-serie="online"][data-negativo="true"]')).not.toBeNull();
  });

  it("sin puntos o con todo en cero: «Sin ventas en este período.», sin gráfico", () => {
    const { rerender } = render(<GraficoVentas serie={[]} grano="dia" modulo="todos" />);
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();

    rerender(<GraficoVentas serie={totalesSinFacturasEjemplo.serie} grano="hora" modulo="todos" />);
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("en una pestaña de un módulo, ventas de OTRO módulo no cuentan como «con ventas»", () => {
    const soloTienda: PuntoSerie[] = [{ clave: "2026-12-03", online: 0, tienda: 500, porClasificar: 0, divisa: { online: 0, tienda: 20, por_clasificar: 0 } }];
    render(<GraficoVentas serie={soloTienda} grano="dia" modulo="online" />);
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
  });
});

describe("GraficoPorHora", () => {
  it("24 barras de la tienda con su aria-label y la hora pico", () => {
    render(<GraficoPorHora horas={tiendaEjemplo.porHora} />);
    const nombre = screen.getByRole("img", { name: /Venta sin IVA por hora/ }).getAttribute("aria-label")!;
    // El pico es 610.500 a las 11.
    expect(nombre).toContain("Bs 610.500,00");
    expect(nombre).toContain("11 h");
    expect(document.querySelectorAll("rect.pn-barra")).toHaveLength(24);
  });

  it("sin ninguna venta: «Sin ventas en este período.»", () => {
    render(<GraficoPorHora horas={Array.from({ length: 24 }, () => 0)} />);
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
  });
});
