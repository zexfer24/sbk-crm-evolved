import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";

/**
 * V-T15 (3/12/2026): `leerDashboard` (en `src/app/ventas-saint/leer.ts`, que comparten el Dashboard y «Ventas
 * SAINT») lee lo FACTURADO que pinta `/panel`. Se prueba qué lectura pide cada vista y cuáles NO: ya no lee
 * la serie de 45 días ni los productos, y el día de hoy se lee UNA sola vez cuando el período es hoy.
 * `leer.ts` no tenía test propio: `leerGerencia` se prueba a través de `page.test.ts`.
 */

const AHORA = new Date("2026-12-04T14:20:00-04:00"); // viernes
const HOY = "2026-12-04";

vi.mock("@/lib/data", () => ({ fetchBusinessHours: vi.fn() }));

const fetchMetasVenta = vi.fn();
vi.mock("@/lib/paneles-data", () => ({ fetchMetasVenta: (...a: unknown[]) => fetchMetasVenta(...a) }));

const fetchTotales = vi.fn();
const fetchOnline = vi.fn();
const fetchTienda = vi.fn();
const fetchProductos = vi.fn();
const fetchPedidos = vi.fn();
const fetchAlertas = vi.fn();
vi.mock("@/lib/ventas-saint/datos", () => ({
  fetchTotales: (...a: unknown[]) => fetchTotales(...a),
  fetchOnline: (...a: unknown[]) => fetchOnline(...a),
  fetchTienda: (...a: unknown[]) => fetchTienda(...a),
  fetchProductos: (...a: unknown[]) => fetchProductos(...a),
  fetchPedidos: (...a: unknown[]) => fetchPedidos(...a),
  fetchAlertas: (...a: unknown[]) => fetchAlertas(...a),
}));

const SUPABASE = { __cliente: "supabase" } as never;

async function leer(periodo: string, vista: "resumen" | "online" | "tienda") {
  const { leerDashboard } = await import("@/app/ventas-saint/leer");
  return leerDashboard(SUPABASE, { periodo: resolverPeriodo({ periodo }, AHORA), vista, ahora: AHORA });
}

/** Los rangos con los que se pidió `fetchTotales`, en orden, con su corte si lo trae. */
const llamadasDeTotales = () => fetchTotales.mock.calls.map(([, rango, corte]) => ({ ...rango, corte }));

beforeEach(() => {
  fetchTotales.mockImplementation(async (_sb: unknown, rango: { desde: string; hasta: string }, corte?: string) => ({
    ok: true,
    dato: { marca: `totales:${rango.desde}:${rango.hasta}:${corte ?? "-"}`, ultimoDocumentoEn: "2026-12-04T17:05:09Z" },
  }));
  fetchOnline.mockResolvedValue({ ok: true, dato: { marca: "online" } });
  fetchTienda.mockResolvedValue({ ok: true, dato: { marca: "tienda" } });
  fetchPedidos.mockResolvedValue({ ok: true, dato: { marca: "pedidos" } });
  fetchProductos.mockResolvedValue({ ok: true, dato: [] });
  fetchAlertas.mockResolvedValue({ ok: true, dato: [] });
  fetchMetasVenta.mockResolvedValue({ ok: true, dato: [{ marca: "metas" }] });
});
afterEach(() => vi.clearAllMocks());

