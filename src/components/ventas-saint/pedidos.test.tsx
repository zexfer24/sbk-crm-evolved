/** @vitest-environment jsdom */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bloque } from "@/lib/paneles-data";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import type { PaginaPedidos, PedidoSaint } from "@/lib/ventas-saint/tipos";

const fetchPedidos = vi.fn();
const fetchPedidoProductos = vi.fn();
const cliente = { cliente: "de-prueba" };

vi.mock("@/lib/ventas-saint/datos", () => ({
  fetchPedidos: (...args: unknown[]) => fetchPedidos(...args),
  fetchPedidoProductos: (...args: unknown[]) => fetchPedidoProductos(...args),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => cliente }));

let ListaPedidos: typeof import("./pedidos").ListaPedidos;
beforeAll(async () => {
  ({ ListaPedidos } = await import("./pedidos"));
});

const blobs: Blob[] = [];

beforeEach(() => {
  fetchPedidos.mockReset();
  fetchPedidoProductos.mockReset();
  fetchPedidoProductos.mockResolvedValue({ ok: true, dato: [] });
  blobs.length = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      blobs.push(blob);
      return "blob:prueba";
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const ahora = new Date("2026-12-04T14:20:00-04:00");
const periodo = resolverPeriodo({}, ahora);
const periodoSemana = resolverPeriodo({ periodo: "7d" }, ahora);
const rangoHoy = { desde: periodo.desde, hasta: periodo.hasta };

const POR_ESTADO = { en_espera: 7, por_confirmar: 2, facturada: 41, descartada: 3, error: 1, conDiferencia: 5 };

function fila(id: string, parcial: Partial<PedidoSaint> = {}): PedidoSaint {
  return {
    borradorId: id,
    creadoEn: "2026-12-04T15:00:00.000Z",
    numeroEspera: `E-${id}`,
    cliente: `Cliente ${id}`,
    asesorId: "a-1",
    asesor: "Ana",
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

function pagina(filas: PedidoSaint[], parcial: Partial<PaginaPedidos> = {}): PaginaPedidos {
  return { filas, hayMas: false, porEstado: POR_ESTADO, ...parcial };
}

const ok = (p: PaginaPedidos): Bloque<PaginaPedidos> => ({ ok: true, dato: p });
const falla = (detalle: string): Bloque<PaginaPedidos> => ({ ok: false, motivo: "error", detalle });

function diferido<T>() {
  let resolver!: (valor: T) => void;
  const promesa = new Promise<T>((r) => {
    resolver = r;
  });
  return { promesa, resolver };
}

async function vaciar() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });
const pildora = (nombre: RegExp) => screen.getByRole("button", { name: nombre });
const filaDe = (numero: string) => screen.getByRole("button", { name: new RegExp(`${numero}\\b`) });
const hayFila = (numero: string) => screen.queryByRole("button", { name: new RegExp(`${numero}\\b`) }) !== null;

function montar(p: PaginaPedidos, opciones: { esGerencia?: boolean; periodo?: typeof periodo } = {}) {
  const props = { periodo: opciones.periodo ?? periodo, pagina: p, esGerencia: opciones.esGerencia ?? true };
  const resultado = render(<ListaPedidos {...props} />);
  return {
    ...resultado,
    actualizar: (nuevo: Partial<typeof props>) => resultado.rerender(<ListaPedidos {...props} {...nuevo} />),
  };
}

describe("ListaPedidos: lo que dice cada fila", () => {
  it("pinta número, cliente, quién lo envió, fecha de Caracas, estado, factura, monto y quién lo facturó", () => {
    montar(
      pagina([
        fila("f1", {
          estado: "facturada",
          asesor: "Carla Mendoza",
          facturaNumero: "F-0098213",
          facturadaEn: "2026-12-04T19:20:00.000Z",
          facturaMonto: 412_500.5,
          facturadoPor: "LGOMEZ",
        }),
      ])
    );

    const f = within(filaDe("E-f1"));
    expect(f.getByText("Cliente f1")).toBeInTheDocument();
    expect(f.getByText("Carla Mendoza")).toBeInTheDocument();
    expect(f.getByText("03/12/2026 11:00")).toBeInTheDocument();
    expect(f.getByText("Facturado")).toBeInTheDocument();
    expect(f.getByText("F-0098213")).toBeInTheDocument();
    expect(f.getByText("Bs 412.500,50")).toBeInTheDocument();
    expect(f.getByText("LGOMEZ")).toBeInTheDocument();
  });

  it("lo que falta se dice: sin asesor «Sin asignar», sin monto «—», sin cliente «Sin cliente»", () => {
    montar(pagina([fila("e1", { asesorId: null, asesor: null, cliente: null })]));

    const f = within(filaDe("E-e1"));
    expect(f.getByText("Sin asignar")).toBeInTheDocument();
    expect(f.getByText("Sin cliente")).toBeInTheDocument();
    expect(f.queryByText(/Bs\s/)).toBeNull();
    expect(f.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("marca «N con cambios» en un pedido facturado con productos distintos", () => {
    montar(pagina([fila("f2", { estado: "facturada", productosConDiferencia: 3 })]));

    expect(within(filaDe("E-f2")).getByText("3 con cambios")).toBeInTheDocument();
  });

  it("un asesor ve lo mismo sin la columna «Lo envió»", () => {
    montar(pagina([fila("m1", { asesor: "Ana" })]), { esGerencia: false });

    expect(screen.queryByText("Lo envió")).toBeNull();
    expect(within(filaDe("E-m1")).queryByText("Ana")).toBeNull();
  });

  it("gerencia sí tiene la columna «Lo envió»", () => {
    montar(pagina([fila("g1")]));

    expect(screen.getByText("Lo envió")).toBeInTheDocument();
  });

  it("avisa que lo enviado antes del 2/12/2026 queda «Por confirmar», a gerencia y a asesores, solo si hay por_confirmar", () => {
    const nota = "Los pedidos enviados antes del 2/12/2026 quedan «Por confirmar»: no hay forma de saber si se facturaron.";
    const { unmount } = montar(pagina([fila("n1")]));
    expect(screen.getByText(nota)).toBeInTheDocument();
    unmount();

    // El asesor también la ve: la nota no depende del rol.
    const asesor = montar(pagina([fila("n2")]), { esGerencia: false });
    expect(screen.getByText(nota)).toBeInTheDocument();
    asesor.unmount();

    // Sin ningún por_confirmar en el período no hay nada que explicar.
    montar(pagina([fila("n3")], { porEstado: { ...POR_ESTADO, por_confirmar: 0 } }));
    expect(screen.queryByText(nota)).toBeNull();
  });

  it("la nota de «Por confirmar» cuenta el período, no el filtro: sigue visible con la lista vacía", () => {
    montar(pagina([], { porEstado: { ...POR_ESTADO, por_confirmar: 4 } }));

    expect(screen.getByText(/quedan «Por confirmar»/)).toBeInTheDocument();
  });

  it("una lista vacía lo dice", () => {
    montar(pagina([]));

    expect(screen.getByText("No hay pedidos en este período.")).toBeInTheDocument();
  });

  it("toda la fila se abre con el teclado y pide el detalle de ese pedido", async () => {
    const u = usuario();
    montar(pagina([fila("k1"), fila("k2")]));

    filaDe("E-k2").focus();
    await u.keyboard("{Enter}");

    expect(await screen.findByRole("heading", { name: "Pedido E-k2" })).toBeInTheDocument();
    expect(fetchPedidoProductos).toHaveBeenCalledWith(cliente, "k2");
  });

  it("la barra espaciadora también abre la fila", async () => {
    const u = usuario();
    montar(pagina([fila("k3")]));

    filaDe("E-k3").focus();
    await u.keyboard(" ");

    expect(await screen.findByRole("heading", { name: "Pedido E-k3" })).toBeInTheDocument();
  });
});

describe("ListaPedidos: filtros", () => {
  it("las siete píldoras traen su conteo; «Todos» no suma «Con cambios»", () => {
    montar(pagina([fila("1")]));

    expect(pildora(/^Todos/)).toHaveTextContent("Todos54");
    expect(pildora(/^En espera/)).toHaveTextContent("En espera7");
    expect(pildora(/^Por confirmar/)).toHaveTextContent("Por confirmar2");
    expect(pildora(/^Facturados/)).toHaveTextContent("Facturados41");
    expect(pildora(/^Descartados/)).toHaveTextContent("Descartados3");
    expect(pildora(/^Con error/)).toHaveTextContent("Con error1");
    expect(pildora(/^Con cambios/)).toHaveTextContent("Con cambios5");
  });

  it("las píldoras van en un carril con scroll", () => {
    const { container } = montar(pagina([fila("1")]));

    expect(container.querySelector(".pn-scroll .lm-pills")).not.toBeNull();
  });

  it("filtrar pide al navegador los estados del filtro, con el período, y reemplaza las filas", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(ok(pagina([fila("w1", { estado: "en_espera" })])));
    montar(pagina([fila("t1"), fila("t2")]));

    await u.click(pildora(/^En espera/));

    expect(await screen.findByRole("button", { name: /E-w1/ })).toBeInTheDocument();
    expect(hayFila("E-t1")).toBe(false);
    expect(fetchPedidos).toHaveBeenCalledTimes(1);
    expect(fetchPedidos).toHaveBeenCalledWith(cliente, rangoHoy, { estados: ["en_espera"] });
    expect(pildora(/^En espera/)).toHaveAttribute("aria-pressed", "true");
  });

  it("«Con cambios» pide conDiferencia, no un estado", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(ok(pagina([fila("c1", { estado: "facturada", productosConDiferencia: 1 })])));
    montar(pagina([fila("t1")]));

    await u.click(pildora(/^Con cambios/));

    await screen.findByRole("button", { name: /E-c1/ });
    expect(fetchPedidos).toHaveBeenCalledWith(cliente, rangoHoy, { conDiferencia: true });
  });

  it("una respuesta vieja que llega DESPUÉS nunca pisa a la nueva", async () => {
    const u = usuario();
    const vieja = diferido<Bloque<PaginaPedidos>>();
    const nueva = diferido<Bloque<PaginaPedidos>>();
    fetchPedidos.mockReturnValueOnce(vieja.promesa).mockReturnValueOnce(nueva.promesa);
    montar(pagina([fila("t1")]));

    await u.click(pildora(/^En espera/));
    await u.click(pildora(/^Facturados/));
    nueva.resolver(ok(pagina([fila("nuevo", { estado: "facturada" })])));
    await screen.findByRole("button", { name: /E-nuevo/ });

    vieja.resolver(ok(pagina([fila("viejo")])));
    await vaciar();

    expect(hayFila("E-viejo")).toBe(false);
    expect(hayFila("E-nuevo")).toBe(true);
    expect(pildora(/^Facturados/)).toHaveAttribute("aria-pressed", "true");
  });

  it("una respuesta vieja que llega ANTES tampoco se queda en pantalla", async () => {
    const u = usuario();
    const vieja = diferido<Bloque<PaginaPedidos>>();
    const nueva = diferido<Bloque<PaginaPedidos>>();
    fetchPedidos.mockReturnValueOnce(vieja.promesa).mockReturnValueOnce(nueva.promesa);
    montar(pagina([fila("t1")]));

    await u.click(pildora(/^En espera/));
    await u.click(pildora(/^Facturados/));
    vieja.resolver(ok(pagina([fila("viejo")])));
    await vaciar();
    expect(hayFila("E-viejo")).toBe(false);

    nueva.resolver(ok(pagina([fila("nuevo", { estado: "facturada" })])));
    await screen.findByRole("button", { name: /E-nuevo/ });
    expect(hayFila("E-viejo")).toBe(false);
  });

  it("si el filtro falla avisa con Reintentar, conserva lo que había y deja marcado el filtro de esas filas", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValueOnce(falla("Se cayó la lectura."));
    montar(pagina([fila("t1"), fila("t2")]));

    await u.click(pildora(/^Facturados/));

    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent("Se cayó la lectura.");
    expect(hayFila("E-t1")).toBe(true);
    expect(hayFila("E-t2")).toBe(true);
    expect(pildora(/^Todos/)).toHaveAttribute("aria-pressed", "true");
    expect(pildora(/^Facturados/)).toHaveAttribute("aria-pressed", "false");

    fetchPedidos.mockResolvedValueOnce(ok(pagina([fila("ok1", { estado: "facturada" })])));
    await u.click(within(aviso).getByRole("button", { name: "Reintentar" }));

    await screen.findByRole("button", { name: /E-ok1/ });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchPedidos).toHaveBeenLastCalledWith(cliente, rangoHoy, { estados: ["facturada"] });
  });

  it("si la lectura lanza (corte de red) también avisa y conserva las filas", async () => {
    const u = usuario();
    fetchPedidos.mockRejectedValueOnce(new Error("sin red"));
    montar(pagina([fila("t1")]));

    await u.click(pildora(/^En espera/));

    expect(await screen.findByRole("alert")).toHaveTextContent(/No se pudieron cargar los pedidos/);
    expect(hayFila("E-t1")).toBe(true);
  });
});

describe("ListaPedidos: Cargar más", () => {
  it("no hay botón sin más páginas", () => {
    montar(pagina([fila("1")], { hayMas: false }));

    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
  });

  it("pide desde la última fila, agrega las nuevas y no repite ninguna por borradorId", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(
      ok(pagina([fila("2", { creadoEn: "2026-12-03T10:00:00.000Z" }), fila("3", { creadoEn: "2026-12-02T10:00:00.000Z" })], { hayMas: false }))
    );
    montar(pagina([fila("1"), fila("2", { creadoEn: "2026-12-03T10:00:00.000Z" })], { hayMas: true }));

    await u.click(screen.getByRole("button", { name: "Cargar más" }));

    await screen.findByRole("button", { name: /E-3\b/ });
    expect(fetchPedidos).toHaveBeenCalledWith(cliente, rangoHoy, { cursor: { en: "2026-12-03T10:00:00.000Z", id: "2" } });
    expect(screen.getAllByRole("button", { name: /E-2\b/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /E-\d/ })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
  });

  it("con un filtro activo, el cursor se pide con ese mismo filtro", async () => {
    const u = usuario();
    fetchPedidos
      .mockResolvedValueOnce(ok(pagina([fila("e1")], { hayMas: true })))
      .mockResolvedValueOnce(ok(pagina([fila("e2")])));
    montar(pagina([fila("t1")]));

    await u.click(pildora(/^En espera/));
    await u.click(await screen.findByRole("button", { name: "Cargar más" }));

    await screen.findByRole("button", { name: /E-e2/ });
    expect(fetchPedidos).toHaveBeenLastCalledWith(cliente, rangoHoy, {
      estados: ["en_espera"],
      cursor: { en: "2026-12-04T15:00:00.000Z", id: "e1" },
    });
  });

  it("si falla conserva las filas y Reintentar vuelve a pedir lo mismo", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValueOnce(falla("Otra vez no."));
    montar(pagina([fila("1")], { hayMas: true }));

    await u.click(screen.getByRole("button", { name: "Cargar más" }));

    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent("Otra vez no.");
    expect(hayFila("E-1")).toBe(true);

    fetchPedidos.mockResolvedValueOnce(ok(pagina([fila("9")])));
    await u.click(within(aviso).getByRole("button", { name: "Reintentar" }));

    await screen.findByRole("button", { name: /E-9/ });
    expect(fetchPedidos).toHaveBeenCalledTimes(2);
    expect(hayFila("E-1")).toBe(true);
  });
});

