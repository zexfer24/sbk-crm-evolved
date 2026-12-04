/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardView } from "@/components/paneles/dashboard-view";
import { AVISO_ANULADAS } from "@/components/ventas-saint/ventas-saint-view";
import {
  AHORA,
  AHORA_ACTIVAS,
  AHORA_DOMINGO,
  activas,
  activasComoHoy,
  activasConDesglose,
  caido,
  conversaciones,
  lecturaBase,
  ok,
  propsBase,
} from "@/components/paneles/dashboard/dashboard-fixtures";

// Estos tests describen el canal «tienda» visible (D1, 21/11/2026: hoy está oculto); `tienda-oculta.test.tsx` cubre el caso oculto.
vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

/**
 * Plan "Paneles" (13/11/2026), C4: el Dashboard (`/panel`). Reescrito el 3/12/2026 (plan «Ventas SAINT», V-T15,
 * «El Dashboard se unifica en lo FACTURADO»): el dinero sale SOLO de lo facturado en SAINT. La meta de hoy y la
 * gráfica del día son UNA tarjeta («Facturado hoy»); lo ENVIADO ya no se mide, queda la cuenta de «pedidos sin
 * facturar». Las tres vistas (Resumen · Online · En tienda) comparten la estructura: fila 1 hoy + período, fila 2
 * cuatro tarjetas, fila 3 el tiempo, fila 4 quién facturó, fila 5 lo que está en curso (sin la tienda).
 * jsdom no calcula layout: la revisión visual (1440, 1024 y 390 px, tema claro y oscuro) se hace en el navegador.
 */

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
  usePathname: () => "/panel",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/app-rail", () => ({
  AppRail: () => <nav data-testid="rail" />,
  AppTopNav: () => <nav data-testid="topnav" />,
}));

beforeEach(() => {
  replace.mockClear();
  refresh.mockClear();
});

const seccion = (nombre: string) => screen.getByRole("region", { name: nombre });
const hay = (nombre: string) => screen.queryByRole("region", { name: nombre }) !== null;

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

