/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bloque } from "@/lib/paneles-data";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { productosEjemplo, totalesEjemplo, totalesSinFacturasEjemplo, serieDiariaEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import type { ContextoMetas } from "./meta-de-hoy";
import { ResumenVentas } from "./resumen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

/**
 * «Resumen» de Ventas SAINT (V-T6, 2/12/2026), con los fixtures de `src/lib`: cuatro tarjetas
 * (la cuarta es el reparto), el cuadre, el último documento, la serie, los productos y el CSV.
 */

const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
const caido = <T,>(detalle = "Falta conectar"): Bloque<T> => ({ ok: false, motivo: "no_disponible", detalle });
const clonar = (): FacturadoTotales => structuredClone(totalesEjemplo);
const en = (iso: string, params: { periodo?: string } = {}) => resolverPeriodo(params, new Date(iso));

// 4/12/2026 a las 14:20 en Caracas; su semana anterior (27/11) cae ANTES del 3/12 (V6).
const periodo = en("2026-12-04T14:20:00-04:00");
const AVISO_V6 = /Online y Tienda se separan bien desde el 3\/12\/2026/;
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

function armar(extra: Partial<React.ComponentProps<typeof ResumenVentas>> = {}) {
  return (
    <ResumenVentas
      periodo={periodo}
      totales={ok(totalesEjemplo)}
      anterior={null}
      productos={ok(productosEjemplo)}
      {...extra}
    />
  );
}
const tarjeta = (nombre: string) => screen.getByRole("region", { name: nombre });

describe("ResumenVentas: tarjetas", () => {
  it("las cuatro tarjetas con el TOTAL de lo facturado", () => {
    render(armar());

    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 10.782.500,00")).toBeInTheDocument();
    expect(within(tarjeta("Facturas")).getByText("84")).toBeInTheDocument();
    expect(within(tarjeta("Ticket promedio")).getByText(/^Bs /)).toBeInTheDocument();
    expect(tarjeta("Reparto Online y Tienda")).toBeInTheDocument();
  });

  it("la suma de Online + Tienda + Por clasificar que se ve es el total que se ve", () => {
    render(armar());

    const reparto = tarjeta("Reparto Online y Tienda");
    expect(within(reparto).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(within(reparto).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(within(reparto).getByText("Por clasificar: Bs 312.000,00")).toBeInTheDocument();
    expect(6_480_000 + 3_990_500 + 312_000).toBe(totalesEjemplo.total.base);
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 10.782.500,00")).toBeInTheDocument();
  });

  it("«Por clasificar» se ve siempre, también cuando es 0", () => {
    const t = clonar();
    t.modulos.por_clasificar.base = 0;
    render(armar({ totales: ok(t) }));
    expect(screen.getByText("Por clasificar: Bs 0,00")).toBeInTheDocument();
  });

  it("un módulo sin dato (null) se pinta «—», nunca como 0", () => {
    const t = clonar();
    t.modulos.por_clasificar.base = null;
    t.modulos.tienda.base = null;
    render(armar({ totales: ok(t) }));

    const reparto = tarjeta("Reparto Online y Tienda");
    expect(within(reparto).getByText("Por clasificar: —")).toBeInTheDocument();
    expect(reparto).not.toHaveTextContent("Bs 0,00");
    expect(reparto).not.toHaveTextContent("%");
  });

  it("con un módulo negativo el reparto no pinta porcentajes, solo montos", () => {
    const t = clonar();
    t.modulos.online.base = -100_000;
    render(armar({ totales: ok(t) }));
    expect(tarjeta("Reparto Online y Tienda")).not.toHaveTextContent("%");
    expect(screen.getByText("−Bs 100.000,00")).toBeInTheDocument();
  });
});

describe("ResumenVentas: variación y V6", () => {
  const anterior = (base: number) => {
    const t = clonar();
    t.total.base = base;
    t.total.facturas = 70;
    return ok(t);
  };

  it("la variación del TOTAL sale aunque el período arranque antes del 3/12, y el reparto lleva el aviso", () => {
    const dosDeDiciembre = en("2026-12-02T12:00:00-04:00");
    render(armar({ periodo: dosDeDiciembre, anterior: anterior(8_000_000) }));

    expect(within(tarjeta("Venta sin IVA")).getByText("+34,8 % vs. miércoles pasado a la misma hora")).toBeInTheDocument();
    expect(within(tarjeta("Reparto Online y Tienda")).getByText(AVISO_V6)).toBeInTheDocument();
  });

  it("también con el 3/12: su anterior (26/11) arranca antes de la fecha", () => {
    render(armar({ periodo: en("2026-12-03T12:00:00-04:00"), anterior: anterior(8_000_000) }));
    expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
  });

  it("desde el 10/12 el período y su anterior son comparables: sin aviso", () => {
    render(armar({ periodo: en("2026-12-10T12:00:00-04:00"), anterior: anterior(8_000_000) }));
    expect(screen.queryByText(AVISO_V6)).toBeNull();
  });

  it("si la base dice que el origen no es comparable, el aviso sale aunque las fechas sirvan", () => {
    const t = clonar();
    t.origenComparable = false;
    render(armar({ periodo: en("2026-12-10T12:00:00-04:00"), totales: ok(t) }));
    expect(screen.getByText(AVISO_V6)).toBeInTheDocument();
  });

  it("sin período anterior (null) o con el anterior caído: «Sin referencia previa», sin romper", () => {
    const { rerender } = render(armar({ anterior: null }));
    expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
    rerender(armar({ anterior: caido() }));
    expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });
});

describe("ResumenVentas: cuadre", () => {
  it("avisa con el monto cuando la suma no coincide con la venta diaria", () => {
    const t = clonar();
    t.cuadre = { diaria: 10_782_505, detalle: 10_782_500, diferencia: 5 };
    render(armar({ totales: ok(t) }));
    expect(screen.getByText(/no coincide con la venta diaria de SAINT: diferencia de Bs 5,00/)).toBeInTheDocument();
  });

  it("avisa si la diferencia no se pudo calcular (null)", () => {
    render(armar({ totales: ok(totalesSinFacturasEjemplo) }));
    expect(screen.getByText(/No se pudo comprobar/)).toBeInTheDocument();
  });

  it("no avisa si cuadra, ni con 1 Bs de diferencia", () => {
    const t = clonar();
    t.cuadre = { diaria: 10_782_501, detalle: 10_782_500, diferencia: 1 };
    render(armar({ totales: ok(t) }));
    expect(screen.queryByText(/venta diaria/)).toBeNull();
    expect(screen.queryByText(/No se pudo comprobar/)).toBeNull();
  });
});

describe("ResumenVentas: por clasificar y último documento", () => {
  it("el detalle de «Por clasificar» va en una lista plegable, con «Sin estación» para lo que no tiene", () => {
    const { container } = render(armar());

    const detalle = container.querySelector("details")!;
    expect(detalle).not.toBeNull();
    expect(detalle.open).toBe(false);
    expect(within(detalle).getByText(/Ver el detalle de lo por clasificar/)).toBeInTheDocument();
    expect(detalle).toHaveTextContent("CAJA02");
    expect(detalle).toHaveTextContent("MPEREZ");
    expect(detalle).toHaveTextContent("Sin estación");
    expect(detalle).toHaveTextContent("Sin usuario");
  });

  it("sin nada por clasificar no hay lista plegable", () => {
    const { container } = render(armar({ totales: ok({ ...clonar(), porClasificarDetalle: [] }) }));
    expect(container.querySelector("details")).toBeNull();
  });

  it("el último documento de SAINT, con la hora de Caracas si es de hoy", () => {
    render(armar({ ahora: new Date("2026-12-06T18:50:00Z"), periodo: en("2026-12-06T14:50:00-04:00") }));
    expect(screen.getByText("Último documento de SAINT: 2:42 p. m.")).toBeInTheDocument();
    expect(screen.queryByText(/lleva \d+ min/)).toBeNull();
  });

  it("en «hoy», más de 30 min de atraso se avisa; no se necesita horario laboral", () => {
    render(armar({ ahora: new Date("2026-12-06T19:30:00Z"), periodo: en("2026-12-06T15:30:00-04:00") }));
    expect(screen.getByText(/La copia de SAINT lleva 47 min sin documentos nuevos/)).toBeInTheDocument();
  });

  it("un último documento que no es de hoy, en «hoy», avisa aunque no haya reloj", () => {
    render(armar({ periodo: en("2026-12-07T10:00:00-04:00") }));
    expect(screen.getByText(/no es de hoy/)).toBeInTheDocument();
  });

  it("sin documento: «—» y sin aviso", () => {
    render(armar({ totales: ok(totalesSinFacturasEjemplo) }));
    expect(screen.getByText("Último documento de SAINT: —")).toBeInTheDocument();
  });
});

describe("ResumenVentas: gráfico, productos y CSV", () => {
  it("pinta el gráfico apilado con su aria-label y la lista de productos", () => {
    render(armar());

    expect(screen.getByRole("img", { name: /Venta sin IVA por día.*total Bs 10\.782\.500,00/ })).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Productos más vendidos" })).getByText("CAUCHO 90/90-18 TRASERO")).toBeInTheDocument();
  });

  it("sin ventas: «Sin ventas en este período.» en el gráfico", () => {
    render(armar({ totales: ok(totalesSinFacturasEjemplo) }));
    expect(screen.getByText("Sin ventas en este período.")).toBeInTheDocument();
  });

  it("un día negativo (más devoluciones que ventas) se dibuja bajo la línea", () => {
    render(armar());
    expect(document.querySelector('rect[data-serie="online"][data-negativo="true"]')).not.toBeNull();
  });

  describe("CSV de la serie", () => {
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

    it("baja la serie con los números como números", async () => {
      render(armar({ periodo: en("2026-12-06T14:50:00-04:00", { periodo: "7d" }) }));
      await usuario().click(screen.getByRole("button", { name: /CSV/ }));

      await waitFor(() => expect(enlaces).toHaveLength(1));
      expect(enlaces[0]).toMatch(/^ventas-saint-serie-2026-11-30_2026-12-06\.csv$/);
      const texto = await new Promise<string>((res) => {
        const l = new FileReader();
        l.onload = () => res(new TextDecoder().decode(new Uint8Array(l.result as ArrayBuffer).slice(3)));
        l.readAsArrayBuffer(blobs[0]);
      });
      const lineas = texto.trim().split("\r\n");
      expect(lineas[0]).toBe("Período;Online;Tienda;Por clasificar;Total");
      expect(lineas[1]).toBe("2026-12-03;2100000;1250000;0;3350000");
      // El negativo sigue siendo un número, no un texto con apóstrofo.
      expect(lineas[3]).toBe("2026-12-05;-180000;1400000;0;1220000");
    });
  });
});

describe("ResumenVentas: bloques caídos", () => {
  it("totales caído: un aviso y los productos siguen a la vista", () => {
    render(armar({ totales: caido("Falta conectar") }));

    expect(screen.getByRole("alert", { name: /totales/i })).toHaveTextContent("No disponible");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("table", { name: "Productos más vendidos" })).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("productos caído: su aviso y las tarjetas siguen", () => {
    render(armar({ productos: caido() }));

    expect(screen.getByRole("alert", { name: /productos/i })).toBeInTheDocument();
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 10.782.500,00")).toBeInTheDocument();
  });

  it("todo caído: un aviso por bloque y no lanza", () => {
    render(armar({ totales: caido(), productos: caido(), anterior: caido() }));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });
});

describe("ResumenVentas: meta de hoy y calendario (V-T8b)", () => {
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
    expect(hoy).toHaveTextContent("Meta de hoy: $ 1.700 de $ 4.400");
    expect(hoy).toHaveTextContent("39 %");
    const antes = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(antes(tarjeta("Venta sin IVA"), hoy)).toBe(true);
    const calendario = screen.getByRole("region", { name: "Cumplimiento de la meta diaria" });
    expect(calendario.parentElement).toBe(container.querySelector("section.vs-pestana"));
    expect(container.querySelector("section.vs-pestana")!.lastElementChild).toBe(calendario);
  });

  it("el 2/12 tiene dato en el Resumen (suma de los tres módulos)", () => {
    render(armar({ meta: contexto() }));
    expect(screen.getByLabelText(/2 dic: \$ 160 de \$ 4\.400/)).toBeInTheDocument();
  });

  it("hoy sigue siendo hoy aunque el período elegido sea «30 días», y lo dice", () => {
    render(armar({ meta: contexto(), periodo: resolverPeriodo({ periodo: "30d" }, new Date("2026-12-04T14:20:00-04:00")) }));

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveTextContent("Meta de hoy: $ 1.700 de $ 4.400");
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
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 10.782.500,00")).toBeInTheDocument();
  });

  it("no hay editor: solo la explicación de la suma, con las dos cifras", () => {
    render(armar({ meta: contexto() }));
    expect(screen.queryByRole("button", { name: /Editar la meta/ })).toBeNull();
    expect(screen.getByText(/La meta es la suma de Online y Tienda\./)).toBeInTheDocument();
    expect(screen.getByText(/Online: \$ 2\.600/)).toBeInTheDocument();
    expect(screen.getByText(/Tienda: \$ 1\.800/)).toBeInTheDocument();
  });
});
