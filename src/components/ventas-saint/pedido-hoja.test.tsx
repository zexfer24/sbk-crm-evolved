/** @vitest-environment jsdom */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bloque } from "@/lib/paneles-data";
import type { PedidoSaint, ProductoDelPedido } from "@/lib/ventas-saint/tipos";
import { pedidoDeEjemplo } from "@/lib/ventas-saint/fixtures";

const fetchPedidoProductos = vi.fn();

vi.mock("@/lib/ventas-saint/datos", () => ({
  fetchPedidoProductos: (...args: unknown[]) => fetchPedidoProductos(...args),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ cliente: "de-prueba" }) }));

let PedidoHoja: typeof import("./pedido-hoja").PedidoHoja;
beforeAll(async () => {
  ({ PedidoHoja } = await import("./pedido-hoja"));
});

beforeEach(() => {
  fetchPedidoProductos.mockReset();
});

const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });

function diferido<T>() {
  let resolver!: (valor: T) => void;
  const promesa = new Promise<T>((r) => {
    resolver = r;
  });
  return { promesa, resolver };
}

const productos: ProductoDelPedido[] = [
  { codigo: "ACE-1", descripcion: "ACEITE 20W50", pedido: 4, facturado: 4 },
  { codigo: "PAS-2", descripcion: "PASTILLAS", pedido: 4, facturado: 2 },
  { codigo: "FIL-3", descripcion: "FILTRO DE AIRE", pedido: 0, facturado: 1 },
  { codigo: "BUJ-4", descripcion: "BUJIA", pedido: 2, facturado: 3 },
  { codigo: "CAD-5", descripcion: "CADENA", pedido: 1, facturado: 0 },
];

const facturado: PedidoSaint = pedidoDeEjemplo({
  borradorId: "p-fac",
  numeroEspera: "E-77",
  estado: "facturada",
  facturaNumero: "F-0098213",
  facturadaEn: "2026-12-04T19:20:00.000Z",
  facturaMonto: 412_500.5,
  facturadoPor: "LGOMEZ",
  productosConDiferencia: 4,
});

