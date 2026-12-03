/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { ResumenVentas } from "./resumen";
import { caido, ok, productosDeEjemplo, totalesDeEjemplo } from "./ventas-saint-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// V-T5 (2/12/2026): la pestaña es el esqueleto que V-T6 llena. Lo que se fija acá es el
// CONTRATO: recibe sus cuatro props, pinta cada bloque con `PanelBloque` y un bloque caído
// no se lleva por delante al otro.
const periodo = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));

describe("ResumenVentas", () => {
  it("pinta el total y los productos cuando los dos bloques llegan", () => {
    render(
      <ResumenVentas
        periodo={periodo}
        totales={ok(totalesDeEjemplo())}
        anterior={null}
        productos={ok(productosDeEjemplo())}
      />
    );

    expect(screen.getByText(/Bs 1\.000\.000,00/)).toBeInTheDocument();
    expect(screen.getByText(/2 productos/)).toBeInTheDocument();
  });

  it("un bloque caído dice «No disponible» y el otro sigue a la vista", () => {
    render(
      <ResumenVentas periodo={periodo} totales={caido("Falta conectar")} anterior={null} productos={ok(productosDeEjemplo())} />
    );

    expect(screen.getByRole("alert", { name: /totales/i })).toHaveTextContent("No disponible");
    expect(screen.getByText(/2 productos/)).toBeInTheDocument();
  });

  it("acepta el anterior caído o ausente sin romper", () => {
    const { rerender } = render(
      <ResumenVentas periodo={periodo} totales={ok(totalesDeEjemplo())} anterior={caido()} productos={ok([])} />
    );
    expect(screen.getByText(/Bs 1\.000\.000,00/)).toBeInTheDocument();
    rerender(<ResumenVentas periodo={periodo} totales={ok(totalesDeEjemplo())} anterior={null} productos={ok([])} />);
    expect(screen.getByText(/Bs 1\.000\.000,00/)).toBeInTheDocument();
  });
});
