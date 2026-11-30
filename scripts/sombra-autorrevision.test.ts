// ---------------------------------------------------------------------------
// Pruebas de `sombra-autorrevision.ts` (T7 de «Seba v2 entrena 48 h en la sombra»,
// 29/11/2026) con un cliente de Supabase FALSO: sin base, sin red, en la suite normal.
//
// El falso aplica de verdad `eq`/`gte`/`lte`/`in`/`order`/`range`/`limit` sobre unas
// tablas en memoria y REGISTRA cada operador con su columna y su valor, más los
// argumentos de `.range()`: un fake que se traga el operador deja pasar un filtro
// invertido (la lección de la revisión del 20/9/2026). El espía de solo lectura del
// arnés (`crearEspiaDeSoloLectura`) lo envuelve igual que en producción.
// ---------------------------------------------------------------------------
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { CatalogoDelBorrador } from "@/lib/seba2/autorrevision";
import { crearEspiaDeSoloLectura } from "./arnes-turnos-v2.espia";
import { correrAutorrevision, nombreDeArchivo, type FilaDeCorrida } from "./sombra-autorrevision";

type Fila = Record<string, unknown>;
interface Op {
  op: string;
  args: unknown[];
}
interface Consulta {
  tabla: string;
  ops: Op[];
}

function crearFake(tablas: Record<string, Fila[]>) {
  const consultas: Consulta[] = [];

  function construir(tabla: string) {
    const ops: Op[] = [];
    consultas.push({ tabla, ops });
    let unica: "single" | "maybeSingle" | null = null;
    const constructor: Record<string, unknown> = {};
    const anotar =
      (op: string) =>
      (...args: unknown[]) => {
        ops.push({ op, args });
        return constructor;
      };
    for (const op of ["select", "eq", "gte", "lte", "in", "order", "range", "limit"]) constructor[op] = anotar(op);
    constructor.single = () => {
      unica = "single";
      return constructor;
    };
    constructor.maybeSingle = () => {
      unica = "maybeSingle";
      return constructor;
    };
    constructor.then = (resolver: (r: unknown) => unknown, rechazar: (e: unknown) => unknown) => {
      let filas = [...(tablas[tabla] ?? [])];
      for (const { op, args } of ops) {
        if (op === "eq") filas = filas.filter((f) => f[args[0] as string] === args[1]);
        if (op === "gte") filas = filas.filter((f) => String(f[args[0] as string]) >= String(args[1]));
        if (op === "lte") filas = filas.filter((f) => String(f[args[0] as string]) <= String(args[1]));
        if (op === "in") filas = filas.filter((f) => (args[1] as unknown[]).includes(f[args[0] as string]));
      }
      for (const { op, args } of [...ops].reverse()) {
        if (op !== "order") continue;
        const columna = args[0] as string;
        const asc = (args[1] as { ascending?: boolean } | undefined)?.ascending !== false;
        filas.sort((a, b) => (String(a[columna]) < String(b[columna]) ? -1 : String(a[columna]) > String(b[columna]) ? 1 : 0) * (asc ? 1 : -1));
      }
      const rango = ops.find((o) => o.op === "range");
      if (rango) filas = filas.slice(rango.args[0] as number, (rango.args[1] as number) + 1);
      const tope = ops.find((o) => o.op === "limit");
      if (tope) filas = filas.slice(0, tope.args[0] as number);
      const resultado = unica ? { data: filas[0] ?? null, error: null } : { data: filas, error: null };
      return Promise.resolve(resultado).then(resolver, rechazar);
    };
    return constructor;
  }

  const cliente = { from: (tabla: string) => construir(tabla) };
  return {
    cliente,
    consultas,
    de: (tabla: string) => consultas.filter((c) => c.tabla === tabla),
  };
}

// ------------------------------- Fixtures ----------------------------------

const AHORA = new Date("2026-11-30T12:00:00.000Z");
const INICIO = "2026-11-29T12:00:00.000Z";
const DIA_MS = 86_400_000;

let contador = 0;
function iso(msDespuesDelInicio: number): string {
  return new Date(Date.parse(INICIO) + msDespuesDelInicio).toISOString();
}

