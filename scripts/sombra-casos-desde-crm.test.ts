import { describe, expect, it } from "vitest";
import { parseCasos } from "./arnes-turnos-v2.caso";
import {
  agruparRafagas,
  generarCasos,
  leerEntornoDeCasos,
  nombreDeArchivo,
  type DepsDeCasos,
  type MensajeDeCrm,
} from "./sombra-casos-desde-crm";

// T6 del plan «Seba v2 entrena 48 h en la sombra» (29/11/2026): el generador de casos del arnés desde chats
// reales. Todo es inventado (el repo es público): los teléfonos de los fixtures existen para comprobar que el
// código NUNCA los lee ni los deja en un id.

const AHORA = new Date("2026-11-29T16:00:00.000Z"); // 12:00 en Caracas
const MIN = 60_000;
const HORA = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
const t = (texto: string) => Date.parse(texto);

// ------------------------------ Cliente falso -------------------------------

type Fila = Record<string, unknown>;
interface Filtro {
  op: "eq" | "in" | "gte" | "lte";
  col: string;
  val: unknown;
}
interface ConsultaRegistrada {
  tabla: string;
  columnas: string;
  filtros: Filtro[];
}

class FakeConsulta implements PromiseLike<{ data: Fila[]; error: null }> {
  private filtros: Filtro[] = [];
  private ordenes: { col: string; asc: boolean }[] = [];
  private rango: [number, number] | null = null;
  private tope: number | null = null;

  constructor(
    private readonly filas: Fila[],
    private readonly registro: ConsultaRegistrada
  ) {}

  select() {
    return this;
  }
  eq(col: string, val: unknown) {
    return this.filtro({ op: "eq", col, val });
  }
  in(col: string, val: unknown[]) {
    return this.filtro({ op: "in", col, val });
  }
  gte(col: string, val: unknown) {
    return this.filtro({ op: "gte", col, val });
  }
  lte(col: string, val: unknown) {
    return this.filtro({ op: "lte", col, val });
  }
  order(col: string, opciones?: { ascending?: boolean }) {
    this.ordenes.push({ col, asc: opciones?.ascending !== false });
    return this;
  }
  range(a: number, b: number) {
    this.rango = [a, b];
    return this;
  }
  limit(n: number) {
    this.tope = n;
    return this;
  }

  private filtro(f: Filtro) {
    this.filtros.push(f);
    this.registro.filtros.push(f);
    return this;
  }

  then<R1, R2>(
    alExito?: ((v: { data: Fila[]; error: null }) => R1 | PromiseLike<R1>) | null,
    alError?: ((e: unknown) => R2 | PromiseLike<R2>) | null
  ): PromiseLike<R1 | R2> {
    return Promise.resolve(this.ejecutar()).then(alExito, alError);
  }

  private ejecutar(): { data: Fila[]; error: null } {
    let filas = this.filas.filter((fila) =>
      this.filtros.every((f) => {
        const v = fila[f.col];
        if (f.op === "eq") return v === f.val;
        if (f.op === "in") return (f.val as unknown[]).includes(v);
        if (f.op === "gte") return typeof v === "string" && v >= (f.val as string);
        return typeof v === "string" && v <= (f.val as string);
      })
    );
    for (const { col, asc } of [...this.ordenes].reverse()) {
      filas = [...filas].sort((a, b) => {
        const x = String(a[col] ?? "");
        const y = String(b[col] ?? "");
        return asc ? x.localeCompare(y) : y.localeCompare(x);
      });
    }
    if (this.rango) filas = filas.slice(this.rango[0], this.rango[1] + 1);
    if (this.tope !== null) filas = filas.slice(0, this.tope);
    return { data: filas, error: null };
  }
}

/** Las filas que devuelve la RPC `ventas_saint_para_reproduccion` viven en esta clave de `tablas` (no es una tabla). */
const CLAVE_RPC_VENTAS = "rpc:ventas_saint_para_reproduccion";

interface LlamadaRpc {
  nombre: string;
  args: Record<string, unknown>;
}

