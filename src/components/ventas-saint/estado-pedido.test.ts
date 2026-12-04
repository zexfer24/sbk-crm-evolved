import { describe, expect, it } from "vitest";
import type { PedidoSaint, ProductoDelPedido } from "@/lib/ventas-saint/tipos";
import {
  actualizarEnSitio,
  cantidadTexto,
  conteoDeFiltro,
  cursorDe,
  diferenciaProducto,
  etiquetaEstado,
  fechaHoraCaracas,
  FILTROS_PEDIDOS,
  marcaCambios,
  parametrosDeFiltro,
  textoAlerta,
  unirFilas,
} from "./estado-pedido";

function pedido(id: string, parcial: Partial<PedidoSaint> = {}): PedidoSaint {
  return {
    borradorId: id,
    creadoEn: "2026-12-04T15:00:00.000Z",
    numeroEspera: `E-${id}`,
    cliente: null,
    asesorId: null,
    asesor: null,
    estado: "en_espera",
    errorTexto: null,
    facturaNumero: null,
    facturadaEn: null,
    facturaMonto: null,
    facturadoPor: null,
    productosConDiferencia: 0,
    ...parcial,
  };
}

const producto = (pedidoQ: number, facturado: number | null): ProductoDelPedido => ({
  codigo: "X",
  descripcion: "X",
  pedido: pedidoQ,
  facturado,
});

describe("etiquetaEstado", () => {
  it("nombra los cinco estados con las palabras del mostrador", () => {
    expect(etiquetaEstado("en_espera").texto).toBe("En espera");
    expect(etiquetaEstado("por_confirmar").texto).toBe("Por confirmar");
    expect(etiquetaEstado("facturada").texto).toBe("Facturado");
    expect(etiquetaEstado("descartada").texto).toBe("Descartado sin factura");
    expect(etiquetaEstado("error").texto).toBe("Error al crear");
  });

  it("el tono avisa lo que pide atención: error crítico, facturado bien", () => {
    expect(etiquetaEstado("facturada").tono).toBe("bien");
    expect(etiquetaEstado("error").tono).toBe("critico");
    expect(etiquetaEstado("por_confirmar").tono).toBe("alerta");
    expect(etiquetaEstado("en_espera").tono).toBe("neutro");
  });
});

describe("marcaCambios", () => {
  it("solo marca si hay diferencias, con singular y plural", () => {
    expect(marcaCambios(0)).toBeNull();
    expect(marcaCambios(1)).toBe("1 con cambio");
    expect(marcaCambios(3)).toBe("3 con cambios");
  });
});

describe("filtros", () => {
  it("son siete y en este orden", () => {
    expect(FILTROS_PEDIDOS.map((f) => f.etiqueta)).toEqual([
      "Todos",
      "En espera",
      "Por confirmar",
      "Facturados",
      "Descartados",
      "Con error",
      "Con cambios",
    ]);
  });

  it("cada filtro pide al servidor sus estados; «Con cambios» no es un estado", () => {
    expect(parametrosDeFiltro("todos")).toEqual({});
    expect(parametrosDeFiltro("facturada")).toEqual({ estados: ["facturada"] });
    expect(parametrosDeFiltro("error")).toEqual({ estados: ["error"] });
    expect(parametrosDeFiltro("con_cambios")).toEqual({ conDiferencia: true });
  });

  it("«Todos» suma los cinco estados y NO suma «Con cambios»", () => {
    const porEstado = { en_espera: 7, por_confirmar: 2, facturada: 41, descartada: 3, error: 1, conDiferencia: 5 };
    expect(conteoDeFiltro(porEstado, "todos")).toBe(54);
    expect(conteoDeFiltro(porEstado, "con_cambios")).toBe(5);
    expect(conteoDeFiltro(porEstado, "descartada")).toBe(3);
  });
});

describe("unirFilas", () => {
  it("agrega solo lo que no estaba, sin duplicar por borradorId", () => {
    const unidas = unirFilas([pedido("1"), pedido("2")], [pedido("2"), pedido("3")]);
    expect(unidas.map((f) => f.borradorId)).toEqual(["1", "2", "3"]);
  });

  it("si la fila repetida viene más nueva, se queda la nueva en su sitio", () => {
    const unidas = unirFilas([pedido("1"), pedido("2")], [pedido("2", { estado: "facturada" })]);
    expect(unidas.map((f) => f.estado)).toEqual(["en_espera", "facturada"]);
  });

  it("también limpia duplicados que vengan dentro de la misma lista", () => {
    expect(unirFilas([], [pedido("1"), pedido("1")])).toHaveLength(1);
  });
});