const catalogoCon = (productId: string, extra: Partial<CatalogoDelBorrador> = {}): CatalogoDelBorrador => ({
  v: 1,
  consultas: [],
  cotizacion: [{ productId, nombre: "CASCO LS2 NEGRO", precioUsd: 50, precioBs: 2000, stock: 3, productoPedido: null }],
  busquedas: [{ caso: "con_existencia", productIds: [productId] }],
  pagoProductIds: [],
  ...extra,
});

/** Un borrador que cotizó `productId` sin ninguna falla. */
function borradorCotizado(productId: string, createdAt: string, over: Fila = {}): Fila {
  contador += 1;
  return {
    id: `draft-${String(contador).padStart(5, "0")}`,
    conversation_id: "conv-1",
    created_at: createdAt,
    rafaga: ["RAFAGA-SECRETA-CLIENTE precio casco ls2"],
    mensajes: [{ orden: 1, tipo: "texto", texto: "Te cotizo el casco.", origen: "modelo" }],
    herramientas: ["buscarRepuesto"],
    productos: [productId],
    guardas: [],
    contexto: { catalogo: catalogoCon(productId) },
    model: null,
    input_tokens: 0,
    output_tokens: 0,
    ...over,
  };
}

/** Un borrador que no tiene nada que revisar (saludo). */
function borradorMudo(createdAt: string, conversationId = "conv-1"): Fila {
  contador += 1;
  return {
    id: `mudo-${String(contador).padStart(5, "0")}`,
    conversation_id: conversationId,
    created_at: createdAt,
    rafaga: ["hola buenas"],
    mensajes: [{ orden: 1, tipo: "texto", texto: "¡Hola! ¿En qué te ayudo?", origen: "modelo" }],
    herramientas: [],
    productos: [],
    guardas: [],
    contexto: {},
    model: null,
    input_tokens: 0,
    output_tokens: 0,
  };
}

function baseDeTablas(extra: Record<string, Fila[]> = {}): Record<string, Fila[]> {
  return {
    agent_settings: [{ id: true, entrenamiento_inicio: INICIO, entrenamiento_reinicios: [] }],
    agent_shadow_drafts: [],
    shadow_reviews: [],
    conversations: [{ id: "conv-1", contact_id: "contacto-1" }],
    orders: [],
    products: [],
    model_pricing: [],
    seba_entrenamiento_corridas: [],
    ...extra,
  };
}

function armar(tablas: Record<string, Fila[]>) {
  const fake = crearFake(tablas);
  const espia = crearEspiaDeSoloLectura(fake.cliente, { rpcPermitidas: [] });
  const corridas: FilaDeCorrida[] = [];
  const archivos: { ruta: string; contenido: string }[] = [];
  return {
    fake,
    espia,
    corridas,
    archivos,
    deps: {
      lector: espia.cliente as unknown as SupabaseClient,
      escritor: {
        insertarCorrida: async (fila: FilaDeCorrida) => {
          corridas.push(fila);
        },
      },
      ahora: AHORA,
      escribirArchivo: async (ruta: string, contenido: string) => {
        archivos.push({ ruta, contenido });
      },
    },
  };
}

function orden(productId: string, purchasedAt: string): Fila {
  contador += 1;
  return { id: `orden-${contador}`, contact_id: "contacto-1", purchased_at: purchasedAt, order_items: [{ product_id: productId }] };
}

// -------------------------------- Pruebas ----------------------------------