function clienteFalso(tablas: Record<string, Fila[]>, opciones: { errorRpc?: string } = {}) {
  const consultas: ConsultaRegistrada[] = [];
  const llamadasRpc: LlamadaRpc[] = [];
  const cliente = {
    // Imita el contrato de la RPC: solo lo posterior a `p_desde`, `creado_en` descendente.
    rpc(nombre: string, args: Record<string, unknown>) {
      llamadasRpc.push({ nombre, args });
      if (opciones.errorRpc !== undefined) return Promise.resolve({ data: null, error: { message: opciones.errorRpc } });
      const filas = (tablas[CLAVE_RPC_VENTAS] ?? [])
        .filter((f) => String(f.creado_en) >= String(args.p_desde))
        .sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)));
      return Promise.resolve({ data: filas, error: null });
    },
    from(tabla: string) {
      if (!(tabla in tablas)) throw new Error(`tabla no simulada: ${tabla}`);
      const registro: ConsultaRegistrada = { tabla, columnas: "", filtros: [] };
      consultas.push(registro);
      const consulta = new FakeConsulta(tablas[tabla], registro);
      const original = consulta.select.bind(consulta);
      consulta.select = ((columnas?: string) => {
        registro.columnas = columnas ?? "";
        return original();
      }) as typeof consulta.select;
      return consulta;
    },
  };
  return { cliente: cliente as never, consultas, llamadasRpc };
}

// -------------------------------- Fixtures ----------------------------------

function msg(id: string, conversacion: string, cuando: string, direction: "inbound" | "outbound", sender: "customer" | "agent" | "ai" | "system", content: string | null, extra: Fila = {}): Fila {
  return {
    id,
    conversation_id: conversacion,
    created_at: cuando,
    direction,
    sender_type: sender,
    content,
    message_type: "text",
    is_internal_note: false,
    ...extra,
  };
}
const cli = (id: string, conv: string, cuando: string, texto: string | null, extra: Fila = {}) => msg(id, conv, cuando, "inbound", "customer", texto, extra);
const seba = (id: string, conv: string, cuando: string, texto: string) => msg(id, conv, cuando, "outbound", "ai", texto);
const asesor = (id: string, conv: string, cuando: string, texto: string) => msg(id, conv, cuando, "outbound", "agent", texto);

const TELEFONO_1 = "+584141112222";
const TELEFONO_2 = "04245556666";

const PRODUCTOS: Fila[] = [
  { id: "prod-pastilla", saint_code: "A-001", name: "PASTILLAS DE FRENO BERA SBR" },
  { id: "prod-amort", saint_code: "B-002", name: "AMORTIGUADOR TRASERO BERA SBR" },
  { id: "prod-caliper", saint_code: "C-003", name: "CÁLIPER DE FRENO TRASERO" },
  { id: "prod-sin-codigo", saint_code: null, name: "PRODUCTO SIN CODIGO SAINT" },
];

/** Un borrador SAINT `creado` como lo devuelve la RPC; por omisión, un carrito atado a `conv-1`. */
function borrador(id: string, creadoEn: string, codprods: (string | null)[], extra: Fila = {}): Fila {
  return {
    id,
    creado_en: creadoEn,
    origen: "carrito",
    conversation_id: "conv-1",
    contact_id: "ct-1",
    items: codprods.map((codprod) => ({ codprod, cantidad: 1 })),
    ...extra,
  };
}

function escenarioDeVenta(): Record<string, Fila[]> {
  const compra = "2026-11-27T20:00:00.000Z";
  return {
    contacts: [
      { id: "ct-1", phone: TELEFONO_1 },
      { id: "ct-2", phone: TELEFONO_2 },
    ],
    products: PRODUCTOS,
    [CLAVE_RPC_VENTAS]: [borrador("bor-1", compra, ["A-001"])],
    conversations: [{ id: "conv-1", contact_id: "ct-1" }],
    messages: [
      // Antes de las 72 h (ventana desde 24/11 20:00): ráfaga con un producto que NO es el vendido.
      cli("m1", "conv-1", "2026-11-24T12:00:00.000Z", "hola, tienen aceite?"),
      asesor("m2", "conv-1", "2026-11-24T12:05:00.000Z", "Dime"),
      // Dentro de la ventana, sin producto: se salta.
      cli("m3", "conv-1", "2026-11-25T10:00:00.000Z", "Buenas tardes"),
      seba("m4", "conv-1", "2026-11-25T10:01:00.000Z", "Hola, ¿en qué te ayudo?"),
      // LA PRIMERA ráfaga que calza con lo vendido (dos líneas a un minuto).
      cli("m5", "conv-1", "2026-11-25T15:00:00.000Z", "tienen pastillas de freno?"),
      cli("m6", "conv-1", "2026-11-25T15:01:00.000Z", "para la sbr"),
      seba("m7", "conv-1", "2026-11-25T15:05:00.000Z", "Sí, te cotizo."),
      // Otra ráfaga que también calza, más cerca de la compra: NO debe ser el corte.
      cli("m8", "conv-1", "2026-11-27T10:00:00.000Z", "pastillas de freno por favor"),
    ],
  };
}

