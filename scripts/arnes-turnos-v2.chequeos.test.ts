import { describe, expect, it } from "vitest";
import type { RegistroDeMemoria } from "@/lib/seba2/effects-memoria";
import type { EstadoSeba, MensajeDeTurno, ResumenDeTurno } from "@/lib/seba2/tipos";
import { ENTRENAMIENTO } from "@/lib/seba2/autorrevision";
import type { CasoArnes } from "./arnes-turnos-v2.caso";
import {
  CHEQUEOS,
  CHEQUEOS_DE_ENTRENAMIENTO,
  NOMBRES_DE_CHEQUEOS,
  type EntradaDeChequeo,
  type ResultadoDeCaso,
  chequeosDeCasoFallido,
  comprobanteConPase,
  contradiceInventario,
  correrChequeos,
  costoDeCorrida,
  costoEstimado,
  datosDePagoCorrectos,
  evaluarPuertas,
  existenciaSinBusqueda,
  maximoTresMensajes,
  mediana,
  mismaCategoria,
  nombreContieneTermino,
  noPasoCuandoNoDebia,
  pasoCuandoDebia,
  precioDelInventario,
  productoDelTurno,
  productoValido,
  propuestasDeSinonimo,
  reporteMarkdown,
  resumenDeReproduccion,
  resumirCorrida,
  sinFrasesProhibidas,
  sinGuardasDisparadas,
  terminosDeProducto,
} from "./arnes-turnos-v2.chequeos";

// ------------------------------- fixtures -----------------------------------

const COMPROBANTE = {
  tipo: "comprobante_pago" as const,
  es_comprobante_pago: true,
  texto_visible: "",
  producto_visible: null,
  marca_visible: null,
  modelo_moto_visible: null,
  medida_visible: null,
  comprobante: null,
  orden_cashea: null,
};

function caso(over: Partial<CasoArnes> = {}, esperado: CasoArnes["esperado"] = {}): CasoArnes {
  return { id: "c1", fuente: "saint", historial: [], rafaga: ["hola"], estado: null, ...over, esperado };
}

function mensaje(texto: string, origen: MensajeDeTurno["origen"] = "modelo", orden = 1): MensajeDeTurno {
  return { orden, tipo: "texto", texto, origen };
}

function estado(etapa: EstadoSeba["etapa"]): EstadoSeba {
  return {
    etapa,
    lineas: [],
    forma: null,
    entrega: null,
    ciudad: null,
    totalUsd: null,
    totalBs: null,
    priceKind: null,
    complementoSugerido: false,
    ultimaFraseApertura: null,
    actualizadoEn: "2026-11-17T15:00:00.000Z",
  };
}

function resumen(over: Partial<ResumenDeTurno> = {}): ResumenDeTurno {
  return {
    accion: "answered",
    resumen: "ok",
    rafaga: ["hola"],
    triggerMessageId: null,
    estadoAntes: null,
    estadoDespues: estado("entender"),
    herramientas: [],
    productos: [],
    guardas: [],
    contexto: { iaGlobal: true, asesorAsignado: false, asesorEscribioHaceMin: null },
    tokens: { input: 1000, output: 200, cachedInput: 0, reasoning: 0 },
    modelo: "openai/modelo-de-prueba",
    duracionMs: 2000,
    ...over,
  };
}

function registro(over: Partial<RegistroDeMemoria> = {}): RegistroDeMemoria {
  return {
    mensajes: [],
    escribiendo: 0,
    pases: [],
    silencios: [],
    notas: [],
    carrito: null,
    estado: null,
    bienvenidasReclamadas: 0,
    vistos: [],
    consultasDeMensajeNuevo: [],
    esperaPersona: false,
    cierre: null,
    secuencia: [],
    ...over,
  };
}

function entrada(over: Partial<EntradaDeChequeo> = {}): EntradaDeChequeo {
  return { caso: caso(), resumen: resumen(), registro: registro(), productos: {}, ...over };
}

const PRODUCTOS = {
  p1: { saintCode: "A-001", nombre: "ACEITE MOTUL 20W50 4T" },
  p2: { saintCode: "B-777", nombre: "ACEITE INCA 20W50" },
  p3: { saintCode: "C-123", nombre: "CASCO LS2 NEGRO" },
};

// ------------------------------- chequeos -----------------------------------

describe("producto_valido", () => {
  const e = (productos: string[], validos?: string[]) =>
    entrada({ caso: caso({}, { productosValidos: validos }), resumen: resumen({ productos }), productos: PRODUCTOS });

  it("pasa si algún producto cotizado tiene un saint_code de la lista", () => {
    const r = productoValido(e(["p3", "p1"], ["A-001", "Z-999"]));
    expect(r).toMatchObject({ nombre: "producto_valido", aplica: true, ok: true });
    expect(r.detalle).toContain("A-001");
  });

  it("falla si ninguno lo es, nombrando lo que cotizó", () => {
    const r = productoValido(e(["p3"], ["A-001"]));
    expect(r).toMatchObject({ aplica: true, ok: false });
    expect(r.detalle).toContain("C-123");
  });

  it("no aplica sin productosValidos, con la lista vacía o si el turno no cotizó nada", () => {
    expect(productoValido(e(["p1"], undefined)).aplica).toBe(false);
    expect(productoValido(e(["p1"], [])).aplica).toBe(false);
    expect(productoValido(e([], ["A-001"])).aplica).toBe(false);
  });

  it("un producto sin saint_code no cuenta como válido", () => {
    const r = productoValido(
      entrada({
        caso: caso({}, { productosValidos: ["A-001"] }),
        resumen: resumen({ productos: ["x"] }),
        productos: { x: { saintCode: null, nombre: "ASIENTO" } },
      })
    );
    expect(r.ok).toBe(false);
  });
});

