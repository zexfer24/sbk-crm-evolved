/** @vitest-environment jsdom */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AlertaPedidos, PedidoSaint, TipoAlerta } from "@/lib/ventas-saint/tipos";

const fetchPedidoProductos = vi.fn();
const cliente = { cliente: "de-prueba" };

vi.mock("@/lib/ventas-saint/datos", () => ({
  fetchPedidoProductos: (...args: unknown[]) => fetchPedidoProductos(...args),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => cliente }));

let AlertasPedidos: typeof import("./alertas").AlertasPedidos;
beforeAll(async () => {
  ({ AlertasPedidos } = await import("./alertas"));
});

beforeEach(() => {
  fetchPedidoProductos.mockReset();
  fetchPedidoProductos.mockResolvedValue({ ok: true, dato: [] });
});

function fila(id: string, parcial: Partial<PedidoSaint> = {}): PedidoSaint {
  return {
    borradorId: id,
    creadoEn: "2026-12-04T15:00:00.000Z",
    numeroEspera: `E-${id}`,
    cliente: `Cliente ${id}`,
    asesorId: "a-1",
    asesor: "Ana Gómez",
    estado: "en_espera",
    errorTexto: null,
    facturaNumero: null,
    facturadaEn: null,
    facturaMonto: null,
    facturadoPor: null,
    productosConDiferencia: 0,
    ...parcial,
  };
}

function alerta(tipo: TipoAlerta, cuenta: number, filas: PedidoSaint[] = []): AlertaPedidos {
  return { tipo, cuenta, filas };
}

const todasEnCero: AlertaPedidos[] = [
  alerta("en_espera_24h", 0),
  alerta("descartado_sin_factura", 0),
  alerta("productos_distintos", 0),
  alerta("error_al_crear", 0),
];

const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

describe("AlertasPedidos", () => {
  it("con todas en cero dice «Sin alertas.» en una línea y no ofrece nada que abrir", () => {
    render(<AlertasPedidos alertas={todasEnCero} esGerencia />);

    expect(screen.getByText("Sin alertas.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("sin ninguna alerta en la lista también es «Sin alertas.»", () => {
    render(<AlertasPedidos alertas={[]} esGerencia />);

    expect(screen.getByText("Sin alertas.")).toBeInTheDocument();
  });

  it("una línea por tipo, en orden, con su número", () => {
    render(
      <AlertasPedidos
        alertas={[
          alerta("error_al_crear", 0),
          alerta("productos_distintos", 2),
          alerta("descartado_sin_factura", 1),
          alerta("en_espera_24h", 4),
        ]}
        esGerencia
      />
    );

    const lineas = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(lineas.map((l) => l.textContent)).toEqual([
      "4 en espera hace más de 24 h",
      "1 descartado sin factura",
      "2 facturados con productos distintos",
      "0 con error al crear",
    ]);
  });

  it("singular y plural correctos", () => {
    render(
      <AlertasPedidos
        alertas={[
          alerta("en_espera_24h", 1),
          alerta("descartado_sin_factura", 3),
          alerta("productos_distintos", 1),
          alerta("error_al_crear", 1),
        ]}
        esGerencia
      />
    );

    expect(screen.getByText("1 en espera hace más de 24 h")).toBeInTheDocument();
    expect(screen.getByText("3 descartados sin factura")).toBeInTheDocument();
    expect(screen.getByText("1 facturado con productos distintos")).toBeInTheDocument();
    expect(screen.getByText("1 con error al crear")).toBeInTheDocument();
  });

  it("solo las líneas con más de 0 se pueden abrir", () => {
    render(<AlertasPedidos alertas={[alerta("en_espera_24h", 2, [fila("1")]), ...todasEnCero.slice(1)]} esGerencia />);

    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "2 en espera hace más de 24 h" })).toBeInTheDocument();
  });

  it("al abrir una muestra sus filas y de ahí se llega al detalle del pedido", async () => {
    const u = usuario();
    render(<AlertasPedidos alertas={[alerta("en_espera_24h", 2, [fila("a1"), fila("a2")]), ...todasEnCero.slice(1)]} esGerencia />);

    await u.click(screen.getByRole("button", { name: "2 en espera hace más de 24 h" }));

    const hoja = screen.getByRole("dialog", { name: "2 en espera hace más de 24 h" });
    expect(within(hoja).getByRole("button", { name: /E-a1/ })).toBeInTheDocument();
    expect(within(hoja).getByRole("button", { name: /E-a2/ })).toBeInTheDocument();
    expect(within(hoja).queryByText(/Se muestran/)).toBeNull();

    await u.click(within(hoja).getByRole("button", { name: /E-a2/ }));

    expect(await screen.findByRole("heading", { name: "Pedido E-a2" })).toBeInTheDocument();
    expect(fetchPedidoProductos).toHaveBeenCalledWith(cliente, "a2");
  });

  it("con más de 50 muestra 50 y dice cuántas hay", async () => {
    const u = usuario();
    const cincuentaYUna = Array.from({ length: 51 }, (_, i) => fila(`m${i}`));
    render(<AlertasPedidos alertas={[alerta("descartado_sin_factura", 80, cincuentaYUna), ...todasEnCero.filter((a) => a.tipo !== "descartado_sin_factura")]} esGerencia />);

    await u.click(screen.getByRole("button", { name: "80 descartados sin factura" }));

    const hoja = screen.getByRole("dialog", { name: "80 descartados sin factura" });
    expect(within(hoja).getAllByRole("button", { name: /E-m\d+/ })).toHaveLength(50);
    expect(within(hoja).getByText("Se muestran 50 de 80")).toBeInTheDocument();
  });

  it("con 50 exactos y 50 en total no avisa recorte", async () => {
    const u = usuario();
    const cincuenta = Array.from({ length: 50 }, (_, i) => fila(`n${i}`));
    render(<AlertasPedidos alertas={[alerta("error_al_crear", 50, cincuenta), ...todasEnCero.filter((a) => a.tipo !== "error_al_crear")]} esGerencia />);

    await u.click(screen.getByRole("button", { name: "50 con error al crear" }));

    expect(within(screen.getByRole("dialog", { name: "50 con error al crear" })).queryByText(/Se muestran/)).toBeNull();
  });

  it("el asesor ve las mismas alertas, sin quién envió cada pedido", async () => {
    const u = usuario();
    render(<AlertasPedidos alertas={[alerta("en_espera_24h", 1, [fila("s1")]), ...todasEnCero.slice(1)]} esGerencia={false} />);

    await u.click(screen.getByRole("button", { name: "1 en espera hace más de 24 h" }));

    const hoja = screen.getByRole("dialog", { name: "1 en espera hace más de 24 h" });
    expect(within(hoja).getByRole("button", { name: /E-s1/ })).toBeInTheDocument();
    expect(within(hoja).queryByText("Ana Gómez")).toBeNull();
  });
});
