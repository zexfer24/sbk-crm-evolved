/** @vitest-environment jsdom */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { AnaliticasView, type AnaliticasViewProps } from "@/components/paneles/analiticas-view";
import { DashboardView } from "@/components/paneles/dashboard-view";
import {
  activas,
  canal,
  conversaciones,
  lecturaBase,
  ok,
  propsBase,
  ventas,
} from "@/components/paneles/dashboard/dashboard-fixtures";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { TEXTO_INICIO_PANELES, TEXTO_SIN_PREVIO } from "@/lib/paneles/periodos";
import { rangosDeAnaliticas } from "@/lib/paneles/rangos";

/**
 * Plan «Los paneles cuentan desde el lunes 16/11/2026 y se refrescan solos»
 * (21/11/2026), T4: la pantalla dice la verdad sobre el piso. Estos tests
 * ejercitan las vistas con el piso POR DEFECTO (`INICIO_PANELES`) y relojes de
 * después del 16/11; los demás tests de paneles fijan el reloj el 13/11 y pasan
 * `piso: null` para seguir probando el comportamiento de antes.
 */

// El canal «tienda» visible (D1, 21/11/2026: hoy está oculto); `tienda-oculta.test.tsx` cubre el caso oculto.
vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/panel",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/app-rail", () => ({
  AppRail: () => <nav data-testid="rail" />,
  AppTopNav: () => <nav data-testid="topnav" />,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));
vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: { success: vi.fn(), danger: vi.fn() } };
});

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  document.body.innerHTML = "";
});

// Sábado 21/11/2026, 9:20 am en Caracas: la tienda no abre.
const SABADO_21 = new Date("2026-11-21T09:20:00-04:00");
// Lunes 30/11/2026: «7 días» ya cabe entero desde el piso, así que su previo existe.
const LUNES_30 = new Date("2026-11-30T11:00:00-04:00");

const textoDeLaPagina = () => document.body.textContent ?? "";

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

// 3/12/2026 (V-T15): el Dashboard ya no mide lo ENVIADO (que sí empezó a contar el 16/11/2026) sino lo FACTURADO en
// SAINT, que cubre todo el historial: el piso de los paneles (`INICIO_PANELES`) no le aplica. Salieron de aquí los
// tests del Dashboard viejo —«sin período anterior comparable» de las tarjetas de envíos, la proyección que esperaba
// 10 días con envíos desde el piso y el tablero mensual que arrancaba en el mes del piso—: esas tarjetas ya no existen.
// Lo que sigue protegiendo este archivo del Dashboard es lo contrario: que NO vuelva a hablar del piso.
describe("Dashboard: el piso del 16/11/2026 es de los paneles de envíos, no de lo facturado", () => {
  it("«Hoy» y «7 días» no avisan que se cuenta desde el 16/11 ni dicen «Sin período anterior comparable»", () => {
    const { unmount } = render(<DashboardView {...propsBase({ ahora: SABADO_21 })} />);
    expect(document.body.textContent).not.toMatch(new RegExp(TEXTO_INICIO_PANELES));
    expect(document.body.textContent).not.toContain(TEXTO_SIN_PREVIO);
    unmount();

    render(
      <DashboardView {...propsBase({ ahora: LUNES_30, periodo: "7d", lectura: lecturaBase("7d", {}, LUNES_30) })} />
    );
    expect(document.body.textContent).not.toMatch(new RegExp(TEXTO_INICIO_PANELES));
    expect(document.body.textContent).not.toContain(TEXTO_SIN_PREVIO);
  });
});

// ---------------------------------------------------------------------------
// Analíticas
// ---------------------------------------------------------------------------

function propsAnaliticas(extra: Partial<AnaliticasViewProps> = {}): AnaliticasViewProps {
  return {
    periodo: "7d",
    vista: "resumen",
    ahora: SABADO_21,
    rangos: rangosDeAnaliticas("7d", SABADO_21),
    ventas: ok(ventas()),
    ventasPrevio: null,
    conversaciones: conversaciones(),
    conversacionesPrevio: null,
    ventasAnio: ok(ventas()),
    ventasActivas: ok(activas()),
    horario: DEFAULT_BUSINESS_HOURS,
    tasaBcv: 40,
    ...extra,
  };
}

const kpi = (nombre: string) => screen.getByRole("region", { name: nombre });
const botonComparar = () => screen.getByRole("button", { name: /Comparar con el período anterior/ });

