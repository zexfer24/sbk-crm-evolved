import { describe, expect, it } from "vitest";
import { ENTRENAMIENTO, evaluarEntrenamiento } from "@/lib/seba2/autorrevision";
import {
  datosDeEntrenamientoFromRpc,
  entradaDeEntrenamiento,
  horasTexto,
  porcentajeTexto,
  serieHoraria,
} from "@/lib/training";

const AHORA = "2026-11-30T12:30:00.000Z";

/** Lo que devuelve `sombra_entrenamiento`, con lo mínimo y sobreescribible. */
function rpc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    inicio: "2026-11-29T12:00:00+00:00",
    reinicios: [],
    por_hora: [],
    por_regla: [],
    ultimos: [],
    fallas_at: [],
    humanas: [],
    corridas: [],
    gasto_hoy: 0.5,
    tope_diario: 5,
    ...over,
  };
}

describe("datosDeEntrenamientoFromRpc", () => {
  it("lee todas las claves de la RPC", () => {
    const d = datosDeEntrenamientoFromRpc(
      rpc({
        reinicios: ["2026-11-29T20:00:00+00:00"],
        por_hora: [{ hora: "2026-11-30T10:00:00+00:00", busqueda: 6, limpio: 4, dudoso: 1, falla: 1 }],
        por_regla: [{ regla: "guarda_disparada", tipo: "dudoso", n: 3 }],
        ultimos: [
          {
            id: "d1",
            conversation_id: "c1",
            created_at: "2026-11-30T10:20:00+00:00",
            veredicto: "falla",
            reglas: ["precio_fuera_de_inventario"],
          },
        ],
        fallas_at: ["2026-11-30T10:20:00+00:00"],
        humanas: [
          {
            draft_id: "d1",
            draft_created_at: "2026-11-30T10:20:00+00:00",
            reviewed_at: "2026-11-30T11:00:00+00:00",
            veredicto: "no",
            error_tipo: "precio",
          },
        ],
        corridas: [
          { tipo: "autorrevision", created_at: "2026-11-30T09:00:00+00:00", resumen: { revisados: 10 }, costo_usd: 0.12 },
        ],
      })
    );
    expect(d.inicio).toBe("2026-11-29T12:00:00+00:00");
    expect(d.reinicios).toEqual(["2026-11-29T20:00:00+00:00"]);
    expect(d.porHora).toEqual([{ hora: "2026-11-30T10:00:00+00:00", busqueda: 6, limpio: 4, dudoso: 1, falla: 1 }]);
    expect(d.porRegla).toEqual([{ regla: "guarda_disparada", tipo: "dudoso", n: 3 }]);
    expect(d.ultimos).toEqual([
      {
        id: "d1",
        conversationId: "c1",
        createdAt: "2026-11-30T10:20:00+00:00",
        veredicto: "falla",
        reglas: ["precio_fuera_de_inventario"],
      },
    ]);
    expect(d.humanas[0]).toEqual({
      draftId: "d1",
      draftCreatedAt: "2026-11-30T10:20:00+00:00",
      reviewedAt: "2026-11-30T11:00:00+00:00",
      veredicto: "no",
      errorTipo: "precio",
    });
    expect(d.corridas[0]).toEqual({
      tipo: "autorrevision",
      createdAt: "2026-11-30T09:00:00+00:00",
      resumen: { revisados: 10 },
      costoUsd: 0.12,
    });
    expect(d.gastoHoy).toBe(0.5);
    expect(d.topeDiario).toBe(5);
  });

  it("una respuesta rara no tumba nada: todo vacío y gasto/tope null", () => {
    const d = datosDeEntrenamientoFromRpc("basura");
    expect(d.inicio).toBeNull();
    expect(d.porHora).toEqual([]);
    expect(d.gastoHoy).toBeNull();
    expect(d.topeDiario).toBeNull();
    const e = datosDeEntrenamientoFromRpc(
      rpc({ por_hora: "x", ultimos: [5, { id: 1 }], humanas: [{ veredicto: "quizas" }], gasto_hoy: null, tope_diario: null })
    );
    expect(e.porHora).toEqual([]);
    expect(e.ultimos).toEqual([]);
    expect(e.humanas).toEqual([]);
    expect(e.gastoHoy).toBeNull();
  });
});

