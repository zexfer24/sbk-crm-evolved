/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { onlineEjemplo, productosEjemplo, tiendaEjemplo } from "@/lib/ventas-saint/fixtures";
import type { VentaPorNombre } from "@/lib/ventas-saint/tipos";
import { RankingPersonas, RankingProductos } from "./ranking";

const fila = (id: string, nombre: string, base: number, facturas = 1, divisa: number | null = null): VentaPorNombre => ({ id, nombre, facturas, base, divisa });

describe("RankingProductos", () => {
  it("lista cantidad y venta sin IVA en Bs por producto, sin ninguna columna de costo", () => {
    render(<RankingProductos productos={productosEjemplo} />);

    const tabla = screen.getByRole("table", { name: "Productos más vendidos" });
    const encabezados = within(tabla).getAllByRole("columnheader").map((c) => c.textContent);
    expect(encabezados).toEqual(["Producto", "Cant.", "Venta sin IVA"]);
    expect(within(tabla).getByText("ACEITE 20W50 4T 1L")).toBeInTheDocument();
    expect(within(tabla).getByText("48")).toBeInTheDocument();
    expect(within(tabla).getByText("Bs 864.000,00")).toBeInTheDocument();
    expect(tabla).not.toHaveTextContent(/costo|ganancia|margen/i);
  });

  it("el monto en Bs no se parte entre «Bs» y su cifra (espacio irrompible)", () => {
    render(<RankingProductos productos={productosEjemplo} />);

    expect(within(screen.getByRole("table")).getByText("Bs 864.000,00").textContent).toBe("Bs 864.000,00");
  });

  it("sin productos dice que no hay ventas, no una tabla vacía", () => {
    render(<RankingProductos productos={[]} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
  });

  it("la tabla va dentro de su contenedor con scroll", () => {
    render(<RankingProductos productos={productosEjemplo} />);
    expect(screen.getByRole("table").parentElement).toHaveClass("pn-tabla-wrap");
  });
});

describe("RankingPersonas", () => {
  it("ordena de mayor a menor venta y muestra facturas, Bs y la divisa debajo", () => {
    render(<RankingPersonas titulo="Por caja" etiquetaNombre="Caja" filas={[fila("a", "Caja A", 100, 1), fila("b", "Caja B", 900, 4, 18)]} />);

    const filas = within(screen.getByRole("table", { name: "Por caja" })).getAllByRole("row").slice(1);
    expect(filas[0]).toHaveTextContent("Caja B");
    expect(filas[0]).toHaveTextContent("Bs 900,00");
    expect(filas[0]).toHaveTextContent("$ 18,00");
    expect(filas[1]).toHaveTextContent("Caja A");
  });

  it("una divisa que no llegó (null) se pinta «—»", () => {
    render(<RankingPersonas titulo="Por caja" etiquetaNombre="Caja" filas={[fila("a", "Caja A", 100, 1, null)]} />);
    expect(within(screen.getByRole("table")).getByText("—")).toBeInTheDocument();
  });

  it("dos personas con el MISMO nombre y distinto id NO se unen", () => {
    render(<RankingPersonas titulo="Por cajero" etiquetaNombre="Cajero" filas={[fila("u1", "Ana", 100), fila("u2", "Ana", 300)]} />);
    const filas = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(filas).toHaveLength(2);
    expect(filas[0]).toHaveTextContent("Bs 300,00");
    expect(filas[1]).toHaveTextContent("Bs 100,00");
  });

  it("«Sin asignar» va al final, aunque venda más que los demás, y solo si no es cero", () => {
    const { rerender } = render(
      <RankingPersonas titulo="Pedidos del CRM por asesor" etiquetaNombre="Asesor" filas={[fila("a", "Carla", 100)]} sinAsignar={{ facturas: 2, base: 900_000, divisa: 126.5 }} />
    );
    const filas = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(filas).toHaveLength(2);
    expect(filas[0]).toHaveTextContent("Carla");
    expect(filas[1]).toHaveTextContent("Sin asignar");
    expect(filas[1]).toHaveTextContent("Bs 900.000,00");

    rerender(
      <RankingPersonas titulo="Pedidos del CRM por asesor" etiquetaNombre="Asesor" filas={[fila("a", "Carla", 100)]} sinAsignar={{ facturas: 0, base: 0, divisa: null }} />
    );
    expect(screen.queryByText("Sin asignar")).toBeNull();
  });

  it("«Sin asignar» con ventas negativas (más devoluciones) tampoco se esconde", () => {
    render(<RankingPersonas titulo="x" etiquetaNombre="Asesor" filas={[]} sinAsignar={{ facturas: 1, base: -5_000, divisa: null }} />);
    expect(screen.getByText("Sin asignar")).toBeInTheDocument();
    expect(screen.getByText("−Bs 5.000,00")).toBeInTheDocument();
  });

  // C2: con devoluciones, «Sin asignar» puede quedar negativo junto a asesores con venta: se
  // pinta con signo y su barra mide 0 (no negativa, no NaN), mientras la del asesor es completa.
  it("«Sin asignar» negativo junto a un asesor con venta: monto con signo y barra en 0", () => {
    render(<RankingPersonas titulo="Pedidos del CRM por asesor" etiquetaNombre="Asesor" filas={[fila("a", "Carla", 1_000)]} sinAsignar={{ facturas: 1, base: -250, divisa: -3 }} />);
    const filas = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(filas).toHaveLength(2);
    expect(filas[1]).toHaveTextContent("Sin asignar");
    expect(filas[1]).toHaveTextContent("−Bs 250,00");
    expect((filas[0].querySelector(".vs-pista b") as HTMLElement).style.width).toBe("100%");
    expect((filas[1].querySelector(".vs-pista b") as HTMLElement).style.width).toBe("0%");
  });

  it("negativos: se pintan con signo y no rompen la barra", () => {
    render(<RankingPersonas titulo="x" etiquetaNombre="Caja" filas={[fila("a", "Caja A", -1_500), fila("b", "Caja B", 3_000)]} />);
    expect(screen.getByText("−Bs 1.500,00")).toBeInTheDocument();
    expect(screen.getByText("Bs 3.000,00")).toBeInTheDocument();
  });

  it("sin filas dice que no hay ventas", () => {
    render(<RankingPersonas titulo="Por caja" etiquetaNombre="Caja" filas={[]} />);
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
  });

  it("con los fixtures reales: los facturados directo van en SU lista, aparte de los asesores", () => {
    render(
      <>
        <RankingPersonas titulo="Pedidos del CRM por asesor" etiquetaNombre="Asesor" filas={onlineEjemplo.porAsesor} sinAsignar={onlineEjemplo.crmSinAsignar} />
        <RankingPersonas titulo="Facturado directo en SAINT" etiquetaNombre="Usuario de SAINT" filas={onlineEjemplo.directoPorUsuario} />
        <RankingPersonas titulo="Por caja" etiquetaNombre="Caja" filas={tiendaEjemplo.porCaja} />
      </>
    );
    const asesores = screen.getByRole("table", { name: "Pedidos del CRM por asesor" });
    const directo = screen.getByRole("table", { name: "Facturado directo en SAINT" });
    expect(asesores).toHaveTextContent("Carla Mendoza");
    expect(asesores).not.toHaveTextContent("JMARTINEZ");
    expect(directo).toHaveTextContent("JMARTINEZ");
    expect(directo).not.toHaveTextContent("Carla Mendoza");
  });
});

describe("RankingPersonas: la etiqueta de la columna de dinero (V-T15, 3/12/2026)", () => {
  it("por defecto sigue diciendo «Venta sin IVA» (Ventas SAINT no cambia)", () => {
    render(<RankingPersonas titulo="Por caja" etiquetaNombre="Caja" filas={[fila("a", "Caja A", 100)]} />);
    const encabezados = within(screen.getByRole("table")).getAllByRole("columnheader").map((c) => c.textContent);
    expect(encabezados).toEqual(["Caja", "Facturas", "Venta sin IVA"]);
  });

  it("el Dashboard la renombra con `etiquetaMonto`", () => {
    render(<RankingPersonas titulo="Por caja" etiquetaNombre="Caja" etiquetaMonto="Facturado" filas={[fila("a", "Caja A", 100)]} />);
    const encabezados = within(screen.getByRole("table")).getAllByRole("columnheader").map((c) => c.textContent);
    expect(encabezados).toEqual(["Caja", "Facturas", "Facturado"]);
  });
});