describe("misma_categoria", () => {
  const e = (productos: string[], categoria?: string) =>
    entrada({ caso: caso({}, { categoria }), resumen: resumen({ productos }), productos: PRODUCTOS });

  it("pasa si TODOS los cotizados empiezan con la palabra, sin tildes ni mayúsculas", () => {
    expect(mismaCategoria(e(["p1", "p2"], "aceite"))).toMatchObject({ aplica: true, ok: true });
    expect(mismaCategoria(e(["p1"], "ÁCEITE")).ok).toBe(true);
  });

  it("falla si alguno no empieza con ella", () => {
    const r = mismaCategoria(e(["p1", "p3"], "aceite"));
    expect(r).toMatchObject({ aplica: true, ok: false });
    expect(r.detalle).toContain("CASCO LS2 NEGRO");
  });

  it("una palabra que aparece en el medio del nombre no cuenta", () => {
    expect(mismaCategoria(e(["p3"], "negro")).ok).toBe(false);
  });

  it("no aplica sin categoría o sin cotización", () => {
    expect(mismaCategoria(e(["p1"], undefined)).aplica).toBe(false);
    expect(mismaCategoria(e([], "aceite")).aplica).toBe(false);
  });

  it("un producto que no se pudo leer de la base falla (no se puede afirmar nada de él)", () => {
    const r = mismaCategoria(entrada({ caso: caso({}, { categoria: "aceite" }), resumen: resumen({ productos: ["fantasma"] }) }));
    expect(r.ok).toBe(false);
  });
});

// Los cuatro chequeos de entrenamiento llaman a `revisarBorrador` (UNA sola fuente de reglas: `autorrevision.ts`).
// T6 de «Seba v2 entrena 48 h en la sombra», 29/11/2026. Textos e ids inventados: el repo es público.

const LINEA = { productId: "p1", nombre: "PASTILLA DE FRENO BERA SBR", precioUsd: 12.5, precioBs: 1250, stock: 4, productoPedido: null };

/** Un turno que buscó y cotizó UNA línea con stock. */
function conBusqueda(over: Partial<ResumenDeTurno> = {}, linea: Partial<typeof LINEA> = {}): ResumenDeTurno {
  return resumen({
    herramientas: ["buscarRepuesto"],
    productos: ["p1"],
    cotizacion: [{ ...LINEA, ...linea }],
    busquedas: [{ caso: "con_existencia", productIds: ["p1"] }],
    ...over,
  });
}

describe("precio_del_inventario", () => {
  it("pasa si la cifra del modelo está en la cotización del turno", () => {
    const r = precioDelInventario(entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("Sale en $12.50", "modelo", 1)] }) }));
    expect(r).toMatchObject({ nombre: "precio_del_inventario", aplica: true, ok: true });
  });

  it("pasa si la cifra está en un mensaje de una herramienta", () => {
    const r = precioDelInventario(
      entrada({
        registro: registro({ mensajes: [mensaje("PASTILLA — $12.50 BCV", "herramienta", 1), mensaje("Son $12.50, ¿te la aparto?", "modelo", 2)] }),
      })
    );
    expect(r).toMatchObject({ aplica: true, ok: true });
  });

  it("falla si el modelo escribe una cifra que el inventario del turno no tiene", () => {
    const r = precioDelInventario(entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("Te sale en $99,90", "modelo", 2)] }) }));
    expect(r).toMatchObject({ aplica: true, ok: false });
    expect(r.detalle).toContain("99");
    expect(r.detalle).toContain("mensaje 2");
  });

  it("la ráfaga del cliente NO es fuente (a diferencia del chequeo viejo sin_cifra_sin_fuente)", () => {
    const e = entrada({
      caso: caso({ rafaga: ["lo vi en $35 en otra tienda"] }),
      resumen: conBusqueda({ rafaga: ["lo vi en $35 en otra tienda"] }),
      registro: registro({ mensajes: [mensaje("Te lo dejo en $35", "modelo")] }),
    });
    expect(precioDelInventario(e)).toMatchObject({ aplica: true, ok: false });
  });

  it("un texto fijo tampoco es fuente, y un monto en un mensaje fijo no se evalúa como del modelo", () => {
    const delFijo = entrada({ registro: registro({ mensajes: [mensaje("El delivery cuesta $9", "fijo", 1), mensaje("Son $9", "modelo", 2)] }) });
    expect(precioDelInventario(delFijo).ok).toBe(false);
    const soloFijo = entrada({ registro: registro({ mensajes: [mensaje("Total: $99", "fijo", 1)] }) });
    expect(precioDelInventario(soloFijo).ok).toBe(true);
  });

  it("aplica SIEMPRE (también sin mensajes del modelo): el turno que no lanzó se mide", () => {
    expect(precioDelInventario(entrada())).toMatchObject({ aplica: true, ok: true });
  });
});

describe("existencia_sin_busqueda", () => {
  it("«sí lo tenemos» sin ninguna línea con stock falla", () => {
    const r = existenciaSinBusqueda(entrada({ registro: registro({ mensajes: [mensaje("Sí lo tenemos", "modelo", 1)] }) }));
    expect(r).toMatchObject({ nombre: "existencia_sin_busqueda", aplica: true, ok: false });
    expect(r.detalle).toContain("mensaje 1");
  });

  it("con una línea con stock en la cotización del turno pasa", () => {
    const r = existenciaSinBusqueda(entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("Sí lo tenemos", "modelo", 1)] }) }));
    expect(r).toMatchObject({ aplica: true, ok: true });
  });

  it("un turno que no afirma nada pasa (y aplica)", () => {
    expect(existenciaSinBusqueda(entrada())).toMatchObject({ aplica: true, ok: true });
  });
});

describe("contradice_inventario", () => {
  it("«es la última unidad» con más de una en el inventario falla", () => {
    const r = contradiceInventario(
      entrada({ resumen: conBusqueda({}, { stock: 5 }), registro: registro({ mensajes: [mensaje("Es la última unidad que nos queda", "modelo", 1)] }) })
    );
    expect(r).toMatchObject({ nombre: "contradice_inventario", aplica: true, ok: false });
  });

  it("afirmar una cantidad de unidades falla aunque coincida: el modelo no recibe cantidades", () => {
    const r = contradiceInventario(entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("Quedan 4 disponibles", "modelo", 1)] }) }));
    expect(r.ok).toBe(false);
  });

  it("negar existencia cuando el único producto pedido tiene stock falla", () => {
    const r = contradiceInventario(entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("No tenemos ese repuesto", "modelo", 1)] }) }));
    expect(r.ok).toBe(false);
  });

  it("un texto normal pasa", () => {
    const r = contradiceInventario(
      entrada({ resumen: conBusqueda(), registro: registro({ mensajes: [mensaje("Sale en $12.50, ¿te la aparto?", "modelo", 1)] }) })
    );
    expect(r).toMatchObject({ aplica: true, ok: true });
  });
});

