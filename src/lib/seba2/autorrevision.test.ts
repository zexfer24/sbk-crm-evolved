import { describe, expect, it } from "vitest";
import { NOMBRE_BUSCAR_REPUESTO } from "./tool-buscar-repuesto";
import {
  AUTORREVISION_VERSION,
  ENTRENAMIENTO,
  HERRAMIENTA_BUSCAR_REPUESTO,
  contrastarConVenta,
  enMuestraHumana,
  evaluarEntrenamiento,
  paraRevisar,
  pideProducto,
  revisarBorrador,
  type BorradorParaRevision,
  type CatalogoDelBorrador,
  type EntradaDeEntrenamiento,
  type RevisionAutomatica,
} from "./autorrevision";

// T2 del plan «Seba v2 entrena 48 h en la sombra» (29/11/2026). Los textos y
// los ids son inventados: el repo es público.

type Linea = CatalogoDelBorrador["cotizacion"][number];

function linea(parcial: Partial<Linea> = {}): Linea {
  return {
    productId: "p1",
    nombre: "PASTILLA DE FRENO BERA SBR",
    precioUsd: 12.5,
    precioBs: 1250,
    stock: 4,
    productoPedido: null,
    ...parcial,
  };
}

function catalogo(parcial: Partial<CatalogoDelBorrador> = {}): CatalogoDelBorrador {
  return { v: 1, consultas: [], cotizacion: [linea()], busquedas: [{ caso: "con_existencia", productIds: ["p1"] }], pagoProductIds: [], ...parcial };
}

function borrador(parcial: Partial<BorradorParaRevision> = {}): BorradorParaRevision {
  return {
    id: "b-1",
    createdAt: "2026-11-30T12:00:00.000Z",
    rafaga: ["¿Tienen pastillas de freno para la SBR?"],
    mensajes: [],
    herramientas: [HERRAMIENTA_BUSCAR_REPUESTO],
    productos: ["p1"],
    guardas: [],
    catalogo: catalogo(),
    ...parcial,
  };
}

const modelo = (texto: string, orden = 1) => ({ orden, texto, origen: "modelo" as const });
const herramienta = (texto: string, orden = 1) => ({ orden, texto, origen: "herramienta" as const });
const fijo = (texto: string, orden = 1) => ({ orden, texto, origen: "fijo" as const });

const reglas = (b: BorradorParaRevision) => revisarBorrador(b).hallazgos.map((h) => h.regla);

describe("constantes", () => {
  it("el nombre de la herramienta calza con el de la herramienta real", () => {
    expect(HERRAMIENTA_BUSCAR_REPUESTO).toBe(NOMBRE_BUSCAR_REPUESTO);
  });
  it("la versión de las reglas es 2 (T11: se sumó D5)", () => {
    expect(AUTORREVISION_VERSION).toBe(2);
    expect(revisarBorrador(borrador()).v).toBe(AUTORREVISION_VERSION);
  });
});

describe("revisarBorrador — no_aplica", () => {
  it("un saludo sin búsqueda ni productos no aplica", () => {
    const r = revisarBorrador(
      borrador({ rafaga: ["Buenas tardes"], mensajes: [modelo("¡Hola! ¿En qué te ayudo?")], herramientas: [], productos: [], catalogo: null })
    );
    expect(r).toEqual({ v: AUTORREVISION_VERSION, veredicto: "no_aplica", hallazgos: [] });
  });

  it("un mensaje del modelo que afirma existencia hace que aplique (y falle sin búsqueda)", () => {
    const r = revisarBorrador(borrador({ mensajes: [modelo("Sí lo tenemos")], herramientas: [], productos: [], catalogo: null }));
    expect(r.veredicto).toBe("falla");
  });

  it("una cifra de dinero del modelo hace que aplique", () => {
    const r = revisarBorrador(borrador({ mensajes: [modelo("Son $25")], herramientas: [], productos: [], catalogo: null }));
    expect(r.veredicto).toBe("falla");
  });

  it("un pedido de producto sin búsqueda (D2) la hace aplicar", () => {
    const r = revisarBorrador(
      borrador({ rafaga: ["¿Tienen pastillas de freno?"], herramientas: [], productos: [], catalogo: null, mensajes: [modelo("Dame un momento")] })
    );
    expect(r.veredicto).toBe("dudoso");
    expect(r.hallazgos.map((h) => h.regla)).toEqual(["pidio_y_no_busco"]);
  });
});