describe("ListaPedidos: el refresco de cada 60 s", () => {
  it("con «Todos» y sin páginas extra, la página nueva reemplaza todo", () => {
    const { actualizar } = montar(pagina([fila("1"), fila("2")]));

    actualizar({ pagina: pagina([fila("0"), fila("1")], { porEstado: { ...POR_ESTADO, en_espera: 8 } }) });

    expect(hayFila("E-0")).toBe(true);
    expect(hayFila("E-2")).toBe(false);
    expect(pildora(/^En espera/)).toHaveTextContent("En espera8");
  });

  it("con un filtro activo conserva las filas, actualiza los conteos y las filas visibles en su sitio", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(ok(pagina([fila("e1"), fila("e2")])));
    const { actualizar } = montar(pagina([fila("t1")]));
    await u.click(pildora(/^En espera/));
    await screen.findByRole("button", { name: /E-e1/ });

    actualizar({
      pagina: pagina([fila("nuevo"), fila("e2", { estado: "facturada", facturaNumero: "F-9" })], {
        porEstado: { ...POR_ESTADO, en_espera: 9 },
      }),
    });

    // Las filas del filtro siguen: ni la nueva del «Todos» entra, ni se pierde e1.
    expect(hayFila("E-nuevo")).toBe(false);
    expect(hayFila("E-e1")).toBe(true);
    expect(pildora(/^En espera/)).toHaveTextContent("En espera9");
    // e2 vino en la página nueva: se actualizó en su sitio.
    expect(within(filaDe("E-e2")).getByText("F-9")).toBeInTheDocument();
    expect(pildora(/^En espera/)).toHaveAttribute("aria-pressed", "true");
  });

  it("con páginas extra cargadas conserva todo lo que se veía y actualiza lo que vuelve a llegar", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(ok(pagina([fila("3")])));
    const { actualizar } = montar(pagina([fila("1"), fila("2")], { hayMas: true }));
    await u.click(screen.getByRole("button", { name: "Cargar más" }));
    await screen.findByRole("button", { name: /E-3/ });

    actualizar({ pagina: pagina([fila("0"), fila("1", { estado: "facturada", facturaNumero: "F-1" })], { hayMas: true }) });

    expect(hayFila("E-2")).toBe(true);
    expect(hayFila("E-3")).toBe(true);
    expect(hayFila("E-0")).toBe(false);
    expect(within(filaDe("E-1")).getByText("F-1")).toBeInTheDocument();
  });

  it("un refresco que llega mientras se carga más NO reemplaza la lista (no abre un hueco)", async () => {
    const u = usuario();
    const mas = diferido<Bloque<PaginaPedidos>>();
    fetchPedidos.mockReturnValueOnce(mas.promesa);
    const { actualizar } = montar(pagina([fila("1"), fila("2")], { hayMas: true }));
    await u.click(screen.getByRole("button", { name: "Cargar más" }));

    actualizar({ pagina: pagina([fila("0"), fila("1")], { hayMas: true }) });
    expect(hayFila("E-2")).toBe(true);
    expect(hayFila("E-0")).toBe(false);

    mas.resolver(ok(pagina([fila("3")])));
    await screen.findByRole("button", { name: /E-3/ });
    expect(hayFila("E-2")).toBe(true);
  });

  it("el refresco no borra el aviso de error ni el filtro elegido", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValueOnce(falla("No pudo."));
    const { actualizar } = montar(pagina([fila("1")]));
    await u.click(pildora(/^Facturados/));
    await screen.findByRole("alert");

    actualizar({ pagina: pagina([fila("1")]) });

    expect(screen.getByRole("alert")).toHaveTextContent("No pudo.");
  });
});