describe("actualizarEnSitio", () => {
  it("cambia las filas ya visibles y no agrega ninguna nueva", () => {
    const actuales = [pedido("1"), pedido("2")];
    const nuevas = [pedido("0"), pedido("2", { estado: "facturada" })];
    const resultado = actualizarEnSitio(actuales, nuevas);
    expect(resultado.map((f) => f.borradorId)).toEqual(["1", "2"]);
    expect(resultado[1].estado).toBe("facturada");
  });
});

describe("cursorDe", () => {
  it("es la fecha y el id de la última fila; sin filas no hay cursor", () => {
    expect(cursorDe([pedido("1"), pedido("2", { creadoEn: "2026-12-03T10:00:00.000Z" })])).toEqual({
      en: "2026-12-03T10:00:00.000Z",
      id: "2",
    });
    expect(cursorDe([])).toBeUndefined();
  });
});

describe("fechaHoraCaracas", () => {
  it("escribe la hora de Caracas (UTC−4) en 24 h", () => {
    expect(fechaHoraCaracas("2026-12-04T15:05:00.000Z")).toBe("04/12/2026 11:05");
    // Pasada la medianoche UTC todavía es el día anterior en Caracas.
    expect(fechaHoraCaracas("2026-12-05T02:30:00.000Z")).toBe("04/12/2026 22:30");
  });

  it("una fecha ilegible es «—»", () => {
    expect(fechaHoraCaracas("no es fecha")).toBe("—");
  });
});

describe("textoAlerta", () => {
  it("singular y plural correctos en los cuatro tipos", () => {
    expect(textoAlerta("en_espera_24h", 1)).toBe("1 en espera hace más de 24 h");
    expect(textoAlerta("en_espera_24h", 4)).toBe("4 en espera hace más de 24 h");
    expect(textoAlerta("descartado_sin_factura", 1)).toBe("1 descartado sin factura");
    expect(textoAlerta("descartado_sin_factura", 2)).toBe("2 descartados sin factura");
    expect(textoAlerta("productos_distintos", 1)).toBe("1 facturado con productos distintos");
    expect(textoAlerta("productos_distintos", 5)).toBe("5 facturados con productos distintos");
    expect(textoAlerta("error_al_crear", 1)).toBe("1 con error al crear");
    expect(textoAlerta("error_al_crear", 0)).toBe("0 con error al crear");
  });
});

describe("diferenciaProducto", () => {
  it("lo que coincide no se marca", () => {
    expect(diferenciaProducto(producto(4, 4))).toBeNull();
  });

  it("dice con texto qué pasó, además del color", () => {
    expect(diferenciaProducto(producto(4, 2))).toMatchObject({ texto: "faltan 2" });
    expect(diferenciaProducto(producto(4, 1))).toMatchObject({ texto: "faltan 3" });
    expect(diferenciaProducto(producto(2, 3))).toMatchObject({ texto: "sobra 1" });
    expect(diferenciaProducto(producto(0, 1))).toMatchObject({ texto: "no se pidió" });
    expect(diferenciaProducto(producto(3, 0))).toMatchObject({ texto: "no se facturó" });
  });

  // C3 (3/12/2026): sin renglones de la factura (`facturado: null`) no se sabe qué se facturó:
  // ni «no se facturó» ni ninguna otra diferencia.
  it("un facturado desconocido (null) no dice ninguna diferencia", () => {
    expect(diferenciaProducto(producto(3, null))).toBeNull();
    expect(diferenciaProducto(producto(0, null))).toBeNull();
  });

  it("una unidad que falta se dice en singular", () => {
    expect(diferenciaProducto(producto(2, 1))).toMatchObject({ texto: "falta 1" });
  });
});

describe("cantidadTexto", () => {
  it("sin ceros de más y con coma decimal", () => {
    expect(cantidadTexto(4)).toBe("4");
    expect(cantidadTexto(2.5)).toBe("2,5");
    expect(cantidadTexto(0)).toBe("0");
  });
});