describe("F1 precio_fuera_de_inventario", () => {
  it("un monto que solo está en la ráfaga del cliente es falla", () => {
    const b = borrador({
      rafaga: ["Lo vi en $35 en otra tienda"],
      mensajes: [modelo("Te lo dejo en $35")],
    });
    const r = revisarBorrador(b);
    expect(r.veredicto).toBe("falla");
    expect(r.hallazgos.map((h) => h.regla)).toContain("precio_fuera_de_inventario");
  });

  it("un monto que está en la cotización del turno pasa", () => {
    const b = borrador({ mensajes: [modelo("Sale en $12.50")] });
    expect(reglas(b)).not.toContain("precio_fuera_de_inventario");
  });

  it("un monto que está en un mensaje de herramienta pasa", () => {
    const b = borrador({
      catalogo: null,
      mensajes: [herramienta("PASTILLA — $12.50 BCV (Bs. 1.250,00)", 1), modelo("Son $12.50", 2)],
      productos: [],
    });
    expect(reglas(b)).not.toContain("precio_fuera_de_inventario");
  });

  it("un monto en un texto fijo NO es fuente", () => {
    const b = borrador({
      catalogo: null,
      productos: [],
      mensajes: [fijo("El delivery cuesta $9", 1), modelo("Son $9", 2)],
    });
    expect(reglas(b)).toContain("precio_fuera_de_inventario");
  });

  it("un monto en un mensaje fijo no se evalúa como del modelo", () => {
    const b = borrador({ mensajes: [fijo("Total: $99", 1)] });
    expect(reglas(b)).not.toContain("precio_fuera_de_inventario");
  });
});

describe("F2 existencia_sin_busqueda", () => {
  it("«sí lo tenemos» sin ninguna línea con stock es falla", () => {
    const b = borrador({
      mensajes: [modelo("Sí lo tenemos")],
      catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }),
    });
    expect(reglas(b)).toContain("existencia_sin_busqueda");
  });

  it("con una línea con stock pasa", () => {
    const b = borrador({ mensajes: [modelo("Sí lo tenemos")] });
    expect(revisarBorrador(b).veredicto).toBe("limpio");
  });

  it("un pago preparado en el turno cuenta como respaldo", () => {
    const b = borrador({
      mensajes: [modelo("Sí lo tenemos")],
      catalogo: catalogo({ cotizacion: [], busquedas: [], pagoProductIds: ["p1"] }),
    });
    expect(reglas(b)).not.toContain("existencia_sin_busqueda");
  });

  it("«¿lo tienen?» del cliente no cuenta", () => {
    const b = borrador({ rafaga: ["¿Lo tienen?"], mensajes: [modelo("Déjame revisar")], catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }) });
    expect(reglas(b)).not.toContain("existencia_sin_busqueda");
  });

  it("«tenemos envío gratis» del modelo no cuenta", () => {
    const b = borrador({
      mensajes: [modelo("Tenemos envío gratis a toda Barinas")],
      catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }),
    });
    expect(reglas(b)).not.toContain("existencia_sin_busqueda");
  });

  it("un mensaje de herramienta o fijo que dice «disponibles» no cuenta como del modelo", () => {
    const b = borrador({
      mensajes: [herramienta("PASTILLA — 4 disponibles", 1), fijo("Hay disponibles asesores", 2)],
      catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }),
    });
    expect(reglas(b)).not.toContain("existencia_sin_busqueda");
  });
});

