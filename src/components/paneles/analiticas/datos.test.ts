import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import { INICIO_PANELES } from "@/lib/paneles/periodos";
import type { MetaVenta, PanelVentas } from "@/lib/paneles/parse";
import {
  diasDeRendimiento,
  etapasDelEmbudo,
  etiquetaDeTramo,
  filtrarActivas,
  type FiltroActivas,
  fraseDelEmbudo,
  horasDeAtencion,
  mesesDelAnio,
  resumenDeRendimiento,
  serieDeMedida,
  tasaDeConversion,
  tasaDeRegreso,
  valoresPrevios,
  variacionPct,
  formatoEdad,
} from "./datos";

// Estos tests describen el canal «tienda» visible (D1, 21/11/2026: hoy está oculto); `tienda-oculta.test.tsx` cubre el caso oculto.
vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

/**
 * Plan "Paneles" (13/11/2026), C5: la aritmética de Analíticas, pura. Nada de
 * esto lee el reloj: cada función recibe `ahora` o el día.
 */

function ventas(parcial: Partial<PanelVentas> = {}): PanelVentas {
  const canal = { ingresos: 0, envios: 0, unidades: 0, ticket: null, estimados: 0, sin_monto: 0 };
  return {
    granularidad: "dia",
    canales: { online: { ...canal }, tienda: { ...canal } },
    serie: [],
    perfil_horario: [],
    personas: [],
    top_repuestos: [],
    tipo_precio: { online: { promocion: 0, estandar: 0 }, tienda: { promocion: 0, estandar: 0 } },
    estado: { transito: { envios: 0, monto: null }, error: { envios: 0 }, sin_foto: 0, duplicados: 0 },
    recurrentes: { online: { compradores: 0, regresan: 0 }, tienda: { compradores: 0, regresan: 0 }, genericos_excluidos: 0 },
    ...parcial,
  };
}

const SERIE = [
  { t: "2026-11-12T00:00:00-04:00", online: 100, tienda: 40, envios_online: 2, envios_tienda: 1 },
  { t: "2026-11-13T00:00:00-04:00", online: 60, tienda: 10, envios_online: 1, envios_tienda: 1 },
];

describe("variacionPct", () => {
  it("calcula el cambio relativo contra el previo", () => {
    expect(variacionPct(150, 100)).toBe(50);
    expect(variacionPct(50, 100)).toBe(-50);
  });
  it("devuelve null si no hay con qué comparar (previo 0 o null, actual null)", () => {
    expect(variacionPct(10, 0)).toBeNull();
    expect(variacionPct(10, null)).toBeNull();
    expect(variacionPct(null, 10)).toBeNull();
  });
});

describe("etiquetaDeTramo", () => {
  it("rotula por granularidad en hora de Caracas, sin punto final", () => {
    expect(etiquetaDeTramo("2026-11-13T08:00:00-04:00", "hora")).toBe("08:00");
    expect(etiquetaDeTramo("2026-11-13T00:00:00-04:00", "dia")).toBe("13 nov");
    expect(etiquetaDeTramo("2026-11-01T00:00:00-04:00", "mes")).toBe("nov");
  });
});

describe("formatoEdad", () => {
  it("escoge la unidad legible", () => {
    expect(formatoEdad(0.5)).toBe("30 min");
    expect(formatoEdad(5)).toBe("5 h");
    expect(formatoEdad(72)).toBe("3 d");
  });
});