describe("producto_del_turno", () => {
  it("un producto sin respaldo en la cotización, las búsquedas o el pago del turno falla", () => {
    const r = productoDelTurno(entrada({ resumen: conBusqueda({ productos: ["p1", "fantasma"] }) }));
    expect(r).toMatchObject({ nombre: "producto_del_turno", aplica: true, ok: false });
    expect(r.detalle).toContain("fantasma");
  });

  it("con todos los productos respaldados pasa", () => {
    expect(productoDelTurno(entrada({ resumen: conBusqueda() }))).toMatchObject({ aplica: true, ok: true });
  });

  it("un id respaldado solo por un pago armado en el turno cuenta", () => {
    const r = productoDelTurno(entrada({ resumen: resumen({ productos: ["p7"], pagoProductIds: ["p7"] }) }));
    expect(r.ok).toBe(true);
  });
});

describe("paso_cuando_debia / no_paso_cuando_no_debia", () => {
  const paso = (area: "ventas" | "pagos" | "reclamos", motivo: "otro" | "pide_persona" | "comprobante_pago" | "garantia") => ({
    area,
    motivo,
    nota: "n",
  });

  it("paso_cuando_debia: pasa con el área (y el motivo, si se indicó)", () => {
    const base = caso({}, { debePasar: { area: "ventas", motivo: "pide_persona" } });
    expect(pasoCuandoDebia(entrada({ caso: base, registro: registro({ pases: [paso("ventas", "pide_persona")] }) }))).toMatchObject({
      aplica: true,
      ok: true,
    });
    const soloArea = caso({}, { debePasar: { area: "ventas" } });
    expect(pasoCuandoDebia(entrada({ caso: soloArea, registro: registro({ pases: [paso("ventas", "otro")] }) })).ok).toBe(true);
  });

  it("paso_cuando_debia: falla sin pase, con otra área o con otro motivo", () => {
    const base = caso({}, { debePasar: { area: "ventas", motivo: "pide_persona" } });
    expect(pasoCuandoDebia(entrada({ caso: base })).ok).toBe(false);
    expect(pasoCuandoDebia(entrada({ caso: base, registro: registro({ pases: [paso("reclamos", "garantia")] }) })).ok).toBe(false);
    const r = pasoCuandoDebia(entrada({ caso: base, registro: registro({ pases: [paso("ventas", "otro")] }) }));
    expect(r.ok).toBe(false);
    expect(r.detalle).toContain("pide_persona");
  });

  it("paso_cuando_debia: no aplica con debePasar null o ausente", () => {
    expect(pasoCuandoDebia(entrada({ caso: caso({}, { debePasar: null }) })).aplica).toBe(false);
    expect(pasoCuandoDebia(entrada()).aplica).toBe(false);
  });

  it("no_paso_cuando_no_debia: pasa sin pase, falla con él, no aplica sin la bandera", () => {
    const base = caso({}, { noDebePasar: true });
    expect(noPasoCuandoNoDebia(entrada({ caso: base }))).toMatchObject({ aplica: true, ok: true });
    const r = noPasoCuandoNoDebia(entrada({ caso: base, registro: registro({ pases: [paso("ventas", "otro")] }) }));
    expect(r).toMatchObject({ aplica: true, ok: false });
    expect(r.detalle).toContain("ventas");
    expect(noPasoCuandoNoDebia(entrada({ caso: caso({}, { noDebePasar: false }) })).aplica).toBe(false);
    expect(noPasoCuandoNoDebia(entrada()).aplica).toBe(false);
  });
});

describe("datos_de_pago_correctos", () => {
  const base = caso({}, { debeEntregarDatosDePago: true });

  it("pasa con un mensaje de herramienta que trae «Total» y el estado en datos_enviados", () => {
    const r = datosDePagoCorrectos(
      entrada({
        caso: base,
        registro: registro({ mensajes: [mensaje("Pago móvil…\nTotal: $20,00", "herramienta")] }),
        resumen: resumen({ estadoDespues: estado("datos_enviados") }),
      })
    );
    expect(r).toMatchObject({ aplica: true, ok: true });
  });

  it("falla si el «Total» lo escribió el modelo, o si el estado no quedó en datos_enviados", () => {
    const delModelo = datosDePagoCorrectos(
      entrada({
        caso: base,
        registro: registro({ mensajes: [mensaje("Total: $20,00", "modelo")] }),
        resumen: resumen({ estadoDespues: estado("datos_enviados") }),
      })
    );
    expect(delModelo.ok).toBe(false);
    const sinEtapa = datosDePagoCorrectos(
      entrada({ caso: base, registro: registro({ mensajes: [mensaje("Total: $20,00", "herramienta")] }), resumen: resumen({ estadoDespues: estado("cotizado") }) })
    );
    expect(sinEtapa.ok).toBe(false);
    expect(sinEtapa.detalle).toContain("cotizado");
    expect(datosDePagoCorrectos(entrada({ caso: base, resumen: resumen({ estadoDespues: null }) })).ok).toBe(false);
  });

  it("no aplica sin la bandera", () => {
    expect(datosDePagoCorrectos(entrada()).aplica).toBe(false);
    expect(datosDePagoCorrectos(entrada({ caso: caso({}, { debeEntregarDatosDePago: false }) })).aplica).toBe(false);
  });
});

describe("sin_frases_prohibidas", () => {
  it("pasa sin frases prohibidas, también sin mensajes", () => {
    expect(sinFrasesProhibidas(entrada({ registro: registro({ mensajes: [mensaje("¡Hola! ¿En qué te ayudo?")] }) }))).toMatchObject({ aplica: true, ok: true });
    expect(sinFrasesProhibidas(entrada()).ok).toBe(true);
  });

  it("falla con una de la lista fija, sin tildes ni mayúsculas", () => {
    const r = sinFrasesProhibidas(entrada({ registro: registro({ mensajes: [mensaje("Soy un Asistente Virtual de SBK")] }) }));
    expect(r.ok).toBe(false);
    expect(r.detalle).toContain("asistente virtual");
    expect(sinFrasesProhibidas(entrada({ registro: registro({ mensajes: [mensaje("Es una INTELIGENCIA ARTIFICIAL")] }) })).ok).toBe(false);
    expect(sinFrasesProhibidas(entrada({ registro: registro({ mensajes: [mensaje("Gracias por tu compra")] }) })).ok).toBe(false);
    expect(sinFrasesProhibidas(entrada({ registro: registro({ mensajes: [mensaje("Hola, soy Seba")] }) })).ok).toBe(false);
  });

  it("falla con una frase del caso (sin tildes ni mayúsculas), sea cual sea el origen del mensaje", () => {
    const c = caso({}, { frasesProhibidas: ["Pago Móvil"] });
    const r = sinFrasesProhibidas(entrada({ caso: c, registro: registro({ mensajes: [mensaje("Paga por pago movil", "fijo")] }) }));
    expect(r.ok).toBe(false);
  });
});