describe("DashboardView: la estructura unificada en lo facturado", () => {
  it("Resumen: hoy y período arriba, cuatro tarjetas, quién facturó y lo que está en curso", () => {
    render(<DashboardView {...propsBase()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();

    // Fila 1.
    expect(seccion("Facturado hoy")).toHaveClass("pn-card--hero");
    expect(within(seccion("Facturado hoy")).getByText("$ 520")).toBeInTheDocument();
    expect(seccion("Facturado en SAINT")).toBeInTheDocument();
    // Fila 2.
    for (const t of ["Ticket promedio", "Facturas", "Pedidos sin facturar", "Tasa de conversión"]) expect(seccion(t)).toBeInTheDocument();
    expect(hay("Hora con más venta")).toBe(false);
    // Fila 4.
    expect(screen.getByRole("heading", { level: 2, name: "Quién facturó" })).toBeInTheDocument();
    expect(seccion("Pedidos del CRM por asesor")).toBeInTheDocument();
    expect(seccion("En tienda, por cajero")).toBeInTheDocument();
    expect(screen.getByText("Lo facturado directo en SAINT por asesores está en Online.")).toBeInTheDocument();
    // Fila 5.
    expect(screen.getByRole("heading", { level: 2, name: "En curso" })).toBeInTheDocument();
    for (const t of ["Ventas activas", "Lo más viejo sin procesar", "Conversión por persona"]) expect(seccion(t)).toBeInTheDocument();
    // Pie.
    expect(screen.getByText("Montos sin IVA, a la tasa interna de SAINT en dólares.")).toBeInTheDocument();
    expect(screen.getByText(AVISO_ANULADAS)).toBeInTheDocument();
  });

  it("Online: sus rankings son los pedidos del CRM por asesor y lo facturado directo en SAINT", () => {
    render(<DashboardView {...propsBase({ vista: "online" })} />);
    expect(within(seccion("Facturado hoy")).getByText("$ 350")).toBeInTheDocument();
    expect(seccion("Pedidos del CRM por asesor")).toBeInTheDocument();
    expect(seccion("Facturado directo en SAINT")).toBeInTheDocument();
    expect(screen.getByText(/Por asesor no se descuentan las devoluciones/)).toBeInTheDocument();
    expect(hay("En tienda, por cajero")).toBe(false);
    expect(hay("Hora con más venta")).toBe(false);
    expect(screen.getByRole("heading", { level: 2, name: "En curso" })).toBeInTheDocument();
  });

  it("En tienda: caja y hora pico en la fila 2, rankings por caja y cajero, y NADA de lo que pasa por el CRM", () => {
    render(<DashboardView {...propsBase({ vista: "tienda" })} />);
    expect(within(seccion("Facturado hoy")).getByText("$ 150")).toBeInTheDocument();
    expect(within(seccion("Caja que más vendió")).getByText("Caja 1")).toBeInTheDocument();
    const pico = seccion("Hora con más venta");
    expect(within(pico).getByText("11 a. m.")).toBeInTheDocument();
    expect(seccion("Por caja")).toBeInTheDocument();
    expect(seccion("Por cajero")).toBeInTheDocument();
    for (const t of ["Pedidos sin facturar", "Tasa de conversión", "Ventas activas", "Lo más viejo sin procesar", "Conversión por persona"]) {
      expect(hay(t), t).toBe(false);
    }
    expect(screen.queryByRole("heading", { level: 2, name: "En curso" })).toBeNull();
  });

  it("hay UNA sola tarjeta oscura y UNA sola barra de avance de meta, en cada vista", () => {
    for (const vista of ["resumen", "online", "tienda"] as const) {
      const { container, unmount } = render(<DashboardView {...propsBase({ vista })} />);
      expect(container.querySelectorAll(".pn-card--hero"), vista).toHaveLength(1);
      expect(screen.getAllByRole("progressbar"), vista).toHaveLength(1);
      unmount();
    }
  });

  it("ya no habla de lo enviado: ni «Enviado hoy», ni «Enviado a SAINT» como sección, ni «Venta sin IVA», ni «Unidades»", () => {
    for (const vista of ["resumen", "online", "tienda"] as const) {
      const { container, unmount } = render(<DashboardView {...propsBase({ vista })} />);
      const texto = container.textContent ?? "";
      expect(texto, vista).not.toMatch(/Enviado hoy|Enviado por mes|Unidades|Venta sin IVA|Proyección/i);
      expect(screen.queryByRole("heading", { name: /Enviado a SAINT/ }), vista).toBeNull();
      expect(hay("Enviado a SAINT"), vista).toBe(false);
      unmount();
    }
  });
});

describe("DashboardView: «Facturado en el tiempo»", () => {
  it("con «hoy» no se pinta (la gráfica del día vive en «Facturado hoy»)", () => {
    render(<DashboardView {...propsBase()} />);
    expect(hay("Facturado en el tiempo")).toBe(false);
  });

  it.each(["resumen", "online", "tienda"] as const)("con «30 días» se pinta en %s", (vista) => {
    const base = propsBase({ periodo: "30d", vista });
    render(<DashboardView {...base} lectura={lecturaBase("30d", { online: base.lectura.online, tienda: base.lectura.tienda, pedidos: base.lectura.pedidos })} />);
    const t = seccion("Facturado en el tiempo");
    expect(t).toBeInTheDocument();
    expect(t.textContent).not.toMatch(/Venta sin IVA/);
  });

  it("si cae el total, la gráfica no se pinta y el resto del Dashboard sigue", () => {
    const base = propsBase({ periodo: "30d" });
    render(<DashboardView {...base} lectura={lecturaBase("30d", { totales: caido("Sin totales"), online: base.lectura.online, tienda: base.lectura.tienda, pedidos: base.lectura.pedidos })} />);
    expect(hay("Facturado en el tiempo")).toBe(false);
    expect(seccion("Facturado hoy")).toBeInTheDocument();
    expect(screen.getAllByText(/Sin totales/).length).toBeGreaterThan(0);
  });
});

describe("DashboardView: bloques caídos", () => {
  it("si cae lo de hoy, «No disponible» sale en su lugar y lo demás sigue en pie", () => {
    const base = propsBase();
    render(<DashboardView {...base} lectura={{ ...base.lectura, deHoy: caido("Sin lo de hoy") }} />);
    expect(hay("Facturado hoy")).toBe(false);
    expect(screen.getAllByText(/Sin lo de hoy/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Reintentar/ }).length).toBeGreaterThan(0);
    expect(seccion("Facturado en SAINT")).toBeInTheDocument();
    expect(within(seccion("Ventas activas")).getByText("$600,00")).toBeInTheDocument();
  });

  it("si caen las metas, solo esa parte de «Facturado hoy» avisa: la cifra y la gráfica siguen", () => {
    const base = propsBase();
    render(<DashboardView {...base} lectura={{ ...base.lectura, metas: caido("Sin metas") }} />);
    const hoy = seccion("Facturado hoy");
    expect(within(hoy).getByText("$ 520")).toBeInTheDocument();
    expect(within(hoy).getByText(/Sin metas/)).toBeInTheDocument();
    expect(within(hoy).queryByRole("progressbar")).toBeNull();
  });

  it("si cae el total del período, «Facturado en SAINT» degrada pero «Facturado hoy» sigue", () => {
    const base = propsBase({ periodo: "30d" });
    render(<DashboardView {...base} lectura={lecturaBase("30d", { totales: caido("Sin totales"), online: base.lectura.online, tienda: base.lectura.tienda })} />);
    expect(hay("Facturado en SAINT")).toBe(false);
    expect(seccion("Facturado hoy")).toBeInTheDocument();
  });

  it("si cae la lectura Online, solo caen los rankings de Online", () => {
    const base = propsBase({ vista: "online" });
    render(<DashboardView {...base} lectura={{ ...base.lectura, online: caido("Sin online") }} />);
    expect(hay("Pedidos del CRM por asesor")).toBe(false);
    expect(screen.getAllByText(/Sin online/).length).toBeGreaterThan(0);
    expect(seccion("Ticket promedio")).toBeInTheDocument();
  });

  it("sin pedidos, «Pedidos sin facturar» dice «—», no cero", () => {
    const base = propsBase();
    render(<DashboardView {...base} lectura={{ ...base.lectura, pedidos: caido("Sin pedidos") }} />);
    expect(within(seccion("Pedidos sin facturar")).getByText("—")).toBeInTheDocument();
  });

  it("sin conversaciones, la conversión degrada sin tumbar lo facturado", () => {
    render(<DashboardView {...propsBase({ conversaciones: { ...caido("Las conversaciones fallaron."), recortado: false } })} />);
    expect(within(seccion("Facturado hoy")).getByText("$ 520")).toBeInTheDocument();
    expect(screen.getAllByText(/Las conversaciones fallaron/).length).toBeGreaterThan(0);
  });
});

describe("DashboardView: V6, el aviso de Online y Tienda sale UNA vez en toda la página", () => {
  it.each(["resumen", "online", "tienda"] as const)("%s, con un período que arranca antes del 3/12/2026", (vista) => {
    const base = propsBase({ vista, periodo: "7d" });
    const lectura = lecturaBase("7d", { online: base.lectura.online, tienda: base.lectura.tienda, pedidos: base.lectura.pedidos });
    render(<DashboardView {...base} lectura={lectura} ahora={new Date("2026-12-04T12:30:00-04:00")} />);
    expect(screen.getAllByText(/Online y Tienda se separan bien desde/)).toHaveLength(1);
  });

  it("con un período y un anterior posteriores al 3/12/2026 no sale ninguna vez", () => {
    // «Hoy» a 20/12: su anterior (jueves pasado, 13/12) también arranca después del 3/12.
    const ahora = new Date("2026-12-20T12:30:00-04:00");
    render(<DashboardView {...propsBase({ ahora, lectura: lecturaBase("hoy", {}, ahora) })} />);
    expect(screen.queryByText(/Online y Tienda se separan bien desde/)).toBeNull();
  });
});

describe("DashboardView: lo que sigue en curso", () => {
  it("la conversión por persona sale con el promedio del equipo y Seba", () => {
    render(<DashboardView {...propsBase()} />);
    const personas = seccion("Conversión por persona");
    expect(within(personas).getByText("Asesor 1")).toBeInTheDocument();
    expect(within(personas).getByText("30 %")).toBeInTheDocument();
    expect(within(personas).getByText("Seba")).toBeInTheDocument();
    expect(within(personas).getByText(/Promedio del equipo/)).toHaveTextContent("20 %");
  });

  it("si Seba no tuvo actividad dice «IA apagada»", () => {
    const sinSeba = conversaciones();
    if (sinSeba.ok) sinSeba.dato.conversion.personas = sinSeba.dato.conversion.personas.filter((p) => p.rol !== "ia");
    render(<DashboardView {...propsBase({ conversaciones: sinSeba })} />);
    expect(within(seccion("Conversión por persona")).getByText(/IA apagada/)).toBeInTheDocument();
  });

  it("la tasa de conversión abre su hoja", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase()} />);
    await user.click(within(seccion("Tasa de conversión")).getByRole("button", { name: /abrir detalle/i }));
    expect(await screen.findByRole("dialog", { name: /conversi/i })).toBeInTheDocument();
  });

  it("«Pedidos sin facturar» cuenta los pedidos en espera y lleva a su lista", () => {
    render(<DashboardView {...propsBase()} />);
    const t = seccion("Pedidos sin facturar");
    expect(within(t).getByRole("link", { name: "Ver los pedidos" })).toHaveAttribute("href", "/ventas-saint?periodo=hoy&vista=online");
  });
});