describe("correrAutorrevision — lecturas", () => {
  it("pagina los borradores de a 500 y los reviews y conversaciones en lotes de 100", async () => {
    const borradores: Fila[] = [];
    for (let i = 0; i < 1200; i += 1) borradores.push(borradorMudo(iso(60_000 * (i + 1)), `conv-${i % 150}`));
    const tablas = baseDeTablas({
      agent_shadow_drafts: borradores,
      conversations: Array.from({ length: 150 }, (_, i) => ({ id: `conv-${i}`, contact_id: `contacto-${i}` })),
    });
    const { fake, deps, corridas } = armar(tablas);

    await correrAutorrevision(deps);

    const lecturas = fake.de("agent_shadow_drafts");
    expect(lecturas.map((c) => c.ops.find((o) => o.op === "range")?.args)).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
    ]);
    // El filtro de la ventana: desde el inicio del entrenamiento, ordenado por created_at.
    expect(lecturas[0].ops).toContainEqual({ op: "gte", args: ["created_at", INICIO] });
    expect(lecturas[0].ops).toContainEqual({ op: "order", args: ["created_at", { ascending: true }] });
    expect(corridas[0].resumen.borradores).toBe(1200);

    const reviews = fake.de("shadow_reviews").map((c) => (c.ops.find((o) => o.op === "in")?.args[1] as string[]).length);
    expect(reviews).toHaveLength(12);
    expect(Math.max(...reviews)).toBe(100);
    expect(reviews.reduce((a, b) => a + b, 0)).toBe(1200);

    const conv = fake.de("conversations").map((c) => (c.ops.find((o) => o.op === "in")?.args[1] as string[]).length);
    expect(conv).toEqual([100, 50]);
  });

  it("un borrador sin `catalogo` se revisa con null (no revienta) y su falla se cuenta", async () => {
    const viejo = borradorMudo(iso(60_000));
    viejo.mensajes = [{ orden: 1, tipo: "texto", texto: "Sí, tenemos ese casco disponible.", origen: "modelo" }];
    viejo.herramientas = ["buscarRepuesto"];
    viejo.contexto = { autorrevision: { v: 0 } };
    const { deps, corridas } = armar(baseDeTablas({ agent_shadow_drafts: [viejo] }));

    const r = await correrAutorrevision(deps);

    expect(corridas[0].resumen.falla).toBe(1);
    expect(corridas[0].resumen.porRegla).toEqual({ existencia_sin_busqueda: 1 });
    expect(r.resumen.aplica).toBe(1);
  });
});

describe("correrAutorrevision — contraste con las ventas", () => {
  const T = iso(2 * 3_600_000);

  async function ventaCon(ordenes: Fila[]) {
    const tablas = baseDeTablas({ agent_shadow_drafts: [borradorCotizado("P1", T)], orders: ordenes });
    const { deps, corridas } = armar(tablas);
    await correrAutorrevision(deps);
    return corridas[0].resumen.venta;
  }

  it("una venta ANTERIOR al borrador no cuenta", async () => {
    expect(await ventaCon([orden("P1", iso(3_600_000))])).toEqual({ aciertos: 0, discrepancias: 0 });
  });

  it("una venta a los 8 días no cuenta; a los 6 sí", async () => {
    const ocho = new Date(Date.parse(T) + 8 * DIA_MS).toISOString();
    const seis = new Date(Date.parse(T) + 6 * DIA_MS).toISOString();
    expect(await ventaCon([orden("P1", ocho)])).toEqual({ aciertos: 0, discrepancias: 0 });
    expect(await ventaCon([orden("P1", seis)])).toEqual({ aciertos: 1, discrepancias: 0 });
  });

  it("lo vendido distinto a lo cotizado es discrepancia", async () => {
    const dentro = new Date(Date.parse(T) + DIA_MS).toISOString();
    expect(await ventaCon([orden("OTRO", dentro)])).toEqual({ aciertos: 0, discrepancias: 1 });
  });

  it("solo cuenta la venta del contacto de ESA conversación y pide las ordenes desde el primer borrador", async () => {
    const dentro = new Date(Date.parse(T) + DIA_MS).toISOString();
    const ajena = { ...orden("P1", dentro), contact_id: "contacto-ajeno" };
    const tablas = baseDeTablas({ agent_shadow_drafts: [borradorCotizado("P1", T)], orders: [ajena] });
    const { fake, deps, corridas } = armar(tablas);
    await correrAutorrevision(deps);

    expect(corridas[0].resumen.venta).toEqual({ aciertos: 0, discrepancias: 0 });
    const lectura = fake.de("orders")[0];
    expect(lectura.ops).toContainEqual({ op: "in", args: ["contact_id", ["contacto-1"]] });
    expect(lectura.ops).toContainEqual({ op: "gte", args: ["purchased_at", T] });
  });
});