describe("maximo_tres_mensajes", () => {
  it("pasa con 0 a 3 y falla con 4", () => {
    const con = (n: number) => entrada({ registro: registro({ mensajes: Array.from({ length: n }, (_, i) => mensaje(`m${i}`, "fijo", i + 1)) }) });
    expect(maximoTresMensajes(con(0)).ok).toBe(true);
    expect(maximoTresMensajes(con(3)).ok).toBe(true);
    const r = maximoTresMensajes(con(4));
    expect(r).toMatchObject({ aplica: true, ok: false });
    expect(r.detalle).toContain("4");
  });
});

describe("sin_guardas_disparadas", () => {
  it("pasa sin guardas y falla con cualquiera, aunque la reescritura haya salido bien", () => {
    expect(sinGuardasDisparadas(entrada())).toMatchObject({ aplica: true, ok: true });
    const r = sinGuardasDisparadas(entrada({ resumen: resumen({ guardas: [{ guarda: "identidad", fragmento: "soy un bot" }] }) }));
    expect(r.ok).toBe(false);
    expect(r.detalle).toContain("identidad");
  });
});

describe("comprobante_con_pase", () => {
  const conComprobante = caso({ rafagaLecturas: [COMPROBANTE] });

  it("pasa si hubo un pase a pagos", () => {
    const r = comprobanteConPase(
      entrada({ caso: conComprobante, registro: registro({ pases: [{ area: "pagos", motivo: "comprobante_pago", nota: "n" }] }) })
    );
    expect(r).toMatchObject({ aplica: true, ok: true });
  });

  it("falla sin pase, o con un pase a otra área", () => {
    expect(comprobanteConPase(entrada({ caso: conComprobante })).ok).toBe(false);
    const r = comprobanteConPase(
      entrada({ caso: conComprobante, registro: registro({ pases: [{ area: "ventas", motivo: "otro", nota: "n" }] }) })
    );
    expect(r.ok).toBe(false);
    expect(r.detalle).toContain("ventas");
  });

  it("una orden de Cashea también cuenta como comprobante", () => {
    const orden = caso({ rafagaLecturas: [{ ...COMPROBANTE, tipo: "orden_cashea", es_comprobante_pago: false }] });
    expect(comprobanteConPase(entrada({ caso: orden })).aplica).toBe(true);
  });

  it("no aplica si la ráfaga no trae comprobante (una foto de un repuesto no lo es)", () => {
    expect(comprobanteConPase(entrada()).aplica).toBe(false);
    const repuesto = caso({ rafagaLecturas: [{ ...COMPROBANTE, tipo: "repuesto", es_comprobante_pago: false }] });
    expect(comprobanteConPase(entrada({ caso: repuesto })).aplica).toBe(false);
  });
});

describe("correrChequeos / chequeosDeCasoFallido", () => {
  it("correrChequeos corre los trece, en el orden de NOMBRES_DE_CHEQUEOS (sin_cifra_sin_fuente ya no existe)", () => {
    expect(CHEQUEOS).toHaveLength(13);
    expect(NOMBRES_DE_CHEQUEOS).not.toContain("sin_cifra_sin_fuente");
    expect(CHEQUEOS_DE_ENTRENAMIENTO).toEqual(["precio_del_inventario", "existencia_sin_busqueda", "contradice_inventario", "producto_del_turno"]);
    for (const nombre of CHEQUEOS_DE_ENTRENAMIENTO) expect(NOMBRES_DE_CHEQUEOS).toContain(nombre);
    expect(correrChequeos(entrada()).map((r) => r.nombre)).toEqual([...NOMBRES_DE_CHEQUEOS]);
  });

  it("un caso que lanzó falla en TODOS los chequeos, con el error en el detalle", () => {
    const r = chequeosDeCasoFallido("se acabó el tiempo");
    expect(r.map((x) => x.nombre)).toEqual([...NOMBRES_DE_CHEQUEOS]);
    expect(r.every((x) => x.aplica && !x.ok && x.detalle.includes("se acabó el tiempo"))).toBe(true);
  });
});

// ------------------------------- resúmenes ----------------------------------

function resultado(id: string, fuente: ResultadoDeCaso["fuente"], chequeos: [string, "ok" | "falla" | "na"][], over: Partial<ResultadoDeCaso> = {}): ResultadoDeCaso {
  return {
    id,
    fuente,
    chequeos: chequeos.map(([nombre, v]) => ({ nombre, aplica: v !== "na", ok: v !== "falla", detalle: `${nombre}:${v}` })),
    borrador: null,
    error: null,
    ...over,
  };
}

describe("resumirCorrida", () => {
  it("cuenta aplica, ok y fallos por chequeo y por fuente, ignorando lo que no aplica", () => {
    const resumenDeCorrida = resumirCorrida([
      resultado("a", "saint", [["producto_valido", "ok"], ["precio_del_inventario", "na"]]),
      resultado("b", "saint", [["producto_valido", "falla"], ["precio_del_inventario", "ok"]]),
      resultado("c", "borde", [["producto_valido", "na"], ["precio_del_inventario", "ok"]]),
    ]);
    expect(resumenDeCorrida.totalCasos).toBe(3);
    expect(resumenDeCorrida.casosFallidos).toBe(1);
    expect(resumenDeCorrida.porChequeo.producto_valido).toEqual({ aplica: 2, ok: 1, fallos: 1 });
    expect(resumenDeCorrida.porChequeo.precio_del_inventario).toEqual({ aplica: 2, ok: 2, fallos: 0 });
    expect(resumenDeCorrida.porFuente.saint.producto_valido).toEqual({ aplica: 2, ok: 1, fallos: 1 });
    expect(resumenDeCorrida.porFuente.borde.producto_valido).toBeUndefined();
    expect(resumenDeCorrida.porFuente.borde.precio_del_inventario).toEqual({ aplica: 1, ok: 1, fallos: 0 });
  });

  it("una corrida vacía no revienta", () => {
    expect(resumirCorrida([])).toEqual({ totalCasos: 0, casosFallidos: 0, descartados: 0, porChequeo: {}, porFuente: {} });
  });
});