describe("PedidoHoja", () => {
  it("cerrada no pide nada", () => {
    render(<PedidoHoja pedido={null} esGerencia onCerrar={() => {}} />);

    expect(fetchPedidoProductos).not.toHaveBeenCalled();
  });

  it("al abrir pide los productos de ese pedido con el cliente del navegador", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    expect(await screen.findByText("ACEITE 20W50")).toBeInTheDocument();
    expect(fetchPedidoProductos).toHaveBeenCalledWith({ cliente: "de-prueba" }, "p-fac");
    expect(screen.getByRole("heading", { name: "Pedido E-77" })).toBeInTheDocument();
  });

  it("muestra pedido frente a facturado y marca cada diferencia con texto", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    const tabla = await screen.findByRole("table");
    expect(within(tabla).getByRole("columnheader", { name: "Pedido" })).toBeInTheDocument();
    expect(within(tabla).getByRole("columnheader", { name: "Facturado" })).toBeInTheDocument();

    const fila = (nombre: string) => within(tabla).getByText(nombre).closest("tr") as HTMLElement;
    expect(within(fila("ACEITE 20W50")).queryByText(/falt|sobra|no se/)).toBeNull();
    expect(within(fila("PASTILLAS")).getByText("faltan 2")).toBeInTheDocument();
    expect(within(fila("FILTRO DE AIRE")).getByText("no se pidió")).toBeInTheDocument();
    expect(within(fila("BUJIA")).getByText("sobra 1")).toBeInTheDocument();
    expect(within(fila("CADENA")).getByText("no se facturó")).toBeInTheDocument();
  });

  // C3 (3/12/2026): una factura sin renglones emparejados (SAINT todavía no los envió) llega
  // con `facturado: null`: la hoja NO dice en rojo que no se facturó, pinta «—» y lo explica.
  it("una factura sin renglones (facturado null) pinta «—», sin chip de diferencia, y dice que SAINT aún no los envió", async () => {
    fetchPedidoProductos.mockResolvedValue(
      ok([
        { codigo: "ACE-1", descripcion: "ACEITE 20W50", pedido: 4, facturado: null },
        { codigo: "PAS-2", descripcion: "PASTILLAS", pedido: 2, facturado: null },
      ])
    );
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    const tabla = await screen.findByRole("table");
    const fila = (nombre: string) => within(tabla).getByText(nombre).closest("tr") as HTMLElement;
    expect(within(fila("ACEITE 20W50")).getByText("—")).toBeInTheDocument();
    expect(within(tabla).queryByText(/no se facturó|falt|sobra|no se pidió/)).toBeNull();
    expect(screen.getByText("SAINT todavía no envió los productos de esta factura.")).toBeInTheDocument();
  });

  it("sin ningún renglón nulo no aparece la nota de «SAINT todavía no envió los productos»", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    await screen.findByRole("table");
    expect(screen.queryByText(/SAINT todavía no envió/)).toBeNull();
  });

  it("un pedido sin factura muestra solo lo pedido y lo dice", async () => {
    fetchPedidoProductos.mockResolvedValue(ok([{ codigo: "ACE-1", descripcion: "ACEITE 20W50", pedido: 4, facturado: 0 }]));
    render(<PedidoHoja pedido={pedidoDeEjemplo({ estado: "en_espera" })} esGerencia onCerrar={() => {}} />);

    const tabla = await screen.findByRole("table");
    expect(screen.getByText("Todavía no tiene factura")).toBeInTheDocument();
    expect(within(tabla).queryByRole("columnheader", { name: "Facturado" })).toBeNull();
    expect(within(tabla).queryByText(/no se facturó/)).toBeNull();
  });

  it("el texto de error del pedido se ve", async () => {
    fetchPedidoProductos.mockResolvedValue(ok([]));
    render(
      <PedidoHoja
        pedido={pedidoDeEjemplo({ estado: "error", errorTexto: "SAINT rechazó el producto ACE-0099" })}
        esGerencia
        onCerrar={() => {}}
      />
    );

    expect(await screen.findByText("SAINT rechazó el producto ACE-0099")).toBeInTheDocument();
  });

  it("gerencia ve quién lo envió y quién lo facturó; sin precios ni costos", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    const { baseElement } = render(
      <PedidoHoja pedido={{ ...facturado, asesor: "Carla Mendoza" }} esGerencia onCerrar={() => {}} />
    );

    await screen.findByRole("table");
    expect(screen.getByText("Carla Mendoza")).toBeInTheDocument();
    expect(screen.getByText("LGOMEZ")).toBeInTheDocument();
    expect(screen.getByText("F-0098213")).toBeInTheDocument();
    expect(baseElement.textContent).not.toMatch(/Bs\s|\$|[Pp]recio|[Cc]osto/);
  });

  it("el asesor no ve la línea «Lo envió»", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    render(<PedidoHoja pedido={{ ...facturado, asesor: "Carla Mendoza" }} esGerencia={false} onCerrar={() => {}} />);

    await screen.findByRole("table");
    expect(screen.queryByText("Lo envió")).toBeNull();
    expect(screen.queryByText("Carla Mendoza")).toBeNull();
  });

  it("un pedido sin productos lo dice", async () => {
    fetchPedidoProductos.mockResolvedValue(ok([]));
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    expect(await screen.findByText("Este pedido no tiene productos registrados.")).toBeInTheDocument();
  });

  it("si el bloque cae muestra su detalle y Reintentar vuelve a pedir", async () => {
    fetchPedidoProductos
      .mockResolvedValueOnce({ ok: false, motivo: "error", detalle: "Ese pedido no existe o no es tuyo." })
      .mockResolvedValueOnce(ok(productos));
    const usuario = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    expect(await screen.findByText(/Ese pedido no existe o no es tuyo\./)).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Reintentar" }));

    expect(await screen.findByText("ACEITE 20W50")).toBeInTheDocument();
    expect(fetchPedidoProductos).toHaveBeenCalledTimes(2);
  });

  it("si la lectura lanza, avisa y deja Reintentar (no rompe la hoja)", async () => {
    fetchPedidoProductos.mockRejectedValueOnce(new Error("sin red"));
    render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);

    expect(await screen.findByText(/No se pudieron leer los productos/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });

  it("cerrar y abrir otro pedido rápido no mezcla datos: la respuesta tardía del primero se ignora", async () => {
    const primera = diferido<Bloque<ProductoDelPedido[]>>();
    const segunda = diferido<Bloque<ProductoDelPedido[]>>();
    fetchPedidoProductos.mockReturnValueOnce(primera.promesa).mockReturnValueOnce(segunda.promesa);
    const otro = pedidoDeEjemplo({ borradorId: "p-otro", numeroEspera: "E-88", estado: "facturada" });

    const { rerender } = render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);
    rerender(<PedidoHoja pedido={null} esGerencia onCerrar={() => {}} />);
    rerender(<PedidoHoja pedido={otro} esGerencia onCerrar={() => {}} />);

    segunda.resolver(ok([{ codigo: "S-1", descripcion: "DEL SEGUNDO", pedido: 1, facturado: 1 }]));
    expect(await screen.findByText("DEL SEGUNDO")).toBeInTheDocument();

    primera.resolver(ok([{ codigo: "P-1", descripcion: "DEL PRIMERO", pedido: 1, facturado: 1 }]));
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByText("DEL PRIMERO")).toBeNull();
    expect(screen.getByText("DEL SEGUNDO")).toBeInTheDocument();
  });

  it("al pasar a otro pedido no queda a la vista ningún producto del anterior mientras llegan los nuevos", async () => {
    const segunda = diferido<Bloque<ProductoDelPedido[]>>();
    fetchPedidoProductos
      .mockResolvedValueOnce(ok([{ codigo: "P-1", descripcion: "DEL PRIMERO", pedido: 1, facturado: 1 }]))
      .mockReturnValueOnce(segunda.promesa);
    const otro = pedidoDeEjemplo({ borradorId: "p-otro", numeroEspera: "E-88", estado: "facturada" });

    const { rerender } = render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);
    expect(await screen.findByText("DEL PRIMERO")).toBeInTheDocument();

    rerender(<PedidoHoja pedido={otro} esGerencia onCerrar={() => {}} />);

    expect(screen.queryByText("DEL PRIMERO")).toBeNull();
    expect(screen.getByText("Leyendo los productos…")).toBeInTheDocument();
  });

  it("pasar de un pedido a otro SIN cerrar tampoco mezcla datos", async () => {
    const primera = diferido<Bloque<ProductoDelPedido[]>>();
    const segunda = diferido<Bloque<ProductoDelPedido[]>>();
    fetchPedidoProductos.mockReturnValueOnce(primera.promesa).mockReturnValueOnce(segunda.promesa);
    const otro = pedidoDeEjemplo({ borradorId: "p-otro", numeroEspera: "E-88", estado: "facturada" });

    const { rerender } = render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);
    rerender(<PedidoHoja pedido={otro} esGerencia onCerrar={() => {}} />);

    segunda.resolver(ok([{ codigo: "S-1", descripcion: "DEL SEGUNDO", pedido: 1, facturado: 1 }]));
    expect(await screen.findByText("DEL SEGUNDO")).toBeInTheDocument();
    primera.resolver(ok([{ codigo: "P-1", descripcion: "DEL PRIMERO", pedido: 1, facturado: 1 }]));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.queryByText("DEL PRIMERO")).toBeNull();
    expect(screen.getByRole("heading", { name: "Pedido E-88" })).toBeInTheDocument();
  });
  // 3/12/2026 (revisión visual): el refresco de 60 s puede pasar el pedido abierto de «en
  // espera» a «facturada». Los productos leídos cuando aún no había factura no valen: la
  // tabla compararía contra «0 facturado» y diría «no se facturó» en falso.
  it("si el pedido abierto pasa a facturada vuelve a leer y no pinta la comparación con lo viejo", async () => {
    const segunda = diferido<Bloque<ProductoDelPedido[]>>();
    fetchPedidoProductos
      .mockResolvedValueOnce(ok([{ codigo: "ACE-1", descripcion: "ACEITE 20W50", pedido: 4, facturado: 0 }]))
      .mockReturnValueOnce(segunda.promesa);
    const enEspera = pedidoDeEjemplo({ borradorId: "p-1", numeroEspera: "E-77", estado: "en_espera" });
    const yaFacturado = { ...enEspera, estado: "facturada" as const, facturaNumero: "F-0098213" };

    const { rerender } = render(<PedidoHoja pedido={enEspera} esGerencia onCerrar={() => {}} />);
    expect(await screen.findByText("ACEITE 20W50")).toBeInTheDocument();

    rerender(<PedidoHoja pedido={yaFacturado} esGerencia onCerrar={() => {}} />);

    expect(fetchPedidoProductos).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/no se facturó/)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Leyendo los productos…")).toBeInTheDocument();

    segunda.resolver(ok([{ codigo: "ACE-1", descripcion: "ACEITE 20W50", pedido: 4, facturado: 4 }]));
    const tabla = await screen.findByRole("table");
    expect(within(tabla).getByRole("columnheader", { name: "Facturado" })).toBeInTheDocument();
    expect(within(tabla).queryByText(/no se facturó/)).toBeNull();
  });

  it("si SOLO cambia el estado (sin número de factura nuevo) también vuelve a leer", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    const enEspera = pedidoDeEjemplo({ borradorId: "p-1", estado: "en_espera", facturaNumero: null });
    const { rerender } = render(<PedidoHoja pedido={enEspera} esGerencia onCerrar={() => {}} />);
    await screen.findByRole("table");

    rerender(<PedidoHoja pedido={{ ...enEspera, estado: "facturada" }} esGerencia onCerrar={() => {}} />);

    expect(fetchPedidoProductos).toHaveBeenCalledTimes(2);
  });

  it("si cambia el número de factura también vuelve a leer", async () => {
    fetchPedidoProductos.mockResolvedValue(ok(productos));
    const { rerender } = render(<PedidoHoja pedido={facturado} esGerencia onCerrar={() => {}} />);
    await screen.findByRole("table");

    rerender(<PedidoHoja pedido={{ ...facturado, facturaNumero: "F-0099999" }} esGerencia onCerrar={() => {}} />);

    expect(fetchPedidoProductos).toHaveBeenCalledTimes(2);
  });

  it("una respuesta vieja de la relectura nunca pisa a la nueva", async () => {
    const primera = diferido<Bloque<ProductoDelPedido[]>>();
    const segunda = diferido<Bloque<ProductoDelPedido[]>>();
    fetchPedidoProductos.mockReturnValueOnce(primera.promesa).mockReturnValueOnce(segunda.promesa);
    const enEspera = pedidoDeEjemplo({ borradorId: "p-1", numeroEspera: "E-77", estado: "en_espera" });

    const { rerender } = render(<PedidoHoja pedido={enEspera} esGerencia onCerrar={() => {}} />);
    rerender(<PedidoHoja pedido={{ ...enEspera, estado: "facturada", facturaNumero: "F-1" }} esGerencia onCerrar={() => {}} />);

    segunda.resolver(ok([{ codigo: "N-1", descripcion: "LA NUEVA", pedido: 1, facturado: 1 }]));
    expect(await screen.findByText("LA NUEVA")).toBeInTheDocument();
    primera.resolver(ok([{ codigo: "V-1", descripcion: "LA VIEJA", pedido: 1, facturado: 0 }]));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.queryByText("LA VIEJA")).toBeNull();
    expect(screen.getByText("LA NUEVA")).toBeInTheDocument();
  });
});