describe("serieDeMedida", () => {
  it("resumen sin comparar: una serie por canal", () => {
    const { series, valores } = serieDeMedida(ventas({ serie: SERIE }), "resumen", "ingresos", false);
    expect(series.map((s) => s.id)).toEqual(["online", "tienda"]);
    expect(valores).toEqual([
      [100, 40],
      [60, 10],
    ]);
  });
  it("resumen comparando: una sola serie Total, para que la previa sea comparable", () => {
    const { series, valores } = serieDeMedida(ventas({ serie: SERIE }), "resumen", "ingresos", true);
    expect(series.map((s) => s.id)).toEqual(["total"]);
    expect(valores).toEqual([[140], [70]]);
  });
  it("un canal: su serie; la medida Envíos usa los envíos del canal", () => {
    const { series, valores } = serieDeMedida(ventas({ serie: SERIE }), "tienda", "envios", false);
    expect(series.map((s) => s.id)).toEqual(["tienda"]);
    expect(valores).toEqual([[1], [1]]);
  });
  it("valoresPrevios es el total de la vista por tramo", () => {
    expect(valoresPrevios(ventas({ serie: SERIE }), "resumen", "ingresos")).toEqual([140, 70]);
    expect(valoresPrevios(ventas({ serie: SERIE }), "online", "envios")).toEqual([2, 1]);
  });
});

describe("tasaDeConversion y tasaDeRegreso", () => {
  it("la conversión es compraron entre atendidas del equipo; null sin atendidas", () => {
    expect(tasaDeConversion({ atendidas: 40, compraron: 10 })).toEqual({ fraccion: 0.25, compraron: 10, atendidas: 40 });
    expect(tasaDeConversion({ atendidas: 0, compraron: 0 }).fraccion).toBeNull();
  });
  it("clientes que regresan: suma canales en resumen, null sin compradores", () => {
    const rec = { online: { compradores: 10, regresan: 4 }, tienda: { compradores: 30, regresan: 6 }, genericos_excluidos: 0 };
    expect(tasaDeRegreso(rec, "resumen")).toEqual({ fraccion: 0.25, regresan: 10, compradores: 40 });
    expect(tasaDeRegreso(rec, "online")).toEqual({ fraccion: 0.4, regresan: 4, compradores: 10 });
    expect(tasaDeRegreso({ ...rec, tienda: { compradores: 0, regresan: 0 } }, "tienda").fraccion).toBeNull();
  });
});

describe("embudo", () => {
  const embudo = { escribieron: 200, respondidas: 150, con_carrito: 60, compraron: 30 };
  it("cada etapa trae su porcentaje del inicio y la caída contra la anterior", () => {
    const etapas = etapasDelEmbudo(embudo);
    expect(etapas.map((e) => e.valor)).toEqual([200, 150, 60, 30]);
    expect(etapas[0].caida).toBeNull();
    expect(etapas[1]).toMatchObject({ pctDelInicio: 75, caida: { n: 50, pct: 25 } });
    expect(etapas[3]).toMatchObject({ pctDelInicio: 15, caida: { n: 30, pct: 50 } });
  });
  it("una etapa que supera a la anterior no inventa una caída negativa", () => {
    const etapas = etapasDelEmbudo({ escribieron: 10, respondidas: 4, con_carrito: 5, compraron: 1 });
    expect(etapas[2].caida).toEqual({ n: 0, pct: 0 });
  });
  it("la frase se calcula por cada 100 que escribieron", () => {
    const frase = fraseDelEmbudo(embudo, { compraron: 30, reclamo: 2, carrito_sin_compra: 28, solo_preguntaron: 90, sin_respuesta: 50 });
    expect(frase).toBe("De cada 100 que escribieron, 45 solo preguntaron y 15 terminaron con un envío a SAINT.");
    expect(fraseDelEmbudo({ ...embudo, escribieron: 0 }, { compraron: 0, reclamo: 0, carrito_sin_compra: 0, solo_preguntaron: 0, sin_respuesta: 0 })).toBeNull();
  });
});