describe("DashboardView: un día en que la tienda no abre", () => {
  it("«Facturado hoy» lo dice y el resto del Dashboard sigue en pie", () => {
    render(<DashboardView {...propsBase({ ahora: AHORA_DOMINGO })} />);
    expect(within(seccion("Facturado hoy")).getByText("Hoy la tienda no abre")).toBeInTheDocument();
    expect(seccion("Facturado en SAINT")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("DashboardView: ventas activas", () => {
  it("marca con un chip lo que está por vencer (más de 24 h sin moverse)", () => {
    // Los ítems del fixture son del 13/11/2026: la antigüedad se mide contra ese reloj, no contra el del Dashboard facturado.
    render(<DashboardView {...propsBase({ ahora: AHORA })} />);
    const sec = seccion("Ventas activas");
    // Sin desglose se cuentan los ítems de la vista con más de 24 h: p-viejo, c-medio y p-medio.
    expect(within(sec).getByText("3 por vencer")).toBeInTheDocument();
    expect(sec.textContent).toMatch(/a las 48 h salen del conteo \(no se borran\)/);
    expect(sec.textContent).not.toMatch(/de más de 7 días/);
  });

  it("sin desglose (base vieja) la tarjeta conserva el reparto presupuestos/carritos y no inventa bloques", () => {
    render(<DashboardView {...propsBase()} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).getByRole("img", { name: "Reparto entre presupuestos (3) y carritos (2)" })).toBeInTheDocument();
    expect(within(sec).queryByText("De dónde")).toBeNull();
    expect(within(sec).queryByText("Quién lo armó")).toBeNull();
    expect(within(sec).queryByText("Se puede escribir")).toBeNull();
    // 29/11/2026: el pie «Ahora mismo · …» ya no vive en la tarjeta.
    expect(sec.textContent).not.toMatch(/Ahora mismo/);
  });

  it("la hoja lista los ítems del más viejo al más nuevo", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase({ ventasActivas: ok(activas({ items: activas().items.slice().reverse() })) })} />);

    await user.click(within(seccion("Ventas activas")).getByRole("button", { name: /abrir detalle/i }));

    const dialogo = await screen.findByRole("dialog", { name: "Ventas activas" });
    const filas = within(dialogo).getAllByRole("row").slice(1);
    expect(filas[0]).toHaveTextContent("Pedro Pérez");
    expect(filas[filas.length - 1]).toHaveTextContent("Marta Silva");
    // Un monto sin precio se dice «—», no $0.
    expect(filas[filas.length - 1]).toHaveTextContent("—");
  });

  it("«Lo más viejo» muestra los 5 más viejos y «Ver todas» abre la hoja de ventas activas", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase()} />);

    const viejo = seccion("Lo más viejo sin procesar");
    const nombres = within(viejo).getAllByRole("listitem");
    expect(nombres).toHaveLength(5);
    expect(nombres[0]).toHaveTextContent("Pedro Pérez");

    await user.click(within(viejo).getByRole("button", { name: "Ver todas" }));
    expect(await screen.findByRole("dialog", { name: "Ventas activas" })).toBeInTheDocument();
  });

  it("sin nada pendiente, «Lo más viejo» lo dice", () => {
    render(<DashboardView {...propsBase({ ventasActivas: ok(activas({ items: [], total: 0 })) })} />);
    expect(within(seccion("Lo más viejo sin procesar")).getByText(/Nada sin procesar/)).toBeInTheDocument();
  });
});

