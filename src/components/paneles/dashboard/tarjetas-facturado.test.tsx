/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import { paginaPedidosEjemplo, tiendaEjemplo } from "@/lib/ventas-saint/fixtures";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { caido, ok } from "@/components/paneles/dashboard/dashboard-fixtures";
import {
  TarjetaHoraPico,
  TarjetaPedidosSinFacturar,
  horaConMeridiano,
} from "@/components/paneles/dashboard/tarjetas-facturado";

/**
 * V-T15 (3/12/2026): las dos tarjetas propias de la segunda fila del Dashboard. «Pedidos sin facturar» es lo
 * ÚNICO de «lo enviado a SAINT» que queda en el Dashboard (la cuenta de los que esperan factura); «Hora con
 * más venta» sustituye en En tienda a lo que ya no existe (la caja no se mide por envíos).
 */

const periodo = resolverPeriodo({ periodo: "30d" }, new Date("2026-12-20T12:00:00-04:00"));

describe("horaConMeridiano", () => {
  it.each([
    [0, "12 a. m."],
    [1, "1 a. m."],
    [11, "11 a. m."],
    [12, "12 p. m."],
    [13, "1 p. m."],
    [23, "11 p. m."],
  ])("%i → %s", (hora, texto) => {
    expect(horaConMeridiano(hora)).toBe(texto);
  });
});

describe("TarjetaPedidosSinFacturar", () => {
  it("dice cuántos pedidos esperan factura, qué son y lleva a la lista de Online con el período", () => {
    render(<TarjetaPedidosSinFacturar pedidos={ok(paginaPedidosEjemplo)} periodo={periodo} />);
    const t = screen.getByRole("region", { name: "Pedidos sin facturar" });
    expect(within(t).getByText(String(paginaPedidosEjemplo.porEstado.en_espera))).toBeInTheDocument();
    expect(within(t).getByText("Enviados a SAINT desde el CRM en este período y aún sin facturar")).toBeInTheDocument();
    expect(within(t).getByRole("link", { name: "Ver los pedidos" })).toHaveAttribute("href", "/ventas-saint?periodo=30d&vista=online");
  });

  it("con la lectura caída pinta «—», nunca 0", () => {
    render(<TarjetaPedidosSinFacturar pedidos={caido("sin pedidos")} periodo={periodo} />);
    const t = screen.getByRole("region", { name: "Pedidos sin facturar" });
    expect(within(t).getByText("—")).toBeInTheDocument();
    expect(t.textContent).not.toMatch(/\b0\b/);
  });

  it("sin la lectura (no llegó) también pinta «—»", () => {
    render(<TarjetaPedidosSinFacturar pedidos={undefined} periodo={periodo} />);
    expect(within(screen.getByRole("region", { name: "Pedidos sin facturar" })).getByText("—")).toBeInTheDocument();
  });
});

describe("TarjetaHoraPico", () => {
  const conPico = (horas: number[]) => ok({ ...tiendaEjemplo, porHora: horas });
  const horas = (pares: Record<number, number>) => Array.from({ length: 24 }, (_, h) => pares[h] ?? 0);

  it("nombra la hora de mayor venta con su monto en Bs", () => {
    render(<TarjetaHoraPico tienda={conPico(horas({ 9: 100, 11: 900, 15: 400 }))} />);
    const t = screen.getByRole("region", { name: "Hora con más venta" });
    expect(within(t).getByText("11 a. m.")).toBeInTheDocument();
    expect(within(t).getByText(formatoBs(900))).toBeInTheDocument();
  });

  it("si dos horas empatan, la más temprana", () => {
    render(<TarjetaHoraPico tienda={conPico(horas({ 10: 500, 14: 500 }))} />);
    expect(within(screen.getByRole("region", { name: "Hora con más venta" })).getByText("10 a. m.")).toBeInTheDocument();
  });

  it("sin ventas, o sin la lectura, «—»", () => {
    const { unmount } = render(<TarjetaHoraPico tienda={conPico(horas({}))} />);
    expect(within(screen.getByRole("region", { name: "Hora con más venta" })).getByText("—")).toBeInTheDocument();
    unmount();
    render(<TarjetaHoraPico tienda={caido("no")} />);
    expect(within(screen.getByRole("region", { name: "Hora con más venta" })).getByText("—")).toBeInTheDocument();
  });

  it("una hora con venta negativa no es la hora pico", () => {
    render(<TarjetaHoraPico tienda={conPico(horas({ 9: -50, 10: 0 }))} />);
    expect(within(screen.getByRole("region", { name: "Hora con más venta" })).getByText("—")).toBeInTheDocument();
  });
});