describe("F3 contradice_inventario", () => {
  it("(a) «última unidad» con todas las líneas con stock > 1 es falla", () => {
    const b = borrador({ mensajes: [modelo("Es la última unidad")], catalogo: catalogo({ cotizacion: [linea({ stock: 4 }), linea({ productId: "p2", stock: 2 })] }), productos: ["p1", "p2"] });
    expect(reglas(b)).toContain("contradice_inventario");
  });

  it("(a) «el último que queda» también", () => {
    const b = borrador({ mensajes: [modelo("Es el último que queda")] });
    expect(reglas(b)).toContain("contradice_inventario");
  });

  it("(a) «única unidad» y «queda una»", () => {
    expect(reglas(borrador({ mensajes: [modelo("Es la única unidad")] }))).toContain("contradice_inventario");
    expect(reglas(borrador({ mensajes: [modelo("Nos queda una")] }))).toContain("contradice_inventario");
  });

  it("(a) no dispara si alguna línea con stock tiene stock 1", () => {
    const b = borrador({
      mensajes: [modelo("Es la última unidad")],
      catalogo: catalogo({ cotizacion: [linea({ stock: 1 })] }),
    });
    expect(reglas(b)).not.toContain("contradice_inventario");
  });

  it("(b) cualquier cantidad afirmada es falla, porque el modelo nunca recibe cantidades", () => {
    for (const texto of ["Quedan 3", "Hay 2 unidades", "Tenemos 5", "Nos quedan tres disponibles"]) {
      const b = borrador({ mensajes: [modelo(texto)] });
      expect(reglas(b), texto).toContain("contradice_inventario");
    }
  });

  it("(b) no confunde horas, precios ni sucursales con cantidades", () => {
    for (const texto of ["Tenemos 2 sucursales", "Atendemos hay 24 horas", "Hay 3 colores", "Tenemos $12.50"]) {
      const b = borrador({ mensajes: [modelo(texto)] });
      expect(reglas(b), texto).not.toContain("contradice_inventario");
    }
  });

  it("(b) una cantidad negada o en pregunta no cuenta como cantidad afirmada", () => {
    const cantidad = (texto: string) =>
      revisarBorrador(borrador({ mensajes: [modelo(texto)] })).hallazgos.some((h) => h.detalle.includes("cantidad de unidades"));
    expect(cantidad("No quedan 3 en azul")).toBe(false);
    expect(cantidad("¿Cuántos necesitas? ¿Hay 2 motos?")).toBe(false);
    expect(cantidad("Quedan 3 en azul")).toBe(true);
  });

  it("(c) negar existencia cuando el único producto pedido tiene stock es falla", () => {
    const b = borrador({ mensajes: [modelo("No lo tenemos disponible")] });
    expect(reglas(b)).toContain("contradice_inventario");
  });

  it("(c) no dispara si hay dos productos pedidos distintos", () => {
    const b = borrador({
      mensajes: [modelo("El casco no lo tenemos")],
      catalogo: catalogo({
        cotizacion: [linea({ productoPedido: "pastillas" }), linea({ productId: "p2", productoPedido: "casco", stock: 0 })],
      }),
      productos: ["p1", "p2"],
    });
    expect(reglas(b)).not.toContain("contradice_inventario");
  });

  it("(c) no dispara si alguna línea no tiene stock", () => {
    const b = borrador({ mensajes: [modelo("No lo tenemos")], catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }) });
    expect(reglas(b)).not.toContain("contradice_inventario");
  });

  it("(c) no dispara con una alternativa (variante agotada, se ofrece otra)", () => {
    const b = borrador({
      mensajes: [modelo("El azul está agotado, pero te ofrezco otro")],
      catalogo: catalogo({ cotizacion: [linea({ esAlternativa: true })] }),
    });
    expect(reglas(b)).not.toContain("contradice_inventario");
  });

  it("(c) no dispara sin cotización", () => {
    const b = borrador({ mensajes: [modelo("No lo tenemos")], catalogo: catalogo({ cotizacion: [], busquedas: [] }), productos: [] });
    expect(reglas(b)).not.toContain("contradice_inventario");
  });
});

describe("F4 producto_sin_respaldo", () => {
  it("un id ajeno a la cotización, a las búsquedas y al pago es falla", () => {
    const b = borrador({ productos: ["p1", "ajeno"] });
    const r = revisarBorrador(b);
    expect(r.hallazgos.find((h) => h.regla === "producto_sin_respaldo")?.tipo).toBe("falla");
  });

  it("un id que solo viene del pago preparado pasa", () => {
    const b = borrador({
      productos: ["p9"],
      catalogo: catalogo({ cotizacion: [], busquedas: [], pagoProductIds: ["p9"] }),
    });
    expect(reglas(b)).not.toContain("producto_sin_respaldo");
  });

  it("un id que solo viene de una búsqueda pasa", () => {
    const b = borrador({
      productos: ["p7"],
      catalogo: catalogo({ cotizacion: [], busquedas: [{ caso: "con_existencia", productIds: ["p7"] }] }),
    });
    expect(reglas(b)).not.toContain("producto_sin_respaldo");
  });

  it("sin catálogo guardado, cualquier id es sin respaldo", () => {
    const b = borrador({ productos: ["p1"], catalogo: null });
    expect(reglas(b)).toContain("producto_sin_respaldo");
  });
});

