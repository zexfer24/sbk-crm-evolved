import { describe, expect, it } from "vitest";
import type { LineaCotizada } from "@/lib/ai/tools";
import { borradorParaRevision, catalogoDelResumen } from "./autorrevision-entrada";
import { estadoInicial, type MensajeDeTurno, type ResumenDeTurno } from "./tipos";

function resumen(extra: Partial<ResumenDeTurno> = {}): ResumenDeTurno {
  return {
    accion: "answered",
    resumen: "Saludó.",
    rafaga: ["hola"],
    triggerMessageId: "m1",
    estadoAntes: null,
    estadoDespues: estadoInicial(new Date("2026-11-29T15:00:00.000Z")),
    herramientas: [],
    productos: [],
    guardas: [],
    contexto: { iaGlobal: true, asesorAsignado: false, asesorEscribioHaceMin: null },
    tokens: null,
    modelo: null,
    duracionMs: 10,
    ...extra,
  };
}

const LINEA = {
  productId: "p1",
  nombre: "CASCO FRANKIE NEGRO",
  stock: 3,
  precioUsd: 30,
} as unknown as LineaCotizada;

describe("catalogoDelResumen", () => {
  it("es null cuando el turno no consultó nada, no cotizó, no buscó, no armó pago y no tocó productos", () => {
    expect(catalogoDelResumen(resumen())).toBeNull();
    // Los arreglos vacíos tampoco cuentan como actividad.
    expect(catalogoDelResumen(resumen({ cotizacion: [], busquedas: [], pagoProductIds: [], consultasCatalogo: [] }))).toBeNull();
  });

  it("con solo un pago armado devuelve un catálogo v1 con el resto vacío", () => {
    expect(catalogoDelResumen(resumen({ pagoProductIds: ["p1"] }))).toEqual({
      v: 1,
      consultas: [],
      cotizacion: [],
      busquedas: [],
      pagoProductIds: ["p1"],
    });
  });

  it("con una búsqueda guarda el caso, los ids y la cotización", () => {
    const catalogo = catalogoDelResumen(
      resumen({
        cotizacion: [LINEA],
        busquedas: [{ caso: "con_existencia", productIds: ["p1"] }],
      }),
    );
    expect(catalogo).toEqual({
      v: 1,
      consultas: [],
      cotizacion: [LINEA],
      busquedas: [{ caso: "con_existencia", productIds: ["p1"] }],
      pagoProductIds: [],
    });
  });

  it("con productos pero sin búsqueda ni pago igual devuelve el catálogo (F4 marcaría falla si fuera null)", () => {
    expect(catalogoDelResumen(resumen({ productos: ["p9"] }))).toEqual({
      v: 1,
      consultas: [],
      cotizacion: [],
      busquedas: [],
      pagoProductIds: [],
    });
  });

  it("solo con consultas del catálogo también devuelve el catálogo", () => {
    const consultas = [{ query: "casco" }] as unknown as NonNullable<ResumenDeTurno["consultasCatalogo"]>;
    expect(catalogoDelResumen(resumen({ consultasCatalogo: consultas }))?.consultas).toEqual(consultas);
  });
});

describe("borradorParaRevision", () => {
  const mensajes: { orden: number; texto: string; origen: MensajeDeTurno["origen"] }[] = [
    { orden: 1, texto: "Hola, buen día", origen: "fijo" },
    { orden: 2, texto: "Sí lo tenemos", origen: "modelo" },
  ];

  it("arma la entrada de revisarBorrador con id, fecha, ráfaga, herramientas, productos, guardas y el catálogo", () => {
    const r = resumen({
      rafaga: ["precio del casco"],
      herramientas: ["buscarRepuesto"],
      productos: ["p1"],
      guardas: [{ guarda: "existencia_sin_busqueda", fragmento: "Sí lo tenemos" }],
      cotizacion: [LINEA],
      busquedas: [{ caso: "con_existencia", productIds: ["p1"] }],
    });
    const b = borradorParaRevision({ id: "pendiente", createdAt: "2026-11-29T15:00:00.000Z", resumen: r, mensajes });
    expect(b).toEqual({
      id: "pendiente",
      createdAt: "2026-11-29T15:00:00.000Z",
      rafaga: ["precio del casco"],
      mensajes,
      herramientas: ["buscarRepuesto"],
      productos: ["p1"],
      guardas: [{ guarda: "existencia_sin_busqueda", fragmento: "Sí lo tenemos" }],
      catalogo: catalogoDelResumen(r),
    });
  });

  it("sin actividad de catálogo el catálogo es null", () => {
    const b = borradorParaRevision({ id: "x", createdAt: "2026-11-29T15:00:00.000Z", resumen: resumen(), mensajes: [] });
    expect(b.catalogo).toBeNull();
    expect(b.mensajes).toEqual([]);
  });
});
