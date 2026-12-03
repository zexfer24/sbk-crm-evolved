/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardView } from "@/components/paneles/dashboard-view";
import { rangosDelDashboard } from "@/lib/paneles/rangos";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import {
  AHORA,
  AHORA_ACTIVAS,
  AHORA_DOMINGO,
  activas,
  activasComoHoy,
  activasConDesglose,
  caido,
  canal,
  conversaciones,
  facturadoBase,
  historia,
  ok,
  propsBase,
  sinLoFacturado,
  ventas,
} from "@/components/paneles/dashboard/dashboard-fixtures";

// Estos tests describen el canal «tienda» visible (D1, 21/11/2026: hoy está oculto); `tienda-oculta.test.tsx` cubre el caso oculto.
vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

/**
 * Plan "Paneles" (13/11/2026), C4: el Dashboard de ventas (`/panel`). Los datos
 * respetan `docs/paneles-contrato.md`. jsdom no calcula layout: la revisión
 * visual (1440, 1024 y 390 px, tema claro y oscuro) se hace en el navegador.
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

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

describe("DashboardView: las cifras principales", () => {
  it("pinta cada tarjeta con sus cifras formateadas", () => {
    render(<DashboardView {...propsBase()} />);

    const activasSec = seccion("Ventas activas");
    expect(within(activasSec).getByText("$600,00")).toBeInTheDocument();
    // 29/11/2026: la línea «N sin enviar» salió de la tarjeta (queda en la hoja).
    expect(within(activasSec).queryByText(/sin enviar/)).toBeNull();

    const enviado = seccion("Enviado a SAINT");
    expect(within(enviado).getByText("$1.234,50")).toBeInTheDocument();
    expect(within(enviado).getByText("documentos en espera creados")).toBeInTheDocument();
    expect(within(enviado).getByText("Bs. 49.380,00")).toBeInTheDocument();
    expect(within(enviado).getByText(/\+12,2 %/)).toBeInTheDocument();

    const unidades = seccion("Unidades enviadas");
    expect(within(unidades).getByText("29")).toBeInTheDocument();

    const conversion = seccion("Tasa de conversión");
    expect(within(conversion).getAllByText("20 %").length).toBeGreaterThan(0);
    expect(within(conversion).getByText("8 de 40 conversaciones con envío a SAINT")).toBeInTheDocument();
  });

  it("sin tasa BCV los bolívares son «—», no cero", () => {
    render(<DashboardView {...propsBase({ tasaBcv: 0 })} />);
    expect(within(seccion("Enviado a SAINT")).getByText("Bs. —")).toBeInTheDocument();
  });

  it("un monto null se pinta «—», nunca $0,00", () => {
    const sinMonto = ventas({
      canales: {
        online: canal({ ingresos: null, envios: 2, sin_monto: 2 }),
        tienda: canal({ ingresos: null, envios: 1, sin_monto: 1 }),
      },
    });
    render(<DashboardView {...propsBase({ ventas: ok(sinMonto) })} />);
    const enviado = seccion("Enviado a SAINT");
    expect(within(enviado).getByText("—", { selector: ".pn-kpi__cifra" })).toBeInTheDocument();
    expect(enviado).not.toHaveTextContent("$0,00");
  });

  it("marca «Estimado» solo cuando hay ventas estimadas", () => {
    const { rerender } = render(<DashboardView {...propsBase()} />);
    expect(within(seccion("Enviado a SAINT")).queryByText("Estimado")).toBeNull();

    const estimadas = ventas({ canales: { online: canal({ ingresos: 100, envios: 1, estimados: 1 }), tienda: canal() } });
    rerender(<DashboardView {...propsBase({ ventas: ok(estimadas) })} />);
    expect(within(seccion("Enviado a SAINT")).getByText("Estimado")).toBeInTheDocument();
  });

  it("dice lo que está en tránsito y los envíos con error", () => {
    const conEstado = ventas({
      estado: { transito: { envios: 2, monto: 332.5 }, error: { envios: 1 }, sin_foto: 0, duplicados: 0 },
    });
    render(<DashboardView {...propsBase({ ventas: ok(conEstado) })} />);
    const enviado = seccion("Enviado a SAINT");
    expect(within(enviado).getByText(/En tránsito:/)).toHaveTextContent("En tránsito: $332,50 (2)");
    expect(within(enviado).getByText(/1 con error/)).toBeInTheDocument();
  });

  it("ya no habla del 26/10: el aviso de inicio es el del piso, y sin piso no hay ninguno", () => {
    const { rerender } = render(<DashboardView {...propsBase()} />);
    expect(within(seccion("Enviado a SAINT")).queryByText(/26 de octubre|Los paneles cuentan/)).toBeNull();

    rerender(<DashboardView {...propsBase({ periodo: "30d", rangos: rangosDelDashboard("30d", AHORA, null) })} />);
    expect(within(seccion("Enviado a SAINT")).queryByText(/26 de octubre|Los paneles cuentan/)).toBeNull();
  });
});

describe("DashboardView: bloques caídos", () => {
  it("un bloque caído pinta el degradado y el resto sigue", () => {
    render(<DashboardView {...propsBase({ ventas: caido("No se pudo leer las ventas.") })} />);

    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No disponible/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Reintentar/ }).length).toBeGreaterThan(0);
    // Ventas activas no depende de `ventas`: sigue en pie.
    expect(within(seccion("Ventas activas")).getByText("$600,00")).toBeInTheDocument();
    expect(seccion("Enviado hoy a SAINT")).toBeInTheDocument();
  });

  it("sin conversaciones, la conversión degrada sin tumbar los ingresos", () => {
    render(<DashboardView {...propsBase({ conversaciones: { ...caido("Las conversaciones fallaron."), recortado: false } })} />);
    expect(within(seccion("Enviado a SAINT")).getByText("$1.234,50")).toBeInTheDocument();
    expect(screen.getAllByText(/Las conversaciones fallaron/).length).toBeGreaterThan(0);
  });
});

describe("DashboardView: En tienda", () => {
  it("no muestra tasa de conversión y explica por qué; en su lugar, envíos por persona", () => {
    render(<DashboardView {...propsBase({ vista: "tienda" })} />);

    const conversion = seccion("Tasa de conversión");
    expect(within(conversion).getByText("—", { selector: ".pn-kpi__cifra" })).toBeInTheDocument();
    expect(within(conversion).getByText(/La caja no registra a quien no compra/)).toBeInTheDocument();
    expect(conversion).not.toHaveTextContent("%");

    const personas = seccion("Envíos por persona");
    expect(within(personas).getByText("Caja 1")).toBeInTheDocument();
    expect(within(personas).getByText("5 envíos")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Conversión por persona" })).toBeNull();
  });

  it("en el resumen la conversión por persona sale con el promedio del equipo y Seba", () => {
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
});

describe("DashboardView: ventas activas", () => {
  it("sigue la vista: en tienda solo cuenta lo de tienda", () => {
    render(<DashboardView {...propsBase({ vista: "tienda" })} />);
    const sec = seccion("Ventas activas");
    expect(within(sec).getByText("$250,00")).toBeInTheDocument();
    expect(within(sec).queryByText(/sin enviar/)).toBeNull();
  });

  it("marca con un chip lo que está por vencer (más de 24 h sin moverse)", () => {
    render(<DashboardView {...propsBase()} />);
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

describe("DashboardView: enviado hoy (sin meta, V-T8a)", () => {
  // 2/12/2026: la meta diaria se mudó a «Ventas SAINT» y se mide contra lo FACTURADO; la tarjeta de /panel
  // conserva lo enviado hoy, la proyección, el ritmo por hora y, en un día cerrado, la próxima apertura.
  it("muestra lo enviado hoy y nada de meta: ni anillo, ni lápiz, ni «Faltan», ni racha", () => {
    render(<DashboardView {...propsBase()} />);
    const hero = seccion("Enviado hoy a SAINT");
    expect(within(hero).getByText("$600,00", { selector: ".pd-logrado" })).toBeInTheDocument();
    // El rótulo del monto: lo ENVIADO a SAINT, no lo «logrado» (el negativo del día cerrado depende de este positivo).
    expect(within(hero).getByText("enviado hoy")).toBeInTheDocument();
    expect(within(hero).queryByRole("img", { name: /Avance/ })).toBeNull();
    expect(within(hero).queryByRole("button")).toBeNull();
    expect(hero).not.toHaveTextContent(/Faltan|Racha|cumplida|Sin meta/);
  });

  it("ninguna pantalla de /panel dice «meta» en su texto visible ni en sus etiquetas", () => {
    // V-T13 (3/12/2026): la sección «Facturado en SAINT» sí trae la meta de hoy (se mide contra lo cobrado);
    // el resto del Dashboard, que mide lo enviado, sigue sin decir «meta».
    const { container } = render(<DashboardView {...propsBase()} />);
    const resto = sinLoFacturado(container);
    expect(resto).not.toHaveTextContent(/\bmeta/i);
    expect(resto.querySelector('[aria-label*="meta" i]')).toBeNull();
    expect(resto.querySelector('[title*="meta" i]')).toBeNull();
    expect(screen.getByRole("region", { name: "Facturado en SAINT" })).toHaveTextContent(/Meta de hoy/);
  });

  it("con 10 días de historia proyecta el cierre del día, sin hablar de llegar a una meta", () => {
    render(<DashboardView {...propsBase()} />);
    const hero = seccion("Enviado hoy a SAINT");
    expect(within(hero).getByText(/hoy enviarías/)).toBeInTheDocument();
    expect(hero).not.toHaveTextContent("llegarías");
  });

  it("oculta la proyección sin curva y explica cuándo aparece", () => {
    render(<DashboardView {...propsBase({ ventasHistoria: ok(historia(5)) })} />);
    const hero = seccion("Enviado hoy a SAINT");
    expect(within(hero).getByText("La proyección aparece con 10 días con envíos (van 5)")).toBeInTheDocument();
    expect(hero).not.toHaveTextContent("enviarías");
  });

  it("el ritmo por hora sigue sin meta: solo lo acumulado real, aunque no haya historia para la curva", () => {
    render(<DashboardView {...propsBase({ ventasHistoria: ok(historia(5)) })} />);
    const hero = seccion("Enviado hoy a SAINT");
    expect(within(hero).getByText("Ritmo por hora")).toBeInTheDocument();
    expect(within(hero).getByText("Acumulado real")).toBeInTheDocument();
    expect(within(hero).getByRole("img", { name: "Envíos por hora: llevas $600,00 enviados hoy" })).toBeInTheDocument();
    // Sin meta no hay segunda línea ni segunda entrada en la leyenda.
    expect(hero.querySelector(".pd-ritmo__meta")).toBeNull();
    expect(hero.querySelector(".pd-leyenda-ritmo__meta")).toBeNull();
  });

  it("un día cerrado dice que la tienda no abre y cuándo abre; sin meta que regirá, sin lápiz y sin racha", () => {
    const rangos = rangosDelDashboard("hoy", AHORA_DOMINGO, null);
    render(<DashboardView {...propsBase({ ahora: AHORA_DOMINGO, rangos })} />);
    const hero = seccion("Enviado hoy a SAINT");
    expect(within(hero).getByText("Hoy la tienda no abre")).toBeInTheDocument();
    expect(within(hero).getByText("Próxima apertura")).toBeInTheDocument();
    expect(within(hero).getByText("el lunes a las 8:00 am")).toBeInTheDocument();
    expect(hero).not.toHaveTextContent(/Meta de ese día|Racha/);
    expect(within(hero).queryByRole("button")).toBeNull();
    // Lo del día abierto no se pinta: ni «enviado hoy» ni ritmo.
    expect(hero).not.toHaveTextContent("enviado hoy");
  });

  it("en un día abierto no aparece nada de la próxima apertura", () => {
    render(<DashboardView {...propsBase()} />);
    expect(seccion("Enviado hoy a SAINT")).not.toHaveTextContent("Próxima apertura");
  });
});

describe("DashboardView: tablero mensual", () => {
  const anioDesdeOctubre = () =>
    ok(
      ventas({
        granularidad: "dia",
        serie: [
          { t: "2026-10-28T00:00:00-04:00", online: 2000, tienda: 800, envios_online: 20, envios_tienda: 8 },
          { t: "2026-11-12T00:00:00-04:00", online: 800, tienda: 434.5, envios_online: 8, envios_tienda: 5 },
        ],
      })
    );
  const mesesDeLaTabla = (tablero: HTMLElement) =>
    within(tablero)
      .getAllByRole("rowheader")
      .map((c) => c.textContent);

  it("agrupa por mes y marca el mes en curso", () => {
    render(<DashboardView {...propsBase({ ventasAnio: anioDesdeOctubre() })} />);
    const tablero = seccion("Enviado por mes");
    expect(within(tablero).getByText(/mes en curso/i)).toBeInTheDocument();
    // Sin piso no hay nota de inicio, y la del 26/10 ya no existe.
    expect(within(tablero).queryByText(/26 de octubre|Los paneles cuentan/)).toBeNull();
  });

  it("parte del primer mes con envíos: de enero a septiembre no hay columnas ni filas (15/11/2026)", () => {
    render(<DashboardView {...propsBase({ ventasAnio: anioDesdeOctubre() })} />);
    const tablero = seccion("Enviado por mes");
    // Octubre, noviembre (en curso) y diciembre (futuro): ningún mes sin registro.
    expect(mesesDeLaTabla(tablero)).toEqual(["octubre", "noviembre", "diciembre"]);
    for (const etiqueta of ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep"]) {
      expect(within(tablero).queryByText(etiqueta)).not.toBeInTheDocument();
    }
    expect(within(tablero).getByText("Oct")).toBeInTheDocument();
    expect(within(tablero).getByText("Nov")).toBeInTheDocument();
  });

  it("el primer mes sale de todos los canales, no del que filtra la vista", () => {
    // Septiembre solo tiene tienda; la vista online debe seguir arrancando en septiembre.
    const anio = ok(
      ventas({
        granularidad: "dia",
        serie: [
          { t: "2026-09-15T00:00:00-04:00", online: 0, tienda: 300, envios_online: 0, envios_tienda: 3 },
          { t: "2026-11-12T00:00:00-04:00", online: 800, tienda: 0, envios_online: 8, envios_tienda: 0 },
        ],
      })
    );
    render(<DashboardView {...propsBase({ vista: "online", ventasAnio: anio })} />);
    expect(mesesDeLaTabla(seccion("Enviado por mes"))[0]).toBe("septiembre");
  });

  it("sin envíos en el año muestra un estado vacío honesto, sin columnas ni tabla", () => {
    render(<DashboardView {...propsBase({ ventasAnio: ok(ventas({ granularidad: "dia", serie: [] })) })} />);
    const tablero = seccion("Enviado por mes");
    expect(within(tablero).getByText(/todavía no hay envíos a SAINT este año/i)).toBeInTheDocument();
    expect(within(tablero).queryByRole("table")).not.toBeInTheDocument();
    expect(within(tablero).queryByText("Ene")).not.toBeInTheDocument();
    expect(within(tablero).queryByText(/26 de octubre/)).toBeNull();
  });
});

describe("DashboardView: la hoja de Enviado a SAINT", () => {
  it("lista los repuestos y las personas con lo que enviaron", async () => {
    const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });
    render(<DashboardView {...propsBase()} />);

    await user.click(within(seccion("Enviado a SAINT")).getByRole("button", { name: /abrir detalle/i }));
    const dialogo = await screen.findByRole("dialog", { name: "Enviado a SAINT" });
    expect(within(dialogo).getByText("Pastillas de freno SBR")).toBeInTheDocument();
    expect(within(dialogo).getByText("Asesor 1")).toBeInTheDocument();
    expect(within(dialogo).getByText("Caja 1")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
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

describe("DashboardView: «Facturado en SAINT» arriba, lo enviado debajo", () => {
  it("el título pasó de «Dashboard: enviado a SAINT» a «Dashboard»", () => {
    render(<DashboardView {...propsBase()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
  });

  it.each(["resumen", "online"] as const)("en %s la sección va ANTES del bento, con «Enviado a SAINT desde el CRM» entre los dos", (vista) => {
    const { container } = render(<DashboardView {...propsBase({ vista })} />);
    const facturado = seccion("Facturado en SAINT");
    const titulo = screen.getByRole("heading", { level: 2, name: "Enviado a SAINT desde el CRM" });
    const bento = container.querySelector(".pn-bento.pd")!;

    expect(facturado.compareDocumentPosition(titulo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(titulo.compareDocumentPosition(bento) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(facturado.contains(bento)).toBe(false);
  });

  it("Resumen pinta el TOTAL facturado y el reparto Online/Tienda", () => {
    render(<DashboardView {...propsBase({ vista: "resumen" })} />);
    const facturado = seccion("Facturado en SAINT");
    expect(within(within(facturado).getByRole("region", { name: "Venta sin IVA" })).getByText("Bs 10.782.500,00")).toBeInTheDocument();
    expect(within(facturado).getByRole("region", { name: "Reparto Online y Tienda" })).toBeInTheDocument();
    expect(within(facturado).getByRole("region", { name: "Meta de hoy" })).toHaveAttribute("data-canal", "resumen");
  });

  it("Online pinta SOLO el módulo online facturado, no el total", () => {
    render(<DashboardView {...propsBase({ vista: "online" })} />);
    const facturado = seccion("Facturado en SAINT");
    expect(within(within(facturado).getByRole("region", { name: "Venta sin IVA" })).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(within(facturado).queryByText("Bs 10.782.500,00")).toBeNull();
    expect(within(facturado).getByRole("region", { name: "Meta de hoy" })).toHaveAttribute("data-canal", "online");
  });

  it("no pinta el calendario de metas: ese vive en «Ventas SAINT»", () => {
    render(<DashboardView {...propsBase()} />);
    expect(screen.queryByRole("list", { name: /Cumplimiento de la meta/ })).toBeNull();
  });

  it("el enlace «Ver todo en Ventas SAINT» lleva el período y la vista", () => {
    const facturado = facturadoBase({ periodo: resolverPeriodo({ periodo: "30d" }, AHORA) });
    render(<DashboardView {...propsBase({ vista: "online", periodo: "30d", facturado })} />);
    expect(within(seccion("Facturado en SAINT")).getByRole("link", { name: "Ver todo en Ventas SAINT" })).toHaveAttribute(
      "href",
      "/ventas-saint?periodo=30d&vista=online"
    );
  });

  it("lo facturado caído dice «No disponible» SOLO en su sección: el bento de lo enviado sigue", () => {
    render(<DashboardView {...propsBase({ facturado: facturadoBase({ totales: caido("Falta conectar") }) })} />);

    const facturado = seccion("Facturado en SAINT");
    expect(within(facturado).getByRole("alert", { name: "Totales facturados en SAINT" })).toHaveTextContent("Falta conectar");
    // Lo enviado intacto, y ningún otro bloque cayó.
    expect(within(seccion("Enviado a SAINT")).getByText("$1.234,50")).toBeInTheDocument();
    expect(within(seccion("Ventas activas")).getByText("$600,00")).toBeInTheDocument();
    expect(screen.queryAllByRole("alert").filter((a) => !facturado.contains(a))).toHaveLength(0);
  });

  it("si cae lo enviado, la sección facturada sigue en pie", () => {
    render(<DashboardView {...propsBase({ ventas: caido("No se pudo leer lo enviado") })} />);
    expect(within(seccion("Facturado en SAINT")).getByRole("region", { name: "Venta sin IVA" })).toBeInTheDocument();
  });

  it("si recibe «tienda» (la página responde otra vista) no pinta la sección ni su título", () => {
    render(<DashboardView {...propsBase({ vista: "tienda" })} />);
    expect(screen.queryByRole("region", { name: "Facturado en SAINT" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Enviado a SAINT desde el CRM" })).toBeNull();
  });
});