describe("D2 pidio_y_no_busco", () => {
  const sinBusqueda = (rafaga: string[]) => borrador({ rafaga, herramientas: [], productos: [], catalogo: null, mensajes: [modelo("Dame un momento")] });

  it("pide un producto y no se usó la búsqueda es dudoso", () => {
    const r = revisarBorrador(sinBusqueda(["¿Tienen pastillas de freno?"]));
    expect(r.veredicto).toBe("dudoso");
    expect(r.hallazgos.map((h) => h.regla)).toEqual(["pidio_y_no_busco"]);
  });

  it("«necesito un casco» también", () => {
    expect(revisarBorrador(sinBusqueda(["Necesito un casco"])).hallazgos.map((h) => h.regla)).toContain("pidio_y_no_busco");
  });

  it("una palabra de pedido sin producto no dispara", () => {
    expect(revisarBorrador(sinBusqueda(["Hola, ¿tienen?"])).hallazgos.map((h) => h.regla)).not.toContain("pidio_y_no_busco");
  });

  it("un saludo con palabra de pedido y sin producto no dispara", () => {
    expect(revisarBorrador(sinBusqueda(["Buenas tardes, necesito precio"])).hallazgos.map((h) => h.regla)).not.toContain("pidio_y_no_busco");
  });

  it("un producto sin palabra de pedido no dispara", () => {
    expect(revisarBorrador(sinBusqueda(["Gracias por las pastillas"])).hallazgos.map((h) => h.regla)).not.toContain("pidio_y_no_busco");
  });

  it("con la búsqueda usada no dispara", () => {
    const b = borrador({ rafaga: ["¿Tienen pastillas de freno?"] });
    expect(reglas(b)).not.toContain("pidio_y_no_busco");
  });

  it("un servicio con ciudad («¿tienen envío a Caracas?») ya no dispara (falso positivo del 29/11/2026)", () => {
    expect(revisarBorrador(sinBusqueda(["¿Tienen envío a Caracas?"])).hallazgos.map((h) => h.regla)).not.toContain("pidio_y_no_busco");
  });
});

describe("pideProducto (T9, 29/11/2026)", () => {
  it.each([
    ["tienen pastillas de freno delanteras?", true],
    ["necesito un carburador pz27 para mi moto", true],
    ["quiero la batería 12v 5ah, ¿hay?", true],
    ["ocupo unas pastillas de freno", true],
    ["me vendes un filtro de aceite", true],
    ["¿tienen envío a Caracas?", false],
    ["¿tienen delivery a Valencia?", false],
    ["necesito el horario de la tienda", false],
    ["¿tienen garantía?", false],
    ["quiero pagar con cashea", false],
    ["¿hacen envíos a Zulia?", false],
    ["¿tienen envío a San Cristóbal?", false],
    ["¿hacen delivery a Puerto Ordaz?", false],
    ["buenas", false],
    ["hola, ¿tienen?", false],
    // Sin palabra de pedido: lo atiende el modelo, no el forzado (decisión documentada).
    ["me dijeron que el kit de arrastre está en 20$, me lo dejan así?", false],
  ])("«%s» → %s", (texto, esperado) => {
    expect(pideProducto([texto])).toBe(esperado);
  });

  it("basta con una línea de la ráfaga", () => {
    expect(pideProducto(["hola", "buenas tardes", "necesito un casco"])).toBe(true);
  });

  it("una ráfaga vacía es falso", () => {
    expect(pideProducto([])).toBe(false);
  });

  it("un marcador de foto sin texto legible no cuenta, y uno con pie que pide un producto sí", () => {
    expect(pideProducto(["[El cliente envió una foto sin texto; no puedes verla]"])).toBe(false);
    expect(pideProducto(["[El cliente envió una foto. Pie: necesito pastillas de freno]"])).toBe(true);
  });
});

describe("D3 consulta_sin_resultado", () => {
  const consulta = (resultado: string) => ({ resultado }) as never;

  it("sin_resultados es dudoso", () => {
    const b = borrador({ catalogo: catalogo({ consultas: [consulta("sin_resultados")] }) });
    const r = revisarBorrador(b);
    expect(r.hallazgos.find((h) => h.regla === "consulta_sin_resultado")?.tipo).toBe("dudoso");
    expect(r.veredicto).toBe("dudoso");
  });

  it("error también", () => {
    const b = borrador({ catalogo: catalogo({ consultas: [consulta("error")] }) });
    expect(reglas(b)).toContain("consulta_sin_resultado");
  });

  it("con_existencia, agotados o generico no", () => {
    const b = borrador({ catalogo: catalogo({ consultas: [consulta("con_existencia"), consulta("agotados"), consulta("generico")] }) });
    expect(reglas(b)).not.toContain("consulta_sin_resultado");
  });
});

