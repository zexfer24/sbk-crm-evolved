/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bloque } from "@/lib/paneles-data";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { alertasEjemplo, onlineEjemplo, paginaPedidosEjemplo, productosEjemplo, totalesEjemplo, serieDiariaEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import type { ContextoMetas } from "./meta-de-hoy";
import { OnlineVentas } from "./online";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

// La lista de pedidos y las alertas son de V-T7: acá solo importa DÓNDE van y que lleguen sus datos.
vi.mock("@/components/ventas-saint/pedidos", () => ({
  ListaPedidos: ({ pagina }: { pagina: { filas: unknown[] } }) => <div data-testid="lista-pedidos">{pagina.filas.length} filas</div>,
}));
vi.mock("@/components/ventas-saint/alertas", () => ({
  AlertasPedidos: ({ alertas }: { alertas: unknown[] }) => <div data-testid="alertas-pedidos">{alertas.length} tipos</div>,
}));

/** «Online» de Ventas SAINT (V-T6, 2/12/2026): tarjetas, gráfico y rankings; con los fixtures de `src/lib`. */

const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
const caido = <T,>(): Bloque<T> => ({ ok: false, motivo: "no_disponible", detalle: "Falta conectar" });
const en = (iso: string) => resolverPeriodo({}, new Date(iso));
const periodo = en("2026-12-10T14:20:00-04:00");
const AVISO_V6 = /Online y Tienda se separan bien desde el 3\/12\/2026/;
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });
const tarjeta = (nombre: string) => screen.getByRole("region", { name: nombre });

function armar(extra: Partial<React.ComponentProps<typeof OnlineVentas>> = {}) {
  return (
    <OnlineVentas
      periodo={periodo}
      totales={ok(totalesEjemplo)}
      anterior={null}
      online={ok(onlineEjemplo)}
      pedidos={ok(paginaPedidosEjemplo)}
      alertas={ok(alertasEjemplo)}
      productos={ok(productosEjemplo)}
      {...extra}
    />
  );
}

describe("OnlineVentas: productos más vendidos (V11)", () => {
  it("la pestaña Online muestra su ranking de productos", () => {
    render(armar());

    const tabla = screen.getByRole("table", { name: "Productos más vendidos" });
    expect(within(tabla).getByText("ACEITE 20W50 4T 1L")).toBeInTheDocument();
  });
});

describe("OnlineVentas: orden", () => {
  it("las alertas van arriba del todo y los pedidos tras las tarjetas", () => {
    render(armar());

    const alertas = screen.getByTestId("alertas-pedidos");
    const tarjetas = tarjeta("Venta sin IVA");
    const pedidos = screen.getByTestId("lista-pedidos");
    const antes = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(antes(alertas, tarjetas)).toBe(true);
    expect(antes(tarjetas, pedidos)).toBe(true);
    expect(pedidos).toHaveTextContent("3 filas");
    expect(alertas).toHaveTextContent("4 tipos");
  });
});

describe("OnlineVentas: tarjetas", () => {
  it("son de lo ONLINE (no el total) y la cuarta es el número de pedidos en espera", () => {
    render(armar());

    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(within(tarjeta("Facturas")).getByText("36")).toBeInTheDocument();
    expect(within(tarjeta("Pedidos en espera")).getByText("7")).toBeInTheDocument();
    expect(screen.queryByText("Bs 10.782.500,00")).toBeNull();
  });

  it("con la lista de pedidos caída la cuarta tarjeta dice «—» (sin un 0 que parezca verdad)", () => {
    render(armar({ pedidos: caido() }));
    expect(within(tarjeta("Pedidos en espera")).getByText("—")).toBeInTheDocument();
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 6.480.000,00")).toBeInTheDocument();
  });

  it("variación del módulo cuando el período y su anterior son comparables", () => {
    const previo: FacturadoTotales = structuredClone(totalesEjemplo);
    previo.modulos.online.base = 5_400_000;
    render(armar({ anterior: ok(previo) }));
    // 6.480.000 contra 5.400.000 = +20,0 %.
    expect(within(tarjeta("Venta sin IVA")).getByText("+20,0 % vs. jueves pasado a la misma hora")).toBeInTheDocument();
    expect(screen.queryByText(AVISO_V6)).toBeNull();
  });

  it("V6: el 2/12 y el 3/12 no hay variación y se explica por qué", () => {
    for (const dia of ["2026-12-02T12:00:00-04:00", "2026-12-03T12:00:00-04:00"]) {
      const { unmount } = render(armar({ periodo: en(dia), anterior: ok(totalesEjemplo) }));
      expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
      expect(screen.queryByText(/vs\./)).toBeNull();
      expect(screen.queryByText("Sin referencia previa")).toBeNull();
      unmount();
    }
  });
});

