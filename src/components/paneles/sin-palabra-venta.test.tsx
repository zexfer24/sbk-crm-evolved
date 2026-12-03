/** @vitest-environment jsdom */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import {
  fetchMetasVenta,
  fetchPanelAsesores,
  fetchPanelCola,
  fetchPanelConversaciones,
  fetchPanelVentas,
  fetchPanelVentasActivas,
  type BloqueConTope,
} from "@/lib/paneles-data";
import { rangosDeAnaliticas } from "@/lib/paneles/rangos";
import { fetchOnline, fetchPedidos, fetchTienda, fetchTotales } from "@/lib/ventas-saint/datos";
import type { PanelAsesores, PanelCola, PanelConversaciones, PanelVentas, PersonaAsesores } from "@/lib/paneles/parse";
import { AnaliticasView, type AnaliticasViewProps } from "@/components/paneles/analiticas-view";
import { AsesoresView, type AsesoresViewProps } from "@/components/paneles/asesores-view";
import { DashboardView } from "@/components/paneles/dashboard-view";
import {
  AHORA_ACTIVAS,
  AHORA_DOMINGO,
  activas,
  activasConDesglose,
  canal,
  conversaciones,
  lecturaBase,
  ok,
  propsBase,
  ventas,
} from "@/components/paneles/dashboard/dashboard-fixtures";

/**
 * V-T1 del plan «Ventas SAINT» (2/12/2026): los paneles de hoy (`/panel`) miden lo
 * ENVIADO a SAINT —una espera creada, sin cobrar—, no lo facturado. «Venta» pasó a
 * ser la palabra de un módulo nuevo (`/ventas-saint`, lo que de verdad se facturó);
 * si un número de `/panel` se sigue llamando «venta», «ingreso» o «facturado», el
 * operador lo confunde con ese módulo y con el reporte de SAINT.
 *
 * Este test recorre las tres vistas con la tienda visible, abre cada hoja de
 * detalle y pulsa cada botón, y exige que NINGÚN texto visible, `aria-label` ni
 * `title` diga venta(s), vendid*, ingreso(s), facturad* ni meta(s) (V-T8a). Única excepción
 * escrita: «Ventas activas» (decisión del operador: es lo que todavía NO se envió).
 * Las claves y tipos del código (`ingresos`, `PanelVentas`…) no se ven y no cuentan.
 *
 * El menú (`app-rail`) y la barra del marco no se prueban acá: se simulan.
 *
 * 3/12/2026 (V-T13 y V-T15): el Dashboard habla de lo FACTURADO en SAINT (la cifra de hoy y su meta, el
 * período, el ticket, las facturas, el tiempo y quién facturó), que SÍ es venta. Esas celdas se marcan con
 * `pd-celda--facturado` y el barrido las deja fuera —su texto y sus botones— y NADA más: lo que pasa por el CRM y
 * todavía no se factura («Pedidos sin facturar», la conversión, las ventas activas, lo más viejo) sigue sin
 * llamarse venta, ni siquiera dentro del mismo Dashboard. Ver «las celdas facturadas son la única excepción» al final.
 */

vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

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
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ __cliente: true }) }));
vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: { success: vi.fn(), danger: vi.fn() } };
});

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// La regla
// ---------------------------------------------------------------------------

// «meta» se suma el 2/12/2026 (V-T8a): la meta diaria se mudó a «Ventas SAINT» y ningún texto de /panel la nombra.
const PROHIBIDO = /\bventas?\b|\bvend[ií]d[oa]s?\b|\bingresos?\b|\bfacturad[oa]s?\b|\bmetas?\b/i;
/** La única excepción: «Ventas activas» y sus derivados («Tipo de venta activa», «3 ventas activas»). */
const EXCEPCION = /\bventas?\s+activas?\b/gi;

function infracciones(textos: Iterable<string>): string[] {
  const malos = new Set<string>();
  for (const texto of textos) {
    if (PROHIBIDO.test(texto.replace(EXCEPCION, ""))) malos.add(texto.trim().replace(/\s+/g, " "));
  }
  return [...malos];
}

const ATRIBUTOS = ["aria-label", "title", "alt", "placeholder", "aria-valuetext", "aria-roledescription"];

/** Lo ÚNICO de /panel que sí habla de venta: las celdas de lo FACTURADO en SAINT (V-T13; desde V-T15 son varias celdas del bento). */
const SECCION_FACTURADA = ".pd-celda--facturado";