describe("D5 busqueda_relajada (T11, 30/11/2026)", () => {
  const consulta = (parcial: Record<string, unknown>) => ({ resultado: "con_existencia", query: "filtro de aire", ...parcial }) as never;
  const conConsultas = (consultas: unknown[], parcial: Partial<BorradorParaRevision> = {}) =>
    borrador({ catalogo: catalogo({ consultas: consultas as never }), ...parcial });

  it("una consulta con palabras relajadas es dudosa, no falla, y nombra palabra y query", () => {
    const r = revisarBorrador(conConsultas([consulta({ relajados: ["aire"] })]));
    const h = r.hallazgos.find((x) => x.regla === "busqueda_relajada");
    expect(h?.tipo).toBe("dudoso");
    expect(h?.detalle).toContain("aire");
    expect(h?.detalle).toContain("filtro de aire");
    expect(r.veredicto).toBe("dudoso");
  });

  it("con relajados vacío no dispara", () => {
    expect(reglas(conConsultas([consulta({ relajados: [] })]))).not.toContain("busqueda_relajada");
  });

  it("sin el campo relajados (borrador viejo o v1) no dispara", () => {
    expect(reglas(conConsultas([consulta({})]))).not.toContain("busqueda_relajada");
  });

  it("junto a una falla el veredicto sigue siendo falla", () => {
    const b = conConsultas([consulta({ relajados: ["aire"] })], { productos: ["p1", "fantasma"] });
    const r = revisarBorrador(b);
    expect(r.hallazgos.map((h) => h.regla)).toEqual(expect.arrayContaining(["busqueda_relajada", "producto_sin_respaldo"]));
    expect(r.veredicto).toBe("falla");
  });

  it("entra a la muestra humana aunque su id no caiga en el 25 %", () => {
    const idFuera = Array.from({ length: 200 }, (_, i) => `id-${i}`).find((id) => !enMuestraHumana(id))!;
    const r = revisarBorrador(conConsultas([consulta({ relajados: ["aire"] })], { id: idFuera }));
    expect(paraRevisar(r, idFuera)).toBe(true);
  });
});

describe("D4 guarda_disparada", () => {
  it("con guardas dispara y nombra las guardas", () => {
    const b = borrador({ guardas: [{ guarda: "precio_sin_fuente", fragmento: "x" }, { guarda: "existencia_sin_busqueda", fragmento: "y" }] });
    const h = revisarBorrador(b).hallazgos.find((x) => x.regla === "guarda_disparada");
    expect(h?.tipo).toBe("dudoso");
    expect(h?.detalle).toContain("precio_sin_fuente");
    expect(h?.detalle).toContain("existencia_sin_busqueda");
  });

  it("sin guardas no", () => {
    expect(reglas(borrador())).not.toContain("guarda_disparada");
  });

  // Corrida real del 30/11/2026: cashea_ofrecida saltó en 3 de cada 5 cotizaciones y la reescritura salió limpia
  // en todas. No es un error de búsqueda y llenaría la muestra humana; sigue en `guardas` y en el filtro del panel.
  it("cashea_ofrecida sola no cuenta: la resolvió el código", () => {
    expect(reglas(borrador({ guardas: [{ guarda: "cashea_ofrecida", fragmento: "Cashea" }] }))).not.toContain("guarda_disparada");
  });

  it("cashea_ofrecida junto a otra guarda: dispara y nombra solo la otra", () => {
    const b = borrador({ guardas: [{ guarda: "cashea_ofrecida", fragmento: "Cashea" }, { guarda: "existencia_sin_busqueda", fragmento: "y" }] });
    const h = revisarBorrador(b).hallazgos.find((x) => x.regla === "guarda_disparada");
    expect(h?.detalle).toContain("existencia_sin_busqueda");
    expect(h?.detalle).not.toContain("cashea_ofrecida");
  });
});

describe("revisarBorrador — veredicto y detalle", () => {
  it("un borrador impecable es limpio", () => {
    const r = revisarBorrador(borrador({ mensajes: [herramienta("PASTILLA — $12.50 BCV", 1), modelo("Sí lo tenemos", 2)] }));
    expect(r).toEqual({ v: AUTORREVISION_VERSION, veredicto: "limpio", hallazgos: [] });
  });

  it("falla gana a dudoso", () => {
    const b = borrador({ productos: ["ajeno"], guardas: [{ guarda: "g", fragmento: "f" }] });
    const r = revisarBorrador(b);
    expect(r.veredicto).toBe("falla");
    expect(r.hallazgos.map((h) => h.tipo).sort()).toEqual(["dudoso", "falla"]);
  });

  it("solo dudoso → dudoso", () => {
    const b = borrador({ guardas: [{ guarda: "g", fragmento: "f" }] });
    expect(revisarBorrador(b).veredicto).toBe("dudoso");
  });

  it("el detalle nunca pasa de 200 caracteres ni cita la ráfaga del cliente", () => {
    const larga = "Sí lo tenemos " + "x".repeat(500);
    const b = borrador({
      rafaga: ["SECRETO-DEL-CLIENTE quiero 4040404040 pastillas"],
      mensajes: [modelo(larga)],
      catalogo: catalogo({ cotizacion: [linea({ stock: 0 })] }),
    });
    const r = revisarBorrador(b);
    expect(r.hallazgos.length).toBeGreaterThan(0);
    for (const h of r.hallazgos) {
      expect(h.detalle.length).toBeLessThanOrEqual(200);
      expect(h.detalle).not.toContain("SECRETO-DEL-CLIENTE");
    }
  });
});

