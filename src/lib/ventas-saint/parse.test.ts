import { describe, expect, it } from "vitest";
import {
  alertasEjemplo,
  onlineEjemplo,
  paginaPedidosEjemplo,
  productosDelPedidoEjemplo,
  productosDeFacturaSinRenglonesEjemplo,
  productosEjemplo,
  tiendaEjemplo,
  totalesEjemplo,
  totalesSinFacturasEjemplo,
} from "./fixtures";
import {
  parseAlertas,
  parseOnline,
  parsePedidoProductos,
  parsePedidos,
  parseProductos,
  parseTienda,
  parseTotales,
} from "./parse";

/**
 * El jsonb de las funciones `facturado_*` usa las MISMAS claves que `tipos.ts`
 * pasadas a snake_case (la tabla de correspondencia vive en la cabecera de
 * `parse.ts`). Por eso la prueba de ida y vuelta: el fixture tipado, convertido
 * a snake_case, tiene que volver idéntico por el parser.
 */

function aSnake(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(aSnake);
  if (typeof valor === "object" && valor !== null) {
    return Object.fromEntries(
      Object.entries(valor).map(([clave, v]) => [clave.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`), aSnake(v)])
    );
  }
  return valor;
}

/** Copia profunda editable del jsonb que daría la base para un fixture. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function jsonb<T>(fixture: T): any {
  return JSON.parse(JSON.stringify(aSnake(fixture)));
}

describe("parseTotales", () => {
  it("devuelve el fixture tal cual tras la ida y vuelta por snake_case", () => {
    expect(parseTotales(jsonb(totalesEjemplo))).toEqual(totalesEjemplo);
    expect(parseTotales(jsonb(totalesSinFacturasEjemplo))).toEqual(totalesSinFacturasEjemplo);
  });

  it("acepta numéricos como texto (PostgREST entrega los numeric así)", () => {
    const j = jsonb(totalesEjemplo);
    j.modulos.online.base = "6480000.50";
    j.modulos.online.facturas = "36";
    j.serie[0].online = "2100000";
    j.cuadre.diferencia = "0.00";
    const r = parseTotales(j);
    expect(r.modulos.online.base).toBe(6480000.5);
    expect(r.modulos.online.facturas).toBe(36);
    expect(r.serie[0].online).toBe(2100000);
    expect(r.cuadre.diferencia).toBe(0);
  });

  it("un monto ausente o null queda null, nunca 0", () => {
    const j = jsonb(totalesEjemplo);
    delete j.modulos.tienda.divisa;
    j.modulos.tienda.iva = null;
    j.total.base = null;
    j.cuadre.diaria = null;
    const r = parseTotales(j);
    expect(r.modulos.tienda.divisa).toBeNull();
    expect(r.modulos.tienda.iva).toBeNull();
    expect(r.total.base).toBeNull();
    expect(r.cuadre.diaria).toBeNull();
  });

  it("un ticket ausente es null", () => {
    const j = jsonb(totalesEjemplo);
    delete j.modulos.online.ticket_base;
    j.modulos.online.ticket_divisa = null;
    const r = parseTotales(j);
    expect(r.modulos.online.ticketBase).toBeNull();
    expect(r.modulos.online.ticketDivisa).toBeNull();
  });

  it("un conteo ausente es forma inválida, no un 0", () => {
    const j = jsonb(totalesEjemplo);
    delete j.modulos.online.facturas;
    expect(() => parseTotales(j)).toThrow(/modulos\.online\.facturas/);
    const k = jsonb(totalesEjemplo);
    k.total.devoluciones = null;
    expect(() => parseTotales(k)).toThrow(/total\.devoluciones/);
  });

  it("un monto que no es número es forma inválida", () => {
    const j = jsonb(totalesEjemplo);
    j.modulos.online.base = "mucho";
    expect(() => parseTotales(j)).toThrow(/modulos\.online\.base/);
  });

  it("un módulo, un grano o una forma desconocida lanza", () => {
    const sinModulo = jsonb(totalesEjemplo);
    delete sinModulo.modulos.por_clasificar;
    expect(() => parseTotales(sinModulo)).toThrow(/por_clasificar/);
    const grano = jsonb(totalesEjemplo);
    grano.grano = "semana";
    expect(() => parseTotales(grano)).toThrow(/grano/);
    expect(() => parseTotales(null)).toThrow();
    expect(() => parseTotales([])).toThrow();
  });

  it("la serie exige sus tres valores numéricos por punto", () => {
    const j = jsonb(totalesEjemplo);
    delete j.serie[1].tienda;
    expect(() => parseTotales(j)).toThrow(/serie\[1\]\.tienda/);
  });

  it("cada punto de la serie trae su divisa por módulo, con null cuando la base no la dio", () => {
    const j = jsonb(totalesEjemplo);
    j.serie[0].divisa = { online: "2600.5", tienda: null, por_clasificar: 0 };
    const r = parseTotales(j);
    expect(r.serie[0].divisa).toEqual({ online: 2600.5, tienda: null, por_clasificar: 0 });
  });

  it("un punto sin divisa, o con un módulo ausente, es forma inválida (null explícito sí vale)", () => {
    const sin = jsonb(totalesEjemplo);
    delete sin.serie[2].divisa;
    expect(() => parseTotales(sin)).toThrow(/serie\[2\]\.divisa/);
    const incompleta = jsonb(totalesEjemplo);
    delete incompleta.serie[1].divisa.tienda;
    expect(parseTotales(incompleta).serie[1].divisa.tienda).toBeNull();
    const mala = jsonb(totalesEjemplo);
    mala.serie[1].divisa.online = "mucha";
    expect(() => parseTotales(mala)).toThrow(/serie\[1\]\.divisa\.online/);
  });

  it("origen_comparable debe ser booleano y la última fecha puede ser null", () => {
    const j = jsonb(totalesEjemplo);
    j.origen_comparable = "si";
    expect(() => parseTotales(j)).toThrow(/origen_comparable/);
    const k = jsonb(totalesEjemplo);
    k.ultimo_documento_en = null;
    expect(parseTotales(k).ultimoDocumentoEn).toBeNull();
  });

  it("por_clasificar_detalle acepta estación y usuario null, y exige facturas y base", () => {
    const j = jsonb(totalesEjemplo);
    expect(parseTotales(j).porClasificarDetalle[1]).toEqual({ estacion: null, usuario: null, facturas: 1, base: 72_000 });
    delete j.por_clasificar_detalle[0].base;
    expect(() => parseTotales(j)).toThrow(/por_clasificar_detalle\[0\]\.base/);
  });
});

describe("parseOnline", () => {
  it("ida y vuelta del fixture", () => {
    expect(parseOnline(jsonb(onlineEjemplo))).toEqual(onlineEjemplo);
  });

  it("la divisa de una persona ausente es null y sus conteos son obligatorios", () => {
    const j = jsonb(onlineEjemplo);
    delete j.por_asesor[0].divisa;
    expect(parseOnline(j).porAsesor[0].divisa).toBeNull();
    delete j.por_asesor[1].facturas;
    expect(() => parseOnline(j)).toThrow(/por_asesor\[1\]\.facturas/);
  });

  it("crm_sin_asignar y las dos listas son obligatorios", () => {
    const j = jsonb(onlineEjemplo);
    delete j.crm_sin_asignar;
    expect(() => parseOnline(j)).toThrow(/crm_sin_asignar/);
    const k = jsonb(onlineEjemplo);
    k.directo_por_usuario = {};
    expect(() => parseOnline(k)).toThrow(/directo_por_usuario/);
  });

  it("los montos crm y directo ausentes son null", () => {
    const j = jsonb(onlineEjemplo);
    j.crm = {};
    expect(parseOnline(j).crm).toEqual({ base: null, iva: null, total: null, divisa: null });
  });
});

describe("parseTienda", () => {
  it("ida y vuelta del fixture", () => {
    expect(parseTienda(jsonb(tiendaEjemplo))).toEqual(tiendaEjemplo);
  });

  it("por_hora exige 24 posiciones", () => {
    const corta = jsonb(tiendaEjemplo);
    corta.por_hora.pop();
    expect(() => parseTienda(corta)).toThrow(/por_hora/);
    const larga = jsonb(tiendaEjemplo);
    larga.por_hora.push(0);
    expect(() => parseTienda(larga)).toThrow(/por_hora/);
  });

  it("por_hora no admite huecos null: un 0 inventado engañaría", () => {
    const j = jsonb(tiendaEjemplo);
    j.por_hora[3] = null;
    expect(() => parseTienda(j)).toThrow(/por_hora\[3\]/);
  });
});

describe("parseProductos", () => {
  it("ida y vuelta del fixture (un arreglo)", () => {
    expect(parseProductos(jsonb(productosEjemplo))).toEqual(productosEjemplo);
    expect(parseProductos([])).toEqual([]);
  });

  it("un objeto en vez de arreglo, o un campo roto, lanza", () => {
    expect(() => parseProductos({})).toThrow();
    const j = jsonb(productosEjemplo);
    delete j[0].cantidad;
    expect(() => parseProductos(j)).toThrow(/\[0\]\.cantidad/);
  });
});

describe("parsePedidos", () => {
  it("ida y vuelta del fixture", () => {
    expect(parsePedidos(jsonb(paginaPedidosEjemplo))).toEqual(paginaPedidosEjemplo);
  });

  it("un estado desconocido lanza, no se descarta", () => {
    const j = jsonb(paginaPedidosEjemplo);
    j.filas[1].estado = "reembolsada";
    expect(() => parsePedidos(j)).toThrow(/filas\[1\]\.estado/);
  });

  it("el monto de la factura ausente es null y los textos opcionales aceptan null", () => {
    const j = jsonb(paginaPedidosEjemplo);
    delete j.filas[1].factura_monto;
    delete j.filas[1].cliente;
    const r = parsePedidos(j);
    expect(r.filas[1].facturaMonto).toBeNull();
    expect(r.filas[1].cliente).toBeNull();
  });

  it("productos_con_diferencia ausente es forma inválida", () => {
    const j = jsonb(paginaPedidosEjemplo);
    delete j.filas[0].productos_con_diferencia;
    expect(() => parsePedidos(j)).toThrow(/productos_con_diferencia/);
  });

  it("por_estado exige las cinco cuentas y con_diferencia", () => {
    const j = jsonb(paginaPedidosEjemplo);
    delete j.por_estado.con_diferencia;
    expect(() => parsePedidos(j)).toThrow(/por_estado\.con_diferencia/);
    const k = jsonb(paginaPedidosEjemplo);
    delete k.por_estado.error;
    expect(() => parsePedidos(k)).toThrow(/por_estado\.error/);
  });

  it("hay_mas debe ser booleano", () => {
    const j = jsonb(paginaPedidosEjemplo);
    j.hay_mas = 1;
    expect(() => parsePedidos(j)).toThrow(/hay_mas/);
  });
});

describe("parsePedidoProductos", () => {
  it("ida y vuelta del fixture (un arreglo)", () => {
    expect(parsePedidoProductos(jsonb(productosDelPedidoEjemplo))).toEqual(productosDelPedidoEjemplo);
  });

  it("pedido y facturado son obligatorios", () => {
    const j = jsonb(productosDelPedidoEjemplo);
    delete j[2].facturado;
    expect(() => parsePedidoProductos(j)).toThrow(/\[2\]\.facturado/);
    expect(() => parsePedidoProductos({})).toThrow();
  });

  // C3 (3/12/2026): una factura SIN renglones emparejados llega con `facturado: null` («SAINT
  // todavía no envió los productos»); es distinto de 0 («no se facturó») y distinto de que la
  // clave falte (eso sigue siendo un contrato roto).
  it("facturado null es válido y no se confunde con 0", () => {
    const j = jsonb(productosDelPedidoEjemplo);
    j[1].facturado = null;
    const r = parsePedidoProductos(j);
    expect(r[1].facturado).toBeNull();
    expect(r[0].facturado).toBe(4);
  });

  it("ida y vuelta de una factura sin renglones (todo null)", () => {
    expect(parsePedidoProductos(jsonb(productosDeFacturaSinRenglonesEjemplo))).toEqual(productosDeFacturaSinRenglonesEjemplo);
  });

  it("facturado en 0 sigue siendo 0", () => {
    const j = jsonb(productosDelPedidoEjemplo);
    j[0].facturado = 0;
    expect(parsePedidoProductos(j)[0].facturado).toBe(0);
  });
});

describe("parseAlertas", () => {
  it("ida y vuelta del fixture (un arreglo)", () => {
    expect(parseAlertas(jsonb(alertasEjemplo))).toEqual(alertasEjemplo);
  });

  it("un tipo desconocido lanza, no se descarta", () => {
    const j = jsonb(alertasEjemplo);
    j[0].tipo = "rara";
    expect(() => parseAlertas(j)).toThrow(/\[0\]\.tipo/);
  });

  it("cuenta es obligatoria y las filas se validan como pedidos", () => {
    const j = jsonb(alertasEjemplo);
    delete j[1].cuenta;
    expect(() => parseAlertas(j)).toThrow(/\[1\]\.cuenta/);
    const k = jsonb(alertasEjemplo);
    k[0].filas[0].estado = "x";
    expect(() => parseAlertas(k)).toThrow(/\[0\]\.filas\[0\]\.estado/);
  });
});