describe("OnlineVentas: gráfico y rankings", () => {
  it("el gráfico es SOLO el de lo online", () => {
    render(armar());
    const nombre = screen.getByRole("img", { name: /Venta sin IVA por día/ }).getAttribute("aria-label")!;
    expect(nombre).toContain("Online Bs 6.480.000,00");
    expect(nombre).not.toContain("Tienda");
  });

  it("«Pedidos del CRM por asesor» con «Sin asignar» al final, y APARTE «Facturado directo en SAINT»", () => {
    render(armar());

    const asesores = screen.getByRole("table", { name: "Pedidos del CRM por asesor" });
    const filas = within(asesores).getAllByRole("row").slice(1);
    expect(filas[0]).toHaveTextContent("Carla Mendoza");
    expect(filas[filas.length - 1]).toHaveTextContent("Sin asignar");
    expect(filas[filas.length - 1]).toHaveTextContent("Bs 310.000,00");
    expect(asesores).not.toHaveTextContent("JMARTINEZ");

    const directo = screen.getByRole("table", { name: "Facturado directo en SAINT" });
    expect(directo).toHaveTextContent("JMARTINEZ");
    expect(directo).not.toHaveTextContent("Sin asignar");
  });

  // C2 (3/12/2026): `por_asesor` suma las facturas BRUTAS y el total del CRM viene neto de
  // devoluciones; las devoluciones caen en «Sin asignar», que puede quedar negativo. La
  // tarjeta lo dice para que nadie sume la columna y espere el total.
  it("«Pedidos del CRM por asesor» avisa que por asesor no se descuentan las devoluciones", () => {
    render(armar());
    expect(screen.getByText("Por asesor no se descuentan las devoluciones; se restan en «Sin asignar».")).toBeInTheDocument();
  });

  it("el aviso de las devoluciones va en la tarjeta de los asesores y no en la de los directos", () => {
    render(armar());
    expect(within(screen.getByRole("region", { name: "Pedidos del CRM por asesor" })).getByText(/no se descuentan las devoluciones/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Facturado directo en SAINT" })).queryByText(/devoluciones/)).toBeNull();
  });

  it("sin pedidos sin asignar, la fila no aparece", () => {
    render(armar({ online: ok({ ...onlineEjemplo, crmSinAsignar: { facturas: 0, base: 0, divisa: null } }) }));
    expect(screen.queryByText("Sin asignar")).toBeNull();
  });

  it("un asesor sin divisa (null) se pinta «—», no 0", () => {
    render(armar());
    const fila = within(screen.getByRole("table", { name: "Pedidos del CRM por asesor" })).getByText("José Rondón").closest("tr")!;
    expect(within(fila).getByText("—")).toBeInTheDocument();
  });
});

describe("OnlineVentas: CSV", () => {
  let blobs: Blob[];
  let enlaces: string[];
  beforeEach(() => {
    blobs = [];
    enlaces = [];
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), "blob:x"));
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      enlaces.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("baja asesores, sin asignar y directos en un archivo, con los números como números y sin unir personas", async () => {
    render(armar());
    await usuario().click(screen.getByRole("button", { name: /CSV/ }));

    await waitFor(() => expect(enlaces).toHaveLength(1));
    expect(enlaces[0]).toBe("ventas-saint-asesores-y-directos-2026-12-10_2026-12-10.csv");
    const texto = await new Promise<string>((res) => {
      const l = new FileReader();
      l.onload = () => res(new TextDecoder().decode(new Uint8Array(l.result as ArrayBuffer).slice(3)));
      l.readAsArrayBuffer(blobs[0]);
    });
    const lineas = texto.trim().split("\r\n");
    expect(lineas[0]).toBe("Tipo;Id;Nombre;Facturas;Venta sin IVA (Bs);Divisa");
    expect(lineas).toContain("Pedido del CRM;3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e01;Carla Mendoza;14;2650000;1080");
    // La divisa que no llegó va vacía, no en 0.
    expect(lineas).toContain("Pedido del CRM;3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e02;José Rondón;11;1920000;");
    expect(lineas).toContain("Pedido del CRM sin asignar;;Sin asignar;2;310000;126,5");
    expect(lineas).toContain("Facturado directo en SAINT;JMARTINEZ;JMARTINEZ;3;560000;228");
  });
});

describe("OnlineVentas: bloques caídos", () => {
  it("un bloque caído no tumba a los demás", () => {
    render(armar({ online: caido() }));

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert", { name: /ventas online/i })).toBeInTheDocument();
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(screen.getByTestId("lista-pedidos")).toBeInTheDocument();
    expect(screen.getByTestId("alertas-pedidos")).toBeInTheDocument();
  });

  it("con todo caído muestra un aviso por bloque y no lanza", () => {
    render(armar({ totales: caido(), online: caido(), pedidos: caido(), alertas: caido(), productos: caido() }));
    expect(screen.getAllByRole("alert")).toHaveLength(5);
  });

  it("los productos caídos avisan solo lo suyo", () => {
    render(armar({ productos: caido() }));

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert", { name: /productos/i })).toBeInTheDocument();
    expect(screen.getByTestId("lista-pedidos")).toBeInTheDocument();
  });
});

describe("OnlineVentas: meta de hoy y calendario (V-T8b)", () => {
  const HOY = "2026-12-04";
  const contexto = (extra: Partial<ContextoMetas> = {}): ContextoMetas => ({
    metas: ok([
      { canal: "online", vigente_desde: "2026-11-01", monto_usd: 2_600 },
      { canal: "tienda", vigente_desde: "2026-11-01", monto_usd: 1_800 },
    ]),
    recientes: ok({
      ...structuredClone(totalesEjemplo),
      grano: "dia" as const,
      serie: serieDiariaEjemplo(HOY, {
        "2026-12-02": { online: 100, tienda: 50, por_clasificar: 10 },
        "2026-12-04": { online: 1_000, tienda: 500, por_clasificar: 200 },
      }),
    }),
    horario: DEFAULT_BUSINESS_HOURS,
    hoy: HOY,
    ...extra,
  });

  it("la meta de hoy va bajo las tarjetas y el calendario es lo último de la pestaña", () => {
    const { container } = render(armar({ meta: contexto() }));

    const hoy = screen.getByRole("region", { name: "Meta de hoy" });
    expect(hoy).toHaveTextContent("Meta de hoy: $ 1.000 de $ 2.600");
    expect(hoy).toHaveTextContent("39 %");
    const antes = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(antes(tarjeta("Venta sin IVA"), hoy)).toBe(true);
    const calendario = screen.getByRole("region", { name: "Cumplimiento de la meta diaria" });
    expect(calendario.parentElement).toBe(container.querySelector("section.vs-pestana"));
    expect(container.querySelector("section.vs-pestana")!.lastElementChild).toBe(calendario);
  });

  it("el 2/12 no tiene dato en Online (V6: antes del 3/12 no se separan los módulos)", () => {
    render(armar({ meta: contexto() }));
    expect(screen.getByLabelText(/2 dic: sin dato/)).toBeInTheDocument();
  });

  it("hoy sigue siendo hoy aunque el período elegido sea «30 días», y lo dice", () => {
    render(armar({ meta: contexto(), periodo: resolverPeriodo({ periodo: "30d" }, new Date("2026-12-04T14:20:00-04:00")) }));

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveTextContent("Meta de hoy: $ 1.000 de $ 2.600");
    expect(screen.getByText(/siempre la de hoy/i)).toBeInTheDocument();
  });

  it("sin `meta` la pestaña no pinta ni la meta ni el calendario", () => {
    render(armar());
    expect(screen.queryByRole("region", { name: "Meta de hoy" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Cumplimiento de la meta diaria" })).toBeNull();
  });

  it("las metas caídas avisan solo lo suyo y el resto de la pestaña sigue", () => {
    render(armar({ meta: contexto({ metas: caido() }) }));
    expect(screen.getAllByRole("alert", { name: "Metas diarias" }).length).toBeGreaterThan(0);
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 6.480.000,00")).toBeInTheDocument();
  });

  it("lleva el editor de la meta ONLINE, no el de tienda", () => {
    render(armar({ meta: contexto() }));
    expect(screen.getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar la meta diaria de tienda" })).toBeNull();
  });
});