function deps(tablas: Record<string, Fila[]>, over: Partial<DepsDeCasos> = {}, opcionesDeBase: { errorRpc?: string } = {}) {
  const { cliente, consultas, llamadasRpc } = clienteFalso(tablas, opcionesDeBase);
  const escritos: { ruta: string; contenido: string }[] = [];
  const completo: DepsDeCasos = {
    lector: cliente,
    ahora: AHORA,
    dias: 30,
    maxCasos: 150,
    maxSinAtender: 50,
    escribirArchivo: async (ruta, contenido) => {
      escritos.push({ ruta, contenido });
    },
    ...over,
  };
  return { deps: completo, consultas, escritos, llamadasRpc };
}

function lineas(contenido: string): Record<string, unknown>[] {
  return contenido
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

// --------------------------------- Pruebas ----------------------------------

describe("leerEntornoDeCasos", () => {
  const base = { SOMBRA_SUPABASE_URL: "http://x", SOMBRA_SUPABASE_KEY: "k" };

  it("sin la URL o la llave FALLA con un mensaje que nombra lo que falta (nunca se salta)", () => {
    expect(() => leerEntornoDeCasos({})).toThrow(/SOMBRA_SUPABASE_URL y SOMBRA_SUPABASE_KEY/);
    expect(() => leerEntornoDeCasos({ SOMBRA_SUPABASE_URL: "http://x" })).toThrow(/SOMBRA_SUPABASE_KEY/);
    expect(() => leerEntornoDeCasos({ SOMBRA_SUPABASE_KEY: "k" })).toThrow(/SOMBRA_SUPABASE_URL/);
  });

  it("los valores por omisión son 30 días, 150 casos y 50 sin atender", () => {
    expect(leerEntornoDeCasos(base)).toEqual({ url: "http://x", llave: "k", dias: 30, maxCasos: 150, maxSinAtender: 50 });
  });

  it("lee SOMBRA_DIAS, SOMBRA_MAX_CASOS y SOMBRA_MAX_SIN_ATENDER", () => {
    expect(leerEntornoDeCasos({ ...base, SOMBRA_DIAS: "7", SOMBRA_MAX_CASOS: "20", SOMBRA_MAX_SIN_ATENDER: "5" })).toMatchObject({
      dias: 7,
      maxCasos: 20,
      maxSinAtender: 5,
    });
  });

  it.each([
    ["SOMBRA_DIAS", "0"],
    ["SOMBRA_DIAS", "abc"],
    ["SOMBRA_MAX_CASOS", "-1"],
    ["SOMBRA_MAX_SIN_ATENDER", "2.5"],
  ])("un %s inválido («%s») lanza en vez de ignorarse", (nombre, valor) => {
    expect(() => leerEntornoDeCasos({ ...base, [nombre]: valor })).toThrow(new RegExp(nombre));
  });
});

describe("nombreDeArchivo", () => {
  it("crm-AAAA-MM-DD-HHmm.jsonl con la hora de Caracas", () => {
    expect(nombreDeArchivo(AHORA)).toBe("crm-2026-11-29-1200.jsonl");
    // 02:30 UTC del 30/11 sigue siendo el 29/11 22:30 en Caracas.
    expect(nombreDeArchivo(new Date("2026-11-30T02:30:00.000Z"))).toBe("crm-2026-11-29-2230.jsonl");
  });
});

describe("agruparRafagas", () => {
  const c = (ms: number, texto: string | null = "x"): MensajeDeCrm => ({ ms, de: "cliente", texto });
  const s = (ms: number): MensajeDeCrm => ({ ms, de: "seba", texto: "ok" });

  it("junta los mensajes del cliente seguidos y la respuesta del CRM corta la ráfaga", () => {
    const r = agruparRafagas([c(0, "a"), c(MIN, "b"), s(2 * MIN), c(3 * MIN, "c")]);
    expect(r.map((x) => x.textos)).toEqual([["a", "b"], ["c"]]);
    expect(r[0]).toMatchObject({ desde: 0, hasta: 1, msInicio: 0 });
  });

  it("un hueco de exactamente 10 minutos sigue siendo la misma ráfaga; de 10 minutos y un poco, no", () => {
    expect(agruparRafagas([c(0, "a"), c(10 * MIN, "b")]).map((x) => x.textos)).toEqual([["a", "b"]]);
    expect(agruparRafagas([c(0, "a"), c(10 * MIN + 1, "b")]).map((x) => x.textos)).toEqual([["a"], ["b"]]);
  });

  it("un mensaje sin texto (una foto sin pie) sostiene la ráfaga pero no aporta línea", () => {
    const r = agruparRafagas([c(0, "a"), c(MIN, null), c(2 * MIN, "b")]);
    expect(r).toHaveLength(1);
    expect(r[0].textos).toEqual(["a", "b"]);
  });
});

describe("generarCasos — casos venta", () => {
  it("corta en la PRIMERA ráfaga que calza con lo vendido, no en la última", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta());
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 1, sinAtender: 0, ventasSinCorte: 0, ventasSinChat: 0 });

    const [caso] = lineas(escritos[0].contenido);
    expect(caso.fuente).toBe("venta");
    expect(caso.rafaga).toEqual(["tienen pastillas de freno?", "para la sbr"]);
    expect(caso.esperado).toEqual({ productosValidos: ["A-001"] });
    // Sin categoría: el catálogo no tiene familias.
    expect(JSON.stringify(caso)).not.toContain("categoria");
  });

  it("el historial es TODO lo anterior al corte (hasta con lo de antes de la ventana), en orden, con su autor y haceMin desde el inicio de la ráfaga", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta());
    await generarCasos(d);
    const [caso] = lineas(escritos[0].contenido);
    const historial = caso.historial as { de: string; texto: string; haceMin: number }[];
    expect(historial.map((h) => [h.de, h.texto])).toEqual([
      ["cliente", "hola, tienen aceite?"],
      ["asesor", "Dime"],
      ["cliente", "Buenas tardes"],
      ["seba", "Hola, ¿en qué te ayudo?"],
    ]);
    // De 15:00 del 25/11 a 12:00 del 24/11 = 27 h.
    expect(historial[0].haceMin).toBe(27 * 60);
    expect(historial[3].haceMin).toBe(4 * 60 + 59);
  });

  it("el historial se limita a los 40 mensajes más cercanos al corte", async () => {
    const tablas = escenarioDeVenta();
    const viejos = Array.from({ length: 60 }, (_, i) => asesor(`v${i}`, "conv-1", iso(t("2026-11-25T14:00:00.000Z") - (60 - i) * MIN), `texto ${i}`));
    tablas.messages = [...(tablas.messages as Fila[]), ...viejos];
    const { deps: d, escritos } = deps(tablas);
    await generarCasos(d);
    const [caso] = lineas(escritos[0].contenido);
    const historial = caso.historial as { texto: string }[];
    expect(historial).toHaveLength(40);
    // Son los 40 más recientes: el último es la respuesta de Seba de las 10:01... o, si la hay, la última antes del corte.
    expect(historial.at(-1)?.texto).toBe("texto 59");
  });

  it("una ráfaga sin producto se salta, y una con producto que no es lo vendido tampoco calza", async () => {
    const tablas = escenarioDeVenta();
    tablas.messages = (tablas.messages as Fila[]).filter((m) => !["m5", "m6", "m8"].includes(m.id as string));
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 0, ventasSinCorte: 1 });
    expect(escritos[0].contenido.trim()).toBe("");
  });

  it("tolera el plural y las tildes entre lo que escribió el cliente y el nombre vendido", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [
      borrador("bor-a", "2026-11-27T20:00:00.000Z", ["B-002"]),
      // Sin conversation_id: se busca por el contacto.
      borrador("bor-b", "2026-11-27T21:00:00.000Z", ["C-003"], { conversation_id: null, contact_id: "ct-2", origen: "presupuesto" }),
    ];
    tablas.conversations = [
      { id: "conv-1", contact_id: "ct-1" },
      { id: "conv-2", contact_id: "ct-2" },
    ];
    tablas.messages = [
      cli("a1", "conv-1", "2026-11-26T10:00:00.000Z", "necesito amortiguadores"),
      cli("b1", "conv-2", "2026-11-26T11:00:00.000Z", "busco caliper de freno"),
    ];
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(2);
    const casos = lineas(escritos[0].contenido);
    expect(casos.map((c) => (c.esperado as { productosValidos: string[] }).productosValidos)).toEqual(expect.arrayContaining([["B-002"], ["C-003"]]));
  });

  it("solo mira las 72 h previas a la compra", async () => {
    const tablas = escenarioDeVenta();
    // Solo hay una ráfaga que calza y está 80 h antes de la compra (27/11 20:00 − 80 h = 24/11 12:00).
    tablas.messages = [cli("x1", "conv-1", "2026-11-24T12:00:00.000Z", "tienen pastillas de freno?")];
    const { deps: d } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 0, ventasSinCorte: 1 });

    // Y justo dentro (71 h antes) sí.
    tablas.messages = [cli("x1", "conv-1", iso(t("2026-11-27T20:00:00.000Z") - 71 * HORA), "tienen pastillas de freno?")];
    const dentro = await generarCasos(deps(tablas).deps);
    expect(dentro.venta).toBe(1);
  });

  it("una ráfaga posterior a la compra no cuenta (solo se leen mensajes hasta creado_en)", async () => {
    const tablas = escenarioDeVenta();
    tablas.messages = [cli("x1", "conv-1", "2026-11-28T10:00:00.000Z", "tienen pastillas de freno?")];
    const { deps: d, consultas } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(0);
    const delChat = consultas.find((c) => c.tabla === "messages");
    expect(delChat?.filtros).toContainEqual({ op: "lte", col: "created_at", val: "2026-11-27T20:00:00.000Z" });
  });

  it("una conversación aporta a lo sumo UN caso aunque tenga dos borradores", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [
      borrador("bor-1", "2026-11-27T20:00:00.000Z", ["A-001"]),
      borrador("bor-2", "2026-11-28T20:00:00.000Z", ["A-001"], { origen: "presupuesto" }),
    ];
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(1);
    expect(lineas(escritos[0].contenido)).toHaveLength(1);
  });

  it("un codprod sin producto se ignora, y un borrador con todos desconocidos se salta sin contar en ningún contador", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [
      // El más reciente: solo códigos que no están en `products` (o son un texto vacío / un null).
      borrador("bor-fantasma", "2026-11-28T20:00:00.000Z", ["ZZZ-999", "", "  ", null]),
      // Mezcla: el desconocido se ignora, el conocido (con espacios alrededor) sirve.
      borrador("bor-1", "2026-11-27T20:00:00.000Z", ["ZZZ-999", " A-001 "]),
    ];
    const { deps: d, escritos, consultas } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 1, ventasSinCorte: 0, ventasSinChat: 0 });
    const [caso] = lineas(escritos[0].contenido);
    expect(caso.esperado).toEqual({ productosValidos: ["A-001"] });
    // Los productos se leen por saint_code, sin los vacíos, recortados y sin repetir.
    const delCatalogo = consultas.find((c) => c.tabla === "products");
    const filtro = delCatalogo?.filtros.find((f) => f.col === "saint_code");
    expect(filtro?.op).toBe("in");
    expect([...(filtro?.val as string[])].sort()).toEqual(["A-001", "ZZZ-999"]);
  });

  it("un borrador solo con códigos desconocidos no es elegible: ni caso ni ventasSinCorte", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [borrador("bor-1", "2026-11-27T20:00:00.000Z", ["ZZZ-999"])];
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 0, ventasSinCorte: 0, ventasSinChat: 0 });
    expect(escritos[0].contenido.trim()).toBe("");
  });

  it("con varios productos vendidos, productosValidos trae todos los saint_code", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [borrador("bor-1", "2026-11-27T20:00:00.000Z", ["A-001", "B-002"])];
    const { deps: d, escritos } = deps(tablas);
    await generarCasos(d);
    const [caso] = lineas(escritos[0].contenido);
    expect((caso.esperado as { productosValidos: string[] }).productosValidos.sort()).toEqual(["A-001", "B-002"]);
  });

  it("las notas internas y los eventos de sistema no entran al historial; un mensaje sin texto tampoco", async () => {
    const tablas = escenarioDeVenta();
    tablas.messages = [
      ...(tablas.messages as Fila[]),
      msg("n1", "conv-1", "2026-11-25T12:00:00.000Z", "outbound", "agent", "NOTA INTERNA SECRETA", { is_internal_note: true }),
      msg("s1", "conv-1", "2026-11-25T12:30:00.000Z", "outbound", "system", "Se asignó a Fulano"),
      cli("f1", "conv-1", "2026-11-25T13:00:00.000Z", null, { message_type: "image" }),
    ];
    const { deps: d, escritos } = deps(tablas);
    await generarCasos(d);
    expect(escritos[0].contenido).not.toContain("NOTA INTERNA SECRETA");
    expect(escritos[0].contenido).not.toContain("Se asignó a Fulano");
  });

  it("respeta SOMBRA_MAX_CASOS tomando primero las compras más recientes", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [
      borrador("bor-a", "2026-11-27T20:00:00.000Z", ["B-002"]),
      borrador("bor-b", "2026-11-28T21:00:00.000Z", ["C-003"], { conversation_id: "conv-2", contact_id: "ct-2" }),
    ];
    tablas.conversations = [
      { id: "conv-1", contact_id: "ct-1" },
      { id: "conv-2", contact_id: "ct-2" },
    ];
    tablas.messages = [
      cli("a1", "conv-1", "2026-11-26T10:00:00.000Z", "necesito amortiguadores"),
      cli("b1", "conv-2", "2026-11-27T11:00:00.000Z", "busco caliper de freno"),
    ];
    const { deps: d, escritos } = deps(tablas, { maxCasos: 1 });
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(1);
    expect((lineas(escritos[0].contenido)[0].esperado as { productosValidos: string[] }).productosValidos).toEqual(["C-003"]);
  });

  it("pide a la RPC los borradores de los últimos SOMBRA_DIAS días (p_desde = ahora − días)", async () => {
    const { deps: d, llamadasRpc } = deps(escenarioDeVenta(), { dias: 12 });
    await generarCasos(d);
    expect(llamadasRpc).toEqual([{ nombre: "ventas_saint_para_reproduccion", args: { p_desde: iso(AHORA.getTime() - 12 * 24 * HORA) } }]);
  });

  it("la fecha de la compra es creado_en: un borrador anterior a p_desde no llega y no hay lectura de `orders`", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [borrador("bor-1", "2026-11-27T20:00:00.000Z", ["A-001"])];
    const { deps: d, consultas } = deps(tablas, { dias: 1 });
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(0);
    expect(consultas.some((c) => c.tabla === "orders" || c.tabla === "order_items")).toBe(false);
  });

  it("un carrito con conversation_id usa SOLO esa conversación, aunque el contacto tenga otras", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [borrador("bor-1", "2026-11-27T20:00:00.000Z", ["A-001"], { conversation_id: "conv-2", contact_id: "ct-1" })];
    tablas.conversations = [
      { id: "conv-1", contact_id: "ct-1" },
      { id: "conv-2", contact_id: "ct-1" },
    ];
    tablas.messages = [
      // La otra conversación del contacto también calza, y va PRIMERA: si se la mirara, ganaría.
      cli("o1", "conv-1", "2026-11-26T10:00:00.000Z", "pastillas de freno para la ybr"),
      cli("p1", "conv-2", "2026-11-26T10:00:00.000Z", "pastillas de freno para la sbr"),
    ];
    const { deps: d, escritos, consultas } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 1, ventasSinCorte: 0, ventasSinChat: 0 });
    expect(lineas(escritos[0].contenido).map((c) => c.rafaga)).toEqual([["pastillas de freno para la sbr"]]);
    // Ni se pregunta por las conversaciones del contacto ni se leen los mensajes de la otra.
    expect(consultas.some((c) => c.tabla === "conversations" && c.filtros.some((f) => f.col === "contact_id"))).toBe(false);
    expect(consultas.some((c) => c.tabla === "messages" && c.filtros.some((f) => f.col === "conversation_id" && f.val === "conv-1"))).toBe(false);
  });

  it("un presupuesto sin conversation_id y con contact_id busca las conversaciones de ese contacto", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [
      borrador("pre-1", "2026-11-27T20:00:00.000Z", ["A-001"], { origen: "presupuesto", conversation_id: null, contact_id: "ct-1" }),
    ];
    tablas.conversations = [
      { id: "conv-1", contact_id: "ct-1" },
      { id: "conv-9", contact_id: "ct-9" },
    ];
    tablas.messages = [
      cli("p1", "conv-1", "2026-11-26T10:00:00.000Z", "pastillas de freno para la sbr"),
      cli("z1", "conv-9", "2026-11-26T10:00:00.000Z", "pastillas de freno para la ybr"),
    ];
    const { deps: d, escritos, consultas } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 1, ventasSinChat: 0 });
    expect(lineas(escritos[0].contenido).map((c) => c.rafaga)).toEqual([["pastillas de freno para la sbr"]]);
    const delContacto = consultas.find((c) => c.tabla === "conversations" && c.filtros.some((f) => f.col === "contact_id"));
    expect(delContacto?.filtros).toContainEqual({ op: "in", col: "contact_id", val: ["ct-1"] });
  });

  it("un borrador sin conversation_id ni contact_id no tiene chat: suma a ventasSinChat y no es una venta sin corte", async () => {
    const tablas = escenarioDeVenta();
    tablas[CLAVE_RPC_VENTAS] = [borrador("sin-chat", "2026-11-27T20:00:00.000Z", ["A-001"], { conversation_id: null, contact_id: null })];
    const { deps: d, escritos, consultas } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 0, ventasSinCorte: 0, ventasSinChat: 1 });
    expect(escritos[0].contenido.trim()).toBe("");
    // Para esa venta no se leyó ningún mensaje.
    expect(consultas.some((c) => c.tabla === "messages")).toBe(false);
  });

  it("si la RPC falla, lanza con su mensaje y nombra la migración que falta aplicar (y no escribe nada)", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta(), {}, { errorRpc: "function public.ventas_saint_para_reproduccion does not exist" });
    const error = await generarCasos(d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/does not exist/);
    expect((error as Error).message).toMatch(/20261130010000_ventas_saint_para_reproduccion\.sql/);
    expect(escritos).toHaveLength(0);
  });
});