/** Todo lo que un usuario (o un lector de pantalla) recibe: nodos de texto y atributos con texto. */
function textosDelDocumento(incluirFacturado = false): Set<string> {
  const textos = new Set<string>();
  const recorrer = (nodo: Node) => {
    if (nodo.nodeType === Node.TEXT_NODE) {
      const t = nodo.textContent?.trim();
      if (t) textos.add(t);
      return;
    }
    if (nodo instanceof Element) {
      if (!incluirFacturado && nodo.matches(SECCION_FACTURADA)) return;
      for (const atributo of ATRIBUTOS) {
        const valor = nodo.getAttribute(atributo);
        if (valor?.trim()) textos.add(valor);
      }
    }
    nodo.childNodes.forEach(recorrer);
  };
  recorrer(document.body);
  return textos;
}

/**
 * Renderiza, junta los textos, y después pulsa cada botón (menos guardar/cancelar)
 * recogiendo lo que aparece —hojas, pestañas, medidas—; cierra las hojas entre pulsaciones.
 */
function recorrer(vista: ReactElement): string[] {
  const acumulado = new Set<string>();
  const juntar = () => textosDelDocumento().forEach((t) => acumulado.add(t));
  render(vista);
  juntar();
  const botones = Array.from(document.querySelectorAll("button"));
  for (const boton of botones) {
    const nombre = `${boton.getAttribute("aria-label") ?? ""} ${boton.textContent ?? ""}`;
    if (!boton.isConnected || boton.disabled || boton.getAttribute("aria-label") === "Cerrar" || /guardar|cancelar/i.test(nombre)) continue;
    // Los botones de las celdas facturadas (editar la meta, reintentar) son de venta: fuera del barrido.
    if (boton.closest(SECCION_FACTURADA)) continue;
    fireEvent.click(boton);
    juntar();
    document.querySelectorAll<HTMLButtonElement>('button[aria-label="Cerrar"]').forEach((x) => fireEvent.click(x));
  }
  const textos = [...acumulado];
  cleanup();
  return infracciones(textos);
}

// ---------------------------------------------------------------------------
// Bloques caídos con los mensajes REALES de `paneles-data.ts` (no un texto de fixture)
// ---------------------------------------------------------------------------

const FALLO = { code: "XX000", message: "boom" };
const clienteCaido = {
  rpc: async () => ({ data: null, error: FALLO }),
  from: () => ({ select: () => ({ order: async () => ({ data: null, error: FALLO }) }) }),
} as never;
const clienteSinMigracion = {
  rpc: async () => ({ data: null, error: { code: "42883", message: "no existe" } }),
} as never;
const clienteFormatoRaro = { rpc: async () => ({ data: { raro: true }, error: null }) } as never;

const DESDE = new Date("2026-11-13T04:00:00Z");
const HASTA = new Date("2026-11-14T04:00:00Z");

const RANGO_SAINT = { desde: "2026-12-04", hasta: "2026-12-04" };

