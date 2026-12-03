import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";

/**
 * «Ventas SAINT» (plan del 2/12/2026), V-T5: el cableado de `page.tsx`. Tres cosas
 * importan y se prueban acá:
 *  1. La comprobación de rol ocurre ANTES de leer nada (el layout no existe aquí, y
 *     aunque existiera se renderizaría en paralelo): sin sesión → /login, caja →
 *     /inventario, rol raro → /recorrido, y en ningún caso se llama a una lectura.
 *  2. Un asesor NUNCA dispara los bloques de gerencia (totales, online, tienda,
 *     productos), ni siquiera con `?vista=online`: solo sus pedidos y sus alertas.
 *  3. Cada pestaña pide SOLO lo suyo; con «hoy» el período anterior se corta a la hora
 *     del último documento copiado (V7).
 */

const AHORA = new Date("2026-12-04T14:20:00-04:00"); // viernes
const HOY = "2026-12-04";
const SEMANA_PASADA = "2026-11-27";

class Redireccion extends Error {
  constructor(public destino: string) {
    super(`redirect:${destino}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Redireccion(destino);
  },
}));

const fetchCurrentAgent = vi.fn();
vi.mock("@/lib/data", () => ({ fetchCurrentAgent: (...a: unknown[]) => fetchCurrentAgent(...a) }));

const SUPABASE = { __cliente: "supabase" };
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => SUPABASE) }));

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

vi.mock("@/components/ventas-saint/ventas-saint-view", () => ({ VentasSaintView: () => null }));

type Props = Record<string, unknown>;
type Params = Record<string, string | string[] | undefined>;

async function paginaCon(searchParams: Params): Promise<Props> {
  const { default: Pagina } = await import("./page");
  const elemento = (await Pagina({ searchParams: Promise.resolve(searchParams) })) as ReactElement<Props>;
  return elemento.props;
}

const sinLecturas = () => {
  for (const f of [fetchTotales, fetchOnline, fetchTienda, fetchProductos, fetchPedidos, fetchAlertas]) {
    expect(f).not.toHaveBeenCalled();
  }
};

const totalesCon = (ultimoDocumentoEn: string | null) => ({
  ok: true,
  dato: { marca: "totales", ultimoDocumentoEn },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
  fetchCurrentAgent.mockResolvedValue({ id: "a-1", role: "supervisor" });
  fetchTotales.mockImplementation(async (_sb: unknown, rango: { desde: string }, corte?: string) => ({
    ok: true,
    dato: { marca: `totales:${rango.desde}:${corte ?? "-"}`, ultimoDocumentoEn: "2026-12-04T17:05:09Z" },
  }));
  fetchOnline.mockResolvedValue({ ok: true, dato: { marca: "online" } });
  fetchTienda.mockResolvedValue({ ok: true, dato: { marca: "tienda" } });
  fetchProductos.mockResolvedValue({ ok: true, dato: [{ marca: "productos" }] });
  fetchPedidos.mockResolvedValue({ ok: true, dato: { marca: "pedidos" } });
  fetchAlertas.mockResolvedValue({ ok: true, dato: [{ marca: "alertas" }] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("ventas-saint/page.tsx: quién entra, antes de leer nada", () => {
  it("sin sesión redirige a /login sin leer nada", async () => {
    fetchCurrentAgent.mockResolvedValue(null);

    await expect(paginaCon({})).rejects.toMatchObject({ destino: "/login" });
    sinLecturas();
  });

  it("la caja se va a /inventario sin leer nada", async () => {
    fetchCurrentAgent.mockResolvedValue({ id: "c-1", role: "caja" });

    await expect(paginaCon({ vista: "online" })).rejects.toMatchObject({ destino: "/inventario" });
    sinLecturas();
  });

  it("un rol desconocido se va al Recorrido sin leer nada (falla cerrado)", async () => {
    fetchCurrentAgent.mockResolvedValue({ id: "x-1", role: "seguridad" });

    await expect(paginaCon({})).rejects.toMatchObject({ destino: "/recorrido" });
    sinLecturas();
  });

  it("si la consulta del agente falla, el error se propaga y no se lee nada", async () => {
    fetchCurrentAgent.mockRejectedValue(new Error("base caída"));

    await expect(paginaCon({})).rejects.toThrow("base caída");
    sinLecturas();
  });

  it.each(["agent", "supervisor", "admin"])("un %s pasa", async (role) => {
    fetchCurrentAgent.mockResolvedValue({ id: "a-1", role });

    await expect(paginaCon({})).resolves.toBeTruthy();
  });
});

describe("ventas-saint/page.tsx: el asesor ve solo «Mis pedidos»", () => {
  beforeEach(() => fetchCurrentAgent.mockResolvedValue({ id: "a-1", role: "agent" }));

  it.each([{}, { vista: "online" }, { vista: "tienda" }, { vista: "resumen", periodo: "30d" }])(
    "con %j no pide totales, online, tienda ni productos: solo pedidos y alertas",
    async (params) => {
      const p = await paginaCon(params);

      expect(fetchTotales).not.toHaveBeenCalled();
      expect(fetchOnline).not.toHaveBeenCalled();
      expect(fetchTienda).not.toHaveBeenCalled();
      expect(fetchProductos).not.toHaveBeenCalled();
      expect(fetchPedidos).toHaveBeenCalledTimes(1);
      expect(fetchAlertas).toHaveBeenCalledTimes(1);
      expect(p.esGerencia).toBe(false);
      expect(p.totales).toBeUndefined();
      expect(p.online).toBeUndefined();
      expect(p.tienda).toBeUndefined();
      expect(p.productos).toBeUndefined();
    }
  );

  it("los pedidos se leen con el rango del período elegido", async () => {
    const p = await paginaCon({ periodo: "7d" });
    const r = resolverPeriodo({ periodo: "7d" }, AHORA);

    expect(fetchPedidos).toHaveBeenCalledWith(SUPABASE, { desde: r.desde, hasta: r.hasta });
    expect((p.pedidos as { dato: { marca: string } }).dato.marca).toBe("pedidos");
    expect((p.alertas as { dato: unknown[] }).dato).toHaveLength(1);
  });
});

describe("ventas-saint/page.tsx: cada pestaña pide solo lo suyo", () => {
  it("resumen: totales (actual y anterior) y productos; nada de online, tienda, pedidos ni alertas", async () => {
    const p = await paginaCon({ periodo: "7d" });

    expect(p.vista).toBe("resumen");
    expect(p.esGerencia).toBe(true);
    expect(fetchTotales).toHaveBeenCalledTimes(2);
    expect(fetchProductos).toHaveBeenCalledTimes(1);
    expect(fetchProductos.mock.calls[0][2]).toBeUndefined(); // sin módulo: todos
    for (const f of [fetchOnline, fetchTienda, fetchPedidos, fetchAlertas]) expect(f).not.toHaveBeenCalled();
    expect(p.online).toBeUndefined();
    expect(p.tienda).toBeUndefined();
  });

  it("tienda: totales, tienda y productos DE LA TIENDA; nada de online, pedidos ni alertas", async () => {
    const p = await paginaCon({ vista: "tienda", periodo: "7d" });

    expect(fetchTotales).toHaveBeenCalledTimes(2);
    expect(fetchTienda).toHaveBeenCalledTimes(1);
    expect(fetchProductos.mock.calls[0][2]).toBe("tienda");
    for (const f of [fetchOnline, fetchPedidos, fetchAlertas]) expect(f).not.toHaveBeenCalled();
    expect((p.tienda as { dato: { marca: string } }).dato.marca).toBe("tienda");
  });

  it("online: totales, online, pedidos y alertas; nada de tienda ni productos", async () => {
    const p = await paginaCon({ vista: "online", periodo: "7d" });

    expect(fetchTotales).toHaveBeenCalledTimes(2);
    expect(fetchOnline).toHaveBeenCalledTimes(1);
    expect(fetchPedidos).toHaveBeenCalledTimes(1);
    expect(fetchAlertas).toHaveBeenCalledTimes(1);
    for (const f of [fetchTienda, fetchProductos]) expect(f).not.toHaveBeenCalled();
    expect((p.online as { dato: { marca: string } }).dato.marca).toBe("online");
    expect(p.vista).toBe("online");
  });

  it("una vista desconocida es resumen", async () => {
    const p = await paginaCon({ vista: "por_clasificar" });

    expect(p.vista).toBe("resumen");
    expect(fetchOnline).not.toHaveBeenCalled();
    expect(fetchTienda).not.toHaveBeenCalled();
  });

  it("un parámetro repetido toma el primero", async () => {
    const p = await paginaCon({ vista: ["tienda", "online"] });
    expect(p.vista).toBe("tienda");
  });
});

describe("ventas-saint/page.tsx: el período y su anterior", () => {
  it("con «hoy», el anterior es el mismo día de la semana pasada con el corte de la hora del último documento", async () => {
    const p = await paginaCon({ periodo: "hoy" });

    expect(fetchTotales).toHaveBeenCalledTimes(2);
    expect(fetchTotales.mock.calls[0]).toEqual([SUPABASE, { desde: HOY, hasta: HOY }]);
    // 17:05:09Z = 13:05:09 en Caracas.
    expect(fetchTotales.mock.calls[1]).toEqual([SUPABASE, { desde: SEMANA_PASADA, hasta: SEMANA_PASADA }, "13:05:09"]);
    expect((p.anterior as { dato: { marca: string } }).dato.marca).toBe(`totales:${SEMANA_PASADA}:13:05:09`);
  });

  it("con «hoy» y sin último documento no se pide el anterior y la comparación queda null", async () => {
    fetchTotales.mockResolvedValue(totalesCon(null));

    const p = await paginaCon({});

    expect(fetchTotales).toHaveBeenCalledTimes(1);
    expect(p.anterior).toBeNull();
  });

  it("con «hoy» y el bloque actual caído no se pide el anterior y la comparación queda null", async () => {
    fetchTotales.mockResolvedValue({ ok: false, motivo: "no_disponible", detalle: "Falta conectar" });

    const p = await paginaCon({});

    expect(fetchTotales).toHaveBeenCalledTimes(1);
    expect(p.anterior).toBeNull();
    expect((p.totales as { ok: boolean }).ok).toBe(false);
  });

  it("con otro período el anterior no lleva corte", async () => {
    const p = await paginaCon({ periodo: "7d" });
    const r = resolverPeriodo({ periodo: "7d" }, AHORA);

    expect(fetchTotales.mock.calls).toContainEqual([SUPABASE, { desde: r.anterior.desde, hasta: r.anterior.hasta }]);
    expect(fetchTotales.mock.calls.every((c) => c.length === 2)).toBe(true);
    expect(p.anterior).not.toBeNull();
  });

  it("un rango libre válido se lee tal cual", async () => {
    const p = await paginaCon({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-03" });

    expect(fetchTotales.mock.calls[0]).toEqual([SUPABASE, { desde: "2026-12-01", hasta: "2026-12-03" }]);
    expect((p.periodo as { periodo: string; error?: string }).periodo).toBe("rango");
    expect((p.periodo as { error?: string }).error).toBeUndefined();
  });

  it("un rango libre inválido cae a hoy y viaja el aviso a la vista", async () => {
    const p = await paginaCon({ periodo: "rango", desde: "2026-12-03", hasta: "2026-12-01" });

    expect((p.periodo as { periodo: string }).periodo).toBe("hoy");
    expect((p.periodo as { error?: string }).error).toMatch(/posterior/);
    expect(fetchTotales.mock.calls[0]).toEqual([SUPABASE, { desde: HOY, hasta: HOY }]);
  });

  it("pasa a la vista el instante de la lectura", async () => {
    const p = await paginaCon({});
    expect((p.ahora as Date).getTime()).toBe(AHORA.getTime());
  });
});
