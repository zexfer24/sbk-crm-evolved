/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { caido, ok, productosEjemplo, serieDiariaEjemplo, tiendaEjemplo, totalesEjemplo } from "@/lib/ventas-saint/fixtures";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { TiendaFacturadaView, type TiendaFacturadaViewProps } from "@/components/paneles/tienda-facturada-view";

/**
 * «En tienda» de Analíticas (V-T13, 3/12/2026; el Dashboard dejó de usarla en V-T15): lo FACTURADO en el mostrador, dentro del
 * marco del panel. La pantalla de la pestaña ya la prueba `tienda.test.tsx`; acá se prueba lo propio:
 * el marco (título y entrada del menú según el panel), el selector con las tres vistas, el período de
 * los paneles, el enlace a «Ventas SAINT», el aviso de las anuladas y que una lectura caída no tumbe
 * al resto.
 */

const replace = vi.fn();
let consulta = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/panel",
  useSearchParams: () => new URLSearchParams(consulta),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));
vi.mock("@/components/app-rail", () => ({
  AppRail: ({ active, verPaneles }: { active: string; verPaneles?: boolean }) => (
    <nav data-testid="rail" data-active={active} data-ver-paneles={String(Boolean(verPaneles))} />
  ),
  AppTopNav: () => <nav data-testid="topnav" />,
}));

const AHORA = new Date("2026-12-10T14:20:00-04:00");
const AVISO = "Las facturas anuladas en SAINT todavía no se descuentan.";
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

function propsDe(extra: Partial<TiendaFacturadaViewProps> = {}): TiendaFacturadaViewProps {
  return {
    panel: "analiticas",
    periodo: "7d",
    rango: resolverPeriodo({ periodo: "7d" }, AHORA),
    ahora: AHORA,
    totales: ok(totalesEjemplo),
    anterior: null,
    productos: ok(productosEjemplo),
    tienda: ok(tiendaEjemplo),
    metas: ok([
      { canal: "online" as const, vigente_desde: "2026-11-01", monto_usd: 2_600 },
      { canal: "tienda" as const, vigente_desde: "2026-11-01", monto_usd: 1_800 },
    ]),
    recientes: ok({
      ...structuredClone(totalesEjemplo),
      serie: serieDiariaEjemplo("2026-12-10", { "2026-12-10": { online: 1_000, tienda: 500, por_clasificar: 200 } }),
    }),
    horario: DEFAULT_BUSINESS_HOURS,
    ...extra,
  };
}

beforeEach(() => {
  replace.mockClear();
  consulta = "";
});

describe("TiendaFacturadaView: el marco del panel", () => {
  // 3/12/2026 (V-T15): el Dashboard ya no usa esta vista (tiene la suya, `DashboardView`); queda solo Analíticas.
  it("se titula «Analíticas» y marca su entrada del menú", () => {
    render(<TiendaFacturadaView {...propsDe()} />);

    expect(screen.getByRole("heading", { level: 1, name: "Analíticas" })).toBeInTheDocument();
    expect(screen.getByTestId("rail")).toHaveAttribute("data-active", "analiticas");
    expect(screen.getByTestId("rail")).toHaveAttribute("data-ver-paneles", "true");
  });

  it("entrega el menú y el main como únicos hijos del grid del marco", () => {
    const { container } = render(<TiendaFacturadaView {...propsDe()} />);
    expect(container.querySelector(".dash > .dash-frame")!.childElementCount).toBe(2);
  });
});

