/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { VentasSaintView, type VentasSaintViewProps } from "./ventas-saint-view";
import {
  alertasEjemplo,
  ok,
  onlineEjemplo,
  paginaDePedidos,
  productosEjemplo,
  serieDiariaEjemplo,
  tiendaEjemplo,
  totalesEjemplo,
} from "@/lib/ventas-saint/fixtures";

/**
 * «Ventas SAINT» (2/12/2026), V-T5: la pantalla. Gerencia ve tres pestañas
 * (`?vista=`), el período y el pie de las anuladas; un asesor ve «Mis pedidos» y
 * nada más —sin pestañas ni totales—. El rail y la barra superior los pone
 * `PanelMarco`, que acá solo se comprueba que reciba `verPaneles` según el rol.
 */

const replace = vi.fn();
let consulta = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/ventas-saint",
  useSearchParams: () => new URLSearchParams(consulta),
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

vi.mock("@/components/app-rail", () => ({
  AppRail: ({ active, verPaneles }: { active: string; verPaneles?: boolean }) => (
    <nav data-testid="rail" data-active={active} data-ver-paneles={String(Boolean(verPaneles))} />
  ),
  AppTopNav: ({ active, verPaneles }: { active: string; verPaneles?: boolean }) => (
    <nav data-testid="topnav" data-active={active} data-ver-paneles={String(Boolean(verPaneles))} />
  ),
}));

const AHORA = new Date("2026-12-04T14:20:00-04:00");
const AVISO = "Las facturas anuladas en SAINT todavía no se descuentan.";
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

function propsDe(extra: Partial<VentasSaintViewProps> = {}): VentasSaintViewProps {
  return {
    ahora: AHORA,
    periodo: resolverPeriodo({ periodo: "7d" }, AHORA),
    vista: "resumen",
    esGerencia: true,
    totales: ok(totalesEjemplo),
    anterior: null,
    productos: ok(productosEjemplo),
    ...extra,
  };
}

/** Las metas y lo facturado de los últimos 45 días: lo que la página lee SOLO para gerencia (V-T8b). */
const conMetas = (): Partial<VentasSaintViewProps> => ({
  metas: ok([
    { canal: "online" as const, vigente_desde: "2026-11-01", monto_usd: 2_600 },
    { canal: "tienda" as const, vigente_desde: "2026-11-01", monto_usd: 1_800 },
  ]),
  recientes: ok({
    ...structuredClone(totalesEjemplo),
    grano: "dia" as const,
    serie: serieDiariaEjemplo("2026-12-04", { "2026-12-04": { online: 1_000, tienda: 500, por_clasificar: 200 } }),
  }),
  horario: DEFAULT_BUSINESS_HOURS,
});

const propsOnline = (): VentasSaintViewProps =>
  propsDe({
    vista: "online",
    online: ok(onlineEjemplo),
    pedidos: ok(paginaDePedidos()),
    alertas: ok(alertasEjemplo),
  });

const propsTienda = (): VentasSaintViewProps =>
  propsDe({ vista: "tienda", tienda: ok(tiendaEjemplo) });

const propsAsesor = (): VentasSaintViewProps => ({
  ahora: AHORA,
  periodo: resolverPeriodo({ periodo: "7d" }, AHORA),
  vista: "resumen",
  esGerencia: false,
  pedidos: ok(paginaDePedidos()),
  alertas: ok(alertasEjemplo),
});

beforeEach(() => {
  replace.mockClear();
  consulta = "";
});

describe("VentasSaintView: marco", () => {
  it("lleva el título «Ventas SAINT», marca su entrada y deja dos hijos directos en .dash-frame", () => {
    const { container } = render(<VentasSaintView {...propsDe()} />);

    expect(screen.getByRole("heading", { level: 1, name: "Ventas SAINT" })).toBeInTheDocument();
    expect(screen.getByTestId("rail")).toHaveAttribute("data-active", "ventas-saint");
    expect(container.querySelector(".dash-frame")!.childElementCount).toBe(2);
  });

  it("la gerencia recibe las entradas de los paneles en el rail y la barra superior", () => {
    render(<VentasSaintView {...propsDe()} />);

    expect(screen.getByTestId("rail")).toHaveAttribute("data-ver-paneles", "true");
    expect(screen.getByTestId("topnav")).toHaveAttribute("data-ver-paneles", "true");
  });

  it("el asesor NO recibe las entradas de los paneles ni en el rail ni en la barra superior", () => {
    render(<VentasSaintView {...propsAsesor()} />);

    expect(screen.getByTestId("rail")).toHaveAttribute("data-ver-paneles", "false");
    expect(screen.getByTestId("topnav")).toHaveAttribute("data-ver-paneles", "false");
  });

  it("incluye el control de período", () => {
    render(<VentasSaintView {...propsDe()} />);
    expect(screen.getByRole("group", { name: "Período" })).toBeInTheDocument();
  });
});

