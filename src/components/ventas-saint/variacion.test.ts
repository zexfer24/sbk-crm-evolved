import { describe, expect, it } from "vitest";
import { resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { totalesEjemplo, totalesSinFacturasEjemplo } from "@/lib/ventas-saint/fixtures";
import {
  avisoCuadre,
  avisoUltimoDocumento,
  cajaTop,
  comparaPorModulo,
  elegirResumen,
  formatoEntero,
  formatoPorcentaje,
  horaCaracas,
  repartoModulos,
  sinCorte,
  textoContra,
  variacion,
} from "./variacion";

const en = (iso: string) => resolverPeriodo({}, new Date(iso));

describe("variacion", () => {
  it("es el cambio porcentual contra el previo", () => {
    expect(variacion(150, 100)).toBe(50);
    expect(variacion(50, 100)).toBe(-50);
    expect(variacion(100, 100)).toBe(0);
  });

  it("es null si falta alguno de los dos: un dato ausente no es un cero", () => {
    expect(variacion(null, 100)).toBeNull();
    expect(variacion(100, null)).toBeNull();
    expect(variacion(null, null)).toBeNull();
  });

  it("es null si el previo es 0 o negativo (no hay base con qué comparar)", () => {
    expect(variacion(100, 0)).toBeNull();
    expect(variacion(100, -20)).toBeNull();
  });

  it("un actual en 0 SÍ se compara (−100 %): es una venta que cayó, no un dato faltante", () => {
    expect(variacion(0, 100)).toBe(-100);
  });

  it("un actual negativo contra un previo positivo baja más de 100 %", () => {
    expect(variacion(-50, 100)).toBe(-150);
  });

  it("no es finito → null", () => {
    expect(variacion(Number.NaN, 100)).toBeNull();
    expect(variacion(100, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("formatos", () => {
  it("el porcentaje lleva coma decimal, un decimal, miles con punto y el signo se pone aparte", () => {
    expect(formatoPorcentaje(12.25)).toBe("12,3 %");
    expect(formatoPorcentaje(-3)).toBe("3,0 %");
    expect(formatoPorcentaje(1234.5)).toBe("1.234,5 %");
  });

  it("el entero agrupa miles con punto", () => {
    expect(formatoEntero(1234567)).toBe("1.234.567");
    expect(formatoEntero(84)).toBe("84");
    expect(formatoEntero(-1500)).toBe("−1.500");
  });
});

describe("textoContra", () => {
  it("hoy: el mismo día de la semana pasada, el que toque (hora de Caracas)", () => {
    // 2/12/2026 es miércoles; 4/12 viernes; 6/12 domingo.
    expect(textoContra(en("2026-12-02T14:00:00-04:00"))).toBe("vs. miércoles pasado a la misma hora");
    expect(textoContra(en("2026-12-04T14:00:00-04:00"))).toBe("vs. viernes pasado a la misma hora");
    expect(textoContra(en("2026-12-06T09:00:00-04:00"))).toBe("vs. domingo pasado a la misma hora");
  });

  it("a las 11 de la noche en Caracas sigue siendo el día de Caracas, no el de UTC", () => {
    // 23:30 del miércoles 2/12 en Caracas ya es jueves 3/12 en UTC.
    expect(textoContra(en("2026-12-02T23:30:00-04:00"))).toBe("vs. miércoles pasado a la misma hora");
  });

  it("7 y 30 días: contra los N días anteriores", () => {
    const ahora = new Date("2026-12-10T12:00:00-04:00");
    expect(textoContra(resolverPeriodo({ periodo: "7d" }, ahora))).toBe("vs. los 7 días anteriores");
    expect(textoContra(resolverPeriodo({ periodo: "30d" }, ahora))).toBe("vs. los 30 días anteriores");
  });

  it("mes y año: a esta fecha", () => {
    const ahora = new Date("2026-12-10T12:00:00-04:00");
    expect(textoContra(resolverPeriodo({ periodo: "mes" }, ahora))).toBe("vs. el mes pasado a esta fecha");
    expect(textoContra(resolverPeriodo({ periodo: "anio" }, ahora))).toBe("vs. el año pasado a esta fecha");
  });

  it("rango: contra los N días anteriores, con N los días del rango", () => {
    const ahora = new Date("2026-12-20T12:00:00-04:00");
    const rango = resolverPeriodo({ periodo: "rango", desde: "2026-12-05", hasta: "2026-12-11" }, ahora);
    expect(textoContra(rango)).toBe("vs. los 7 días anteriores");
    const uno = resolverPeriodo({ periodo: "rango", desde: "2026-12-05", hasta: "2026-12-05" }, ahora);
    expect(textoContra(uno)).toBe("vs. el día anterior");
  });
});

describe("comparaPorModulo (V6)", () => {
  const t = { ...totalesEjemplo, origenComparable: true };

  it("el 2/12 y el 3/12 NO se comparan: su período anterior arranca antes del 3/12", () => {
    expect(comparaPorModulo(en("2026-12-02T12:00:00-04:00"), t, null)).toBe(false);
    expect(comparaPorModulo(en("2026-12-03T12:00:00-04:00"), t, null)).toBe(false);
  });

  it("desde el 10/12 (hoy y la semana pasada, 3/12, ya son comparables) sí", () => {
    expect(comparaPorModulo(en("2026-12-10T12:00:00-04:00"), t, null)).toBe(true);
  });

  it("un rango que empieza antes del 3/12 no se compara aunque termine después", () => {
    const ahora = new Date("2026-12-20T12:00:00-04:00");
    const rango = resolverPeriodo({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-12" }, ahora);
    expect(comparaPorModulo(rango, t, null)).toBe(false);
  });

  it("origenComparable falso (del actual o del anterior) lo apaga", () => {
    const periodo = en("2026-12-10T12:00:00-04:00");
    expect(comparaPorModulo(periodo, { ...t, origenComparable: false }, null)).toBe(false);
    expect(comparaPorModulo(periodo, t, { ...t, origenComparable: false })).toBe(false);
    expect(comparaPorModulo(periodo, t, t)).toBe(true);
  });
});

describe("elegirResumen", () => {
  it("devuelve el total o el módulo pedido", () => {
    expect(elegirResumen(totalesEjemplo, "total")).toBe(totalesEjemplo.total);
    expect(elegirResumen(totalesEjemplo, "online")).toBe(totalesEjemplo.modulos.online);
    expect(elegirResumen(totalesEjemplo, "por_clasificar")).toBe(totalesEjemplo.modulos.por_clasificar);
  });
});

describe("repartoModulos", () => {
  it("la suma de los tres módulos es el total y los porcentajes salen de esa suma", () => {
    const r = repartoModulos(totalesEjemplo);
    const suma = r.partes.reduce((s, p) => s + (p.base ?? 0), 0);
    expect(suma).toBe(totalesEjemplo.total.base);
    expect(r.porcentajes).not.toBeNull();
    expect(r.porcentajes!.online).toBe(60); // 6.480.000 / 10.782.500 = 60,1 %
    expect(r.porcentajes!.tienda).toBe(37);
    expect(r.porcentajes!.por_clasificar).toBe(3);
  });

  it("un módulo negativo: sin porcentajes, solo montos", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.online.base = -200_000;
    expect(repartoModulos(t).porcentajes).toBeNull();
  });

  it("una base total en 0 o negativa: sin porcentajes", () => {
    expect(repartoModulos(totalesSinFacturasEjemplo).porcentajes).toBeNull();
    const t = structuredClone(totalesEjemplo);
    t.modulos.online.base = 0;
    t.modulos.tienda.base = 0;
    t.modulos.por_clasificar.base = 0;
    expect(repartoModulos(t).porcentajes).toBeNull();
  });

  it("un módulo sin dato (null): sin porcentajes, y no se cuenta como cero", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.tienda.base = null;
    const r = repartoModulos(t);
    expect(r.porcentajes).toBeNull();
    expect(r.partes.find((p) => p.id === "tienda")!.base).toBeNull();
  });
});

describe("cajaTop", () => {
  it("la caja que más vendió", () => {
    expect(cajaTop([{ id: "a", nombre: "A", facturas: 1, base: 10, divisa: null }, { id: "b", nombre: "B", facturas: 2, base: 30, divisa: null }])?.id).toBe("b");
  });

  it("sin cajas, o sin ninguna venta positiva, no hay caja que destacar", () => {
    expect(cajaTop([])).toBeNull();
    expect(cajaTop([{ id: "a", nombre: "A", facturas: 0, base: 0, divisa: null }])).toBeNull();
  });
});

describe("avisoCuadre", () => {
  it("sin aviso si la diferencia es 0 o cabe en 1 Bs", () => {
    expect(avisoCuadre({ diaria: 100, detalle: 100, diferencia: 0 })).toBeNull();
    expect(avisoCuadre({ diaria: 100, detalle: 99.5, diferencia: 0.5 })).toBeNull();
    expect(avisoCuadre({ diaria: 100, detalle: 99, diferencia: 1 })).toBeNull();
  });

  it("avisa con el monto si la diferencia pasa de 1 Bs, en cualquier sentido", () => {
    expect(avisoCuadre({ diaria: 105, detalle: 100, diferencia: 5 })).toContain("Bs 5,00");
    expect(avisoCuadre({ diaria: 95, detalle: 100, diferencia: -5 })).toContain("−Bs 5,00");
  });

  // C4 (3/12/2026): sin filas en ningún lado la base dice 0 y 0 (nada que cuadrar), y con detalle
  // pero sin vista diaria dice diaria 0 con la diferencia real: eso SÍ se avisa.
  it("sin filas en la vista diaria ni en el detalle (todo 0) no avisa", () => {
    expect(avisoCuadre({ diaria: 0, detalle: 0, diferencia: 0 })).toBeNull();
  });

  it("con detalle y sin vista diaria avisa la diferencia real", () => {
    expect(avisoCuadre({ diaria: 0, detalle: 450, diferencia: -450 })).toContain("−Bs 450,00");
  });

  it("diferencia null: avisa que no se pudo comprobar (no lo da por cuadrado)", () => {
    expect(avisoCuadre({ diaria: null, detalle: 100, diferencia: null })).toMatch(/no se pudo comprobar/i);
  });
});

describe("hora y último documento", () => {
  it("la hora se lee en Caracas (UTC−4), en 12 horas", () => {
    expect(horaCaracas("2026-12-06T18:42:10.000Z")).toBe("2:42 p. m.");
    expect(horaCaracas("2026-12-06T04:05:00.000Z")).toBe("12:05 a. m.");
    expect(horaCaracas("2026-12-06T16:00:00.000Z")).toBe("12:00 p. m.");
    expect(horaCaracas("no es una fecha")).toBeNull();
  });

  const hoy = en("2026-12-06T14:50:00-04:00");

  it("de hoy: la hora; de otro día: la fecha", () => {
    expect(avisoUltimoDocumento("2026-12-06T18:42:10.000Z", hoy, new Date("2026-12-06T18:50:00Z")).texto).toBe("2:42 p. m.");
    const semana = resolverPeriodo({ periodo: "7d" }, new Date("2026-12-06T14:50:00-04:00"));
    expect(avisoUltimoDocumento("2026-12-03T18:42:10.000Z", semana).texto).toBe("3/12/2026");
  });

  it("sin documento: «—», sin aviso", () => {
    const r = avisoUltimoDocumento(null, hoy, new Date("2026-12-06T18:50:00Z"));
    expect(r.texto).toBe("—");
    expect(r.aviso).toBeNull();
  });

  it("en «hoy», más de 30 min de atraso avisa; 30 o menos, no", () => {
    expect(avisoUltimoDocumento("2026-12-06T18:00:00Z", hoy, new Date("2026-12-06T18:31:00Z")).aviso).toMatch(/31 min/);
    expect(avisoUltimoDocumento("2026-12-06T18:00:00Z", hoy, new Date("2026-12-06T18:30:00Z")).aviso).toBeNull();
  });

  it("en «hoy», un documento de otro día avisa aunque no haya reloj", () => {
    expect(avisoUltimoDocumento("2026-12-05T18:00:00Z", hoy).aviso).toMatch(/no es de hoy/i);
  });

  it("sin reloj y con un documento de hoy no se inventa un atraso", () => {
    expect(avisoUltimoDocumento("2026-12-06T18:00:00Z", hoy).aviso).toBeNull();
  });

  it("fuera de «hoy» el atraso no se avisa", () => {
    const semana = resolverPeriodo({ periodo: "7d" }, new Date("2026-12-06T14:50:00-04:00"));
    expect(avisoUltimoDocumento("2026-12-06T10:00:00Z", semana, new Date("2026-12-06T18:50:00Z")).aviso).toBeNull();
  });
});

describe("sinCorte", () => {
  it("cambia cada espacio por uno irrompible: la moneda y su cifra nunca quedan en líneas distintas", () => {
    expect(sinCorte("Bs 9.070.000,00")).toBe("Bs 9.070.000,00");
    expect(sinCorte("IVA Bs 1.200,00")).toBe("IVA Bs 1.200,00");
    expect(sinCorte("—")).toBe("—");
  });
});