// Ventas activas con el desglose de la base (22/11/2026)
// ---------------------------------------------------------------------------

/** La fila (<li>) de un bloque de la tarjeta, buscada por su etiqueta. */
const fila = (contenedor: HTMLElement, etiqueta: string) => {
  const li = within(contenedor).getByText(etiqueta).closest("li");
  if (!li) throw new Error(`No hay una fila «${etiqueta}».`);
  return li as HTMLElement;
};

const propsConDesglose = (extra: Parameters<typeof propsBase>[0] = {}) =>
  propsBase({ ahora: AHORA_ACTIVAS, ventasActivas: ok(activasConDesglose()), ...extra });

const abrirHojaDeActivas = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(seccion("Ventas activas")).getByRole("button", { name: /abrir detalle/i }));
  return screen.findByRole("dialog", { name: "Ventas activas" });
};


describe("DashboardView: ventas activas con desglose", () => {
  // 29/11/2026: la hoja trae una cuenta regresiva viva; los fixtures son del 22/11 y,
  // con la hora real, la fila por cerrar estaría vencida al primer tick. Se congela
  // SOLO `Date` (los intervalos siguen reales para que `findBy`/`waitFor` funcionen).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AHORA_ACTIVAS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("la tarjeta muestra solo el monto, la barra y «De dónde» con dos filas (29/11/2026)", () => {
    render(<DashboardView {...propsConDesglose()} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).getByText("$700,00")).toBeInTheDocument();
    expect(within(sec).getByText("De dónde")).toBeInTheDocument();

    // Los presupuestos del chat se SUMAN a «Carritos del chat»: 4 carritos $260 + 1 presupuesto $200.
    expect(within(fila(sec, "Carritos del chat")).getByText("5")).toBeInTheDocument();
    expect(within(fila(sec, "Carritos del chat")).getByText("$460,00")).toBeInTheDocument();
    expect(within(fila(sec, "Presupuestos de Inventario")).getByText("2")).toBeInTheDocument();
    expect(within(fila(sec, "Presupuestos de Inventario")).getByText("$240,00")).toBeInTheDocument();

    expect(
      within(sec).getByRole("img", { name: "Reparto por origen: Carritos del chat (5), Presupuestos de Inventario (2)" })
    ).toBeInTheDocument();

    // Lo retirado de la tarjeta (sigue en la hoja).
    expect(within(sec).queryByText("Presupuestos del chat")).toBeNull();
    expect(within(sec).queryByText("Quién lo armó")).toBeNull();
    expect(within(sec).queryByText("Se puede escribir")).toBeNull();
    expect(sec.textContent).not.toMatch(/sin enviar/);
    expect(sec.textContent).not.toMatch(/Ahora mismo/);
  });

  it("cada tramo de la barra pesa por monto y usa la clase de su origen", () => {
    render(<DashboardView {...propsConDesglose()} />);
    const barra = within(seccion("Ventas activas")).getByRole("img", { name: /^Reparto por origen/ });
    const tramos = Array.from(barra.querySelectorAll("i"));
    expect(tramos.map((t) => t.className)).toEqual(["pd-apilada__b", "pd-apilada__a"]);
    // 460 de 700 y 240 de 700.
    expect(parseFloat(tramos[0].style.width)).toBeCloseTo((460 * 100) / 700, 5);
    expect(parseFloat(tramos[1].style.width)).toBeCloseTo((240 * 100) / 700, 5);
  });

  it("las dos alertas salen juntas: lo que cierra pronto y lo por vencer", () => {
    render(<DashboardView {...propsConDesglose()} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).getByText("1 cierra en menos de 4 h")).toBeInTheDocument();
    expect(within(sec).getByText("2 por vencer")).toBeInTheDocument();
  });

  it("en plural el aviso dice «N cierran en menos de 4 h»", () => {
    const base = activasConDesglose();
    const dg = base.desglose!;
    render(
      <DashboardView
        {...propsConDesglose({
          ventasActivas: ok({
            ...base,
            desglose: { ...dg, por_ventana: { ...dg.por_ventana, por_cerrar: { monto: 160, cantidad: 2 } } },
          }),
        })}
      />
    );
    expect(within(seccion("Ventas activas")).getByText("2 cierran en menos de 4 h")).toBeInTheDocument();
  });

  it("sin nada que cerrar ni por vencer no hay chips de alerta", () => {
    const base = activasConDesglose();
    const dg = base.desglose!;
    const sinAlertas = {
      ...base,
      desglose: {
        ...dg,
        por_ventana: { ...dg.por_ventana, por_cerrar: { monto: 0, cantidad: 0 } },
        tramos_48h: dg.tramos_48h.map((t) => (t.tramo === "48h" ? { ...t, monto: 0, cantidad: 0 } : t)),
      },
    };
    render(<DashboardView {...propsConDesglose({ ventasActivas: ok(sinAlertas) })} />);
    const sec = seccion("Ventas activas");
    expect(sec.querySelector(".pn-chip--alerta")).toBeNull();
    expect(sec.textContent).not.toMatch(/cierra|por vencer/);
  });

  it("en la vista Online solo queda «Carritos del chat»", () => {
    render(<DashboardView {...propsConDesglose({ vista: "online" })} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).queryByText("Presupuestos de Inventario")).toBeNull();
    expect(within(fila(sec, "Carritos del chat")).getByText("5")).toBeInTheDocument();
    expect(within(fila(sec, "Carritos del chat")).getByText("$460,00")).toBeInTheDocument();
    expect(within(sec).getByRole("img", { name: "Reparto por origen: Carritos del chat (5)" })).toBeInTheDocument();
  });

  it("como está hoy en producción: todo son carritos del chat y Inventario está presente en 0", () => {
    render(<DashboardView {...propsBase({ ahora: AHORA_ACTIVAS, ventasActivas: ok(activasComoHoy()) })} />);
    const sec = seccion("Ventas activas");
    expect(within(fila(sec, "Carritos del chat")).getByText("$260,00")).toBeInTheDocument();
    expect(within(sec).queryByText("Presupuestos del chat")).toBeNull();
    // Inventario sí es origen del Resumen, aunque esté en 0.
    expect(within(fila(sec, "Presupuestos de Inventario")).getByText("0")).toBeInTheDocument();
    expect(within(sec).getByText("1 cierra en menos de 4 h")).toBeInTheDocument();
  });

  it("la hoja explica el conteo de 48 h", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsConDesglose()} />);
    const hoja = await abrirHojaDeActivas(user);
    expect(hoja.textContent).toMatch(/movidos en las últimas 48 h/);
    expect(hoja.textContent).toMatch(/sigue en el chat y en Inventario, pero no cuenta acá/);
  });

  it("la hoja trae la matriz «De dónde y quién lo armó» con celdas «N · $X»", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsConDesglose()} />);
    const hoja = await abrirHojaDeActivas(user);

    const matriz = within(hoja).getByRole("table", { name: "De dónde y quién lo armó" });
    expect(within(matriz).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Origen",
      "Online",
      "Tienda (caja)",
      "Sin dato",
      "Total",
    ]);
    const carritos = within(matriz).getByText("Carritos del chat").closest("tr")!;
    expect(within(carritos).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "3 · $200,00",
      "0",
      "1 · $60,00",
      "4 · $260,00",
    ]);
    const inventario = within(matriz).getByText("Presupuestos de Inventario").closest("tr")!;
    expect(within(inventario).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "1 · $90,00",
      "1 · $150,00",
      "0",
      "2 · $240,00",
    ]);
  });

  it("la hoja trae la tabla «Ventana de WhatsApp» con cada estado", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsConDesglose()} />);
    const hoja = await abrirHojaDeActivas(user);

    const tabla = within(hoja).getByRole("table", { name: "Ventana de WhatsApp" });
    const celdas = (nombre: string) =>
      within(within(tabla).getByRole("rowheader", { name: nombre }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(celdas("Abierta")).toEqual(["3", "$320,00"]);
    expect(celdas("Por cerrar")).toEqual(["1", "$80,00"]);
    expect(celdas("Cerrada")).toEqual(["1", "$60,00"]);
    expect(celdas("Sin chat")).toEqual(["2", "$240,00"]);
  });

  it("la lista suma Equipo y Ventana (cuenta regresiva en por cerrar, «quedan N h» en abierta) y «Abrir chat» solo en abierta y por cerrar", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsConDesglose()} />);
    const hoja = await abrirHojaDeActivas(user);

    const lista = within(hoja).getByRole("table", { name: "Presupuestos y carritos sin enviar" });
    expect(within(lista).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Tipo",
      "Canal",
      "Responsable",
      "Equipo",
      "Cliente",
      "Monto",
      "Antigüedad",
      "Ventana",
    ]);

    const filaDe = (cliente: string) => within(lista).getByText(cliente).closest("tr")!;
    // Abierta: dice cuánto le queda y enlaza al chat.
    const abierta = filaDe("Marta Silva");
    expect(abierta).toHaveTextContent("quedan 10 h");
    expect(within(abierta).getByRole("link", { name: "Abrir chat" })).toHaveAttribute("href", "/inbox?conversation=conv-p-chat");
    // Por cerrar: chip de alerta y enlace.
    const porCerrar = filaDe("Ana Gómez");
    // 29/11/2026: la fila por cerrar muestra la cuenta regresiva (2 h 30 min), no «quedan 2 h».
    const reloj = within(porCerrar).getByRole("timer", { name: "Cierra en 2 h 30 min" });
    expect(reloj).toHaveTextContent("2:30:00");
    expect(reloj.className).toMatch(/pn-chip--alerta/);
    expect(within(porCerrar).getByRole("link", { name: "Abrir chat" })).toHaveAttribute(
      "href",
      "/inbox?conversation=conv-c-por-cerrar"
    );
    // Cerrada: se dice, pero ya no se le puede escribir: sin enlace.
    const cerrada = filaDe("Rosa Díaz");
    expect(cerrada).toHaveTextContent("Cerrada");
    expect(within(cerrada).queryByRole("link", { name: "Abrir chat" })).toBeNull();
    // Sin chat (presupuesto de Inventario): sin enlace y con su texto.
    const sinChat = filaDe("Luis Rojas");
    expect(sinChat).toHaveTextContent("Sin chat");
    expect(within(sinChat).queryByRole("link", { name: "Abrir chat" })).toBeNull();
    // El equipo se dice con palabras de negocio.
    expect(filaDe("Pedro Pérez")).toHaveTextContent("Tienda (caja)");
    expect(abierta).toHaveTextContent("Online");
    expect(cerrada).toHaveTextContent("Sin dato");
  });

  it("el filtro de ventana de la hoja deja solo el estado elegido", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsConDesglose()} />);
    const hoja = await abrirHojaDeActivas(user);
    const lista = () => within(hoja).getByRole("table", { name: "Presupuestos y carritos sin enviar" });

    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 7);
    await user.click(within(hoja).getByRole("button", { name: "Por cerrar" }));
    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 1);
    expect(within(lista()).getByText("Ana Gómez")).toBeInTheDocument();
    await user.click(within(hoja).getByRole("button", { name: "Abierta" }));
    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 3);
    await user.click(within(hoja).getByRole("button", { name: "Cerrada" }));
    expect(within(lista()).getByText("Rosa Díaz")).toBeInTheDocument();
    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 1);
  });

  it("la hoja muestra 8 filas y «Ver todas (N)» abre el resto; con 300 avisa que son los más viejos", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    const base = activasConDesglose();
    const muchos = Array.from({ length: 300 }, (_, i) => ({ ...base.items[5], id: `extra-${i}`, cliente: `Cliente ${i}` }));
    render(<DashboardView {...propsConDesglose({ ventasActivas: ok({ ...base, items: muchos }) })} />);
    const hoja = await abrirHojaDeActivas(user);
    const lista = () => within(hoja).getByRole("table", { name: "Presupuestos y carritos sin enviar" });

    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 8);
    expect(hoja.textContent).toMatch(/Se muestran los 300 más viejos\./);
    await user.click(within(hoja).getByRole("button", { name: "Ver todas (300)" }));
    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 300);
    await user.click(within(hoja).getByRole("button", { name: "Ver menos" }));
    expect(within(lista()).getAllByRole("row")).toHaveLength(1 + 8);
  });

  it("la hoja de una base vieja no pinta matriz, ni columnas de equipo y ventana, ni filtro", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase()} />);
    const hoja = await abrirHojaDeActivas(user);
    expect(within(hoja).queryByRole("table", { name: "De dónde y quién lo armó" })).toBeNull();
    expect(within(hoja).queryByRole("table", { name: "Ventana de WhatsApp" })).toBeNull();
    expect(within(hoja).queryByRole("columnheader", { name: "Equipo" })).toBeNull();
    expect(within(hoja).queryByRole("columnheader", { name: "Ventana" })).toBeNull();
    expect(within(hoja).queryByRole("button", { name: "Por cerrar" })).toBeNull();
  });
});

describe("DashboardView: «Tienda (caja)» con el canal visible", () => {
  it("la tarjeta ya no trae «Quién lo armó» (29/11/2026): la columna de la caja vive solo en la hoja", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase({ ahora: AHORA_ACTIVAS, ventasActivas: ok(activasComoHoy()) })} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).queryByText("Tienda (caja)")).toBeNull();
    expect(sec.textContent).not.toMatch(/la tienda está oculta/);

    await user.click(within(sec).getByRole("button", { name: /abrir detalle/i }));
    const hoja = await screen.findByRole("dialog", { name: "Ventas activas" });
    const matriz = within(hoja).getByRole("table", { name: "De dónde y quién lo armó" });
    expect(within(matriz).getByRole("columnheader", { name: "Tienda (caja)" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// «Facturado en SAINT» arriba (V-T13, 3/12/2026)
// ---------------------------------------------------------------------------