async function caidos(cliente: never) {
  return {
    // Las lecturas de SAINT (V-T15), con los mensajes REALES de `ventas-saint/datos.ts`.
    totales: await fetchTotales(cliente, RANGO_SAINT),
    online: await fetchOnline(cliente, RANGO_SAINT),
    tienda: await fetchTienda(cliente, RANGO_SAINT),
    pedidos: await fetchPedidos(cliente, RANGO_SAINT),
    metas: await fetchMetasVenta(cliente),
    ventas: await fetchPanelVentas(cliente, DESDE, HASTA),
    conversaciones: await fetchPanelConversaciones(cliente, DESDE, HASTA),
    asesores: await fetchPanelAsesores(cliente, DESDE, HASTA),
    cola: await fetchPanelCola(cliente),
    activas: await fetchPanelVentasActivas(cliente),
  };
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

describe("Dashboard de /panel: ningún texto fuera de lo facturado llama venta", () => {
  it.each(["resumen", "online", "tienda"] as const)("vista %s con datos completos", (vista) => {
    expect(recorrer(<DashboardView {...propsBase({ vista })} />)).toEqual([]);
  });

  // 3/12/2026 (V-T15): salieron los casos de «ventas estimadas, envíos en tránsito…», «sin días suficientes para proyectar»
  // y «la proyección calculada»: esas tarjetas del Dashboard ya no existen (lo enviado dejó de medirse).
  it("con un período largo (la gráfica del tiempo) y sin anterior", () => {
    const base = propsBase({ periodo: "30d" });
    expect(
      recorrer(<DashboardView {...base} lectura={lecturaBase("30d", { online: base.lectura.online, tienda: base.lectura.tienda, pedidos: base.lectura.pedidos })} />)
    ).toEqual([]);
  });

  it("un día en que la tienda no abre", () => {
    expect(recorrer(<DashboardView {...propsBase({ ahora: AHORA_DOMINGO })} />)).toEqual([]);
  });

  it("con el desglose de lo sin enviar y con los presupuestos viejos", () => {
    const base = propsBase({ ahora: AHORA_ACTIVAS, ventasActivas: ok(activasConDesglose()) });
    expect(recorrer(<DashboardView {...base} />)).toEqual([]);
    expect(recorrer(<DashboardView {...propsBase({ ventasActivas: ok(activas()) })} />)).toEqual([]);
  });

  it.each([
    ["una lectura caída", clienteCaido],
    ["la migración sin aplicar", clienteSinMigracion],
    ["un formato inesperado", clienteFormatoRaro],
  ])("con los bloques degradados por %s", async (_nombre, cliente) => {
    const c = await caidos(cliente);
    for (const vista of ["resumen", "online"] as const) {
      const base = propsBase({ vista });
      expect(
        recorrer(
          <DashboardView
            {...base}
            lectura={{
              ...base.lectura,
              totales: c.totales,
              anterior: c.totales,
              deHoy: c.totales,
              metas: c.metas,
              online: c.online,
              tienda: c.tienda,
              pedidos: c.pedidos,
            }}
            ventasActivas={c.activas}
            conversaciones={c.conversaciones as BloqueConTope<PanelConversaciones>}
          />
        )
      ).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Analíticas
// ---------------------------------------------------------------------------

const AHORA_AN = new Date("2026-11-15T12:00:00-04:00");

function propsAnaliticas(parcial: Partial<AnaliticasViewProps> = {}): AnaliticasViewProps {
  const serie = [
    { t: "2026-11-09T00:00:00-04:00", online: 300, tienda: 100, envios_online: 3, envios_tienda: 1 },
    { t: "2026-11-10T00:00:00-04:00", online: 100, tienda: 20, envios_online: 1, envios_tienda: 1 },
    { t: "2026-11-11T00:00:00-04:00", online: 260, tienda: 120, envios_online: 3, envios_tienda: 2 },
  ];
  return {
    periodo: "30d",
    vista: "resumen",
    ahora: AHORA_AN,
    rangos: rangosDeAnaliticas("30d", AHORA_AN, null),
    ventas: ok(ventas({ granularidad: "dia", serie })),
    ventasPrevio: ok(ventas({ granularidad: "dia", serie })),
    conversaciones: conversaciones(),
    conversacionesPrevio: conversaciones(),
    ventasAnio: ok(ventas({ granularidad: "dia", serie })),
    ventasActivas: ok(activasConDesglose()),
    horario: DEFAULT_BUSINESS_HOURS,
    tasaBcv: 40,
    ...parcial,
  };
}

describe("Analíticas de /panel: ningún texto llama venta a lo enviado", () => {
  it.each(["resumen", "online", "tienda"] as const)("vista %s con datos completos", (vista) => {
    expect(recorrer(<AnaliticasView {...propsAnaliticas({ vista })} />)).toEqual([]);
  });

  it("sin período anterior comparable y con montos desconocidos", () => {
    const sinMonto = ventas({
      canales: {
        online: canal({ ingresos: null, envios: 2, sin_monto: 2, estimados: 1 }),
        tienda: canal({ ingresos: null, envios: 1, sin_monto: 1 }),
      },
    });
    const rangos = rangosDeAnaliticas("30d", AHORA_AN, null);
    expect(
      recorrer(
        <AnaliticasView
          {...propsAnaliticas({ rangos: { ...rangos, previo: null }, ventasPrevio: null, ventas: ok(sinMonto) })}
        />
      )
    ).toEqual([]);
  });

  it("con las lecturas vacías o en cero", () => {
    const vacia = ventas({ serie: [], top_repuestos: [], personas: [] });
    expect(
      recorrer(
        <AnaliticasView
          {...propsAnaliticas({ ventas: ok(vacia), ventasAnio: ok(vacia), ventasActivas: ok(activas()) })}
        />
      )
    ).toEqual([]);
  });

  it.each([
    ["una lectura caída", clienteCaido],
    ["la migración sin aplicar", clienteSinMigracion],
    ["un formato inesperado", clienteFormatoRaro],
  ])("con los bloques degradados por %s", async (_nombre, cliente) => {
    const c = await caidos(cliente);
    const conv = c.conversaciones as BloqueConTope<PanelConversaciones>;
    expect(
      recorrer(
        <AnaliticasView
          {...propsAnaliticas({
            ventas: c.ventas,
            ventasPrevio: c.ventas,
            conversaciones: conv,
            conversacionesPrevio: conv,
            ventasAnio: c.ventas,
            ventasActivas: c.activas,
          })}
        />
      )
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Asesores
// ---------------------------------------------------------------------------

function persona(extra: Partial<PersonaAsesores> & Pick<PersonaAsesores, "agent_id" | "nombre">): PersonaAsesores {
  return {
    rol: "agent",
    en_reparto: true,
    conversaciones: 10,
    mensajes: 100,
    contactos: 9,
    episodios: 8,
    primera_resp_mediana_min: 2.4,
    primera_resp_p90_min: 9,
    en_5min: 0.8,
    envios: 5,
    monto: 500,
    unidades: 9,
    envios_online: 5,
    envios_tienda: 0,
    reasignadas_desde: 1,
    ultimo_mensaje: "2026-11-13T14:20:00-04:00",
    actividad_hora: Array.from({ length: 24 }, (_, h) => (h === 9 ? 12 : 0)),
    ...extra,
  };
}

const AHORA_AS = new Date("2026-11-13T15:00:00-04:00");

function asesoresDato(): PanelAsesores {
  return {
    personas: [
      persona({ agent_id: "a1", nombre: "Ana Gómez" }),
      persona({ agent_id: "b1", nombre: "Beto Díaz", rol: "supervisor", en_reparto: false, envios_online: 0, envios_tienda: 2, envios: 2, monto: 90 }),
      persona({ agent_id: "c1", nombre: "Carla Caja", rol: "caja", en_reparto: false, envios_online: 0, envios_tienda: 4, envios: 4, monto: null }),
    ],
    seba: { mensajes: 120, conversaciones: 45, ultimo: "2026-11-13T14:50:00-04:00" },
    equipo: { episodios: 42, primera_resp_mediana_min: 3.2, en_5min: 0.72 },
  };
}

function colaDato(): PanelCola {
  return {
    corte_dias: 7,
    pendientes: 3,
    sin_dueno: 1,
    con_dueno: 2,
    abandonadas: 1,
    por_antiguedad: { menos_1h: 1, de_1_a_4h: 1, de_4_a_24h: 1, de_1_a_7d: 0 },
    mas_viejo: { conversation_id: "k1", desde: "2026-11-13T13:00:00-04:00", contacto: "Pedro Pérez", asesor: null },
    lista: [
      { conversation_id: "k1", desde: "2026-11-13T13:00:00-04:00", contacto: "Pedro Pérez", asesor_id: null, asesor: null },
      { conversation_id: "k2", desde: "2026-11-13T14:00:00-04:00", contacto: "María Ruiz", asesor_id: "a1", asesor: "Ana Gómez" },
    ],
  };
}

function propsAsesores(extra: Partial<AsesoresViewProps> = {}): AsesoresViewProps {
  const conv = conversaciones();
  return {
    periodo: "hoy",
    ahora: AHORA_AS,
    rango: { desde: new Date("2026-11-13T04:00:00Z"), hasta: AHORA_AS, etiqueta: "Hoy" },
    asesores: { ok: true, dato: asesoresDato(), recortado: false },
    conversaciones: conv,
    ventas: ok({
      ...ventas(),
      personas: [
        { agent_id: "a1", nombre: "Ana Gómez", rol: "agent", canal: "online", ingresos: 500, envios: 5, unidades: 9 },
        { agent_id: "c1", nombre: "Carla Caja", rol: "caja", canal: "tienda", ingresos: 120, envios: 4, unidades: 6 },
      ],
    } as PanelVentas),
    cola: { ok: true, dato: colaDato() },
    horario: DEFAULT_BUSINESS_HOURS,
    ...extra,
  };
}

describe("Asesores de /panel: ningún texto llama venta a lo enviado", () => {
  it("con datos completos, y con la hoja de cada persona", () => {
    expect(recorrer(<AsesoresView {...propsAsesores()} />)).toEqual([]);
  });

  it("con envíos estimados, sin foto y la cola vacía", () => {
    const conEstimados = ventas({ canales: { online: canal({ ingresos: 500, envios: 5, estimados: 2 }), tienda: canal() } });
    expect(
      recorrer(
        <AsesoresView
          {...propsAsesores({ ventas: ok(conEstimados), cola: { ok: true, dato: { ...colaDato(), pendientes: 0, lista: [], mas_viejo: null } } })}
        />
      )
    ).toEqual([]);
  });

  it.each([
    ["una lectura caída", clienteCaido],
    ["la migración sin aplicar", clienteSinMigracion],
    ["un formato inesperado", clienteFormatoRaro],
  ])("con los bloques degradados por %s", async (_nombre, cliente) => {
    const c = await caidos(cliente);
    expect(
      recorrer(
        <AsesoresView
          {...propsAsesores({
            asesores: c.asesores as BloqueConTope<PanelAsesores>,
            conversaciones: c.conversaciones as BloqueConTope<PanelConversaciones>,
            ventas: c.ventas,
            cola: c.cola,
          })}
        />
      )
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// El contexto de cada vista, con la tienda visible y oculta
// ---------------------------------------------------------------------------

describe("el selector de canal (V-T13)", () => {
  it("«Resumen», «Online» y «En tienda» no dicen venta", async () => {
    const { VISTAS_DEL_SELECTOR } = await import("@/lib/paneles/canal");
    expect(VISTAS_DEL_SELECTOR.map((v) => v.etiqueta)).toEqual(["Resumen", "Online", "En tienda"]);
    expect(infracciones(VISTAS_DEL_SELECTOR.map((v) => v.etiqueta))).toEqual([]);
  });
});

describe("las celdas facturadas son la única excepción (V-T13, V-T15)", () => {
  it("el Dashboard sí dice venta/facturado/meta DENTRO de las celdas facturadas, y por eso se excluyen solo esas", () => {
    render(<DashboardView {...propsBase()} />);
    const dentro = infracciones(textosDelDocumento(true));
    const fuera = infracciones(textosDelDocumento(false));
    expect(dentro.length).toBeGreaterThan(0);
    expect(dentro.some((t) => /facturad|meta/i.test(t))).toBe(true);
    expect(fuera).toEqual([]);
    // El título y los encabezados de lo que no es facturado no son la excepción: se barren como el resto.
    expect(document.querySelector("h1")?.textContent).toBe("Dashboard");
    expect(screen.getByRole("heading", { level: 2, name: "En curso" })).toBeInTheDocument();
    // «Pedidos sin facturar» cuenta lo que NO se factura todavía: no es una celda facturada y se barre.
    expect(document.querySelector('[aria-label="Pedidos sin facturar"]')?.closest(SECCION_FACTURADA)).toBeNull();
  });

  it("en «En tienda» las filas de lo facturado también quedan marcadas y lo demás sigue limpio", () => {
    render(<DashboardView {...propsBase({ vista: "tienda" })} />);
    expect(infracciones(textosDelDocumento(true)).length).toBeGreaterThan(0);
    expect(infracciones(textosDelDocumento(false))).toEqual([]);
  });

  it("la excepción no se cuela en Analíticas ni en Asesores: ahí no hay celdas facturadas", () => {
    render(<AnaliticasView {...propsAnaliticas()} />);
    expect(document.querySelector(SECCION_FACTURADA)).toBeNull();
    cleanup();
    render(<AsesoresView {...propsAsesores()} />);
    expect(document.querySelector(SECCION_FACTURADA)).toBeNull();
  });
});

describe("canal.ts: los contextos de las vistas", () => {
  it("con la tienda visible no dicen venta", async () => {
    const { VISTAS } = await import("@/lib/paneles/canal");
    expect(infracciones(VISTAS.flatMap((v) => [v.etiqueta, v.contexto]))).toEqual([]);
  });

  it("con la tienda oculta tampoco", async () => {
    vi.resetModules();
    vi.doMock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: false }));
    const { VISTAS } = await import("@/lib/paneles/canal");
    expect(VISTAS).toHaveLength(2);
    expect(infracciones(VISTAS.flatMap((v) => [v.etiqueta, v.contexto]))).toEqual([]);
    vi.doUnmock("@/lib/paneles/canal-config");
  });
});

// ---------------------------------------------------------------------------
// El detector no es de adorno
// ---------------------------------------------------------------------------

describe("el detector", () => {
  it("atrapa cada forma prohibida y deja pasar «Ventas activas»", () => {
    for (const mal of [
      "Dashboard de ventas",
      "Hay una venta pendiente",
      "Unidades vendidas",
      "Más vendido:",
      "Ingresos por mes",
      "Sin ingresos",
      "en espera de facturar? no: facturado",
      "Facturadas hoy",
    ]) {
      expect(infracciones([mal]), mal).toEqual([mal]);
    }
    for (const bien of [
      "Ventas activas",
      "Tipo de venta activa",
      "3 ventas activas",
      "No hay ventas activas con esos filtros.",
      "Enviado a SAINT",
      "Agente de IA vendedor",
    ]) {
      expect(infracciones([bien]), bien).toEqual([]);
    }
    // La excepción no cubre una frase que además trae otra palabra prohibida.
    expect(infracciones(["Ventas activas y ventas del día"])).toHaveLength(1);
  });
});
