/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { OnlineVentas } from "./online";
import {
  alertasDeEjemplo,
  caido,
  ok,
  onlineDeEjemplo,
  paginaDePedidos,
  totalesDeEjemplo,
} from "./ventas-saint-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const periodo = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));

describe("OnlineVentas", () => {
  it("pinta la venta online, los pedidos y las alertas", () => {
    render(
      <OnlineVentas
        periodo={periodo}
        totales={ok(totalesDeEjemplo())}
        anterior={null}
        online={ok(onlineDeEjemplo())}
        pedidos={ok(paginaDePedidos())}
        alertas={ok(alertasDeEjemplo())}
      />
    );

    // La venta de LO ONLINE (600.000), no el total.
    expect(screen.getByText(/Bs 600\.000,00/)).toBeInTheDocument();
    expect(screen.getByText(/1 pedido/)).toBeInTheDocument();
    expect(screen.getByText(/3 alertas/)).toBeInTheDocument();
  });

  it("con todo caído muestra un aviso por bloque y no lanza", () => {
    render(
      <OnlineVentas periodo={periodo} totales={caido()} anterior={null} online={caido()} pedidos={caido()} alertas={caido()} />
    );

    expect(screen.getAllByRole("alert")).toHaveLength(4);
  });
});