function escenarioSinAtender(): Record<string, Fila[]> {
  const hace = (dias: number) => iso(AHORA.getTime() - dias * 24 * HORA);
  const abierta = (id: string, ultimoCliente: string, extra: Fila = {}): Fila => ({
    id,
    contact_id: `ct-${id}`,
    status: "open",
    awaiting_reply: true,
    last_customer_message_at: ultimoCliente,
    ...extra,
  });
  return {
    contacts: [{ id: "ct-s1", phone: TELEFONO_1 }],
    products: PRODUCTOS,
    conversations: [
      abierta("s1", hace(3)),
      abierta("s2", hace(2)), // su última ráfaga es un saludo: sin producto
      abierta("s3", hace(10)), // fuera de los 7 días
      abierta("s4", hace(1), { status: "closed" }),
      abierta("s5", hace(1), { awaiting_reply: false }),
      abierta("s6", hace(1)), // última ráfaga con producto, tras una vieja con otra cosa
    ],
    messages: [
      cli("s1a", "s1", hace(3), "busco bujia ngk"),
      cli("s2a", "s2", hace(2), "hola buenas tardes"),
      cli("s3a", "s3", hace(10), "busco bujia ngk"),
      cli("s4a", "s4", hace(1), "busco bujia ngk"),
      cli("s5a", "s5", hace(1), "busco bujia ngk"),
      cli("s6a", "s6", hace(1.5), "hola"),
      seba("s6b", "s6", hace(1.4), "Hola, ¿en qué te ayudo?"),
      cli("s6c", "s6", hace(1), "tienen filtro de aceite?"),
      cli("s6d", "s6", iso(AHORA.getTime() - 24 * HORA + MIN), "para la sbr"),
    ],
  };
}