describe("VentasSaintView: pestañas (gerencia)", () => {
  it("ofrece Resumen, Online y En tienda con la vista actual seleccionada", () => {
    render(<VentasSaintView {...propsOnline()} />);

    const tabs = screen.getByRole("tablist", { name: "Vista" });
    const nombres = within(tabs).getAllByRole("tab").map((t) => t.textContent);
    expect(nombres).toEqual(["Resumen", "Online", "En tienda"]);
    expect(within(tabs).getByRole("tab", { name: "Online" })).toHaveAttribute("aria-selected", "true");
  });

  it("cambiar de pestaña reemplaza ?vista= y conserva el período y el rango", async () => {
    consulta = "periodo=rango&desde=2026-12-01&hasta=2026-12-03";
    render(<VentasSaintView {...propsDe({ periodo: resolverPeriodo({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-03" }, AHORA) })} />);

    await usuario().click(screen.getByRole("tab", { name: "En tienda" }));

    expect(replace).toHaveBeenCalledTimes(1);
    const [url, opciones] = replace.mock.calls[0];
    const params = new URLSearchParams(String(url).split("?")[1]);
    expect(params.get("vista")).toBe("tienda");
    expect(params.get("periodo")).toBe("rango");
    expect(params.get("desde")).toBe("2026-12-01");
    expect(params.get("hasta")).toBe("2026-12-03");
    expect(opciones).toEqual({ scroll: false });
  });

  it("las pestañas van en un carril con scroll propio (.pn-scroll)", () => {
    render(<VentasSaintView {...propsDe()} />);
    expect(screen.getByRole("tablist", { name: "Vista" }).parentElement).toHaveClass("pn-scroll");
  });

  it("cada pestaña pinta SU contenido y no el de las otras", () => {
    const { unmount } = render(<VentasSaintView {...propsDe()} />);
    expect(screen.getByRole("region", { name: "Resumen" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Online" })).toBeNull();
    unmount();

    const online = render(<VentasSaintView {...propsOnline()} />);
    expect(screen.getByRole("region", { name: "Online" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Resumen" })).toBeNull();
    online.unmount();

    render(<VentasSaintView {...propsTienda()} />);
    expect(screen.getByRole("region", { name: "Tienda" })).toBeInTheDocument();
  });

  it.each([
    ["resumen", propsDe],
    ["online", propsOnline],
    ["tienda", propsTienda],
  ] as const)("la pestaña %s lleva el pie de las anuladas", (_vista, armar) => {
    render(<VentasSaintView {...armar()} />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("sin los bloques de una pestaña no lanza: dice que no hay datos", () => {
    // Una página que olvidara leer un bloque no puede tumbar la pantalla entera.
    render(<VentasSaintView {...propsDe({ vista: "online", online: undefined, pedidos: undefined, alertas: undefined })} />);

    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });
});

describe("VentasSaintView: el asesor", () => {
  it("ve «Mis pedidos», sin pestañas, sin totales y sin el pie de las anuladas", () => {
    render(<VentasSaintView {...propsAsesor()} />);

    expect(screen.getByRole("heading", { name: "Mis pedidos" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("region", { name: "Resumen" })).toBeNull();
    expect(screen.queryByText(AVISO)).toBeNull();
  });

  it("aunque la página le pasara una vista de gerencia, sigue viendo solo sus pedidos", () => {
    render(<VentasSaintView {...{ ...propsAsesor(), vista: "online" as const }} />);

    expect(screen.getByRole("heading", { name: "Mis pedidos" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Online" })).toBeNull();
  });

  it("conserva el control de período (acota sus pedidos)", () => {
    render(<VentasSaintView {...propsAsesor()} />);
    expect(screen.getByRole("group", { name: "Período" })).toBeInTheDocument();
  });
});

describe("VentasSaintView: meta de hoy y calendario (V-T8b)", () => {
  it.each([
    ["resumen", () => propsDe(conMetas()), "Meta de hoy: $ 1.700 de $ 4.400"],
    ["online", () => ({ ...propsOnline(), ...conMetas() }), "Meta de hoy: $ 1.000 de $ 2.600"],
    ["tienda", () => ({ ...propsTienda(), ...conMetas() }), "Meta de hoy: $ 500 de $ 1.800"],
  ] as const)("la pestaña %s mide la meta de hoy contra lo facturado y trae su calendario", (_vista, armar, texto) => {
    render(<VentasSaintView {...armar()} />);

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveTextContent(texto);
    expect(screen.getByRole("region", { name: "Cumplimiento de la meta diaria" })).toBeInTheDocument();
  });

  it("«hoy» sale de la hora de la lectura en Caracas, no del período elegido", () => {
    // 4/12/2026 02:00 UTC = 3/12 22:00 en Caracas: «hoy» es el 3/12 (en cero), no el 4/12 que sí facturó.
    const tardeEnCaracas = new Date("2026-12-04T02:00:00Z");
    render(<VentasSaintView {...propsDe({ ...conMetas(), ahora: tardeEnCaracas })} />);

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveTextContent("Meta de hoy: $ 0,00 de $ 4.400");
  });

  it("sin las metas ni la serie (la página no las leyó) avisa en su sitio y no tumba la pestaña", () => {
    render(<VentasSaintView {...propsDe()} />);

    expect(screen.getAllByRole("alert", { name: "Metas diarias" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "Resumen" })).toBeInTheDocument();
  });

  it("el asesor no ve meta ni calendario, aunque le lleguen", () => {
    render(<VentasSaintView {...{ ...propsAsesor(), ...conMetas() }} />);

    expect(screen.queryByRole("region", { name: "Meta de hoy" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Cumplimiento de la meta diaria" })).toBeNull();
  });
});
