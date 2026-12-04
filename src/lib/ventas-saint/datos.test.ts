import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  alertasEjemplo,
  onlineEjemplo,
  paginaPedidosEjemplo,
  productosDelPedidoEjemplo,
  productosEjemplo,
  tiendaEjemplo,
  totalesEjemplo,
} from "./fixtures";
import { fetchAlertas, fetchOnline, fetchPedidoProductos, fetchPedidos, fetchProductos, fetchTienda, fetchTotales } from "./datos";

/**
 * V-T4 del plan «Ventas SAINT» (2/12/2026). Cada lectura llama a UNA función
 * `facturado_*` con los parámetros exactos de la migración y devuelve un
 * `Bloque`. Las funciones SQL todavía no existen en producción: eso es un
 * `no_disponible`, nunca un cero que parezca verdad.
 */

type Respuesta = { data: unknown; error: { code?: string; message?: string } | null };

function fakeRpc(respuesta: Respuesta | (() => never)) {
  const rpc = vi.fn(async (..._args: unknown[]) => {
    if (typeof respuesta === "function") return respuesta();
    return respuesta;
  });
  return { sb: { rpc } as unknown as SupabaseClient, rpc };
}

function aSnake(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(aSnake);
  if (typeof valor === "object" && valor !== null) {
    return Object.fromEntries(
      Object.entries(valor).map(([clave, v]) => [clave.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`), aSnake(v)])
    );
  }
  return valor;
}
const ok = (fixture: unknown): Respuesta => ({ data: JSON.parse(JSON.stringify(aSnake(fixture))), error: null });

const RANGO = { desde: "2026-12-03", hasta: "2026-12-09" };

describe("lecturas de «Ventas SAINT»", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  describe("parámetros de cada función", () => {
    it("facturado_totales: fechas, y el corte viaja como null si no se da", async () => {
      const { sb, rpc } = fakeRpc(ok(totalesEjemplo));
      const r = await fetchTotales(sb, RANGO);
      expect(rpc).toHaveBeenCalledWith("facturado_totales", { p_desde: "2026-12-03", p_hasta: "2026-12-10", p_corte: null });
      expect(r).toEqual({ ok: true, dato: totalesEjemplo });
    });

    it("facturado_totales con corte", async () => {
      const { sb, rpc } = fakeRpc(ok(totalesEjemplo));
      await fetchTotales(sb, RANGO, "14:30:00");
      expect(rpc).toHaveBeenCalledWith("facturado_totales", { p_desde: "2026-12-03", p_hasta: "2026-12-10", p_corte: "14:30:00" });
    });

    it("facturado_online y facturado_tienda llevan solo las dos fechas", async () => {
      const a = fakeRpc(ok(onlineEjemplo));
      expect(await fetchOnline(a.sb, RANGO)).toEqual({ ok: true, dato: onlineEjemplo });
      expect(a.rpc).toHaveBeenCalledWith("facturado_online", { p_desde: "2026-12-03", p_hasta: "2026-12-10" });
      const b = fakeRpc(ok(tiendaEjemplo));
      expect(await fetchTienda(b.sb, RANGO)).toEqual({ ok: true, dato: tiendaEjemplo });
      expect(b.rpc).toHaveBeenCalledWith("facturado_tienda", { p_desde: "2026-12-03", p_hasta: "2026-12-10" });
    });

    it("facturado_productos: módulo y límite ausentes viajan como null", async () => {
      const { sb, rpc } = fakeRpc(ok(productosEjemplo));
      const r = await fetchProductos(sb, RANGO);
      expect(rpc).toHaveBeenCalledWith("facturado_productos", {
        p_desde: "2026-12-03",
        p_hasta: "2026-12-10",
        p_modulo: null,
        p_limite: null,
      });
      expect(r).toEqual({ ok: true, dato: productosEjemplo });
    });

    it("facturado_productos con módulo y límite", async () => {
      const { sb, rpc } = fakeRpc(ok(productosEjemplo));
      await fetchProductos(sb, RANGO, "tienda", 5);
      expect(rpc).toHaveBeenCalledWith("facturado_productos", {
        p_desde: "2026-12-03",
        p_hasta: "2026-12-10",
        p_modulo: "tienda",
        p_limite: 5,
      });
    });

    it("facturado_pedidos sin filtro: todo null", async () => {
      const { sb, rpc } = fakeRpc(ok(paginaPedidosEjemplo));
      const r = await fetchPedidos(sb, RANGO);
      expect(rpc).toHaveBeenCalledWith("facturado_pedidos", {
        p_desde: "2026-12-03",
        p_hasta: "2026-12-10",
        p_estados: null,
        p_creado_por: null,
        p_con_diferencia: null,
        p_limite: null,
        p_cursor_en: null,
        p_cursor_id: null,
      });
      expect(r).toEqual({ ok: true, dato: paginaPedidosEjemplo });
    });

    it("facturado_pedidos con todos los filtros y el cursor", async () => {
      const { sb, rpc } = fakeRpc(ok(paginaPedidosEjemplo));
      await fetchPedidos(sb, RANGO, {
        estados: ["en_espera", "error"],
        asesorId: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e01",
        conDiferencia: false,
        limite: 25,
        cursor: { en: "2026-12-05T09:12:00.000Z", id: "a0000000-0000-4000-8000-000000000002" },
      });
      expect(rpc).toHaveBeenCalledWith("facturado_pedidos", {
        p_desde: "2026-12-03",
        p_hasta: "2026-12-10",
        p_estados: ["en_espera", "error"],
        p_creado_por: "3f1b2f7e-6a1c-4c35-9d0e-1a2b3c4d5e01",
        p_con_diferencia: false,
        p_limite: 25,
        p_cursor_en: "2026-12-05T09:12:00.000Z",
        p_cursor_id: "a0000000-0000-4000-8000-000000000002",
      });
    });

    it("facturado_pedidos: una lista de estados vacía es «sin filtro» (null)", async () => {
      const { sb, rpc } = fakeRpc(ok(paginaPedidosEjemplo));
      await fetchPedidos(sb, RANGO, { estados: [] });
      expect(rpc.mock.calls[0][1]).toMatchObject({ p_estados: null });
    });

    it("facturado_pedido_productos lleva el id del borrador", async () => {
      const { sb, rpc } = fakeRpc(ok(productosDelPedidoEjemplo));
      const r = await fetchPedidoProductos(sb, "a0000000-0000-4000-8000-000000000001");
      expect(rpc).toHaveBeenCalledWith("facturado_pedido_productos", { p_borrador_id: "a0000000-0000-4000-8000-000000000001" });
      expect(r).toEqual({ ok: true, dato: productosDelPedidoEjemplo });
    });

    it("facturado_alertas se llama sin parámetros", async () => {
      const { sb, rpc } = fakeRpc(ok(alertasEjemplo));
      const r = await fetchAlertas(sb);
      expect(rpc).toHaveBeenCalledWith("facturado_alertas");
      expect(r).toEqual({ ok: true, dato: alertasEjemplo });
    });
  });

  describe("p_hasta es exclusivo: se suma UN día al hasta inclusivo", () => {
    const casos: [string, string][] = [
      ["2026-12-09", "2026-12-10"],
      ["2026-01-31", "2026-02-01"], // fin de mes
      ["2026-02-28", "2026-03-01"], // febrero no bisiesto
      ["2028-02-28", "2028-02-29"], // febrero bisiesto
      ["2026-12-31", "2027-01-01"], // fin de año
    ];
    it.each(casos)("hasta %s → p_hasta %s en las cuatro lecturas con rango", async (hasta, esperado) => {
      const rango = { desde: "2026-01-01", hasta };
      const lecturas: [string, (sb: SupabaseClient) => Promise<unknown>, unknown][] = [
        ["facturado_totales", (sb) => fetchTotales(sb, rango), totalesEjemplo],
        ["facturado_online", (sb) => fetchOnline(sb, rango), onlineEjemplo],
        ["facturado_tienda", (sb) => fetchTienda(sb, rango), tiendaEjemplo],
        ["facturado_productos", (sb) => fetchProductos(sb, rango), productosEjemplo],
        ["facturado_pedidos", (sb) => fetchPedidos(sb, rango), paginaPedidosEjemplo],
      ];
      for (const [nombre, leer, fixture] of lecturas) {
        const { sb, rpc } = fakeRpc(ok(fixture));
        await leer(sb);
        expect(rpc.mock.calls[0][0]).toBe(nombre);
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_desde: "2026-01-01", p_hasta: esperado });
      }
    });
  });

  describe("errores", () => {
    it("SV001 (faltan vistas o permisos de SAINT) es no_disponible con su texto", async () => {
      const { sb } = fakeRpc({ data: null, error: { code: "SV001", message: "falta la vista venta_diaria" } });
      expect(await fetchTotales(sb, RANGO)).toEqual({
        ok: false,
        motivo: "no_disponible",
        detalle: "Las ventas de SAINT no están disponibles en esta base.",
      });
    });

    it("SV002 (productos por pestaña sin la vista por módulo) es no_disponible con su texto", async () => {
      const { sb } = fakeRpc({ data: null, error: { code: "SV002", message: "falta ventas_por_producto_modulo" } });
      expect(await fetchProductos(sb, RANGO, "online")).toEqual({
        ok: false,
        motivo: "no_disponible",
        detalle: "Los productos por pestaña necesitan una vista que LiminalReplicant todavía no tiene.",
      });
    });

    it("SV003 (la vista de productos suma las devoluciones) es no_disponible, con y sin módulo", async () => {
      const esperado = {
        ok: false,
        motivo: "no_disponible",
        detalle: "La vista de productos de SAINT suma las devoluciones en vez de restarlas. Aparecerán cuando LiminalReplicant la corrija.",
      };
      const sin = fakeRpc({ data: null, error: { code: "SV003", message: "no cuadra" } });
      expect(await fetchProductos(sin.sb, RANGO)).toEqual(esperado);
      const con = fakeRpc({ data: null, error: { code: "SV003", message: "no cuadra" } });
      expect(await fetchProductos(con.sb, RANGO, "tienda")).toEqual(esperado);
    });

    it("la función inexistente (PGRST202 / 42883) es no_disponible y nombra la migración", async () => {
      for (const code of ["PGRST202", "42883"]) {
        const { sb } = fakeRpc({ data: null, error: { code, message: "no existe" } });
        const r = await fetchOnline(sb, RANGO);
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.motivo).toBe("no_disponible");
          expect(r.detalle).toContain("20261203010000_ventas_saint_facturado.sql");
        }
      }
    });

    it("lo mismo en la lectura de alertas y en la de productos de un pedido", async () => {
      const a = fakeRpc({ data: null, error: { code: "PGRST202" } });
      const b = fakeRpc({ data: null, error: { code: "SV001" } });
      const ra = await fetchAlertas(a.sb);
      const rb = await fetchPedidoProductos(b.sb, "x");
      expect(ra).toMatchObject({ ok: false, motivo: "no_disponible" });
      expect(rb).toMatchObject({ ok: false, motivo: "no_disponible" });
    });

    it("un 42501 se RELANZA, en todas las lecturas", async () => {
      const llamadas: ((sb: SupabaseClient) => Promise<unknown>)[] = [
        (sb) => fetchTotales(sb, RANGO),
        (sb) => fetchOnline(sb, RANGO),
        (sb) => fetchTienda(sb, RANGO),
        (sb) => fetchProductos(sb, RANGO),
        (sb) => fetchPedidos(sb, RANGO),
        (sb) => fetchPedidoProductos(sb, "x"),
        (sb) => fetchAlertas(sb),
      ];
      for (const llamar of llamadas) {
        const { sb } = fakeRpc({ data: null, error: { code: "42501", message: "permission denied" } });
        await expect(llamar(sb)).rejects.toMatchObject({ code: "42501" });
      }
    });

    it("P0002 (pedido ajeno o inexistente) es error con su texto", async () => {
      const { sb } = fakeRpc({ data: null, error: { code: "P0002", message: "no_data_found" } });
      expect(await fetchPedidoProductos(sb, "a0000000-0000-4000-8000-0000000000ff")).toEqual({
        ok: false,
        motivo: "error",
        detalle: "Ese pedido no existe o no es tuyo.",
      });
    });

    it("cualquier otro código es error con texto en español, sin el mensaje crudo", async () => {
      const { sb } = fakeRpc({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
      const r = await fetchTienda(sb, RANGO);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.motivo).toBe("error");
        expect(r.detalle).not.toContain("statement timeout");
      }
    });

    it("un corte de red (la promesa lanza) es error", async () => {
      const { sb } = fakeRpc(() => {
        throw new TypeError("fetch failed");
      });
      expect(await fetchProductos(sb, RANGO)).toMatchObject({ ok: false, motivo: "error" });
    });

    it("un jsonb con otra forma es error de formato, nunca datos inventados", async () => {
      const { sb } = fakeRpc({ data: { modulos: {} }, error: null });
      const r = await fetchTotales(sb, RANGO);
      expect(r).toMatchObject({ ok: false, motivo: "error" });
      const { sb: sb2 } = fakeRpc({ data: null, error: null });
      expect(await fetchAlertas(sb2)).toMatchObject({ ok: false, motivo: "error" });
    });
  });

  it("el módulo se puede importar desde el navegador: nada server-only ni lib/log", () => {
    for (const archivo of ["datos.ts", "parse.ts"]) {
      const fuente = readFileSync(join(__dirname, archivo), "utf8");
      expect(fuente).not.toMatch(/(import|from)\s+["']server-only["']/);
      expect(fuente).not.toMatch(/@\/lib\/log["']/);
    }
  });
});