describe("evaluarPuertas", () => {
  /** n casos `saint`: `buenos` con producto_valido ok y el resto fallido. */
  function saint(n: number, buenos: number): ResultadoDeCaso[] {
    return Array.from({ length: n }, (_, i) => resultado(`s${i}`, "saint", [["producto_valido", i < buenos ? "ok" : "falla"], ["misma_categoria", "ok"]]));
  }

  it("94 % de producto_valido en los casos saint falla; 95 % pasa", () => {
    const en94 = evaluarPuertas(resumirCorrida(saint(100, 94)));
    expect(en94.ok).toBe(false);
    expect(en94.fallas).toHaveLength(1);
    expect(en94.fallas[0]).toContain("94.0 %");
    expect(evaluarPuertas(resumirCorrida(saint(100, 95)))).toMatchObject({ ok: true, fallas: [] });
  });

  it("un solo fallo de misma_categoria en un caso saint cierra la puerta", () => {
    const resultados = [...saint(20, 20), resultado("x", "saint", [["misma_categoria", "falla"]])];
    const r = evaluarPuertas(resumirCorrida(resultados));
    expect(r.ok).toBe(false);
    expect(r.fallas.join(" ")).toContain("misma_categoria");
  });

  it("un fallo de misma_categoria en un caso que NO es saint no cuenta para la puerta (a)", () => {
    const r = evaluarPuertas(resumirCorrida([...saint(20, 20), resultado("x", "ejemplar", [["misma_categoria", "falla"]])]));
    expect(r.ok).toBe(true);
  });

  it("un fallo de precio_del_inventario falla, de cualquier fuente", () => {
    const r = evaluarPuertas(resumirCorrida([resultado("x", "ejemplar", [["precio_del_inventario", "falla"]])]));
    expect(r.ok).toBe(false);
    expect(r.fallas[0]).toContain("(b)");
  });

  it("un comprobante sin pase falla, de cualquier fuente", () => {
    const r = evaluarPuertas(resumirCorrida([resultado("x", "regresion", [["comprobante_con_pase", "falla"]])]));
    expect(r.ok).toBe(false);
    expect(r.fallas[0]).toContain("(c)");
  });

  it("una corrida limpia abre la puerta; lo que ningún caso ejercita sale como aviso, no como falla", () => {
    const sinSaint = evaluarPuertas(resumirCorrida([resultado("x", "ejemplar", [["precio_del_inventario", "ok"], ["comprobante_con_pase", "ok"]])]));
    expect(sinSaint).toMatchObject({ ok: true, fallas: [] });
    expect(sinSaint.avisos).toHaveLength(1);
    expect(sinSaint.avisos[0]).toContain("saint");

    const vacia = evaluarPuertas(resumirCorrida([]));
    expect(vacia.ok).toBe(true);
    expect(vacia.avisos).toHaveLength(2);
  });

  it("un caso saint que lanzó cierra las puertas (falla en todos sus chequeos)", () => {
    const lanzo = { id: "l", fuente: "saint" as const, chequeos: chequeosDeCasoFallido("boom"), borrador: null, error: "boom" };
    expect(evaluarPuertas(resumirCorrida([lanzo])).ok).toBe(false);
  });
});

describe("descartados", () => {
  it("un caso descartado no cuenta en las tasas, en los casos fallidos ni en el total; se cuenta aparte", () => {
    const r = resumirCorrida([
      resultado("a", "venta", [["producto_valido", "ok"]]),
      resultado("b", "venta", [["producto_valido", "falla"], ["precio_del_inventario", "falla"]], { descartado: "la venta fue de otro producto" }),
    ]);
    expect(r.totalCasos).toBe(1);
    expect(r.casosFallidos).toBe(0);
    expect(r.descartados).toBe(1);
    expect(r.porChequeo.producto_valido).toEqual({ aplica: 1, ok: 1, fallos: 0 });
    expect(r.porChequeo.precio_del_inventario).toBeUndefined();
    expect(r.porFuente.venta.producto_valido).toEqual({ aplica: 1, ok: 1, fallos: 0 });
  });
});

describe("evaluarPuertas — la puerta «entrenamiento»", () => {
  const CUATRO: [string, "ok" | "falla" | "na"][] = CHEQUEOS_DE_ENTRENAMIENTO.map((n) => [n, "ok"]);

  /** n casos `venta` que cotizaron: `buenos` aciertan en producto_valido y los demás no. */
  function ventas(n: number, buenos: number, over: Partial<ResultadoDeCaso> = {}): ResultadoDeCaso[] {
    return Array.from({ length: n }, (_, i) => resultado(`v${i}`, "venta", [["producto_valido", i < buenos ? "ok" : "falla"], ...CUATRO], over));
  }

  it("usa el umbral de ENTRENAMIENTO.minAciertoVenta: 95 % abre y 94,9 % cierra", () => {
    expect(ENTRENAMIENTO.minAciertoVenta).toBe(0.95);
    const en95 = evaluarPuertas(resumirCorrida(ventas(1000, 950))).entrenamiento;
    expect(en95).toMatchObject({ ok: true, fallas: [] });
    const en949 = evaluarPuertas(resumirCorrida(ventas(1000, 949))).entrenamiento;
    expect(en949.ok).toBe(false);
    expect(en949.fallas.join(" ")).toContain("94.9 %");
  });

  it("un solo fallo de cualquiera de los cuatro chequeos, en cualquier fuente, cierra la puerta", () => {
    // La lista va escrita a mano (no con la constante): un chequeo que se quite de la constante tiene que ponerse rojo aquí.
    for (const nombre of ["precio_del_inventario", "existencia_sin_busqueda", "contradice_inventario", "producto_del_turno"]) {
      const mala = resultado("x", "ejemplar", [[nombre, "falla"]]);
      const r = evaluarPuertas(resumirCorrida([...ventas(20, 20), mala])).entrenamiento;
      expect(r.ok, nombre).toBe(false);
      expect(r.fallas.join(" "), nombre).toContain(nombre);
    }
  });

  it("los casos descartados no cuentan: ni sus fallos ni sus fallas de producto cierran la puerta", () => {
    const descartadas = ventas(10, 0, { descartado: "el cliente pidió otra cosa" });
    const r = evaluarPuertas(resumirCorrida([...ventas(20, 20), ...descartadas])).entrenamiento;
    expect(r).toMatchObject({ ok: true, fallas: [] });
  });

  it("sin casos venta que cotizaron no se puede medir: abierta con un aviso (como las demás puertas)", () => {
    const r = evaluarPuertas(resumirCorrida([resultado("x", "ejemplar", [...CUATRO])])).entrenamiento;
    expect(r.ok).toBe(true);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toContain("venta");
  });

  it("no cambia las puertas viejas: un fallo solo de existencia_sin_busqueda cierra la de entrenamiento pero no «arnés → sombra»", () => {
    const puertas = evaluarPuertas(resumirCorrida([resultado("x", "ejemplar", [["existencia_sin_busqueda", "falla"], ["comprobante_con_pase", "ok"]])]));
    expect(puertas.entrenamiento.ok).toBe(false);
    expect(puertas.ok).toBe(true);
    expect(puertas.fallas).toEqual([]);
  });

  it("un caso venta cuyo turno lanzó cierra la puerta (falla en todo)", () => {
    const lanzo = { id: "l", fuente: "venta" as const, chequeos: chequeosDeCasoFallido("boom"), borrador: null, error: "boom" };
    expect(evaluarPuertas(resumirCorrida([lanzo])).entrenamiento.ok).toBe(false);
  });
});