describe("TiendaFacturadaView: selector y período", () => {
  it("el selector de canal ofrece las tres vistas con «En tienda» elegida", () => {
    render(<TiendaFacturadaView {...propsDe()} />);

    const grupo = screen.getByRole("group", { name: "Canal" });
    expect(within(grupo).getAllByRole("button").map((b) => b.textContent)).toEqual(["Resumen", "Online", "En tienda"]);
    expect(within(grupo).getByRole("button", { name: "En tienda" })).toHaveAttribute("aria-pressed", "true");
  });

  it("elegir «Online» cambia la URL conservando el período", async () => {
    consulta = "periodo=7d&vista=tienda";
    render(<TiendaFacturadaView {...propsDe()} />);

    await usuario().click(screen.getByRole("button", { name: "Online" }));
    const [url] = replace.mock.calls[0];
    const buscado = new URLSearchParams(String(url).split("?")[1]);
    expect(buscado.get("vista")).toBe("online");
    expect(buscado.get("periodo")).toBe("7d");
  });

  it("el período es el de los paneles (hoy, 7 y 30 días, mes, año) con el actual elegido", () => {
    render(<TiendaFacturadaView {...propsDe({ periodo: "30d", rango: resolverPeriodo({ periodo: "30d" }, AHORA) })} />);

    const grupo = screen.getByRole("group", { name: "Período" });
    expect(within(grupo).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Hoy",
      "7 días",
      "30 días",
      "Este mes",
      "Este año",
    ]);
    expect(within(grupo).getByRole("button", { name: "30 días" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("TiendaFacturadaView: lo facturado en el mostrador", () => {
  it("pinta las tarjetas de la TIENDA (no el total) y la caja que más vendió", () => {
    render(<TiendaFacturadaView {...propsDe()} />);

    expect(within(screen.getByRole("region", { name: "Venta sin IVA" })).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(screen.queryByText("Bs 10.782.500,00")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Caja que más vendió" })).getByText("Caja 1")).toBeInTheDocument();
  });

  it("trae la meta de hoy de la tienda y su calendario", () => {
    render(<TiendaFacturadaView {...propsDe()} />);

    expect(screen.getByRole("region", { name: "Meta de hoy" })).toHaveAttribute("data-canal", "tienda");
    expect(screen.getByRole("list", { name: /Cumplimiento de la meta/ })).toBeInTheDocument();
  });

  it("el aviso de las anuladas va al pie", () => {
    render(<TiendaFacturadaView {...propsDe()} />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it.each([
    ["7d", "/ventas-saint?periodo=7d&vista=tienda"],
    ["mes", "/ventas-saint?periodo=mes&vista=tienda"],
  ] as const)("el enlace «Ver todo en Ventas SAINT» con %s lleva el período y la vista", (periodo, href) => {
    render(<TiendaFacturadaView {...propsDe({ periodo, rango: resolverPeriodo({ periodo }, AHORA) })} />);
    expect(screen.getByRole("link", { name: "Ver todo en Ventas SAINT" })).toHaveAttribute("href", href);
  });
});

describe("TiendaFacturadaView: cada bloque degrada por su cuenta", () => {
  it("con la tienda caída las tarjetas siguen y solo ese bloque dice «No disponible»", () => {
    render(<TiendaFacturadaView {...propsDe({ tienda: caido("Falta conectar") })} />);

    expect(screen.getByRole("alert", { name: "Ventas de la tienda" })).toHaveTextContent("No disponible:");
    expect(screen.getByRole("region", { name: "Venta sin IVA" })).toBeInTheDocument();
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("sin el bloque de la tienda (la página no lo leyó) avisa en su sitio en vez de lanzar", () => {
    render(<TiendaFacturadaView {...propsDe({ tienda: undefined })} />);
    expect(screen.getByRole("alert", { name: "Ventas de la tienda" })).toHaveTextContent("No disponible:");
  });

  it("con los totales caídos cae su bloque y siguen los productos y la meta vacía de datos", () => {
    render(<TiendaFacturadaView {...propsDe({ totales: caido("Se cayó") })} />);

    expect(screen.getByRole("alert", { name: "Totales de ventas" })).toHaveTextContent("Se cayó");
    expect(screen.getByRole("table", { name: "Productos más vendidos" })).toBeInTheDocument();
  });
});
