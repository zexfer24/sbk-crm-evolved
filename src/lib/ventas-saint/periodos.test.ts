import { describe, expect, it } from "vitest";
import {
  comparacionPorModuloValida,
  hrefPeriodo,
  INICIO_COMPARACION_POR_MODULO,
  MAX_DIAS_RANGO,
  PERIODOS_VENTAS,
  resolverPeriodo,
} from "./periodos";

// Caracas es UTC-4 todo el año. Fechas fijas siempre: ningún test lee el reloj real.
const AHORA = new Date("2026-12-10T15:00:00Z"); // 10/12/2026 11:00 en Caracas

describe("PERIODOS_VENTAS", () => {
  it("ofrece los cinco períodos y el rango libre", () => {
    expect(PERIODOS_VENTAS.map((p) => p.id)).toEqual(["hoy", "7d", "30d", "mes", "anio", "rango"]);
  });
});

describe("resolverPeriodo: los períodos con nombre", () => {
  it("sin nada, o con un valor desconocido, es hoy y contra el mismo día de la semana pasada", () => {
    for (const periodo of [undefined, "", "ayer", "RANGO2"]) {
      const r = resolverPeriodo({ periodo }, AHORA);
      expect(r).toEqual({
        periodo: "hoy",
        desde: "2026-12-10",
        hasta: "2026-12-10",
        anterior: { desde: "2026-12-03", hasta: "2026-12-03" },
      });
      expect(r.error).toBeUndefined();
    }
  });

  it("7 días: hoy y los 6 anteriores; el anterior son los 7 justo antes", () => {
    const r = resolverPeriodo({ periodo: "7d" }, AHORA);
    expect(r.desde).toBe("2026-12-04");
    expect(r.hasta).toBe("2026-12-10");
    expect(r.anterior).toEqual({ desde: "2026-11-27", hasta: "2026-12-03" });
  });

  it("30 días: hoy y los 29 anteriores; el anterior son los 30 justo antes", () => {
    const r = resolverPeriodo({ periodo: "30d" }, AHORA);
    expect(r.desde).toBe("2026-11-11");
    expect(r.hasta).toBe("2026-12-10");
    expect(r.anterior).toEqual({ desde: "2026-10-12", hasta: "2026-11-10" });
  });

  it("ignora desde/hasta cuando el período no es rango", () => {
    const r = resolverPeriodo({ periodo: "7d", desde: "2026-01-01", hasta: "2026-01-02" }, AHORA);
    expect(r.periodo).toBe("7d");
    expect(r.desde).toBe("2026-12-04");
    expect(r.error).toBeUndefined();
  });

  it("este mes: del 1 a hoy contra los mismos días del mes pasado", () => {
    const r = resolverPeriodo({ periodo: "mes" }, AHORA);
    expect(r.desde).toBe("2026-12-01");
    expect(r.hasta).toBe("2026-12-10");
    expect(r.anterior).toEqual({ desde: "2026-11-01", hasta: "2026-11-10" });
  });

  it("este mes, 31 de marzo: el anterior se recorta al fin de febrero (no se desborda a marzo)", () => {
    const r = resolverPeriodo({ periodo: "mes" }, new Date("2027-03-31T16:00:00Z"));
    expect(r.desde).toBe("2027-03-01");
    expect(r.hasta).toBe("2027-03-31");
    expect(r.anterior).toEqual({ desde: "2027-02-01", hasta: "2027-02-28" });
  });

  it("este mes, enero: el anterior es diciembre del año pasado", () => {
    const r = resolverPeriodo({ periodo: "mes" }, new Date("2027-01-15T16:00:00Z"));
    expect(r.anterior).toEqual({ desde: "2026-12-01", hasta: "2026-12-15" });
  });

  it("este año: del 1 de enero a hoy contra los mismos días del año pasado", () => {
    const r = resolverPeriodo({ periodo: "anio" }, AHORA);
    expect(r.desde).toBe("2026-01-01");
    expect(r.hasta).toBe("2026-12-10");
    expect(r.anterior).toEqual({ desde: "2025-01-01", hasta: "2025-12-10" });
  });

  it("este año, bisiesto: el 29/2 se compara contra el 28/2 del año pasado", () => {
    const r = resolverPeriodo({ periodo: "anio" }, new Date("2028-02-29T16:00:00Z"));
    expect(r.hasta).toBe("2028-02-29");
    expect(r.anterior).toEqual({ desde: "2027-01-01", hasta: "2027-02-28" });
  });

  it("este año, año pasado bisiesto: el 1/3 no arrastra el 29/2", () => {
    const r = resolverPeriodo({ periodo: "anio" }, new Date("2025-03-01T16:00:00Z"));
    expect(r.anterior).toEqual({ desde: "2024-01-01", hasta: "2024-03-01" });
  });
});