describe("correrAutorrevision — escritura y privacidad", () => {
  it("no intenta ninguna escritura en el espía y el escritor recibe UNA fila sin textos", async () => {
    const dudoso = borradorCotizado("P1", iso(3_600_000), {
      contexto: { catalogo: catalogoCon("P1", { consultas: [{ v: 2, query: "ZZZ-QUERY-DEL-CLIENTE", resultado: "sin_resultados" } as never] }) },
    });
    const falla = borradorMudo(iso(2 * 3_600_000));
    falla.mensajes = [{ orden: 1, tipo: "texto", texto: "Sí, tenemos ese casco disponible.", origen: "modelo" }];
    falla.herramientas = ["buscarRepuesto"];
    const { espia, deps, corridas } = armar(baseDeTablas({ agent_shadow_drafts: [dudoso, falla] }));

    await correrAutorrevision(deps);

    expect(espia.intentosDeEscritura()).toBe(0);
    expect(corridas).toHaveLength(1);
    const fila = corridas[0];
    expect(fila.tipo).toBe("autorrevision");
    const texto = JSON.stringify(fila.resumen);
    expect(texto).not.toContain("RAFAGA-SECRETA-CLIENTE");
    expect(texto).not.toContain("ZZZ-QUERY-DEL-CLIENTE");
    expect(texto).not.toContain("conv-1");
    expect(texto).not.toContain("tenemos ese casco");
    expect(fila.resumen).toMatchObject({
      version: 2,
      desde: INICIO,
      hasta: AHORA.toISOString(),
      borradores: 2,
      aplica: 2,
      falla: 1,
      dudoso: 1,
      limpio: 0,
      venta: { aciertos: 0, discrepancias: 0 },
    });
    expect(Object.keys(fila.resumen).sort()).toEqual(
      ["aplica", "borradores", "desde", "dudoso", "falla", "hasta", "humanas", "limpio", "muestra", "porRegla", "venta", "version"].sort()
    );
  });

  it("cuenta como humanas solo los reviews de borradores de búsqueda", async () => {
    const b = borradorCotizado("P1", iso(3_600_000));
    const mudo = borradorMudo(iso(2 * 3_600_000));
    const reviews = [
      { draft_id: b.id, veredicto: "igual", error_tipo: null, reviewed_at: iso(4 * 3_600_000) },
      { draft_id: mudo.id, veredicto: "igual", error_tipo: null, reviewed_at: iso(4 * 3_600_000) },
    ];
    const { deps, corridas } = armar(baseDeTablas({ agent_shadow_drafts: [b, mudo], shadow_reviews: reviews }));
    await correrAutorrevision(deps);
    expect(corridas[0].resumen.humanas).toBe(1);
  });

  it("calcula el costo como shadow_spend_today: tarifa exacta por modelo, sin tarifa no suma", async () => {
    const a = borradorMudo(iso(60_000));
    Object.assign(a, { model: "m1", input_tokens: 1_000_000, output_tokens: 500_000 });
    const b = borradorMudo(iso(120_000));
    Object.assign(b, { model: "sin-tarifa", input_tokens: 9_000_000, output_tokens: 9_000_000 });
    const pricing = [{ model: "m1", input_price_per_million: 2, output_price_per_million: 8 }];
    const { deps, corridas } = armar(baseDeTablas({ agent_shadow_drafts: [a, b], model_pricing: pricing }));

    const r = await correrAutorrevision(deps);

    expect(corridas[0].costo_usd).toBe(6);
    expect(r.costoUsd).toBe(6);
  });
});