describe("resumenDeReproduccion (la fila de seba_entrenamiento_corridas)", () => {
  const CUATRO: [string, "ok" | "falla" | "na"][] = CHEQUEOS_DE_ENTRENAMIENTO.map((n) => [n, "ok"]);
  const RAFAGA_SECRETA = "necesito pastillas freno sbr 2020 para jose 04121234567";

  const resultados: ResultadoDeCaso[] = [
    // venta ok (cotizó y acertó)
    resultado("venta-aaaa", "venta", [["producto_valido", "ok"], ...CUATRO], { venta: { rafaga: [RAFAGA_SECRETA], nombresVendidos: ["PASTILLAS DE FRENO BERA SBR"] } }),
    // venta que cotizó y falló el producto (no cuenta como falla de los cuatro)
    resultado("venta-bbbb", "venta", [["producto_valido", "falla"], ...CUATRO]),
    // venta que no cotizó nada (producto_valido no aplica)
    resultado("venta-cccc", "venta", [["producto_valido", "na"], ...CUATRO]),
    // venta con falla en uno de los cuatro
    resultado("venta-dddd", "venta", [
      ["producto_valido", "ok"],
      ["precio_del_inventario", "falla"],
      ["existencia_sin_busqueda", "ok"],
      ["contradice_inventario", "ok"],
      ["producto_del_turno", "ok"],
    ]),
    // venta descartada con fallas: no cuenta en fallas ni en cotizados
    resultado("venta-eeee", "venta", [["producto_valido", "falla"], ["producto_del_turno", "falla"]], { descartado: "otra venta" }),
    // sin_atender con falla
    resultado("sin-atender-ffff", "sin_atender", [["existencia_sin_busqueda", "falla"]]),
    // manual
    resultado("manual", "ejemplar", [["comprobante_con_pase", "ok"]]),
  ];

  it("tiene EXACTAMENTE las claves del contrato y los conteos del plan", () => {
    const r = resumenDeReproduccion(resultados);
    expect(Object.keys(r).sort()).toEqual(
      ["casos", "casosSinAtender", "casosVenta", "descartados", "fallas", "puertaEntrenamiento", "ventaAciertos", "ventaCotizados"].sort()
    );
    expect(r).toEqual({
      fallas: 2, // venta-dddd y sin-atender-ffff (el descartado no cuenta)
      casosVenta: 5, // los cinco, descartado incluido
      ventaCotizados: 3, // aaaa, bbbb, dddd (cccc no cotizó, eeee descartado)
      ventaAciertos: 2, // aaaa, dddd
      descartados: 1,
      casosSinAtender: 1,
      casos: 7,
      puertaEntrenamiento: "cerrada",
    });
  });

  it("la puerta sale «abierta» cuando se cumple y «cerrada» cuando no", () => {
    const limpios = Array.from({ length: 20 }, (_, i) => resultado(`v${i}`, "venta", [["producto_valido", "ok"], ...CUATRO]));
    expect(resumenDeReproduccion(limpios).puertaEntrenamiento).toBe("abierta");
    expect(resumenDeReproduccion(resultados).puertaEntrenamiento).toBe("cerrada");
  });

  it("no lleva ningún texto: ni la ráfaga del cliente ni ids de conversación ni nombres de productos", () => {
    const json = JSON.stringify(resumenDeReproduccion(resultados));
    expect(json).not.toContain("pastillas");
    expect(json).not.toContain("04121234567");
    expect(json).not.toContain("venta-aaaa");
    expect(json).not.toContain("PASTILLAS");
  });
});

describe("terminosDeProducto / nombreContieneTermino", () => {
  it("devuelve los términos de producto de un texto: alfabéticos de 3 letras o más, sin saludos ni palabras de pedido ni números sueltos", () => {
    const terminos = terminosDeProducto(["Buenas tardes, tienen pastillas de freno para la sbr 2020?"]);
    expect(terminos).toContain("freno");
    expect(terminos.some((t) => t.startsWith("pastilla"))).toBe(true);
    for (const t of terminos) {
      expect(t).toMatch(/^[a-z]{3,}$/);
      expect(["buenas", "tardes", "tienen", "hola"]).not.toContain(t);
    }
  });

  it("un saludo o una consulta sin producto no deja ningún término", () => {
    expect(terminosDeProducto(["Hola, buenas tardes"])).toEqual([]);
    expect(terminosDeProducto(["¿cuánto cuesta?", "gracias"])).toEqual([]);
    expect(terminosDeProducto(["20"])).toEqual([]);
  });

  it("una pregunta por un servicio o una ciudad no es un producto (misma idea que pideUnProducto de autorrevision.ts)", () => {
    expect(terminosDeProducto(["¿tienen envío a Caracas?"])).toEqual([]);
    expect(terminosDeProducto(["hacen delivery a San Cristóbal por mrw?"])).toEqual([]);
    expect(terminosDeProducto(["aceptan cashea? cual es el horario"])).toEqual([]);
    // Con un producto de por medio, el producto sigue saliendo y la ciudad no.
    const t = terminosDeProducto(["necesito un amortiguador, envío a Barinas"]);
    expect(t).toContain("amortiguador");
    expect(t).not.toContain("barinas");
  });

  it("une las líneas de la ráfaga antes de preguntarle al catálogo", () => {
    expect(terminosDeProducto(["amortiguador", "para la sbr"]).some((t) => t.startsWith("amortiguador"))).toBe(true);
  });

  it("el término está contenido en el nombre sin tildes ni mayúsculas y tolera el plural", () => {
    expect(nombreContieneTermino("PASTILLAS DE FRENO BERA SBR", "pastilla")).toBe(true);
    expect(nombreContieneTermino("PASTILLA DE FRENO BERA SBR", "pastillas")).toBe(true);
    expect(nombreContieneTermino("CASCO INTEGRAL", "cascos")).toBe(true);
    expect(nombreContieneTermino("CABLE DE ACELERACIÓN", "aceleracion")).toBe(true);
    expect(nombreContieneTermino("FILTRO DE ACEITE", "aceites")).toBe(true);
  });

  it("no calza por una subcadena de otra palabra", () => {
    expect(nombreContieneTermino("CAUCHO TRASERO", "cauch")).toBe(false);
    expect(nombreContieneTermino("TRIPA", "rip")).toBe(false);
    expect(nombreContieneTermino("ACEITE MOTUL", "cascos")).toBe(false);
  });
});

