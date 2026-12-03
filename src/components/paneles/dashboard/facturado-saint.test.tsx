/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { BloqueCalendario } from "@/components/ventas-saint/meta-de-hoy";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { caido, ok, totalesEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import { AHORA, facturadoBase } from "@/components/paneles/dashboard/dashboard-fixtures";
import { FacturadoSaint } from "@/components/paneles/dashboard/facturado-saint";

/**
 * «Facturado en SAINT» del Dashboard (V-T13, 3/12/2026). Resumen pinta el total y el reparto
 * Online/Tienda; Online solo su módulo (con la regla V6 de `online.tsx`); las dos, la meta de
 * hoy y el enlace a «Ventas SAINT» con el período y la vista. Una lectura caída pinta «No
 * disponible» en esta sección y nada más.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/panel",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

const AVISO_V6 = /Online y Tienda se separan bien desde el 3\/12\/2026/;

// Con «7 días» y AHORA = 13/11/2026 el anterior (6/11) cae antes del 3/12: V6 apaga la variación por módulo.
const periodoAntes = resolverPeriodo({ periodo: "7d" }, AHORA);
// Un período comparable por módulo: el anterior empieza el 3/12 o después.
const AHORA_COMPARABLE = new Date("2026-12-10T14:20:00-04:00");
const periodoComparable = resolverPeriodo({ periodo: "hoy" }, AHORA_COMPARABLE);

const seccion = () => screen.getByRole("region", { name: "Facturado en SAINT" });
const tarjeta = (nombre: string) => within(seccion()).getByRole("region", { name: nombre });

function armar(
  vista: "resumen" | "online",
  facturado = facturadoBase(),
  ahora: Date = AHORA
) {
  return <FacturadoSaint vista={vista} facturado={facturado} horario={DEFAULT_BUSINESS_HOURS} ahora={ahora} />;
}

describe("FacturadoSaint: cabecera y enlace", () => {
  it("es una sección con nombre, con el título «Facturado en SAINT»", () => {
    render(armar("resumen"));
    expect(within(seccion()).getByRole("heading", { level: 2, name: "Facturado en SAINT" })).toBeInTheDocument();
  });

  it.each([
    ["resumen", "hoy", "/ventas-saint?periodo=hoy&vista=resumen"],
    ["online", "7d", "/ventas-saint?periodo=7d&vista=online"],
  ] as const)("el enlace «Ver todo en Ventas SAINT» de %s con %s lleva el período y la vista", (vista, periodo, href) => {
    render(armar(vista, facturadoBase({ periodo: resolverPeriodo({ periodo }, AHORA) })));
    expect(within(seccion()).getByRole("link", { name: "Ver todo en Ventas SAINT" })).toHaveAttribute("href", href);
  });
});

describe("FacturadoSaint: Resumen", () => {
  it("pinta el TOTAL (no un módulo) y el reparto Online/Tienda como cuarta tarjeta", () => {
    render(armar("resumen"));

    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 10.782.500,00")).toBeInTheDocument();
    expect(within(tarjeta("Facturas")).getByText("84")).toBeInTheDocument();
    const reparto = tarjeta("Reparto Online y Tienda");
    expect(reparto).toHaveTextContent("Online");
    expect(reparto).toHaveTextContent("Tienda");
    expect(reparto).toHaveTextContent("Por clasificar: Bs 312.000,00");
  });

  it("trae la meta de hoy de la suma, y NO el calendario de metas", () => {
    render(armar("resumen"));

    const meta = within(seccion()).getByRole("region", { name: "Meta de hoy" });
    expect(meta).toHaveAttribute("data-canal", "resumen");
    expect(within(seccion()).queryByRole("heading", { name: /cumplimiento/i })).toBeNull();
    expect(within(seccion()).queryByRole("list", { name: /Cumplimiento de la meta/ })).toBeNull();
    expect(seccion().textContent).toMatch(/La meta es la suma de Online y Tienda/);
  });

  it("el calendario existe con estos mismos datos en «Ventas SAINT»: la ausencia de arriba no es de adorno", () => {
    const f = facturadoBase();
    render(
      <BloqueCalendario
        canal="resumen"
        contexto={{ metas: f.metas, recientes: f.recientes, horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-13" }}
      />
    );
    expect(screen.getByRole("list", { name: /Cumplimiento de la meta/ })).toBeInTheDocument();
  });
});

describe("FacturadoSaint: Online", () => {
  it("pinta SOLO su módulo y no el total", () => {
    render(armar("online", facturadoBase({ periodo: periodoComparable, anterior: null }), AHORA_COMPARABLE));

    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(within(tarjeta("Facturas")).getByText("36")).toBeInTheDocument();
    expect(within(seccion()).queryByText("Bs 10.782.500,00")).toBeNull();
    expect(within(seccion()).getByRole("region", { name: "Meta de hoy" })).toHaveAttribute("data-canal", "online");
  });

  it("con un período comparable muestra la variación del módulo contra el anterior", () => {
    const previo: FacturadoTotales = structuredClone(totalesEjemplo);
    previo.modulos.online.base = 5_400_000;
    render(armar("online", facturadoBase({ periodo: periodoComparable, anterior: ok(previo) }), AHORA_COMPARABLE));

    // 6.480.000 contra 5.400.000 = +20,0 %.
    expect(within(tarjeta("Venta sin IVA")).getByText(/\+20,0 % vs\./)).toBeInTheDocument();
    expect(screen.queryByText(AVISO_V6)).toBeNull();
  });

  it("V6: antes del 3/12 no hay variación por módulo y el aviso sale UNA sola vez", () => {
    render(armar("online", facturadoBase({ periodo: periodoAntes, anterior: ok(totalesEjemplo) })));

    expect(screen.getAllByText(AVISO_V6)).toHaveLength(1);
    expect(screen.queryByText(/vs\./)).toBeNull();
  });

  it("Resumen usa el anterior del TOTAL aunque antes del 3/12 el módulo no sea comparable", () => {
    const previo: FacturadoTotales = structuredClone(totalesEjemplo);
    previo.total.base = 9_000_000;
    render(armar("resumen", facturadoBase({ periodo: periodoAntes, anterior: ok(previo) })));

    expect(within(tarjeta("Venta sin IVA")).getByText(/\+19,8 % vs\./)).toBeInTheDocument();
  });
});

describe("FacturadoSaint: degrada por su cuenta", () => {
  it("con los totales caídos pinta «No disponible» en la sección y deja la meta", () => {
    render(armar("resumen", facturadoBase({ totales: caido("Falta conectar") })));

    const alerta = within(seccion()).getByRole("alert", { name: "Totales facturados en SAINT" });
    expect(alerta).toHaveTextContent("No disponible:");
    expect(alerta).toHaveTextContent("Falta conectar");
    expect(within(seccion()).queryByRole("region", { name: "Venta sin IVA" })).toBeNull();
    expect(within(seccion()).getByRole("region", { name: "Meta de hoy" })).toBeInTheDocument();
  });

  it("con las metas caídas las tarjetas siguen y cae solo la meta", () => {
    render(armar("online", facturadoBase({ metas: caido("Falta metas_venta") })));

    expect(within(seccion()).getByRole("region", { name: "Venta sin IVA" })).toBeInTheDocument();
    expect(within(seccion()).getByRole("alert", { name: "Metas diarias" })).toHaveTextContent("Falta metas_venta");
    expect(within(seccion()).queryByRole("region", { name: "Meta de hoy" })).toBeNull();
  });
});
