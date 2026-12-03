/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { MisPedidos } from "./mis-pedidos";
import { alertasDeEjemplo, caido, ok, paginaDePedidos, pedidoDeEjemplo } from "./ventas-saint-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// La lista y la hoja piden al navegador; acá solo se mira lo que pintan al montar.
vi.mock("@/lib/ventas-saint/datos", () => ({ fetchPedidos: vi.fn(), fetchPedidoProductos: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const periodo = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));

// Lo único que ve un asesor: sus pedidos y sus alertas. Nunca un total del negocio.
describe("MisPedidos", () => {
  it("pinta los pedidos y las alertas del asesor", () => {
    render(<MisPedidos periodo={periodo} pedidos={ok(paginaDePedidos())} alertas={ok(alertasDeEjemplo())} />);

    expect(screen.getByRole("heading", { name: "Mis pedidos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /E-100/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2 en espera hace más de 24 h" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 descartado sin factura" })).toBeInTheDocument();
  });

  it("no pinta ningún monto del negocio", () => {
    const { container } = render(<MisPedidos periodo={periodo} pedidos={ok(paginaDePedidos())} alertas={ok([])} />);

    expect(container.textContent).not.toMatch(/Bs\s|Venta sin IVA/);
  });

  it("sin la columna «Lo envió»: el asesor solo ve lo suyo", () => {
    render(
      <MisPedidos
        periodo={periodo}
        pedidos={ok(paginaDePedidos([pedidoDeEjemplo({ asesor: "Ana" })]))}
        alertas={ok([])}
      />
    );

    expect(screen.queryByText("Lo envió")).toBeNull();
    expect(screen.queryByText("Ana")).toBeNull();
  });

  it("con las alertas en cero dice «Sin alertas.»", () => {
    render(<MisPedidos periodo={periodo} pedidos={ok(paginaDePedidos())} alertas={ok([])} />);

    expect(screen.getByText("Sin alertas.")).toBeInTheDocument();
  });

  it("si los pedidos no están disponibles lo dice y no lanza", () => {
    render(<MisPedidos periodo={periodo} pedidos={caido()} alertas={caido()} />);

    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });
});