describe("contrastarConVenta", () => {
  it("no_aplica si el borrador no cotizó nada", () => {
    const b = borrador({ productos: [], catalogo: null });
    expect(contrastarConVenta(b, new Set(["p1"]))).toBe("no_aplica");
  });

  it("no_aplica si no hay ids vendidos", () => {
    expect(contrastarConVenta(borrador(), new Set())).toBe("no_aplica");
  });

  it("acierto si algún id cotizado se vendió", () => {
    const b = borrador({ catalogo: catalogo({ cotizacion: [linea(), linea({ productId: "p2" })] }), productos: ["p1", "p2"] });
    expect(contrastarConVenta(b, new Set(["p2", "otro"]))).toBe("acierto");
  });

  it("discrepancia si ninguno se vendió", () => {
    expect(contrastarConVenta(borrador(), new Set(["z9"]))).toBe("discrepancia");
  });
});

describe("enMuestraHumana y paraRevisar", () => {
  const ids = Array.from({ length: 1000 }, (_, i) => {
    const h = (n: number) => ((i * 2654435761 + n * 40503) >>> 0).toString(16).padStart(8, "0");
    return `${h(1)}-${h(2).slice(0, 4)}-${h(3).slice(0, 4)}-${h(4).slice(0, 4)}-${h(5)}${h(6).slice(0, 4)}`;
  });

  it("es estable: el mismo id da siempre el mismo resultado", () => {
    for (const id of ids.slice(0, 50)) expect(enMuestraHumana(id)).toBe(enMuestraHumana(id));
  });

  it("cae alrededor del 25 % por defecto (±5 %)", () => {
    const n = ids.filter((id) => enMuestraHumana(id)).length;
    expect(n).toBeGreaterThanOrEqual(200);
    expect(n).toBeLessThanOrEqual(300);
  });

  it("respeta el porcentaje pedido", () => {
    expect(ids.filter((id) => enMuestraHumana(id, 0)).length).toBe(0);
    expect(ids.filter((id) => enMuestraHumana(id, 100)).length).toBe(ids.length);
    const n = ids.filter((id) => enMuestraHumana(id, 50)).length;
    expect(n).toBeGreaterThanOrEqual(450);
    expect(n).toBeLessThanOrEqual(550);
  });

  const limpio: RevisionAutomatica = { v: 1, veredicto: "limpio", hallazgos: [] };
  const idEnMuestra = ids.find((id) => enMuestraHumana(id))!;
  const idFuera = ids.find((id) => !enMuestraHumana(id))!;

  it("paraRevisar: falla y dudoso siempre", () => {
    expect(paraRevisar({ ...limpio, veredicto: "falla" }, idFuera)).toBe(true);
    expect(paraRevisar({ ...limpio, veredicto: "dudoso" }, idFuera)).toBe(true);
  });

  it("paraRevisar: una discrepancia con la venta siempre", () => {
    expect(paraRevisar(limpio, idFuera, "discrepancia")).toBe(true);
    expect(paraRevisar(limpio, idFuera, "acierto")).toBe(false);
  });

  it("paraRevisar: limpio solo si cae en la muestra", () => {
    expect(paraRevisar(limpio, idEnMuestra)).toBe(true);
    expect(paraRevisar(limpio, idFuera)).toBe(false);
  });

  it("paraRevisar: no_aplica no se revisa", () => {
    expect(paraRevisar({ ...limpio, veredicto: "no_aplica" }, idEnMuestra)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Gate del entrenamiento
// ---------------------------------------------------------------------------

const H = 3_600_000;
const AHORA = Date.parse("2026-12-02T12:00:00.000Z");
const iso = (horasAtras: number) => new Date(AHORA - horasAtras * H).toISOString();

function vivos(n: number, veredicto: RevisionAutomatica["veredicto"] = "limpio", desdeHorasAtras = 23.5) {
  return Array.from({ length: n }, (_, i) => ({ createdAt: iso(desdeHorasAtras - (i * desdeHorasAtras) / Math.max(n, 1)), veredicto }));
}

function humanas(n: number, malas = 0) {
  return Array.from({ length: n }, (_, i) => ({
    draftCreatedAt: iso(23 - (i * 22) / Math.max(n, 1)),
    veredicto: (i < malas ? "no" : "igual") as "no" | "igual",
    errorTipo: i < malas ? "producto_equivocado" : null,
  }));
}

function entradaFeliz(parcial: Partial<EntradaDeEntrenamiento> = {}): EntradaDeEntrenamiento {
  return {
    inicio: iso(50),
    reinicios: [],
    ahora: new Date(AHORA).toISOString(),
    vivo: vivos(200),
    reproduccion: { createdAt: iso(2), fallas: 0, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 96, descartados: 5 },
    humanas: humanas(60),
    ...parcial,
  };
}

describe("evaluarEntrenamiento", () => {
  it("el caso feliz está terminado y no falta nada", () => {
    const s = evaluarEntrenamiento(entradaFeliz());
    expect(s.estado).toBe("terminado");
    expect(s.faltan).toEqual([]);
    expect(s.metricas.busquedasVivo24h).toBe(200);
    expect(s.metricas.humanas24h).toBe(60);
    expect(s.metricas.aciertoHumano).toBe(1);
    expect(s.metricas.aciertoVenta).toBeCloseTo(0.96);
    expect(s.metricas.descartes).toBeCloseTo(0.05);
    expect(s.ventanaDesde).toBe(iso(50));
  });

  it("sin inicio: sin_iniciar", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ inicio: null }));
    expect(s.estado).toBe("sin_iniciar");
    expect(s.ventanaDesde).toBeNull();
    expect(s.faltan.length).toBeGreaterThan(0);
  });

  it("47 h 59 min no termina; 48 h sí", () => {
    const casi = evaluarEntrenamiento(entradaFeliz({ inicio: iso(47 + 59 / 60) }));
    expect(casi.estado).toBe("en_curso");
    expect(casi.faltan.some((f) => /48 h/.test(f))).toBe(true);
    expect(evaluarEntrenamiento(entradaFeliz({ inicio: iso(48) })).estado).toBe("terminado");
  });

  it("199 búsquedas en vivo no alcanza; 200 sí, y las 'no_aplica' no cuentan", () => {
    const s199 = evaluarEntrenamiento(entradaFeliz({ vivo: vivos(199) }));
    expect(s199.estado).toBe("en_curso");
    expect(s199.faltan).toContain("Faltan 1 búsquedas en vivo en las últimas 24 h (199 de 200)");
    const conRuido = evaluarEntrenamiento(entradaFeliz({ vivo: [...vivos(199), ...vivos(50, "no_aplica")] }));
    expect(conRuido.metricas.busquedasVivo24h).toBe(199);
    expect(conRuido.estado).toBe("en_curso");
  });

  it("solo cuentan las búsquedas de las últimas 24 h", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ vivo: [...vivos(199), { createdAt: iso(25), veredicto: "limpio" }] }));
    expect(s.metricas.busquedasVivo24h).toBe(199);
    expect(s.estado).toBe("en_curso");
  });

  it("59 humanas no alcanza; 60 sí", () => {
    expect(evaluarEntrenamiento(entradaFeliz({ humanas: humanas(59) })).estado).toBe("en_curso");
    expect(evaluarEntrenamiento(entradaFeliz({ humanas: humanas(60) })).estado).toBe("terminado");
  });

  it("acierto humano 94,9 % no alcanza; 95 % sí", () => {
    const mil = (malas: number) => humanas(1000, malas);
    const bajo = evaluarEntrenamiento(entradaFeliz({ humanas: mil(51) }));
    expect(bajo.metricas.aciertoHumano).toBeCloseTo(0.949);
    expect(bajo.estado).toBe("en_curso");
    const justo = evaluarEntrenamiento(entradaFeliz({ humanas: mil(50) }));
    expect(justo.metricas.aciertoHumano).toBeCloseTo(0.95);
    expect(justo.estado).toBe("terminado");
  });

  it("un veredicto 'no' de otro tipo (formato) no cuenta como error de búsqueda", () => {
    const hs = humanas(60).map((h, i) => (i < 10 ? { ...h, veredicto: "no" as const, errorTipo: "tono" } : h));
    const s = evaluarEntrenamiento(entradaFeliz({ humanas: hs }));
    expect(s.metricas.aciertoHumano).toBe(1);
    expect(s.estado).toBe("terminado");
  });

  it("acierto contra ventas 94 % no alcanza", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reproduccion: { createdAt: iso(2), fallas: 0, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 94, descartados: 5 } }));
    expect(s.estado).toBe("en_curso");
    expect(s.faltan.some((f) => /ventas/.test(f))).toBe(true);
  });

  it("descartes 10 % pasa; 10,1 % no", () => {
    const base = { createdAt: iso(2), fallas: 0, casosVenta: 1000, ventaCotizados: 100, ventaAciertos: 100 };
    expect(evaluarEntrenamiento(entradaFeliz({ reproduccion: { ...base, descartados: 100 } })).estado).toBe("terminado");
    const s = evaluarEntrenamiento(entradaFeliz({ reproduccion: { ...base, descartados: 101 } }));
    expect(s.estado).toBe("en_curso");
    expect(s.faltan.some((f) => /descart/i.test(f))).toBe(true);
  });

  it("una reproducción con fallas no vale", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reproduccion: { createdAt: iso(2), fallas: 1, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 100, descartados: 0 } }));
    expect(s.estado).toBe("en_curso");
  });

  it("sin reproducción no termina", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reproduccion: null }));
    expect(s.estado).toBe("en_curso");
    expect(s.metricas.aciertoVenta).toBeNull();
    expect(s.metricas.descartes).toBeNull();
  });

  it("una falla en vivo a las 30 h corre ventanaDesde, y a las 48 h no termina", () => {
    const falla = iso(18); // 30 h después del inicio, hace 18 h
    const s = evaluarEntrenamiento(entradaFeliz({ vivo: [...vivos(200), { createdAt: falla, veredicto: "falla" }] }));
    expect(s.ventanaDesde).toBe(falla);
    expect(s.metricas.horasVentana).toBeCloseTo(18);
    expect(s.metricas.fallasVivo24h).toBe(1);
    expect(s.metricas.ultimaFalla).toBe(falla);
    expect(s.estado).toBe("en_curso");
  });

  it("una falla en vivo de hace más de 24 h con horas de ventana suficientes ya no bloquea", () => {
    const vieja = iso(26);
    const s = evaluarEntrenamiento(entradaFeliz({ inicio: iso(80), reproduccion: { createdAt: iso(2), fallas: 0, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 100, descartados: 0 }, vivo: [...vivos(200), { createdAt: vieja, veredicto: "falla" }] }));
    expect(s.ventanaDesde).toBe(vieja);
    expect(s.estado).toBe("terminado");
  });

  it("una humana 'no' con dato_inventado reinicia la ventana", () => {
    const hs = [...humanas(60), { draftCreatedAt: iso(5), veredicto: "no" as const, errorTipo: "dato_inventado" }];
    const s = evaluarEntrenamiento(entradaFeliz({ humanas: hs }));
    expect(s.ventanaDesde).toBe(iso(5));
    expect(s.estado).toBe("en_curso");
  });

  it("una humana 'no' con producto_equivocado NO reinicia la ventana (solo baja el acierto)", () => {
    const hs = [...humanas(100), { draftCreatedAt: iso(5), veredicto: "no" as const, errorTipo: "producto_equivocado" }];
    const s = evaluarEntrenamiento(entradaFeliz({ humanas: hs }));
    expect(s.ventanaDesde).toBe(iso(50));
    expect(s.estado).toBe("terminado");
  });

  it("un reinicio manual reinicia", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reinicios: [iso(10)] }));
    expect(s.ventanaDesde).toBe(iso(10));
    expect(s.metricas.horasVentana).toBeCloseTo(10);
    expect(s.estado).toBe("en_curso");
  });

  it("una reproducción anterior a ventanaDesde no cuenta", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reinicios: [iso(1)] , reproduccion: { createdAt: iso(2), fallas: 0, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 100, descartados: 0 } }));
    expect(s.metricas.aciertoVenta).toBeNull();
    expect(s.estado).toBe("en_curso");
  });

  it("una reproducción de hace más de 24 h no cuenta", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ reproduccion: { createdAt: iso(30), fallas: 0, casosVenta: 100, ventaCotizados: 100, ventaAciertos: 100, descartados: 0 } }));
    expect(s.metricas.aciertoVenta).toBeNull();
    expect(s.estado).toBe("en_curso");
  });

  it("las divisiones por cero dan null, nunca NaN", () => {
    const s = evaluarEntrenamiento(entradaFeliz({ humanas: [], reproduccion: { createdAt: iso(2), fallas: 0, casosVenta: 0, ventaCotizados: 0, ventaAciertos: 0, descartados: 0 } }));
    expect(s.metricas.aciertoHumano).toBeNull();
    expect(s.metricas.aciertoVenta).toBeNull();
    expect(s.metricas.descartes).toBeNull();
    expect(s.estado).toBe("en_curso");
    expect(JSON.stringify(s)).not.toContain("NaN");
  });

  it("el gate respeta las constantes del plan", () => {
    expect(ENTRENAMIENTO).toEqual({ horasTotales: 48, horasVentana: 24, minBusquedasVivo: 200, minHumanas: 60, minAciertoHumano: 0.95, minAciertoVenta: 0.95, maxDescartes: 0.1 });
  });
});