describe("leerDashboard: qué pide cada vista", () => {
  it("Resumen: totales, anterior, hoy, online, tienda, pedidos (solo el conteo) y metas", async () => {
    const lectura = await leer("7d", "resumen");
    expect(fetchOnline).toHaveBeenCalledTimes(1);
    expect(fetchTienda).toHaveBeenCalledTimes(1);
    expect(fetchPedidos).toHaveBeenCalledTimes(1);
    // Solo interesa `porEstado`: una fila alcanza.
    expect(fetchPedidos.mock.calls[0][2]).toEqual({ limite: 1 });
    expect(fetchMetasVenta).toHaveBeenCalledTimes(1);
    expect(lectura.online?.ok).toBe(true);
    expect(lectura.tienda?.ok).toBe(true);
    expect(lectura.pedidos?.ok).toBe(true);
  });

  it("Online: online y pedidos, sin tienda", async () => {
    const lectura = await leer("7d", "online");
    expect(fetchOnline).toHaveBeenCalledTimes(1);
    expect(fetchPedidos).toHaveBeenCalledTimes(1);
    expect(fetchTienda).not.toHaveBeenCalled();
    expect(lectura.tienda).toBeUndefined();
  });

  it("En tienda: tienda, sin online ni pedidos", async () => {
    const lectura = await leer("7d", "tienda");
    expect(fetchTienda).toHaveBeenCalledTimes(1);
    expect(fetchOnline).not.toHaveBeenCalled();
    expect(fetchPedidos).not.toHaveBeenCalled();
    expect(lectura.online).toBeUndefined();
    expect(lectura.pedidos).toBeUndefined();
  });

  it.each(["resumen", "online", "tienda"] as const)("%s: nunca pide productos, alertas ni la serie de 45 días", async (vista) => {
    await leer("30d", vista);
    expect(fetchProductos).not.toHaveBeenCalled();
    expect(fetchAlertas).not.toHaveBeenCalled();
    // Ninguna lectura de totales abarca 45 días terminando hoy: la meta mira solo hoy.
    for (const r of llamadasDeTotales()) expect(r.desde === "2026-10-21" && r.hasta === HOY).toBe(false);
  });
});

describe("leerDashboard: lo de hoy", () => {
  it("con un período distinto de hoy lee el día de hoy aparte, sin corte", async () => {
    const lectura = await leer("7d", "resumen");
    const llamadas = llamadasDeTotales();
    expect(llamadas.filter((r) => r.desde === HOY && r.hasta === HOY && r.corte === undefined)).toHaveLength(1);
    expect(lectura.deHoy.ok && lectura.deHoy.dato).toMatchObject({ marca: `totales:${HOY}:${HOY}:-` });
    expect(lectura.totales.ok && lectura.totales.dato).toMatchObject({ marca: `totales:2026-11-28:${HOY}:-` });
  });

  it("con «hoy» el día se lee UNA sola vez: deHoy es el mismo bloque que totales", async () => {
    const lectura = await leer("hoy", "resumen");
    const delDia = llamadasDeTotales().filter((r) => r.desde === HOY && r.hasta === HOY && r.corte === undefined);
    expect(delDia).toHaveLength(1);
    expect(lectura.deHoy).toBe(lectura.totales);
  });

  it("el anterior de «hoy» se corta a la hora del último documento; si el total cayó, no se pide", async () => {
    const lectura = await leer("hoy", "online");
    expect(lectura.anterior?.ok && lectura.anterior.dato).toMatchObject({ marca: expect.stringContaining("2026-11-27:2026-11-27:") });
    expect(llamadasDeTotales().some((r) => r.corte !== undefined)).toBe(true);

    fetchTotales.mockClear();
    fetchTotales.mockResolvedValue({ ok: false, motivo: "error", detalle: "caído" });
    const caida = await leer("hoy", "online");
    expect(caida.totales.ok).toBe(false);
    expect(caida.anterior).toBeNull();
    expect(fetchTotales).toHaveBeenCalledTimes(1);
  });

  it("devuelve el período resuelto que se le pasó", async () => {
    const lectura = await leer("30d", "resumen");
    expect(lectura.periodo.periodo).toBe("30d");
  });
});

describe("leerDashboard: cada bloque degrada por su cuenta", () => {
  it("unas metas caídas no tumban los totales ni lo de hoy", async () => {
    fetchMetasVenta.mockResolvedValue({ ok: false, motivo: "error", detalle: "sin metas" });
    const lectura = await leer("7d", "resumen");
    expect(lectura.metas.ok).toBe(false);
    expect(lectura.totales.ok).toBe(true);
    expect(lectura.deHoy.ok).toBe(true);
  });

  it("lo de hoy caído deja el período intacto", async () => {
    fetchTotales.mockImplementation(async (_sb: unknown, rango: { desde: string; hasta: string }) =>
      rango.desde === HOY && rango.hasta === HOY
        ? { ok: false, motivo: "error", detalle: "hoy caído" }
        : { ok: true, dato: { marca: "totales", ultimoDocumentoEn: null } }
    );
    const lectura = await leer("7d", "resumen");
    expect(lectura.deHoy.ok).toBe(false);
    expect(lectura.totales.ok).toBe(true);
  });
});