describe("generarCasos — casos sin_atender", () => {
  it("exige conversación abierta, awaiting_reply, último mensaje de los últimos 7 días y un grupo de producto en su última ráfaga", async () => {
    const { deps: d, escritos, consultas } = deps(escenarioSinAtender());
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 0, sinAtender: 2 });
    const casos = lineas(escritos[0].contenido);
    expect(casos.every((c) => c.fuente === "sin_atender")).toBe(true);
    expect(casos.map((c) => (c.rafaga as string[]).join(" | ")).sort()).toEqual(["busco bujia ngk", "tienen filtro de aceite? | para la sbr"].sort());
    expect(casos.every((c) => JSON.stringify(c.esperado) === "{}")).toBe(true);

    const filtros = consultas.find((c) => c.tabla === "conversations")?.filtros ?? [];
    expect(filtros).toContainEqual({ op: "eq", col: "status", val: "open" });
    expect(filtros).toContainEqual({ op: "eq", col: "awaiting_reply", val: true });
    expect(filtros).toContainEqual({ op: "gte", col: "last_customer_message_at", val: iso(AHORA.getTime() - 7 * 24 * HORA) });
  });

  it("la última ráfaga es la que cuenta: el historial trae lo anterior", async () => {
    const { deps: d, escritos } = deps(escenarioSinAtender());
    await generarCasos(d);
    const s6 = lineas(escritos[0].contenido).find((c) => (c.rafaga as string[])[0] === "tienen filtro de aceite?");
    expect((s6?.historial as { texto: string }[]).map((h) => h.texto)).toEqual(["hola", "Hola, ¿en qué te ayudo?"]);
  });

  it("respeta SOMBRA_MAX_SIN_ATENDER", async () => {
    const { deps: d } = deps(escenarioSinAtender(), { maxSinAtender: 1 });
    const resultado = await generarCasos(d);
    expect(resultado.sinAtender).toBe(1);
  });

  it("una conversación que ya aportó un caso de venta no se repite como sin_atender", async () => {
    const tablas = escenarioDeVenta();
    const sin = escenarioSinAtender();
    // conv-1 también está abierta y esperando, y su última ráfaga («pastillas de freno por favor») traería producto.
    const conv1 = (tablas.conversations as Fila[]).map((c) => ({ ...c, status: "open", awaiting_reply: true, last_customer_message_at: iso(AHORA.getTime() - 24 * HORA) }));
    tablas.conversations = [...conv1, ...(sin.conversations as Fila[]).filter((c) => c.id === "s1")];
    tablas.messages = [...(tablas.messages as Fila[]), ...(sin.messages as Fila[]).filter((m) => m.conversation_id === "s1")];
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado).toMatchObject({ venta: 1, sinAtender: 1 });
    const casos = lineas(escritos[0].contenido);
    expect(casos.filter((c) => c.fuente === "sin_atender").map((c) => c.rafaga)).toEqual([["busco bujia ngk"]]);
    const ids = casos.map((c) => c.id as string);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("generarCasos — salida", () => {
  it("el jsonl lo parsea arnes-turnos-v2.caso sin error, con ids únicos y las fuentes nuevas", async () => {
    const tablas = escenarioDeVenta();
    const sin = escenarioSinAtender();
    tablas.conversations = [...(tablas.conversations as Fila[]), ...(sin.conversations as Fila[])];
    tablas.messages = [...(tablas.messages as Fila[]), ...(sin.messages as Fila[])];
    const { deps: d, escritos } = deps(tablas);
    const resultado = await generarCasos(d);
    expect(resultado.venta).toBe(1);
    expect(resultado.sinAtender).toBe(2);

    const casos = parseCasos(escritos[0].contenido, "crm.jsonl");
    expect(casos).toHaveLength(3);
    expect(casos.map((c) => c.fuente).sort()).toEqual(["sin_atender", "sin_atender", "venta"]);
    expect(casos.find((c) => c.fuente === "venta")?.esperado.productosValidos).toEqual(["A-001"]);
    expect(casos.find((c) => c.fuente === "venta")?.esperado.categoria).toBeUndefined();
    for (const c of casos) expect(c.id).toMatch(/^(venta|sin-atender)-[0-9a-f]{10}$/);
  });

  it("escribe en privado/seba-v2/crm-<fecha>.jsonl y devuelve la ruta y los conteos", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta());
    const resultado = await generarCasos(d);
    expect(escritos).toHaveLength(1);
    expect(escritos[0].ruta.replace(/\\/g, "/")).toBe("privado/seba-v2/crm-2026-11-29-1200.jsonl");
    expect(resultado.archivo.replace(/\\/g, "/")).toBe("privado/seba-v2/crm-2026-11-29-1200.jsonl");
    expect(Object.keys(resultado).sort()).toEqual(["archivo", "sinAtender", "venta", "ventasSinChat", "ventasSinCorte"]);
  });

  it("ningún id contiene dígitos de los teléfonos de los fixtures, y el código ni siquiera lee la tabla de contactos", async () => {
    const tablas = escenarioDeVenta();
    const sin = escenarioSinAtender();
    tablas.conversations = [...(tablas.conversations as Fila[]), ...(sin.conversations as Fila[])];
    tablas.messages = [...(tablas.messages as Fila[]), ...(sin.messages as Fila[])];
    const { deps: d, escritos, consultas } = deps(tablas);
    await generarCasos(d);
    const ids = lineas(escritos[0].contenido).map((c) => c.id as string);
    for (const telefono of [TELEFONO_1, TELEFONO_2]) {
      const digitos = telefono.replace(/\D/g, "");
      for (const id of ids) {
        expect(id).not.toContain(digitos);
        expect(id).not.toContain(digitos.slice(-7));
      }
    }
    expect(consultas.some((c) => c.tabla === "contacts")).toBe(false);
    expect(JSON.stringify(consultas)).not.toContain("phone");
  });

  it("el id del caso de venta es estable: el mismo chat y el mismo borrador dan el mismo id", async () => {
    const a = deps(escenarioDeVenta());
    const b = deps(escenarioDeVenta());
    await generarCasos(a.deps);
    await generarCasos(b.deps);
    expect(lineas(a.escritos[0].contenido)[0].id).toBe(lineas(b.escritos[0].contenido)[0].id);
  });

  it("si la base no responde al leer los productos, lanza con qué no pudo leer (no deja un archivo a medias)", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta());
    const roto = {
      rpc: () => Promise.resolve({ data: escenarioDeVenta()[CLAVE_RPC_VENTAS], error: null }),
      from() {
        const consulta = {
          select: () => consulta,
          in: () => Promise.resolve({ data: null, error: { message: "boom" } }),
        };
        return consulta;
      },
    };
    await expect(generarCasos({ ...d, lector: roto as never })).rejects.toThrow(/productos.*boom/);
    expect(escritos).toHaveLength(0);
  });

  it("si la base no responde al leer los chats sin atender, lanza igual (no deja un archivo a medias)", async () => {
    const { deps: d, escritos } = deps(escenarioDeVenta());
    const roto = {
      rpc: () => Promise.resolve({ data: [], error: null }),
      from() {
        const consulta = {
          select: () => consulta,
          eq: () => consulta,
          gte: () => consulta,
          order: () => consulta,
          range: () => Promise.resolve({ data: null, error: { message: "boom" } }),
        };
        return consulta;
      },
    };
    await expect(generarCasos({ ...d, lector: roto as never })).rejects.toThrow(/sin atender.*boom/);
    expect(escritos).toHaveLength(0);
  });
});