describe("correrAutorrevision — entrenamiento y archivo", () => {
  it("sin entrenamiento_inicio falla con un mensaje claro", async () => {
    const tablas = baseDeTablas({ agent_settings: [{ id: true, entrenamiento_inicio: null, entrenamiento_reinicios: [] }] });
    const { deps, corridas, archivos } = armar(tablas);
    await expect(correrAutorrevision(deps)).rejects.toThrow("El entrenamiento no está iniciado (Control IA → Entrenamiento)");
    expect(corridas).toHaveLength(0);
    expect(archivos).toHaveLength(0);
  });

  it("con `desde` forzado corre aunque no haya inicio", async () => {
    const tablas = baseDeTablas({ agent_settings: [{ id: true, entrenamiento_inicio: null, entrenamiento_reinicios: [] }] });
    const { fake, deps, corridas } = armar(tablas);
    const forzado = "2026-11-30T00:00:00.000Z";
    await correrAutorrevision({ ...deps, desde: forzado });
    expect(corridas[0].resumen.desde).toBe(forzado);
    expect(fake.de("agent_shadow_drafts")[0].ops).toContainEqual({ op: "gte", args: ["created_at", forzado] });
  });

  it("escribe el reporte en privado/seba-v2/autorrevision-<fecha Caracas>.md con todas las secciones", async () => {
    const falla = borradorMudo(iso(2 * 3_600_000));
    falla.mensajes = [{ orden: 1, tipo: "texto", texto: "Sí, tenemos ese casco disponible.", origen: "modelo" }];
    falla.herramientas = ["buscarRepuesto"];
    falla.rafaga = ["x".repeat(400)];
    const a = borradorCotizado("P1", iso(3 * 3_600_000), {
      contexto: {
        catalogo: catalogoCon("P1", {
          consultas: [
            { v: 2, query: "Pastillas  de Freno", resultado: "sin_resultados", corregido: [{ original: "pastiyas", corregido: "pastillas" }] },
            { v: 2, query: "pastillas de FRENO", resultado: "sin_resultados", corregido: [{ original: "pastiyas", corregido: "pastillas" }] },
            { v: 2, query: "casco ls2", resultado: "con_existencia", corregido: null },
          ] as never,
        }),
      },
    });
    const dentro = new Date(Date.parse(iso(3 * 3_600_000)) + DIA_MS).toISOString();
    const tablas = baseDeTablas({
      agent_shadow_drafts: [falla, a],
      orders: [orden("P-VENDIDO", dentro)],
      products: [{ id: "P-VENDIDO", name: "ASIENTO SBR NEGRO" }],
    });
    const { deps, archivos, corridas } = armar(tablas);

    const r = await correrAutorrevision(deps);

    expect(archivos).toHaveLength(1);
    expect(archivos[0].ruta.replaceAll("\\", "/")).toMatch(/privado\/seba-v2\/autorrevision-2026-11-30-0800\.md$/);
    expect(r.archivo).toBe(archivos[0].ruta);
    const md = archivos[0].contenido;
    for (const seccion of [
      "## Estado del entrenamiento",
      "## Fallas",
      "## Discrepancias con ventas",
      "## Dudosos",
      "## Para revisión humana",
      "## Consultas sin resultado",
      "## Correcciones del corrector",
      "## Costo",
    ]) {
      expect(md).toContain(seccion);
    }
    expect(md).toContain("en_curso");
    expect(md).toContain("existencia_sin_busqueda");
    // La ráfaga se recorta a 200 caracteres.
    expect(md).toContain(`${"x".repeat(199)}…`);
    expect(md).not.toContain("x".repeat(201));
    // La discrepancia nombra lo vendido leyendo `products`.
    expect(md).toContain("ASIENTO SBR NEGRO");
    // Las consultas sin resultado se agrupan por query normalizada.
    expect(md).toMatch(/pastillas de freno.*2/);
    expect(md).toMatch(/pastiyas.*pastillas.*2/);
    // Los dos borradores están para revisión humana.
    expect(md).toContain(String(falla.id));
    // El resumen de la base NO lleva ninguna de esas cadenas.
    expect(JSON.stringify(corridas[0].resumen)).not.toContain("pastillas");
  });

  it("una reproducción reciente y posterior al reinicio quita la falta correspondiente", async () => {
    const corrida = {
      created_at: iso(20 * 3_600_000),
      tipo: "reproduccion",
      resumen: { fallas: 0, casosVenta: 10, ventaCotizados: 10, ventaAciertos: 10, descartados: 0 },
    };
    const sin = armar(baseDeTablas());
    await correrAutorrevision(sin.deps);
    expect(sin.archivos[0].contenido).toContain("Falta una reproducción contra ventas");

    const con = armar(baseDeTablas({ seba_entrenamiento_corridas: [corrida] }));
    await correrAutorrevision(con.deps);
    expect(con.archivos[0].contenido).not.toContain("Falta una reproducción contra ventas");
    expect(con.fake.de("seba_entrenamiento_corridas")[0].ops).toContainEqual({ op: "eq", args: ["tipo", "reproduccion"] });
  });
});

describe("nombreDeArchivo", () => {
  it("usa la hora de Caracas (UTC-4)", () => {
    expect(nombreDeArchivo(new Date("2026-11-30T03:05:00.000Z"))).toBe("autorrevision-2026-11-29-2305.md");
  });
});