describe("entradaDeEntrenamiento", () => {
  it("la granularidad es horaria para los conteos y exacta para las fallas", () => {
    const d = datosDeEntrenamientoFromRpc(
      rpc({
        por_hora: [{ hora: "2026-11-30T10:00:00+00:00", busqueda: 6, limpio: 3, dudoso: 2, falla: 1 }],
        fallas_at: ["2026-11-30T10:42:17+00:00"],
      })
    );
    const e = entradaDeEntrenamiento(d, AHORA);
    expect(e.ahora).toBe(AHORA);
    expect(e.inicio).toBe("2026-11-29T12:00:00+00:00");
    expect(e.vivo.filter((v) => v.veredicto === "limpio")).toHaveLength(3);
    expect(e.vivo.filter((v) => v.veredicto === "dudoso")).toHaveLength(2);
    expect(e.vivo.filter((v) => v.veredicto === "limpio").every((v) => v.createdAt === "2026-11-30T10:00:00+00:00")).toBe(true);
    // Una entrada de falla por cada fecha exacta: la `falla` de por_hora NO se cuenta dos veces.
    expect(e.vivo.filter((v) => v.veredicto === "falla")).toEqual([
      { createdAt: "2026-11-30T10:42:17+00:00", veredicto: "falla" },
    ]);
  });

  it("mapea las revisiones humanas", () => {
    const d = datosDeEntrenamientoFromRpc(
      rpc({
        humanas: [
          {
            draft_id: "d1",
            draft_created_at: "2026-11-30T10:20:00+00:00",
            reviewed_at: "x",
            veredicto: "no",
            error_tipo: "dato_inventado",
          },
        ],
      })
    );
    expect(entradaDeEntrenamiento(d, AHORA).humanas).toEqual([
      { draftCreatedAt: "2026-11-30T10:20:00+00:00", veredicto: "no", errorTipo: "dato_inventado" },
    ]);
  });

  it("la reproducción sale de la corrida «reproduccion» con su resumen numérico", () => {
    const d = datosDeEntrenamientoFromRpc(
      rpc({
        corridas: [
          { tipo: "autorrevision", created_at: "2026-11-30T09:00:00+00:00", resumen: { fallas: 9 }, costo_usd: 0.1 },
          {
            tipo: "reproduccion",
            created_at: "2026-11-30T08:00:00+00:00",
            resumen: { fallas: 0, casosVenta: 50, ventaCotizados: 40, ventaAciertos: 39, descartados: 2 },
            costo_usd: 1,
          },
        ],
      })
    );
    expect(entradaDeEntrenamiento(d, AHORA).reproduccion).toEqual({
      createdAt: "2026-11-30T08:00:00+00:00",
      fallas: 0,
      casosVenta: 50,
      ventaCotizados: 40,
      ventaAciertos: 39,
      descartados: 2,
    });
  });

  it("sin corrida, o con un campo del resumen que no es número, la reproducción es null", () => {
    expect(entradaDeEntrenamiento(datosDeEntrenamientoFromRpc(rpc()), AHORA).reproduccion).toBeNull();
    const sinNumero = datosDeEntrenamientoFromRpc(
      rpc({
        corridas: [
          {
            tipo: "reproduccion",
            created_at: "2026-11-30T08:00:00+00:00",
            resumen: { fallas: 0, casosVenta: "50", ventaCotizados: 40, ventaAciertos: 39, descartados: 2 },
            costo_usd: null,
          },
        ],
      })
    );
    expect(entradaDeEntrenamiento(sinNumero, AHORA).reproduccion).toBeNull();
    const sinResumen = datosDeEntrenamientoFromRpc(
      rpc({ corridas: [{ tipo: "reproduccion", created_at: "2026-11-30T08:00:00+00:00", resumen: null, costo_usd: null }] })
    );
    expect(entradaDeEntrenamiento(sinResumen, AHORA).reproduccion).toBeNull();
  });

  it("alimenta a evaluarEntrenamiento: una falla reciente reinicia la ventana", () => {
    const d = datosDeEntrenamientoFromRpc(rpc({ fallas_at: ["2026-11-30T11:30:00+00:00"] }));
    const estado = evaluarEntrenamiento(entradaDeEntrenamiento(d, AHORA));
    expect(estado.estado).toBe("en_curso");
    expect(estado.ventanaDesde).toBe("2026-11-30T11:30:00+00:00");
    expect(estado.metricas.fallasVivo24h).toBe(1);
  });
});

describe("serieHoraria", () => {
  it("devuelve las últimas 48 horas alineadas, con ceros donde no hubo borradores", () => {
    const d = datosDeEntrenamientoFromRpc(
      rpc({ por_hora: [{ hora: "2026-11-30T10:00:00+00:00", busqueda: 3, limpio: 2, dudoso: 1, falla: 0 }] })
    );
    const serie = serieHoraria(d, AHORA);
    expect(serie).toHaveLength(48);
    expect(serie[serie.length - 1].hora).toBe("2026-11-30T12:00:00.000Z");
    expect(serie[0].hora).toBe("2026-11-28T13:00:00.000Z");
    const diez = serie.find((s) => s.hora === "2026-11-30T10:00:00.000Z")!;
    expect(diez).toMatchObject({ limpio: 2, dudoso: 1, falla: 0 });
    expect(serie.filter((s) => s.limpio + s.dudoso + s.falla > 0)).toHaveLength(1);
  });
});

describe("formatos", () => {
  it("porcentajeTexto: coma decimal y — para null (nunca un cero que parezca medido)", () => {
    expect(porcentajeTexto(0.953)).toBe("95,3 %");
    expect(porcentajeTexto(null)).toBe("—");
  });
  it("horasTexto", () => {
    expect(horasTexto(12.34)).toBe("12,3 h");
  });
  it("el criterio vive en autorrevision: 200 búsquedas y 60 humanas", () => {
    expect(ENTRENAMIENTO.minBusquedasVivo).toBe(200);
    expect(ENTRENAMIENTO.minHumanas).toBe(60);
  });
});