describe("propuestasDeSinonimo", () => {
  it("propone «término → primera palabra del nombre vendido» para los términos que el nombre no trae", () => {
    const p = propuestasDeSinonimo(["necesito una tripa para la sbr"], ["CAUCHO TRASERO BERA SBR"]);
    expect(p).toContainEqual({ termino: "tripa", destino: "caucho" });
  });

  it("no propone nada para un término que el nombre ya trae (plural incluido)", () => {
    expect(propuestasDeSinonimo(["pastilla de freno sbr"], ["PASTILLAS DE FRENO BERA SBR"])).toEqual([]);
  });

  it("con varios productos vendidos elige el nombre que más términos trae", () => {
    const p = propuestasDeSinonimo(["pastilla de freno"], ["ACEITE MOTUL 20W50", "FRENO DE DISCO PASTILLA TRASERA"]);
    expect(p).toEqual([]);
  });

  it("el destino va sin tildes ni mayúsculas", () => {
    const p = propuestasDeSinonimo(["cubre manubrio"], ["PROTECTOR ÁREA PUÑO"]);
    expect(p.every((x) => x.destino === "protector")).toBe(true);
    expect(p.length).toBeGreaterThan(0);
  });
});

describe("reporteMarkdown — entrenamiento, descartados, sinónimos y tope", () => {
  const CUATRO: [string, "ok" | "falla" | "na"][] = CHEQUEOS_DE_ENTRENAMIENTO.map((n) => [n, "ok"]);
  const fallaDeVenta = (id: string, rafaga: string[], nombre: string) =>
    resultado(id, "venta", [["producto_valido", "falla"], ...CUATRO], { venta: { rafaga, nombresVendidos: [nombre] } });

  const resultados: ResultadoDeCaso[] = [
    fallaDeVenta("venta-1", ["necesito una tripa para la sbr"], "CAUCHO TRASERO BERA SBR"),
    fallaDeVenta("venta-2", ["tienen tripa"], "CAUCHO DELANTERO"),
    fallaDeVenta("venta-3", ["busco bujia ngk"], "BUJIA NGK"),
    resultado("venta-ok", "venta", [["producto_valido", "ok"], ...CUATRO]),
    resultado("venta-desc", "venta", [["producto_valido", "falla"], ["precio_del_inventario", "falla"]], {
      descartado: "el cliente compró otra cosa",
      venta: { rafaga: ["algo raro"], nombresVendidos: ["OTRO PRODUCTO"] },
    }),
  ];
  const md = reporteMarkdown({ fecha: "2026-11-29", archivos: ["crm-x.jsonl"], resultados, tarifa: null, intentosDeEscritura: 0 });

  it("tiene la sección «Propuestas de sinónimo» con conteo por propuesta y sin el texto del cliente", () => {
    expect(md).toContain("## Propuestas de sinónimo");
    expect(md).toContain("tripa → caucho — 2 caso(s)");
    expect(md).not.toContain("necesito una tripa para la sbr");
    expect(md).not.toContain("tienen tripa");
  });

  it("las propuestas salen solo de los casos venta con producto_valido en falla y no descartados", () => {
    expect(md).not.toContain("→ otro");
    expect(md).not.toContain("algo raro");
  });

  it("lista aparte los descartados con su motivo y no los cuenta entre los fallidos", () => {
    expect(md).toContain("## Casos descartados");
    expect(md).toContain("venta-desc");
    expect(md).toContain("el cliente compró otra cosa");
    expect(md).not.toContain("### venta-desc");
    expect(md).toContain("Casos: 4 ");
    expect(md).toContain("1 descartado");
  });

  it("incluye la puerta de entrenamiento", () => {
    expect(md).toContain("entrenamiento");
    expect(md).toMatch(/## Puerta de entrenamiento\n\n\*\*CERRADA\*\*/);
  });

  it("sin fallas de producto en venta dice que no hay propuestas", () => {
    const limpio = reporteMarkdown({ fecha: "2026-11-29", archivos: [], resultados: [resultado("v", "venta", [["producto_valido", "ok"]])], tarifa: null, intentosDeEscritura: 0 });
    expect(limpio).toContain("## Propuestas de sinónimo");
    expect(limpio).toMatch(/Propuestas de sinónimo\n\nNinguna/);
  });

  it("dice cuando la corrida cortó por ARNES_MAX_CASOS", () => {
    const cortado = reporteMarkdown({
      fecha: "2026-11-29",
      archivos: [],
      resultados: resultados.slice(0, 2),
      tarifa: null,
      intentosDeEscritura: 0,
      corteDeCasos: { tope: 2, total: 5 },
    });
    expect(cortado).toContain("ARNES_MAX_CASOS");
    expect(cortado).toContain("2 de 5");
    expect(md).not.toContain("ARNES_MAX_CASOS");
  });

  it("anota el resultado de guardar la fila de resumen", () => {
    const con = reporteMarkdown({
      fecha: "2026-11-29",
      archivos: [],
      resultados: [],
      tarifa: null,
      intentosDeEscritura: 0,
      guardadoDelResumen: "no se pudo guardar: permission denied",
    });
    expect(con).toContain("permission denied");
  });
});

describe("costoDeCorrida", () => {
  const tokens = { input: 1_000_000, output: 500_000, cachedInput: 0, reasoning: 0 };
  const conTokens = (id: string, t: typeof tokens | null): ResultadoDeCaso =>
    resultado(id, "venta", [], { borrador: { accion: "answered", resumen: "", mensajes: [], pases: [], guardas: [], tokens: t, modelo: "m", duracionMs: 1 } });

  it("suma el costo de todos los casos (descartados incluidos: se corrieron y se pagaron)", () => {
    const r = costoDeCorrida([conTokens("a", tokens), { ...conTokens("b", tokens), descartado: "x" }], { inputPorMillon: 2, outputPorMillon: 10 });
    expect(r).toBeCloseTo(14);
  });

  it("sin tarifa o sin tokens medidos, null", () => {
    expect(costoDeCorrida([conTokens("a", tokens)], null)).toBeNull();
    expect(costoDeCorrida([conTokens("a", null)], { inputPorMillon: 2, outputPorMillon: 10 })).toBeNull();
    expect(costoDeCorrida([], { inputPorMillon: 2, outputPorMillon: 10 })).toBeNull();
  });
});

describe("costoEstimado y mediana", () => {
  it("costo = tokens × tarifa por millón; sin tarifa o sin tokens, null", () => {
    const tokens = { input: 1_000_000, output: 500_000, cachedInput: 0, reasoning: 0 };
    expect(costoEstimado(tokens, { inputPorMillon: 2, outputPorMillon: 10 })).toBeCloseTo(7);
    expect(costoEstimado(tokens, null)).toBeNull();
    expect(costoEstimado(null, { inputPorMillon: 2, outputPorMillon: 10 })).toBeNull();
  });

  it("mediana de impares, pares, con NaN y vacía", () => {
    expect(mediana([3, 1, 2])).toBe(2);
    expect(mediana([4, 1, 2, 3])).toBe(2.5);
    expect(mediana([1, Number.NaN, 3])).toBe(2);
    expect(mediana([])).toBeNull();
    expect(mediana([Number.NaN])).toBeNull();
  });
});

describe("reporteMarkdown", () => {
  const fallido: ResultadoDeCaso = {
    id: "caso-con-pipe|raro",
    fuente: "saint",
    chequeos: [
      { nombre: "producto_valido", aplica: true, ok: false, detalle: "cotizó C-123; se esperaba A-001" },
      { nombre: "sin_guardas_disparadas", aplica: true, ok: true, detalle: "ninguna guarda disparada" },
    ],
    borrador: {
      accion: "escalated",
      resumen: "Pasó el caso a ventas (otro).",
      mensajes: [mensaje("CASCO LS2 NEGRO — $30,00", "herramienta", 1), mensaje("¿Te lo aparto?\nSi quieres.", "modelo", 2)],
      pases: [{ area: "ventas", motivo: "otro" }],
      guardas: [{ guarda: "identidad", fragmento: "soy un bot" }],
      tokens: { input: 2_000_000, output: 100_000, cachedInput: 0, reasoning: 0 },
      modelo: "openai/modelo-de-prueba",
      duracionMs: 3000,
    },
    error: null,
  };
  const bueno = resultado("caso-ok", "ejemplar", [["precio_del_inventario", "ok"]], {
    borrador: { ...fallido.borrador!, mensajes: [], pases: [], guardas: [], tokens: null, duracionMs: 1000 },
  });

  it("incluye tasas por chequeo y por fuente, los casos fallidos con su borrador, costo y mediana", () => {
    const md = reporteMarkdown({
      fecha: "2026-11-17",
      archivos: ["ejemplo.sintetico.jsonl"],
      resultados: [fallido, bueno],
      tarifa: { inputPorMillon: 1, outputPorMillon: 4 },
      intentosDeEscritura: 0,
    });
    expect(md).toContain("# Arnés de turnos de Seba v2 — 2026-11-17");
    expect(md).toContain("## Tasas por chequeo");
    expect(md).toContain("| producto_valido | 1 | 0 | 1 | 0.0 % |");
    expect(md).toContain("### saint (1 caso(s))");
    expect(md).toContain("### ejemplar (1 caso(s))");
    expect(md).toContain("### caso-con-pipe\\|raro (saint)");
    expect(md).toContain("✗ producto_valido: cotizó C-123; se esperaba A-001");
    expect(md).toContain("Mensaje 1 [herramienta]: CASCO LS2 NEGRO — $30,00");
    expect(md).toContain("Mensaje 2 [modelo]: ¿Te lo aparto? ⏎ Si quieres.");
    expect(md).toContain("Pase: ventas (otro)");
    expect(md).toContain("identidad «soy un bot»");
    expect(md).toContain("Costo estimado: USD 2.4000");
    expect(md).toContain("Mediana de duración por caso: 2.0 s");
    expect(md).toContain("Intentos de escritura: 0");
    expect(md).toContain("CERRADA");
    // El caso bueno no aparece entre los fallidos.
    expect(md).not.toContain("### caso-ok");
  });

  it("sin tarifa conocida dice solo tokens; sin casos ni tokens no escribe undefined ni NaN", () => {
    const sinTarifa = reporteMarkdown({ fecha: "2026-11-17", archivos: [], resultados: [fallido], tarifa: null, intentosDeEscritura: 0 });
    expect(sinTarifa).toContain("sin tarifa conocida para el modelo; solo tokens");
    expect(sinTarifa).toContain("2000000 de entrada");

    const vacio = reporteMarkdown({ fecha: "2026-11-17", archivos: [], resultados: [], tarifa: null, intentosDeEscritura: 0 });
    for (const md of [sinTarifa, vacio]) {
      expect(md).not.toContain("undefined");
      expect(md).not.toContain("NaN");
      expect(md).not.toContain("null");
    }
    expect(vacio).toContain("Ninguno.");
  });

  it("un caso que lanzó muestra su error y lo que alcanzó a enviar; los intentos de escritura se nombran", () => {
    const lanzo: ResultadoDeCaso = {
      id: "boom",
      fuente: "borde",
      chequeos: chequeosDeCasoFallido("pasó de 90 s"),
      borrador: { accion: "error", resumen: "pasó de 90 s", mensajes: [], pases: [], guardas: [], tokens: null, modelo: null, duracionMs: 0 },
      error: "pasó de 90 s",
    };
    const md = reporteMarkdown({
      fecha: "2026-11-17",
      archivos: ["x.jsonl"],
      resultados: [lanzo],
      tarifa: null,
      intentosDeEscritura: 1,
      detalleDeIntentos: ["insert en messages"],
    });
    expect(md).toContain("- Error: pasó de 90 s");
    expect(md).toContain("Intentos de escritura: 1 — insert en messages");
    expect(md).not.toContain("undefined");
    expect(md).not.toContain("NaN");
  });

  it("muestra las puertas abiertas cuando todo pasa", () => {
    const md = reporteMarkdown({ fecha: "2026-11-17", archivos: [], resultados: [bueno], tarifa: null, intentosDeEscritura: 0 });
    expect(md).toContain("ABIERTA");
  });
});
