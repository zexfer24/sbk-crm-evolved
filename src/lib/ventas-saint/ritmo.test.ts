import { describe, expect, it } from "vitest";
import { acumuladoFacturadoPorHora, metaAcumuladaPorHora } from "@/lib/ventas-saint/ritmo";
import { totalesSinFacturasEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales, ModuloVenta, PuntoSerie } from "@/lib/ventas-saint/tipos";

/**
 * V-T15 (3/12/2026): el ritmo del Dashboard sale de la serie por hora de `facturado_totales` de UN solo día
 * (grano `hora`, con la divisa por módulo en cada punto). Estas dos funciones son puras: el acumulado real
 * hasta la hora actual de Caracas y la meta acumulada (lineal entre la apertura y el cierre).
 */

function punto(hora: number, divisa: Partial<Record<ModuloVenta, number | null>>): PuntoSerie {
  return {
    clave: String(hora).padStart(2, "0"),
    online: 0,
    tienda: 0,
    porClasificar: 0,
    divisa: { online: 0, tienda: 0, por_clasificar: 0, ...divisa },
  };
}

function totalesPorHora(puntos: PuntoSerie[], grano: FacturadoTotales["grano"] = "hora"): FacturadoTotales {
  return { ...totalesSinFacturasEjemplo, grano, serie: puntos };
}

describe("acumuladoFacturadoPorHora", () => {
  const puntos = [punto(8, { online: 100, tienda: 50 }), punto(9, { online: 40, tienda: 0, por_clasificar: 10 }), punto(10, { online: 0, tienda: 30 })];

  it("acumula de la hora 0 a la actual: un valor por hora, al cierre de cada una", () => {
    const real = acumuladoFacturadoPorHora(totalesPorHora(puntos), "online", 10);
    expect(real).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 100, 140, 140]);
  });

  it("en Resumen suma los tres módulos de cada punto", () => {
    const real = acumuladoFacturadoPorHora(totalesPorHora(puntos), "resumen", 10);
    expect(real).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 150, 200, 230]);
  });

  it("En tienda mira solo el módulo tienda", () => {
    expect(acumuladoFacturadoPorHora(totalesPorHora(puntos), "tienda", 9)?.slice(8)).toEqual([50, 50]);
  });

  it("no pinta las horas que faltan: el arreglo termina en la hora actual", () => {
    expect(acumuladoFacturadoPorHora(totalesPorHora(puntos), "online", 8)).toHaveLength(9);
  });

  it("una devolución baja el acumulado (puede quedar por debajo de lo ya facturado)", () => {
    const real = acumuladoFacturadoPorHora(totalesPorHora([punto(8, { online: 100 }), punto(9, { online: -30 })]), "online", 9);
    expect(real?.[8]).toBe(100);
    expect(real?.[9]).toBe(70);
  });

  it("una hora que no viene en la serie cuenta como 0 (el día sin ventas de esa hora)", () => {
    const real = acumuladoFacturadoPorHora(totalesPorHora([punto(9, { online: 25 })]), "online", 11);
    expect(real).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 25, 25, 25]);
  });

  it("si algún punto trae la divisa en null en esa vista, no hay detalle por hora (null, nunca 0)", () => {
    expect(acumuladoFacturadoPorHora(totalesPorHora([punto(8, { online: null }), punto(9, { online: 5 })]), "online", 9)).toBeNull();
    // …pero un null de otro módulo no afecta a una vista que no lo usa.
    expect(acumuladoFacturadoPorHora(totalesPorHora([punto(8, { tienda: null, online: 5 })]), "online", 9)).not.toBeNull();
    // En Resumen cualquier módulo en null lo invalida.
    expect(acumuladoFacturadoPorHora(totalesPorHora([punto(8, { tienda: null, online: 5 })]), "resumen", 9)).toBeNull();
  });

  it("si la serie no es por hora (el período no era un solo día) no hay detalle por hora", () => {
    expect(acumuladoFacturadoPorHora(totalesPorHora(puntos, "dia"), "online", 10)).toBeNull();
  });

  it("la medianoche (hora 0) devuelve un solo valor", () => {
    expect(acumuladoFacturadoPorHora(totalesPorHora([punto(0, { online: 3 })]), "online", 0)).toEqual([3]);
  });
});

describe("metaAcumuladaPorHora", () => {
  it("es lineal entre la apertura y el cierre: 24 valores, la meta completa al cerrar", () => {
    const meta = metaAcumuladaPorHora(1000, { desde: 8, hasta: 18 });
    expect(meta).toHaveLength(24);
    expect(meta[7]).toBe(0);
    expect(meta[8]).toBeCloseTo(100);
    expect(meta[12]).toBeCloseTo(500);
    expect(meta[17]).toBe(1000);
    expect(meta[23]).toBe(1000);
  });

  it("antes de abrir vale 0, también en la hora de la apertura a media hora", () => {
    const meta = metaAcumuladaPorHora(900, { desde: 8.5, hasta: 17.5 });
    expect(meta[7]).toBe(0);
    // Al cierre de la hora 8 han pasado 0,5 de las 9 horas abiertas.
    expect(meta[8]).toBeCloseTo(50);
    expect(meta[17]).toBe(900);
  });

  it("nunca pasa de la meta y no decrece", () => {
    const meta = metaAcumuladaPorHora(480, { desde: 9, hasta: 17 });
    for (let h = 1; h < 24; h++) expect(meta[h]).toBeGreaterThanOrEqual(meta[h - 1]);
    expect(Math.max(...meta)).toBe(480);
  });

  it("una ventana vacía (cierra al abrir) pone la meta entera al cerrar", () => {
    const meta = metaAcumuladaPorHora(100, { desde: 10, hasta: 10 });
    expect(meta[9]).toBe(0);
    expect(meta[10]).toBe(100);
  });
});