describe("ListaPedidos: cambio de período", () => {
  it("reinicia todo: filtro, páginas extra, aviso y filas", async () => {
    const u = usuario();
    fetchPedidos
      .mockResolvedValueOnce(ok(pagina([fila("e1")], { hayMas: true })))
      .mockResolvedValueOnce(falla("Fallo viejo."));
    const { actualizar } = montar(pagina([fila("t1")]));
    await u.click(pildora(/^En espera/));
    await u.click(await screen.findByRole("button", { name: "Cargar más" }));
    await screen.findByRole("alert");

    actualizar({ periodo: periodoSemana, pagina: pagina([fila("s1"), fila("s2")]) });

    expect(hayFila("E-s1")).toBe(true);
    expect(hayFila("E-e1")).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pildora(/^Todos/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
  });

  it("una respuesta en vuelo del período anterior se ignora", async () => {
    const u = usuario();
    const enVuelo = diferido<Bloque<PaginaPedidos>>();
    fetchPedidos.mockReturnValueOnce(enVuelo.promesa);
    const { actualizar } = montar(pagina([fila("t1")]));
    await u.click(pildora(/^En espera/));

    actualizar({ periodo: periodoSemana, pagina: pagina([fila("s1")]) });
    enVuelo.resolver(ok(pagina([fila("del-viejo")])));
    await vaciar();

    expect(hayFila("E-del-viejo")).toBe(false);
    expect(hayFila("E-s1")).toBe(true);
  });

  it("las peticiones nuevas piden el período nuevo", async () => {
    const u = usuario();
    fetchPedidos.mockResolvedValue(ok(pagina([fila("x")])));
    const { actualizar } = montar(pagina([fila("t1")]));

    actualizar({ periodo: periodoSemana, pagina: pagina([fila("s1")]) });
    await u.click(pildora(/^En espera/));

    await screen.findByRole("button", { name: /E-x/ });
    expect(fetchPedidos).toHaveBeenCalledWith(cliente, { desde: periodoSemana.desde, hasta: periodoSemana.hasta }, { estados: ["en_espera"] });
  });
});

describe("ListaPedidos: CSV", () => {
  const encabezado = (texto: string) => texto.split("\r\n")[0];

  async function pulsarCsv() {
    const u = usuario();
    await u.click(screen.getByRole("button", { name: /CSV/ }));
  }

  it("recorre el cursor del filtro actual hasta que no hay más páginas", async () => {
    const u = usuario();
    fetchPedidos.mockImplementation(async (_c: unknown, _r: unknown, filtro: { cursor?: { id: string }; estados?: string[] }) => {
      if (filtro.estados?.[0] === "facturada" && !filtro.cursor) return ok(pagina([fila("a1"), fila("a2")], { hayMas: true }));
      if (filtro.cursor?.id === "a2") return ok(pagina([fila("a3")], { hayMas: false }));
      return ok(pagina([fila("inicial")]));
    });
    montar(pagina([fila("t1")]));
    await u.click(pildora(/^Facturados/));
    await screen.findByRole("button", { name: /E-a1/ });
    fetchPedidos.mockClear();

    await pulsarCsv();
    await vi.waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });

    const csv = await blobs[0].text();
    // `Blob.text()` quita el BOM al decodificar: se mira en los bytes.
    expect(Array.from(new Uint8Array(await blobs[0].arrayBuffer()).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(encabezado(csv)).toContain("Lo envió");
    expect(csv).toContain("E-a1");
    expect(csv).toContain("E-a3");
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(4);
    expect(fetchPedidos).toHaveBeenCalledTimes(2);
    expect(fetchPedidos.mock.calls[0][2]).toMatchObject({ estados: ["facturada"], limite: 200 });
    expect(fetchPedidos.mock.calls[1][2]).toMatchObject({ estados: ["facturada"], cursor: { id: "a2" } });
  });

  it("se detiene en 2.000 filas y la última línea del archivo avisa que quedó corto", async () => {
    let n = 0;
    fetchPedidos.mockImplementation(async () => {
      const filas = Array.from({ length: 1000 }, () => fila(`c${n++}`));
      return ok(pagina(filas, { hayMas: true }));
    });
    montar(pagina([fila("t1")]));

    await pulsarCsv();
    await vi.waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });

    const lineas = (await blobs[0].text()).split("\r\n").filter(Boolean);
    expect(fetchPedidos).toHaveBeenCalledTimes(2);
    expect(lineas).toHaveLength(1 + 2000 + 1);
    expect(lineas[lineas.length - 1]).toMatch(/incompleto.*2\.000/);
  });

  it("si cabe completo, el archivo no trae aviso de corte", async () => {
    fetchPedidos.mockResolvedValue(ok(pagina([fila("z1")], { hayMas: false })));
    montar(pagina([fila("t1")]));

    await pulsarCsv();
    await vi.waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });

    expect(await blobs[0].text()).not.toMatch(/incompleto/);
  });

  it("un error a mitad del recorrido no descarga un archivo incompleto", async () => {
    fetchPedidos
      .mockResolvedValueOnce(ok(pagina([fila("p1")], { hayMas: true })))
      .mockResolvedValueOnce(falla("Se cortó a mitad."));
    montar(pagina([fila("t1")]));

    await pulsarCsv();

    expect(await screen.findByText("No se pudo armar el archivo. Reintenta.")).toBeInTheDocument();
    expect(blobs).toHaveLength(0);
  });

  it("el asesor descarga sin la columna «Lo envió»", async () => {
    fetchPedidos.mockResolvedValue(ok(pagina([fila("m1")])));
    montar(pagina([fila("t1")]), { esGerencia: false });

    await pulsarCsv();
    await vi.waitFor(() => expect(blobs).toHaveLength(1), { timeout: 5000 });

    const csv = await blobs[0].text();
    expect(encabezado(csv)).not.toContain("Lo envió");
    expect(encabezado(csv)).toContain("Estado");
  });
});