describe("resolverPeriodo: la medianoche de Caracas", () => {
  it("23:59 en Caracas sigue siendo el día de Caracas aunque en UTC ya sea el siguiente", () => {
    const r = resolverPeriodo({ periodo: "hoy" }, new Date("2026-12-11T03:59:00Z")); // 10/12 23:59 VE
    expect(r.desde).toBe("2026-12-10");
    expect(r.hasta).toBe("2026-12-10");
  });

  it("00:01 en Caracas ya es el día nuevo", () => {
    const r = resolverPeriodo({ periodo: "hoy" }, new Date("2026-12-11T04:01:00Z")); // 11/12 00:01 VE
    expect(r.desde).toBe("2026-12-11");
    expect(r.hasta).toBe("2026-12-11");
  });

  it("fin de mes: 00:01 del 1 de enero en Caracas abre el mes y el año nuevos", () => {
    const r = resolverPeriodo({ periodo: "mes" }, new Date("2027-01-01T04:01:00Z"));
    expect(r.desde).toBe("2027-01-01");
    expect(r.hasta).toBe("2027-01-01");
    expect(r.anterior).toEqual({ desde: "2026-12-01", hasta: "2026-12-01" });
  });

  it("23:59 del 31/12 en Caracas todavía es 2026", () => {
    const r = resolverPeriodo({ periodo: "anio" }, new Date("2027-01-01T03:59:00Z"));
    expect(r.hasta).toBe("2026-12-31");
    expect(r.desde).toBe("2026-01-01");
  });
});

