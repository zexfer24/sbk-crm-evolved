/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { MisPedidos } from "./mis-pedidos";
import { alertasDeEjemplo, caido, ok, paginaDePedidos } from "./ventas-saint-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const periodo = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));

// Lo único que ve un asesor: sus pedidos y sus alertas. Nunca un total del negocio.
describe("MisPedidos", () => {
  it("pinta los pedidos y las alertas del asesor", () => {
    render(<MisPedidos periodo={periodo} pedidos={ok(paginaDePedidos())} alertas={ok(alertasDeEjemplo())} />);

    expect(screen.getByRole("heading", { name: "Mis pedidos" })).toBeInTheDocument();
    expect(screen.getByText(/1 pedido/)).toBeInTheDocument();
    expect(screen.getByText(/3 alertas/)).toBeInTheDocument();
  });

  it("no pinta ningún monto del negocio", () => {
    const { container } = render(<MisPedidos periodo={periodo} pedidos={ok(paginaDePedidos())} alertas={ok([])} />);

    expect(container.textContent).not.toMatch(/Bs\s|Venta sin IVA/);
  });

  it("si los pedidos no están disponibles lo dice y no lanza", () => {
    render(<MisPedidos periodo={periodo} pedidos={caido()} alertas={caido()} />);

    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });
});
