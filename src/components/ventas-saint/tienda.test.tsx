/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bloque } from "@/lib/paneles-data";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { productosEjemplo, tiendaEjemplo, totalesEjemplo, serieDiariaEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import type { ContextoMetas } from "./meta-de-hoy";
import { TiendaVentas } from "./tienda";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

/** «Tienda» de Ventas SAINT (V-T6, 2/12/2026): lo facturado en el mostrador, con los fixtures de `src/lib`. */

const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
const caido = <T,>(): Bloque<T> => ({ ok: false, motivo: "no_disponible", detalle: "Falta conectar" });
const en = (iso: string) => resolverPeriodo({}, new Date(iso));
const periodo = en("2026-12-10T14:20:00-04:00"); // anterior = 3/12: comparable
const AVISO_V6 = /Online y Tienda se separan bien desde el 3\/12\/2026/;
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });
const tarjeta = (nombre: string) => screen.getByRole("region", { name: nombre });

function armar(extra: Partial<React.ComponentProps<typeof TiendaVentas>> = {}) {
  return (
    <TiendaVentas
      periodo={periodo}
      totales={ok(totalesEjemplo)}
      anterior={null}
      tienda={ok(tiendaEjemplo)}
      productos={ok(productosEjemplo)}
      {...extra}
    />
  );
}

describe("TiendaVentas: tarjetas", () => {
  it("las tarjetas son de la TIENDA (no el total) y la cuarta es la caja que más vendió", () => {
    render(armar());

    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(within(tarjeta("Facturas")).getByText("44")).toBeInTheDocument();
    const caja = tarjeta("Caja que más vendió");
    expect(within(caja).getByText("Caja 1")).toBeInTheDocument();
    expect(within(caja).getByText("Bs 2.410.500,00")).toBeInTheDocument();
    expect(screen.queryByText("Bs 10.782.500,00")).toBeNull();
  });

  it("con un período comparable muestra la variación del módulo contra el anterior", () => {
    const previo: FacturadoTotales = structuredClone(totalesEjemplo);
    previo.modulos.tienda.base = 3_000_000;
    render(armar({ anterior: ok(previo) }));

    // 3.990.500 contra 3.000.000 = +33,0 %.
    expect(within(tarjeta("Venta sin IVA")).getByText("+33,0 % vs. jueves pasado a la misma hora")).toBeInTheDocument();
    expect(screen.queryByText(AVISO_V6)).toBeNull();
  });

  it("V6 (3/12): sin variación en ninguna tarjeta y con el aviso, aunque el anterior llegue", () => {
    render(armar({ periodo: en("2026-12-03T12:00:00-04:00"), anterior: ok(totalesEjemplo) }));

    expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
    expect(screen.queryByText(/vs\./)).toBeNull();
    expect(screen.queryByText("Sin referencia previa")).toBeNull();
  });

  it("V6 (2/12): igual", () => {
    render(armar({ periodo: en("2026-12-02T12:00:00-04:00"), anterior: ok(totalesEjemplo) }));
    expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
    expect(screen.queryByText(/vs\./)).toBeNull();
  });

  it("origenComparable falso (de la base) también quita la variación", () => {
    const t = structuredClone(totalesEjemplo);
    t.origenComparable = false;
    render(armar({ totales: ok(t), anterior: ok(totalesEjemplo) }));
    expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
    expect(screen.queryByText(/vs\./)).toBeNull();
  });

  it("el período anterior ausente o caído: «Sin referencia previa»", () => {
    const { rerender } = render(armar({ anterior: null }));
    expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
    rerender(armar({ anterior: caido() }));
    expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
  });
});