describe("resolverPeriodo: el rango libre", () => {
  it("un rango válido: hasta inclusivo y el anterior de la misma cantidad de días justo antes", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-05" }, AHORA);
    expect(r).toEqual({
      periodo: "rango",
      desde: "2026-12-01",
      hasta: "2026-12-05",
      anterior: { desde: "2026-11-26", hasta: "2026-11-30" },
    });
  });

  it("un solo día es válido", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2026-12-05", hasta: "2026-12-05" }, AHORA);
    expect(r.periodo).toBe("rango");
    expect(r.anterior).toEqual({ desde: "2026-12-04", hasta: "2026-12-04" });
  });

  it("un rango que llega hasta hoy es válido; hasta mañana no", () => {
    expect(resolverPeriodo({ periodo: "rango", desde: "2026-12-09", hasta: "2026-12-10" }, AHORA).error).toBeUndefined();
    const futuro = resolverPeriodo({ periodo: "rango", desde: "2026-12-09", hasta: "2026-12-11" }, AHORA);
    expect(futuro.periodo).toBe("hoy");
    expect(futuro.error).toMatch(/futuro/i);
  });

  it("hoy se mide en Caracas: a las 23:59 VE el día 10 todavía es válido como fin", () => {
    const ahora = new Date("2026-12-11T03:59:00Z");
    expect(resolverPeriodo({ periodo: "rango", desde: "2026-12-10", hasta: "2026-12-10" }, ahora).error).toBeUndefined();
  });

  it("400 días es el máximo: 400 pasa y 401 cae a hoy con un aviso", () => {
    expect(MAX_DIAS_RANGO).toBe(400);
    // 2026-12-10 menos 399 días = 2025-11-06 (400 días contando ambos extremos).
    const ok = resolverPeriodo({ periodo: "rango", desde: "2025-11-06", hasta: "2026-12-10" }, AHORA);
    expect(ok.periodo).toBe("rango");
    expect(ok.error).toBeUndefined();
    const largo = resolverPeriodo({ periodo: "rango", desde: "2025-11-05", hasta: "2026-12-10" }, AHORA);
    expect(largo.periodo).toBe("hoy");
    expect(largo.desde).toBe("2026-12-10");
    expect(largo.error).toMatch(/400/);
  });

  it("un rango invertido cae a hoy con un aviso", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2026-12-05", hasta: "2026-12-01" }, AHORA);
    expect(r.periodo).toBe("hoy");
    expect(r.error).toMatch(/inicio|antes/i);
  });

  it.each([
    ["30 de febrero", "2026-02-30"],
    ["mes 13", "2026-13-01"],
    ["29/2 de un año no bisiesto", "2027-02-29"],
    ["texto", "ayer"],
    ["con hora", "2026-12-01T10:00"],
    ["vacía", ""],
  ])("una fecha imposible (%s) cae a hoy con un aviso y no lanza", (_nombre, mala) => {
    for (const params of [
      { periodo: "rango", desde: mala, hasta: "2026-12-05" },
      { periodo: "rango", desde: "2026-12-01", hasta: mala },
    ]) {
      const r = resolverPeriodo(params, AHORA);
      expect(r.periodo).toBe("hoy");
      expect(r.desde).toBe("2026-12-10");
      expect(typeof r.error).toBe("string");
      expect(r.error!.length).toBeGreaterThan(0);
    }
  });

  it("un 29/2 de un año bisiesto sí es una fecha válida", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2028-02-29", hasta: "2028-02-29" }, new Date("2028-03-05T16:00:00Z"));
    expect(r.error).toBeUndefined();
    expect(r.desde).toBe("2028-02-29");
  });

  it("rango sin una de las dos fechas cae a hoy con un aviso", () => {
    expect(resolverPeriodo({ periodo: "rango", desde: "2026-12-01" }, AHORA).error).toBeTruthy();
    expect(resolverPeriodo({ periodo: "rango", hasta: "2026-12-01" }, AHORA).error).toBeTruthy();
    expect(resolverPeriodo({ periodo: "rango" }, AHORA).error).toBeTruthy();
  });

  it("no hay piso del 16/11: un rango de octubre es válido", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2026-10-01", hasta: "2026-10-31" }, AHORA);
    expect(r.periodo).toBe("rango");
    expect(r.anterior).toEqual({ desde: "2026-08-31", hasta: "2026-09-30" });
  });
});

describe("comparacionPorModuloValida (V6)", () => {
  it("la fecha de corte es el 3/12/2026", () => {
    expect(INICIO_COMPARACION_POR_MODULO).toBe("2026-12-03");
  });

  it("antes del 3/12/2026 no se comparan Online y Tienda; desde esa fecha sí", () => {
    expect(comparacionPorModuloValida("2026-12-02")).toBe(false);
    expect(comparacionPorModuloValida("2026-11-01")).toBe(false);
    expect(comparacionPorModuloValida("2026-12-03")).toBe(true);
    expect(comparacionPorModuloValida("2027-01-01")).toBe(true);
  });
});

describe("hrefPeriodo", () => {
  it("un período con nombre no arrastra desde/hasta", () => {
    expect(hrefPeriodo("/ventas-saint", { periodo: "7d", desde: "2026-12-01", hasta: "2026-12-05" })).toBe("/ventas-saint?periodo=7d");
  });

  it("rango conserva desde y hasta", () => {
    expect(hrefPeriodo("/ventas-saint", { periodo: "rango", desde: "2026-12-01", hasta: "2026-12-05" })).toBe(
      "/ventas-saint?periodo=rango&desde=2026-12-01&hasta=2026-12-05"
    );
  });

  it("conserva lo demás que ya traía la base y reemplaza lo viejo del período", () => {
    expect(hrefPeriodo("/ventas-saint?vista=online&periodo=rango&desde=2026-01-01&hasta=2026-01-02", { periodo: "hoy" })).toBe(
      "/ventas-saint?vista=online&periodo=hoy"
    );
  });
});
