import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { INICIO_COMPARACION_POR_MODULO } from "./periodos";

/**
 * Paridad TypeScript <-> SQL de la fecha desde la que Online y Tienda se pueden
 * comparar (plan «Ventas SAINT», 3/12/2026, V-T3). `facturado_totales` calcula
 * `origen_comparable` con `public.facturado_inicio_origen()` y la pantalla con
 * `INICIO_COMPARACION_POR_MODULO`: si divergieran, el aviso de «no comparable»
 * saldría de un lado y la cuenta del otro. Mismo patrón que
 * `paneles-inicio-paridad.test.ts`.
 */

const MIGRACION = path.resolve(__dirname, "../../../supabase/migrations/20261203010000_ventas_saint_facturado.sql");

describe("INICIO_COMPARACION_POR_MODULO", () => {
  it("coincide con el literal de public.facturado_inicio_origen() en la migración", () => {
    expect(existsSync(MIGRACION)).toBe(true);
    const sql = readFileSync(MIGRACION, "utf8");
    const funcion = sql.match(/create or replace function public\.facturado_inicio_origen\(\)[\s\S]*?\$\$;/);
    expect(funcion).not.toBeNull();
    const literales = [...funcion![0].matchAll(/date '(\d{4}-\d{2}-\d{2})'/g)];
    // Exactamente un literal: dos (o ninguno) dejarían ambiguo cuál es el origen.
    expect(literales).toHaveLength(1);
    expect(literales[0][1]).toBe(INICIO_COMPARACION_POR_MODULO);
  });
});