describe("Analíticas sin período anterior comparable (reloj del 21/11)", () => {
  it("el chip de contexto lo dice con el texto largo y no hay «Contra: …»", () => {
    render(<AnaliticasView {...propsAnaliticas()} />);
    expect(document.querySelector(".an-contexto")).toHaveTextContent(TEXTO_SIN_PREVIO);
    expect(screen.queryByText(/^Contra:/)).toBeNull();
  });

  it("el botón «Comparar» queda deshabilitado, apagado y con el porqué en el title", () => {
    render(<AnaliticasView {...propsAnaliticas()} />);
    const boton = botonComparar();
    expect(boton).toBeDisabled();
    expect(boton).toHaveAttribute("aria-pressed", "false");
    expect(boton).toHaveAttribute("title", TEXTO_SIN_PREVIO);
  });

  it("los cinco KPI muestran «Sin período anterior comparable» y ningún porcentaje", () => {
    render(<AnaliticasView {...propsAnaliticas()} />);
    for (const nombre of ["Enviado a SAINT", "Envíos", "Promedio por envío", "Tasa de conversión", "Clientes que regresan"]) {
      expect(within(kpi(nombre)).getByText("Sin período anterior comparable")).toBeInTheDocument();
    }
    expect(textoDeLaPagina()).not.toMatch(/−100|∞|vs\./);
    expect(document.querySelector(".pn-linea--previa")).toBeNull();
  });

  it("«Enviado en el tiempo» pinta el texto en su bloque «Variación» y no dibuja la línea previa", () => {
    render(<AnaliticasView {...propsAnaliticas()} />);
    const ingresos = document.getElementById("ingresos")!;
    const variacion = within(ingresos).getByText("Variación").parentElement!;
    expect(variacion).toHaveTextContent(TEXTO_SIN_PREVIO);
    expect(ingresos.querySelector(".pn-linea--previa")).toBeNull();
  });

  it("«7 días» avisa que los paneles cuentan desde el lunes 16/11/2026 y «Hoy» no", () => {
    const { unmount } = render(<AnaliticasView {...propsAnaliticas()} />);
    expect(document.querySelector(".an-contexto")).toHaveTextContent(TEXTO_INICIO_PANELES);
    unmount();

    render(<AnaliticasView {...propsAnaliticas({ periodo: "hoy", rangos: rangosDeAnaliticas("hoy", SABADO_21) })} />);
    expect(document.querySelector(".an-contexto")).not.toHaveTextContent(TEXTO_INICIO_PANELES);
  });

  it("con el reloj del 30/11 y «7 días» el previo existe: el botón se habilita y vuelven las variaciones", () => {
    const ahora = LUNES_30;
    render(
      <AnaliticasView
        {...propsAnaliticas({
          ahora,
          rangos: rangosDeAnaliticas("7d", ahora),
          ventasPrevio: ok(
            ventas({
              canales: {
                online: canal({ ingresos: 400, envios: 4, unidades: 8, ticket: 100 }),
                tienda: canal({ ingresos: 200, envios: 4, unidades: 6, ticket: 50 }),
              },
            })
          ),
          conversacionesPrevio: conversaciones(),
        })}
      />
    );
    expect(botonComparar()).toBeEnabled();
    expect(botonComparar()).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(TEXTO_SIN_PREVIO)).toBeNull();
    expect(screen.queryByText("Sin período anterior comparable")).toBeNull();
    expect(document.querySelector(".an-contexto")).toHaveTextContent("Contra:");
    expect(within(kpi("Enviado a SAINT")).getByText(/%/)).toBeInTheDocument();
  });
});

describe("Analíticas: «Mes a mes» desde el mes del piso", () => {
  const filaMes = (dia: string, online: number, tienda: number) => ({
    t: `${dia}T00:00:00-04:00`,
    online,
    tienda,
    envios_online: 2,
    envios_tienda: 1,
  });
  const anio = (...filas: ReturnType<typeof filaMes>[]) => ok(ventas({ serie: filas }));

  it("arranca en noviembre «desde el 16» y la nota dice por qué la tabla empieza ahí", () => {
    const anioDeDatos = anio(filaMes("2026-10-28", 500, 100), filaMes("2026-11-17", 800, 434.5));
    render(<AnaliticasView {...propsAnaliticas({ ventasAnio: anioDeDatos })} />);
    const mensual = document.getElementById("mensual")!;
    const filas = within(within(mensual).getByRole("table")).getAllByRole("row").slice(1);
    expect(filas.map((f) => within(f).getAllByRole("rowheader")[0].textContent)).toEqual(["Noviembre (desde el 16) En curso"]);
    expect(within(mensual).getByText(`${TEXTO_INICIO_PANELES} y por eso la tabla empieza en noviembre.`)).toBeInTheDocument();
  });

  it("en diciembre, diciembre no se compara con un noviembre recortado: su variación es «—»", () => {
    const ahora = new Date("2026-12-15T12:00:00-04:00");
    const anioDeDatos = anio(filaMes("2026-11-17", 800, 400), filaMes("2026-12-02", 1500, 500));
    render(
      <AnaliticasView
        {...propsAnaliticas({
          ahora,
          periodo: "mes",
          rangos: rangosDeAnaliticas("mes", ahora),
          ventasAnio: anioDeDatos,
        })}
      />
    );
    const mensual = document.getElementById("mensual")!;
    const filas = within(within(mensual).getByRole("table")).getAllByRole("row").slice(1);
    expect(filas).toHaveLength(2);
    const diciembre = filas[1];
    expect(within(diciembre).getByRole("rowheader")).toHaveTextContent("Diciembre");
    const celdas = within(diciembre).getAllByRole("cell");
    expect(celdas[celdas.length - 1]).toHaveTextContent("—");
  });

  it("sin piso el corte sigue siendo el primer mes con envíos y no hay nota", () => {
    const anioDeDatos = anio(filaMes("2026-10-28", 500, 100), filaMes("2026-11-17", 800, 434.5));
    render(<AnaliticasView {...propsAnaliticas({ ventasAnio: anioDeDatos, rangos: rangosDeAnaliticas("7d", SABADO_21, null) })} />);
    const mensual = document.getElementById("mensual")!;
    const filas = within(within(mensual).getByRole("table")).getAllByRole("row").slice(1);
    expect(filas.map((f) => within(f).getAllByRole("rowheader")[0].textContent)).toEqual(["Octubre", "Noviembre En curso"]);
    expect(within(mensual).queryByText(/la tabla empieza en/)).toBeNull();
  });
});

describe("los textos y constantes del 26/10/2026 ya no existen en pantalla", () => {
  it("ni el Dashboard ni Analíticas los pintan", () => {
    render(<DashboardView {...propsBase({ ahora: SABADO_21, periodo: "30d", lectura: lecturaBase("30d", {}, SABADO_21) })} />);
    expect(textoDeLaPagina()).not.toMatch(/26\/10|26 de octubre/);
  });
});
