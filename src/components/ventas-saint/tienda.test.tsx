/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { TiendaVentas } from "./tienda";
import { caido, ok, productosDeEjemplo, tiendaDeEjemplo, totalesDeEjemplo } from "./ventas-saint-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const periodo = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));

describe("TiendaVentas", () => {
  it("pinta la venta de la tienda, sus cajas y sus productos", () => {
    render(
      <TiendaVentas
        periodo={periodo}
        totales={ok(totalesDeEjemplo())}
        anterior={null}
        tienda={ok(tiendaDeEjemplo())}
        productos={ok(productosDeEjemplo())}
      />
    );

    // La venta de LA TIENDA (300.000), no el total (1.000.000).
    expect(screen.getByText(/Bs 300\.000,00/)).toBeInTheDocument();
    expect(screen.getByText(/1 caja/)).toBeInTheDocument();
    expect(screen.getByText(/2 productos/)).toBeInTheDocument();
  });

  it("cada bloque caído se avisa por su cuenta", () => {
    render(
      <TiendaVentas periodo={periodo} totales={caido()} anterior={null} tienda={caido()} productos={ok(productosDeEjemplo())} />
    );

    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getByText(/2 productos/)).toBeInTheDocument();
  });
});