describe("TiendaVentas: cajas, cajeros y horas", () => {
  it("lista las cajas y los cajeros, cada uno en su tabla", () => {
    render(armar());

    const cajas = screen.getByRole("table", { name: "Venta por caja" });
    expect(cajas).toHaveTextContent("Caja 1");
    expect(cajas).toHaveTextContent("Caja 2");
    expect(cajas).not.toHaveTextContent("Luisa Gómez");
    const cajeros = screen.getByRole("table", { name: "Venta por cajero" });
    expect(cajeros).toHaveTextContent("Luisa Gómez");
    expect(cajeros).toHaveTextContent("Rafael Páez");
  });

  it("la venta por hora trae las 24 horas y su pico en el aria-label", () => {
    render(armar());
    const img = screen.getByRole("img", { name: /Venta sin IVA por hora de la tienda/ });
    expect(img.getAttribute("aria-label")).toContain("Hora pico: 11 h con Bs 610.500,00");
    expect(document.querySelectorAll('svg rect.pn-barra[data-serie="tienda"]').length).toBeGreaterThanOrEqual(24);
  });

  it("sin ventas por hora: «Sin ventas en este período.»", () => {
    render(armar({ tienda: ok({ ...tiendaEjemplo, porHora: Array.from({ length: 24 }, () => 0) }) }));
    expect(screen.getAllByText("Sin ventas en este período.").length).toBeGreaterThan(0);
  });

  it("el gráfico de la serie es SOLO el de la tienda", () => {
    render(armar());
    const img = screen.getByRole("img", { name: /Venta sin IVA por día/ });
    expect(img.getAttribute("aria-label")).toContain("En tienda Bs 3.990.500,00");
    expect(img.getAttribute("aria-label")).not.toContain("Online");
  });

  it("productos de la tienda, sin costos", () => {
    render(armar());
    const tabla = screen.getByRole("table", { name: "Productos más vendidos" });
    expect(tabla).toHaveTextContent("PASTILLAS DE FRENO DELANTERAS");
    expect(tabla).not.toHaveTextContent(/costo|ganancia/i);
  });
});

describe("TiendaVentas: CSV", () => {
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

  it("un solo CSV con las cajas y los cajeros, con los números como números", async () => {
    render(armar());
    await usuario().click(screen.getByRole("button", { name: /CSV/ }));

    await waitFor(() => expect(enlaces).toHaveLength(1));
    expect(enlaces[0]).toBe("ventas-saint-cajas-y-cajeros-2026-12-10_2026-12-10.csv");
    const texto = await new Promise<string>((res) => {
      const l = new FileReader();
      l.onload = () => res(new TextDecoder().decode(new Uint8Array(l.result as ArrayBuffer).slice(3)));
      l.readAsArrayBuffer(blobs[0]);
    });
    const lineas = texto.trim().split("\r\n");
    expect(lineas[0]).toBe("Tipo;Id;Nombre;Facturas;Venta sin IVA (Bs);Divisa");
    expect(lineas).toContain("Caja;CAJA01;Caja 1;26;2410500;980");
    expect(lineas).toContain("Cajero;LGOMEZ;Luisa Gómez;25;2300000;940");
  });
});

describe("TiendaVentas: bloques caídos", () => {
  it("cada bloque caído se avisa por su cuenta y la cuarta tarjeta dice «—»", () => {
    render(armar({ tienda: caido() }));

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(tarjeta("Caja que más vendió")).getByText("—")).toBeInTheDocument();
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Productos más vendidos" })).toBeInTheDocument();
  });

  it("totales y tienda caídos: dos avisos; los productos siguen", () => {
    render(armar({ totales: caido(), tienda: caido() }));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getByRole("table", { name: "Productos más vendidos" })).toBeInTheDocument();
  });

  it("todo caído: tres avisos y no lanza", () => {
    render(armar({ totales: caido(), tienda: caido(), productos: caido() }));
    expect(screen.getAllByRole("alert")).toHaveLength(3);
  });
});

describe("TiendaVentas: meta de hoy y calendario (V-T8b)", () => {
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
    expect(hoy).toHaveTextContent("Meta de hoy: $ 500 de $ 1.800");
    expect(hoy).toHaveTextContent("28 %");
    const antes = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(antes(tarjeta("Venta sin IVA"), hoy)).toBe(true);
    const calendario = screen.getByRole("region", { name: "Cumplimiento de la meta diaria" });
    expect(calendario.parentElement).toBe(container.querySelector("section.vs-pestana"));
    expect(container.querySelector("section.vs-pestana")!.lastElementChild).toBe(calendario);
  });

  it("el 2/12 no tiene dato en Tienda (V6: antes del 3/12 no se separan los módulos)", () => {
    render(armar({ meta: contexto() }));
    expect(screen.getByLabelText(/2 dic: sin dato/)).toBeInTheDocument();
  });

  it("hoy sigue siendo hoy aunque el período elegido sea «30 días», y lo dice", () => {
    render(armar({ meta: contexto(), periodo: resolverPeriodo({ periodo: "30d" }, new Date("2026-12-04T14:20:00-04:00")) }));

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveTextContent("Meta de hoy: $ 500 de $ 1.800");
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
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 3.990.500,00")).toBeInTheDocument();
  });

  it("lleva el editor de la meta de TIENDA, no el de online", () => {
    render(armar({ meta: contexto() }));
    expect(screen.getByRole("button", { name: "Editar la meta diaria de tienda" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar la meta diaria online" })).toBeNull();
  });
});