describe("horasDeAtencion", () => {
  it("cubre desde la apertura más temprana hasta la última hora abierta", () => {
    expect(horasDeAtencion(DEFAULT_BUSINESS_HOURS)).toEqual({ desde: 8, hasta: 17 });
    expect(horasDeAtencion({ ...DEFAULT_BUSINESS_HOURS, sat: [["09:00", "18:30"]] })).toEqual({ desde: 8, hasta: 18 });
  });
  it("sin ningún horario abierto muestra el día entero", () => {
    expect(horasDeAtencion({ mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] })).toEqual({ desde: 0, hasta: 23 });
  });
});

describe("filtrarActivas", () => {
  const ahora = new Date("2026-11-15T12:00:00-04:00");
  type Fila = Parameters<typeof filtrarActivas>[0][number];
  const item = (
    id: string,
    tipo: "presupuesto" | "carrito",
    canal: "online" | "tienda",
    desde: string,
    extra: Partial<Fila> = {}
  ): Fila => ({
    tipo,
    id,
    canal,
    responsable: null,
    cliente: null,
    monto: null,
    unidades: 1,
    desde,
    origen: null,
    equipo: null,
    ventana: null,
    ventana_hasta: null,
    conversation_id: null,
    ...extra,
  });
  const items = [
    item("a", "presupuesto", "tienda", "2026-11-01T12:00:00-04:00", { origen: "presupuesto_inventario", equipo: "tienda", ventana: "no_aplica" }),
    item("b", "carrito", "online", "2026-11-10T12:00:00-04:00", { origen: "carrito_chat", equipo: "online", ventana: "cerrada" }),
    item("c", "carrito", "online", "2026-11-15T10:00:00-04:00", { origen: "carrito_chat", equipo: "online", ventana: "abierta" }),
    // 13 h de antigüedad: pasa «+12 h» pero no «+24 h».
    item("d", "presupuesto", "online", "2026-11-14T23:00:00-04:00", { origen: "presupuesto_chat", equipo: "sin_dato", ventana: "por_cerrar" }),
    // Sin ningún dato nuevo (base vieja): nunca pasa un filtro de equipo ni de ventana.
    item("e", "carrito", "online", "2026-11-15T11:00:00-04:00"),
  ];
  const base: FiltroActivas = { tipo: "todos", canal: "resumen", equipo: "todos", ventana: "todas", antiguedad: "todas" };
  const ids = (f: Partial<FiltroActivas>) => filtrarActivas(items, { ...base, ...f }, ahora).map((i) => i.id);

  it("sin filtros deja pasar todo, también lo que no trae datos nuevos", () => {
    expect(ids({})).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("filtra por tipo y por canal", () => {
    expect(ids({ tipo: "carrito" })).toEqual(["b", "c", "e"]);
    expect(ids({ tipo: "presupuesto" })).toEqual(["a", "d"]);
    expect(ids({ canal: "tienda" })).toEqual(["a"]);
    expect(ids({ canal: "online" })).toEqual(["b", "c", "d", "e"]);
  });
  it("antigüedad: más viejo que 12 h o que 24 h", () => {
    expect(ids({ antiguedad: "12h" })).toEqual(["a", "b", "d"]);
    expect(ids({ antiguedad: "24h" })).toEqual(["a", "b"]);
  });
  it("equipo exige igualdad exacta; un ítem sin dato de equipo no pasa", () => {
    expect(ids({ equipo: "online" })).toEqual(["b", "c"]);
    expect(ids({ equipo: "tienda" })).toEqual(["a"]);
  });
  it("las ventanas son excluyentes: Abierta es solo abierta", () => {
    expect(ids({ ventana: "abierta" })).toEqual(["c"]);
    expect(ids({ ventana: "por_cerrar" })).toEqual(["d"]);
    expect(ids({ ventana: "cerrada" })).toEqual(["b"]);
  });
  it("los filtros se combinan", () => {
    expect(ids({ tipo: "carrito", equipo: "online", antiguedad: "24h" })).toEqual(["b"]);
    expect(ids({ canal: "online", ventana: "cerrada", antiguedad: "12h" })).toEqual(["b"]);
    expect(ids({ tipo: "presupuesto", equipo: "online" })).toEqual([]);
  });
});

describe("mesesDelAnio", () => {
  it("agrupa la serie por mes de Caracas hasta el mes en curso, sea cual sea la granularidad", () => {
    const serie = [
      { t: "2026-09-01T00:00:00-04:00", online: 10, tienda: 5, envios_online: 1, envios_tienda: 1 },
      { t: "2026-09-02T00:00:00-04:00", online: 20, tienda: 0, envios_online: 2, envios_tienda: 0 },
      { t: "2026-11-01T00:00:00-04:00", online: 7, tienda: 3, envios_online: 1, envios_tienda: 1 },
    ];
    const meses = mesesDelAnio(serie, new Date("2026-11-15T12:00:00-04:00"));
    expect(meses).toHaveLength(11);
    expect(meses[8]).toMatchObject({ clave: "2026-09", online: 30, tienda: 5, envios: 4, enCurso: false });
    expect(meses[9]).toMatchObject({ clave: "2026-10", online: 0, tienda: 0, envios: 0 });
    expect(meses[10]).toMatchObject({ clave: "2026-11", enCurso: true, online: 7 });
  });
});

describe("rendimiento con el piso del 16/11/2026", () => {
  const metas: MetaVenta[] = [{ canal: "online", vigente_desde: "2026-10-01", monto_usd: 100 }];
  const fila = (dia: string, online: number) => ({
    t: `${dia}T00:00:00-04:00`,
    online,
    tienda: 0,
    envios_online: online > 0 ? 1 : 0,
    envios_tienda: 0,
  });
  // Lunes 16/11 a viernes 20/11, y hoy sábado 21/11 (cerrado).
  const serie = [
    fila("2026-11-16", 150),
    fila("2026-11-17", 50),
    fila("2026-11-18", 120),
    fila("2026-11-19", 130),
    fila("2026-11-20", 80),
    fila("2026-11-21", 0),
  ];
  const base = { serie, metas, vista: "online" as const, horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-21" };

  it("los días hábiles anteriores al piso salen «sin_datos», sin meta ni monto", () => {
    const dias = diasDeRendimiento({ ...base, piso: INICIO_PANELES });
    const anteriores = dias.filter((d) => d.estado === "sin_datos");
    // 10/11 a 13/11 son martes a viernes: hábiles y anteriores al piso. 14 y 15 son fin de semana y no salen.
    expect(anteriores.map((d) => d.dia)).toEqual(expect.arrayContaining(["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"]));
    expect(anteriores.map((d) => d.dia)).not.toContain("2026-11-14");
    expect(anteriores.map((d) => d.dia)).not.toContain("2026-11-15");
    for (const d of anteriores) {
      expect(d.logrado).toBeNull();
      expect(d.meta).toBeNull();
      expect(d.cumplida).toBeNull();
      expect(d.enCurso).toBe(false);
    }
  });

  it("del 16/11 en adelante se evalúan como siempre", () => {
    const dias = diasDeRendimiento({ ...base, piso: INICIO_PANELES });
    const evaluados = dias.filter((d) => d.estado === "evaluado");
    expect(evaluados.map((d) => d.dia)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
    expect(evaluados.map((d) => d.cumplida)).toEqual([true, false, true, true, false]);
  });

  it("el resumen no cuenta los días sin datos: ni cumplidas, ni evaluadas, ni racha, ni mejor día", () => {
    const dias = diasDeRendimiento({ ...base, piso: INICIO_PANELES });
    expect(resumenDeRendimiento(dias)).toEqual({
      racha: 0,
      mejor: { dia: "2026-11-16", logrado: 150 },
      cumplidas: 3,
      evaluadas: 5,
    });
  });

  it("un día anterior al piso con ventas en la serie sigue siendo «sin datos»", () => {
    const conViejo = [fila("2026-11-13", 9999), ...serie];
    const dias = diasDeRendimiento({ ...base, serie: conViejo, piso: INICIO_PANELES });
    expect(dias.find((d) => d.dia === "2026-11-13")?.estado).toBe("sin_datos");
    expect(resumenDeRendimiento(dias).mejor).toEqual({ dia: "2026-11-16", logrado: 150 });
  });

  it("el calendario sigue ordenado por día y respeta el tope", () => {
    const dias = diasDeRendimiento({ ...base, piso: INICIO_PANELES, max: 30 });
    expect(dias.length).toBeLessThanOrEqual(30);
    expect(dias.map((d) => d.dia)).toEqual([...dias.map((d) => d.dia)].sort());
  });

  it("sin piso no inventa días sin datos", () => {
    const dias = diasDeRendimiento({ ...base });
    expect(dias.some((d) => d.estado === "sin_datos")).toBe(false);
  });

  it("con el reloj antes del piso, ningún día se evalúa y todos los hábiles salen sin datos", () => {
    const dias = diasDeRendimiento({ ...base, serie: [], hoy: "2026-11-13", piso: INICIO_PANELES });
    expect(dias.length).toBeGreaterThan(0);
    expect(dias.every((d) => d.estado === "sin_datos")).toBe(true);
  });
});

describe("rendimiento", () => {
  const metas: MetaVenta[] = [{ canal: "online", vigente_desde: "2026-11-01", monto_usd: 100 }];
  const serie = [
    { t: "2026-11-09T00:00:00-04:00", online: 150, tienda: 0, envios_online: 3, envios_tienda: 0 }, // lunes
    { t: "2026-11-10T00:00:00-04:00", online: 50, tienda: 0, envios_online: 1, envios_tienda: 0 },
    { t: "2026-11-11T00:00:00-04:00", online: 120, tienda: 0, envios_online: 2, envios_tienda: 0 },
    { t: "2026-11-12T00:00:00-04:00", online: 130, tienda: 0, envios_online: 2, envios_tienda: 0 },
    { t: "2026-11-13T00:00:00-04:00", online: 80, tienda: 0, envios_online: 1, envios_tienda: 0 }, // viernes
    { t: "2026-11-14T00:00:00-04:00", online: 999, tienda: 0, envios_online: 9, envios_tienda: 0 }, // sábado: cerrado, sin meta
    { t: "2026-11-15T00:00:00-04:00", online: 0, tienda: 0, envios_online: 0, envios_tienda: 0 }, // domingo: cerrado
  ];

  it("solo cuenta días hábiles con meta vigente y marca el de hoy como en curso", () => {
    const dias = diasDeRendimiento({ serie, metas, vista: "online", horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-13" });
    expect(dias.map((d) => d.dia)).toEqual(["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"]);
    expect(dias.map((d) => d.cumplida)).toEqual([true, false, true, true, null]);
    expect(dias[4].enCurso).toBe(true);
    expect(dias[0].meta).toBe(100);
  });
  it("respeta el tope de días y se queda con los más recientes", () => {
    const dias = diasDeRendimiento({ serie, metas, vista: "online", horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-13", max: 3 });
    expect(dias.map((d) => d.dia)).toEqual(["2026-11-11", "2026-11-12", "2026-11-13"]);
  });
  it("resume racha (sin contar hoy), mejor día y cumplidas", () => {
    const dias = diasDeRendimiento({ serie, metas, vista: "online", horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-13" });
    expect(resumenDeRendimiento(dias)).toEqual({
      racha: 2,
      mejor: { dia: "2026-11-09", logrado: 150 },
      cumplidas: 3,
      evaluadas: 4,
    });
  });
  it("sin ninguna meta no hay días que evaluar", () => {
    expect(diasDeRendimiento({ serie, metas: [], vista: "online", horario: DEFAULT_BUSINESS_HOURS, hoy: "2026-11-13" })).toEqual([]);
  });
});
