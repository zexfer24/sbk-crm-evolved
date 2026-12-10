import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CONVERSATIONS_PAGE_SIZE,
  INBOX_PAGE_SIZE,
  fetchBoardConversations,
  fetchConversation,
  fetchConversations,
} from "@/lib/data";
import { freeformWindowCutoff } from "@/lib/dashboard";
import { cursorAfterPage } from "@/lib/inbox-paging";

// ---------------------------------------------------------------------------
// Fake de SupabaseClient para la cadena de fetchConversations
// (`.from().select().order().range()`), que devuelve rebanadas reales del
// arreglo según el rango pedido. Reproduce el tope de filas de PostgREST:
// sin `.range()`, una respuesta se corta en silencio y las conversaciones
// más viejas desaparecen de la bandeja sin ningún error.
// ---------------------------------------------------------------------------

interface RangeCall {
  from: number;
  to: number;
}

function makeRow(index: number) {
  return {
    id: `conv-${index}`,
    instagram_channel_id: null as string | null,
    status: "open" as const,
    assigned_agent_id: null as string | null,
    // Columna generada: la calcula Postgres a partir de los dos timestamps.
    awaiting_reply: false,
    // Real, no generada: vive en `messages`. La mantiene el trigger de
    // inserción y dice si de acá salió alguna respuesta alguna vez.
    has_reply: false,
    unread_count: 0,
    manually_unread: false,
    ai_enabled: true,
    deal_status: null,
    deal_closed_at: null,
    deal_payment_proof_url: null,
    order: null,
    deal_verified: false,
    deal_verified_at: null,
    deal_verified_by: null,
    deal_payment_method: null,
    deal_closed_by: null,
    last_customer_message_at: null as string | null,
    last_message_at: new Date(2024, 0, 1, 0, 0, index).toISOString() as string | null,
    // La "última respuesta real" (T0.1/T0.2, 5/9/2026): por defecto nadie
    // respondió todavía, como toda fila recién creada.
    last_reply_at: null as string | null,
    last_reply_sender: null as "agent" | "ai" | null,
    last_message_preview: `preview ${index}`,
    last_message_direction: null,
    last_message_status: null,
    created_at: new Date(2024, 0, 1, 0, 0, index).toISOString(),
    journey_stage: null,
    intent: null,
    active_tool: null,
    welcome_sent_at: null,
    // El área a la que la IA derivó el caso (16/11/2026, píldora «Área»).
    // `null` = sin área, como toda fila antes de que alguien la escriba.
    escalation_area: null as string | null,
    contact: {
      id: `contact-${index}`,
      phone_number: `5840000${index}` as string | null,
      instagram_username: null as string | null,
      display_name: `Cliente ${index}`,
      profile_name: null,
      avatar_url: null,
      cedula_type: null,
      cedula_number: null,
      state: null,
      city: null,
      address: null,
      contact_tags: [],
    },
    channel: {
      id: "canal-1",
      label: "Principal",
      phone_number: "584120000000",
      phone_number_id: "pnid",
      status: "connected" as const,
    },
    assigned_agent: null,
  };
}

type Row = ReturnType<typeof makeRow>;

interface SortSpec {
  column: string;
  ascending: boolean;
  nullsFirst: boolean;
}

/**
 * Divide una expresión de `.or()` por sus comas de nivel superior, sin
 * partir las que quedan dentro de un `and(...)` anidado ni las que vinieran
 * dentro de un literal entrecomillado (los timestamps con cursor no traen
 * comas, pero sí `+` y `:` — la comilla es lo único que hay que respetar acá).
 */
function splitTopLevel(clause: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuotes = false;
  let current = "";
  for (let i = 0; i < clause.length; i++) {
    const ch = clause[i];
    if (ch === '"' && clause[i - 1] !== "\\") inQuotes = !inQuotes;
    if (!inQuotes) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

interface Cond {
  column: string;
  op: string;
  value: string;
}

/** `columna.operador.valor`, con el valor opcionalmente entrecomillado (`pgrstLiteral`). */
function parseCondition(raw: string): Cond {
  const firstDot = raw.indexOf(".");
  const column = raw.slice(0, firstDot);
  const rest = raw.slice(firstDot + 1);
  const secondDot = rest.indexOf(".");
  const op = rest.slice(0, secondDot);
  let value = rest.slice(secondDot + 1);
  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return { column, op, value };
}

function compareCell(cell: unknown, value: string): number {
  if (typeof cell === "number") {
    const num = Number(value);
    return cell < num ? -1 : cell > num ? 1 : 0;
  }
  const str = String(cell);
  return str < value ? -1 : str > value ? 1 : 0;
}

function evalCond(row: Row, cond: Cond): boolean {
  const cell = (row as Record<string, unknown>)[cond.column];
  switch (cond.op) {
    case "is":
      if (cond.value === "null") return cell == null;
      if (cond.value === "true") return cell === true;
      return cell === cond.value;
    case "eq":
      return cell != null && compareCell(cell, cond.value) === 0;
    case "lt":
      return cell != null && compareCell(cell, cond.value) < 0;
    case "lte":
      return cell != null && compareCell(cell, cond.value) <= 0;
    case "gt":
      return cell != null && compareCell(cell, cond.value) > 0;
    // T1 (8/9/2026): el corte de "hoy" (`since`) es el primer filtro de este
    // archivo que emite `.gte.` — hasta ahora el fake solo conocía `lte`/`gt`.
    case "gte":
      return cell != null && compareCell(cell, cond.value) >= 0;
    default:
      throw new Error(`operador "${cond.op}" no soportado por el fake de .or()`);
  }
}

/**
 * Un término de nivel superior: una condición sola, o `and(...)` de varias.
 *
 * RECURSIVO a propósito: `orExpression` (src/lib/ai/pgrst.ts) produce
 * `and(a,and(b,c))` al distribuir dos disyunciones (por ejemplo `unreadOnly`
 * × el cursor de continuación) — cada término del `and(...)` externo puede
 * ser a su vez otro `and(...)`. Un desarmado de un solo nivel manda ese
 * término anidado a `evalCond` con una columna corrupta (`"and(last_message_at"`)
 * y `evalCond` devuelve `false` en silencio: filtraría de más sin que ningún
 * test lo notara.
 */
function evalTerm(row: Row, term: string): boolean {
  if (term.startsWith("and(") && term.endsWith(")")) {
    const inner = term.slice(4, -1);
    return splitTopLevel(inner).every((raw) => evalTerm(row, raw));
  }
  // Negación al estilo PostgREST (`columna.not.operador.valor`): la emite el
  // cursor ascendente en zona nula (T1.3, "Más antiguas", 5/9/2026) con
  // `last_message_at.not.is.null` para cruzar hacia la zona con fecha, que en
  // ese orden queda DESPUÉS de la nula. Ningún cursor descendente la necesita
  // (ver `data.ts`), así que hasta esta tarea el fake no la entendía.
  const negado = term.match(/^([a-zA-Z_]+)\.not\.(.+)$/);
  if (negado) {
    const [, column, resto] = negado;
    return !evalCond(row, parseCondition(`${column}.${resto}`));
  }
  return evalCond(row, parseCondition(term));
}

function compareRows(a: Row, b: Row, sorts: SortSpec[]): number {
  for (const { column, ascending, nullsFirst } of sorts) {
    const av = (a as Record<string, unknown>)[column];
    const bv = (b as Record<string, unknown>)[column];
    const aNull = av == null;
    const bNull = bv == null;
    if (aNull && bNull) continue;
    if (aNull) return nullsFirst ? -1 : 1;
    if (bNull) return nullsFirst ? 1 : -1;
    if (av === bv) continue;
    const lt = (av as string) < (bv as string);
    if (ascending) return lt ? -1 : 1;
    return lt ? 1 : -1;
  }
  return 0;
}

function createFakeSupabase(rows: Row[], onRange?: (callIndex: number) => void) {
  const calls: RangeCall[] = [];
  const filters: { op: string; column: string; value: unknown }[] = [];

  // Builder encadenable como el de PostgREST: los filtros y los `.order()`
  // solo se ANOTAN (predicados diferidos, no un `current: Row[]` que se va
  // filtrando de inmediato) — la evaluación real ocurre recién en
  // `.range()`, sobre el estado de `rows` EN ESE INSTANTE. Es a propósito:
  // PostgREST resuelve filtro+rango como una sola consulta atómica contra el
  // estado de la base al momento de la petición, no como pasos de cliente
  // que se van aplicando uno a uno según se arma la cadena. Con filtrado
  // inmediato, `onRange` mutando la fila llegaría siempre tarde para afectar
  // a SU PROPIA página (la cadena de filtros de esa página ya se evaluó
  // antes de llegar a `.range()`) y el reordenamiento/cierre a mitad de
  // camino nunca se reproduciría en el fake.
  function builder(preds: Array<(row: Row) => boolean>, sorts: SortSpec[]) {
    return {
      order(column: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
        const ascending = opts?.ascending ?? true;
        const nullsFirst = opts?.nullsFirst ?? ascending;
        return builder(preds, [...sorts, { column, ascending, nullsFirst }]);
      },
      neq(column: string, value: unknown) {
        filters.push({ op: "neq", column, value });
        return builder(
          [...preds, (row) => (row as Record<string, unknown>)[column] !== value],
          sorts
        );
      },
      eq(column: string, value: unknown) {
        filters.push({ op: "eq", column, value });
        return builder(
          [...preds, (row) => (row as Record<string, unknown>)[column] === value],
          sorts
        );
      },
      is(column: string, value: unknown) {
        filters.push({ op: "is", column, value });
        return builder(
          [...preds, (row) => ((row as Record<string, unknown>)[column] ?? null) === value],
          sorts
        );
      },
      // `.not(columna, "is", null)` de PostgREST (píldora «Área», 16/11/2026):
      // solo se entiende el operador `is`, el único que la bandeja emite así.
      not(column: string, operator: string, value: unknown) {
        if (operator !== "is") {
          throw new Error(`operador "${operator}" no soportado por el fake de .not()`);
        }
        filters.push({ op: "not.is", column, value });
        return builder(
          [...preds, (row) => ((row as Record<string, unknown>)[column] ?? null) !== value],
          sorts
        );
      },
      in(column: string, values: unknown[]) {
        filters.push({ op: "in", column, value: values });
        return builder(
          [...preds, (row) => values.includes((row as Record<string, unknown>)[column])],
          sorts
        );
      },
      gt(column: string, value: unknown) {
        filters.push({ op: "gt", column, value });
        return builder(
          [
            ...preds,
            (row) => {
              const cell = (row as Record<string, unknown>)[column];
              return cell != null && cell > (value as string);
            },
          ],
          sorts
        );
      },
      lte(column: string, value: unknown) {
        filters.push({ op: "lte", column, value });
        return builder(
          [
            ...preds,
            (row) => {
              const cell = (row as Record<string, unknown>)[column];
              return cell != null && cell <= (value as string);
            },
          ],
          sorts
        );
      },
      // Fake mínimo de `.or()`: entiende las cláusulas que emite `orExpression`
      // (src/lib/ai/pgrst.ts) — condiciones sueltas `columna.operador.valor`
      // y `and(...)` anidado, valores opcionalmente entrecomillados con
      // `pgrstLiteral` — para lo que se prueba acá, no PostgREST en general.
      or(clause: string) {
        filters.push({ op: "or", column: "", value: clause });
        const terms = splitTopLevel(clause);
        return builder(
          [...preds, (row) => terms.some((term) => evalTerm(row, term))],
          sorts
        );
      },
      range(from: number, to: number) {
        // Se invoca ANTES de registrar la llamada y ANTES de evaluar los
        // predicados: mutar en `onRange(1)` es "la tabla cambió entre la
        // página interna 1 y la 2", y esa mutación tiene que quedar visible
        // para el filtrado de ESTA MISMA petición (la que está a punto de
        // resolver), tal como pasaría contra una base real.
        onRange?.(calls.length);
        calls.push({ from, to });
        const filtered = rows.filter((row) => preds.every((pred) => pred(row)));
        const sorted = filtered.sort((a, b) => compareRows(a, b, sorts));
        return Promise.resolve({ data: sorted.slice(from, to + 1), error: null });
      },
    };
  }

  const selects: string[] = [];

  const client = {
    from() {
      return {
        select(query: string) {
          selects.push(query);
          return builder([], []);
        },
      };
    },
  };

  return { client: client as unknown as SupabaseClient, calls, filters, selects };
}

describe("fetchConversations", () => {
  /**
   * Este es el fallo que no avisa: PostgREST corta la respuesta en su tope de
   * filas y devuelve `error: null`. La bandeja se ve normal, solo que sin las
   * conversaciones más viejas. `fetchMessages` ya se defendía de esto; la
   * lista de conversaciones no.
   */
  it("pagina hasta traerlas todas cuando hay más filas que el tope de una página", async () => {
    const total = CONVERSATIONS_PAGE_SIZE + 250;
    const { client, calls } = createFakeSupabase(
      Array.from({ length: total }, (_, i) => makeRow(i))
    );

    const result = await fetchConversations(client);

    expect(result).toHaveLength(total);
    expect(calls.length).toBeGreaterThan(1);
  });

  /**
   * La bandeja no necesita el histórico completo para pintar la lista: pide
   * las más recientes y con eso arma la pantalla. Traer de más cuesta una
   * consulta con siete joins por fila y un payload que viaja entero al
   * navegador en cada carga.
   */
  it("respeta el tope pedido y resuelve con una sola consulta", async () => {
    const { client, calls } = createFakeSupabase(
      Array.from({ length: 5000 }, (_, i) => makeRow(i))
    );

    const result = await fetchConversations(client, { limit: 200 });

    expect(result).toHaveLength(200);
    expect(calls).toEqual([{ from: 0, to: 199 }]);
  });

  /** Un tope mayor que lo que existe no debe inventar páginas vacías de más. */
  it("se detiene cuando la página vuelve incompleta", async () => {
    const { client, calls } = createFakeSupabase(
      Array.from({ length: 10 }, (_, i) => makeRow(i))
    );

    const result = await fetchConversations(client);

    expect(result).toHaveLength(10);
    expect(calls).toHaveLength(1);
  });

  /**
   * Bajar por la bandeja tiene que costar una página.
   *
   * El cursor (última fila de la página anterior) reemplazó al `offset` de
   * posición el 29/8/2026: pide "lo que sigue después de esta fila" en vez
   * de "la fila número N", así que un reordenamiento en el medio no le
   * afecta (ver el bloque "reordenamiento durante la paginación" más abajo).
   */
  it("con cursor pide solo la página siguiente, filtrando por el valor de la última fila recibida", async () => {
    const rows = Array.from({ length: 200 }, (_, i) => makeRow(i));
    const { client, calls, filters } = createFakeSupabase(rows);

    // La página anterior terminó en conv-170 (índice 170 de 0..199, la fila
    // número 30 en el orden descendente): ese es el cursor con el que se
    // pide la siguiente.
    const cursor = { lastMessageAt: rows[170].last_message_at, id: "conv-170" };

    const result = await fetchConversations(client, { cursor, limit: 30 });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value:
        `last_message_at.lt."${cursor.lastMessageAt}",` +
        `and(last_message_at.eq."${cursor.lastMessageAt}",id.lt."conv-170"),` +
        `last_message_at.is.null`,
    });
    expect(calls).toEqual([{ from: 0, to: 29 }]);
    expect(result).toHaveLength(30);
    // Todo lo que sigue al cursor en el orden descendente: conv-169..conv-140.
    expect(result[0].id).toBe("conv-169");
    expect(result[29].id).toBe("conv-140");
  });

  /**
   * El tablero y el roster piden solo el trabajo vivo: su costo depende de la
   * carga del día, no de cuántos meses de histórico acumule el CRM.
   */
  it("con activeOnly deja lo cerrado en la base, no lo filtra el navegador", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => makeRow(i));
    rows[3] = { ...rows[3], status: "closed" as never };
    const { client, filters } = createFakeSupabase(rows);

    const result = await fetchConversations(client, { activeOnly: true });

    expect(filters).toContainEqual({ op: "neq", column: "status", value: "closed" });
    expect(result).toHaveLength(9);
  });

  /**
   * El tablero y Control de IA piden TODO el trabajo abierto de una vez para
   * contar por etapa y por asesor: cientos de filas, y cada campo se paga en
   * cada una. Medido: 320,9 KB por petición. Lo que no cuentan ni pintan no
   * puede viajar — sobre todo `contact_tags(tag:tags(...))`, que PostgREST
   * resuelve con un lateral por fila.
   */
  it("la fila del tablero no arrastra ni la vista previa ni las etiquetas", async () => {
    const { client, selects } = createFakeSupabase([makeRow(0)]);

    await fetchBoardConversations(client, { activeOnly: true });

    const select = selects[0];
    expect(select).not.toContain("contact_tags");
    expect(select).not.toContain("last_message_preview");
    expect(select).not.toContain("last_message_status");
    expect(select).not.toContain("avatar_url");
    // Pero sí lo que el recorrido necesita para ubicar la conversación.
    expect(select).toContain("journey_stage");
    expect(select).toContain("assigned_agent");
  });

  it("la fila de la bandeja sí las lleva: pinta una línea de chat", async () => {
    const { client, selects } = createFakeSupabase([makeRow(0)]);

    await fetchConversations(client, { limit: 30 });

    expect(selects[0]).toContain("contact_tags");
    expect(selects[0]).toContain("last_message_preview");
  });

  it("acota el canal antes del límite y conserva la identidad sin teléfono", async () => {
    const instagram = makeRow(1);
    instagram.instagram_channel_id = "sbk-instagram";
    instagram.contact.phone_number = null;
    instagram.contact.instagram_username = "maria.rojas";
    const { client, calls } = createFakeSupabase([instagram, makeRow(2)]);

    const [dm] = await fetchConversations(client, { canal: "instagram", limit: 1 });
    expect(dm).toMatchObject({
      id: "conv-1",
      canal: "instagram",
      contact: { phoneNumber: "", instagramUsername: "maria.rojas" },
    });
    expect(calls).toEqual([{ from: 0, to: 0 }]);

    const [wa] = await fetchConversations(client, { canal: "whatsapp", limit: 1 });
    expect(wa).toMatchObject({ id: "conv-2", canal: "whatsapp" });
    const mezcladas = await fetchConversations(client, { canal: "todos" });
    expect(mezcladas.map((fila) => fila.canal)).toEqual(["whatsapp", "instagram"]);
  });

  it("abre un DM con su propio buzón aunque no tenga relación de WhatsApp", async () => {
    const base = makeRow(3);
    const instagram_channel = {
      id: "sbk-instagram",
      label: "Instagram SBK",
      status: "connected",
    };
    const fila = {
      ...base,
      channel: null,
      instagram_channel,
      instagram_channel_id: instagram_channel.id,
      contact: { ...base.contact, phone_number: null, instagram_username: "ana.motos" },
    };
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: fila, error: null }) }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(fetchConversation(client, fila.id)).resolves.toMatchObject({
      canal: "instagram",
      channel: instagram_channel,
      contact: { phoneNumber: "", instagramUsername: "ana.motos" },
    });
  });

  /**
   * T0.2 del plan "La bandeja que no pierde" (5/9/2026): la "última respuesta
   * real" (T0.1, migración 20260905010000) tiene que viajar en las dos filas
   * de lista —tablero y bandeja comparten `CONVERSATION_BOARD_COLUMNS`— y el
   * mapeo la conserva CRUDA, sin pasar por `new Date` (igual que el resto de
   * fechas de esta fila).
   */
  it("last_reply_at/last_reply_sender viajan en el select y el mapeo los conserva crudos", async () => {
    const conRespuesta = {
      ...makeRow(0),
      last_reply_at: "2026-09-04T10:00:00.000Z",
      last_reply_sender: "agent" as const,
    };
    const { client: clientTablero, selects: selectsTablero } = createFakeSupabase([conRespuesta]);
    const { client: clientBandeja, selects: selectsBandeja } = createFakeSupabase([conRespuesta]);

    const [tablero] = await fetchBoardConversations(clientTablero, { activeOnly: true });
    const [bandeja] = await fetchConversations(clientBandeja, { limit: 30 });

    expect(selectsTablero[0]).toContain("last_reply_at");
    expect(selectsTablero[0]).toContain("last_reply_sender");
    expect(selectsBandeja[0]).toContain("last_reply_at");
    expect(selectsBandeja[0]).toContain("last_reply_sender");

    expect(tablero.lastReplyAt).toBe("2026-09-04T10:00:00.000Z");
    expect(tablero.lastReplySender).toBe("agent");
    expect(bandeja.lastReplyAt).toBe("2026-09-04T10:00:00.000Z");
    expect(bandeja.lastReplySender).toBe("agent");
  });

  it("sin respuesta todavía, las dos columnas nuevas mapean a null", async () => {
    const { client } = createFakeSupabase([makeRow(0)]);

    const [fila] = await fetchConversations(client, { limit: 30 });

    expect(fila.lastReplyAt).toBeNull();
    expect(fila.lastReplySender).toBeNull();
  });

  /**
   * `neverRepliedOnly` sigue existiendo en esta capa como herramienta
   * disponible, aunque ningún filtro de la bandeja la use hoy: la
   * segmentación real de la píldora "Pendientes" es por ventana de 24 h
   * (`pendingWindow`, ver los tests de abajo y `inbox-sections.ts`), no por
   * `has_reply` — ese campo es vitalicio y probarlo como corte de "sin
   * atender" vació la píldora en producción el 28/8/2026. Acá solo se
   * confirma que la opción sigue traduciéndose al filtro correcto en
   * PostgREST.
   */
  it("con neverRepliedOnly, pregunta a la base también por has_reply", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => makeRow(i));
    rows[0] = { ...rows[0], awaiting_reply: true };
    rows[1] = { ...rows[1], awaiting_reply: true, assigned_agent_id: "ana" };
    rows[2] = { ...rows[2], awaiting_reply: true, status: "closed" as never };
    rows[3] = { ...rows[3], awaiting_reply: true, has_reply: true };
    const { client, filters } = createFakeSupabase(rows);

    const result = await fetchConversations(client, {
      activeOnly: true,
      unassignedOnly: true,
      awaitingReplyOnly: true,
      neverRepliedOnly: true,
    });

    expect(filters).toContainEqual({ op: "eq", column: "awaiting_reply", value: true });
    expect(filters).toContainEqual({ op: "eq", column: "has_reply", value: false });
    expect(filters).toContainEqual({ op: "is", column: "assigned_agent_id", value: null });
    expect(filters).toContainEqual({ op: "neq", column: "status", value: "closed" });
    expect(result.map((c) => c.id)).toEqual(["conv-0"]);
  });

  /**
   * `.in()` con lista vacía no es una consulta válida en PostgREST, y acá
   * además significa «nada que buscar»: se resuelve sin ir a la red.
   */
  it("con una lista vacía de ids o contactos responde vacío sin consultar", async () => {
    const { client, calls } = createFakeSupabase(
      Array.from({ length: 10 }, (_, i) => makeRow(i))
    );

    expect(await fetchConversations(client, { contactIds: [] })).toEqual([]);
    expect(await fetchConversations(client, { ids: [] })).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  /**
   * "No leídas": el mismo predicado que `isUnread` (inbox-sections.ts) y que
   * el índice parcial de la migración 20260828030000, sin condición de
   * estado a propósito — una conversación cerrada con mensajes sin leer
   * sigue sin leer.
   */
  it("con unreadOnly emite el OR de unread_count/manually_unread y deja lo cerrado con algo sin leer", async () => {
    const rows = [
      { ...makeRow(0), unread_count: 3 }, // sin leer por contador
      { ...makeRow(1), unread_count: 0, manually_unread: true }, // sin leer a mano
      { ...makeRow(2), unread_count: 0, manually_unread: false }, // leído
      {
        ...makeRow(3),
        unread_count: 2,
        status: "closed" as never,
      }, // cerrada con mensajes sin leer: sigue contando
    ];
    const { client, filters } = createFakeSupabase(rows);

    const result = await fetchConversations(client, { unreadOnly: true });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value: "unread_count.gt.0,manually_unread.is.true",
    });
    expect(result.map((c) => c.id).sort()).toEqual(["conv-0", "conv-1", "conv-3"]);
  });

  /**
   * "Mías": sin condición de estado, a propósito — es cola y archivo
   * personal a la vez (paridad con `InboxCounts.mine`).
   */
  it("con assignedTo emite eq(assigned_agent_id, id) y deja lo cerrado asignado a ese perfil", async () => {
    const rows = [
      { ...makeRow(0), assigned_agent_id: "ana" },
      { ...makeRow(1), assigned_agent_id: "beto" },
      { ...makeRow(2), assigned_agent_id: "ana", status: "closed" as never },
    ];
    const { client, filters } = createFakeSupabase(rows);

    const result = await fetchConversations(client, { assignedTo: "ana" });

    expect(filters).toContainEqual({ op: "eq", column: "assigned_agent_id", value: "ana" });
    expect(result.map((c) => c.id).sort()).toEqual(["conv-0", "conv-2"]);
  });

  /**
   * La píldora «Área» (16/11/2026, rework de Seba v2): `escalation_area` se
   * resuelve contra la base como «Mías» resuelve `assigned_agent_id`.
   */
  describe("escalationArea (píldora «Área»)", () => {
    const rows = () => [
      { ...makeRow(0), escalation_area: "pagos" },
      { ...makeRow(1), escalation_area: "ventas" },
      { ...makeRow(2), escalation_area: null },
      { ...makeRow(3), escalation_area: "pagos" },
    ];

    it("con un área concreta emite eq(escalation_area, área) y devuelve solo esa área", async () => {
      const { client, filters } = createFakeSupabase(rows());

      const result = await fetchConversations(client, { escalationArea: "pagos" });

      expect(filters).toContainEqual({ op: "eq", column: "escalation_area", value: "pagos" });
      expect(result.map((c) => c.id).sort()).toEqual(["conv-0", "conv-3"]);
    });

    it('con "todas" emite not(escalation_area, is, null) y devuelve las que tienen cualquier área', async () => {
      const { client, filters } = createFakeSupabase(rows());

      const result = await fetchConversations(client, { escalationArea: "todas" });

      expect(filters).toContainEqual({ op: "not.is", column: "escalation_area", value: null });
      expect(filters.some((f) => f.op === "eq" && f.column === "escalation_area")).toBe(false);
      expect(result.map((c) => c.id).sort()).toEqual(["conv-0", "conv-1", "conv-3"]);
    });

    it("sin la opción no filtra por escalation_area", async () => {
      const { client, filters } = createFakeSupabase(rows());

      const result = await fetchConversations(client, {});

      expect(filters.some((f) => f.column === "escalation_area")).toBe(false);
      expect(result).toHaveLength(4);
    });

    it("el select de la lista pide escalation_area y el mapper entrega escalationArea", async () => {
      const { client, selects } = createFakeSupabase(rows());

      const result = await fetchConversations(client, {});

      expect(selects[0]).toContain("escalation_area");
      const byId = new Map(result.map((c) => [c.id, c.escalationArea]));
      expect(byId.get("conv-0")).toBe("pagos");
      expect(byId.get("conv-2")).toBeNull();
    });

    it("un área desconocida en la base se trata como sin área", async () => {
      const { client } = createFakeSupabase([{ ...makeRow(0), escalation_area: "cobranzas" }]);

      const result = await fetchConversations(client, {});

      expect(result[0].escalationArea).toBeNull();
    });
  });

  describe("reordenamiento durante la paginación (bug de producción, 29/8/2026)", () => {
    /**
     * Reproduce el bug confirmado en producción: la píldora "Todos" pagina
     * con `offset`. Si una conversación fuera de las dos primeras páginas
     * recibe un mensaje y sube al tope mientras el asesor sigue bajando la
     * lista, todas las de abajo se corren una posición — la página
     * siguiente, pedida por `offset`, salta justo la fila que cruzó el borde
     * y esa fila no vuelve nunca (`mergeById` deduplica lo que llega, no
     * recupera lo que jamás se pidió). Producción reordenaba ~3 veces/minuto.
     *
     * ROJO confirmado antes de esta prueba (con `{ offset: 30, limit: 30 }`
     * en vez de `{ cursor, limit: 30 }` para la página 2, el camino que
     * usaba `crm-shell.tsx:184-187`):
     *
     *   AssertionError: expected [ 'conv-40' ] to deeply equal []
     *
     * `conv-40` es la fila en la posición 59 original: al subir `conv-29` al
     * tope, todo lo de encima de su posición vieja se corre una fila hacia
     * abajo, y `offset: 30` —que cuenta posiciones, no valores— deja de
     * llegar hasta ella.
     */
    it("con cursor, una fila que sube al tope no hace perder ninguna fila de la ventana ya recorrida", async () => {
      const total = 100;
      const initialRows = Array.from({ length: total }, (_, i) => makeRow(i));
      const { client } = createFakeSupabase(initialRows);

      // Página 1: las 30 más recientes (índices 99..70) — la carga inicial
      // de la bandeja.
      const page1 = await fetchConversations(client, { limit: 30 });

      // Las posiciones 0-59 originales, antes de que nada se mueva: índices
      // 99..40, 60 filas.
      const originalTop60Ids = Array.from({ length: 60 }, (_, i) => `conv-${99 - i}`);

      // Mientras el asesor sigue bajando, la fila de la posición ~70 (índice
      // 29, en la página 3) recibe un mensaje: sube al tope.
      const rowThatJumps = initialRows.find((r) => r.id === "conv-29")!;
      rowThatJumps.last_message_at = new Date(2030, 0, 1).toISOString();

      // Página 2 por cursor: la última fila que se vio, no una posición.
      const cursor = cursorAfterPage(page1)!;
      const page2 = await fetchConversations(client, { cursor, limit: 30 });

      const seen = new Set(page1.map((c) => c.id));
      const union = [...page1, ...page2.filter((c) => !seen.has(c.id))];
      const unionIds = new Set(union.map((c) => c.id));

      const faltantes = originalTop60Ids.filter((id) => !unionIds.has(id));
      expect(faltantes).toEqual([]);
    });

    /**
     * 3 empates reales de `last_message_at` conviven en 1.851 filas de
     * producción (29/8/2026): el cursor NECESITA desempatar por `id`, o dos
     * filas con la misma fecha en el borde de página pueden repetirse o
     * perderse entre una página y la siguiente.
     */
    it("con empates de last_message_at en el borde de página, el desempate por id no pierde ni repite filas", async () => {
      const rows = Array.from({ length: 40 }, (_, i) => makeRow(i));
      // Posiciones 29/30/31 (índices 10/9/8, ya que el orden descendente
      // hace pos = 39 - índice) comparten la misma fecha: cruzan justo el
      // borde de una página de 30.
      const fechaEmpate = rows[10].last_message_at;
      rows[9] = { ...rows[9], last_message_at: fechaEmpate };
      rows[8] = { ...rows[8], last_message_at: fechaEmpate };
      const { client } = createFakeSupabase(rows);

      const page1 = await fetchConversations(client, { limit: 30 });
      const cursor = cursorAfterPage(page1)!;
      const page2 = await fetchConversations(client, { cursor, limit: 30 });

      const page1Ids = page1.map((c) => c.id);
      const page2Ids = page2.map((c) => c.id);

      // Ninguna repetida entre página 1 y 2.
      expect(page1Ids.filter((id) => page2Ids.includes(id))).toEqual([]);
      // Ninguna perdida: las 40 filas están, entre las dos páginas.
      expect(new Set([...page1Ids, ...page2Ids]).size).toBe(40);
      expect(page1Ids).toHaveLength(30);
      expect(page2Ids).toHaveLength(10);
    });

    /**
     * Las filas sin `last_message_at` ordenan al final (`nulls last`). El
     * cursor tiene que poder cruzar de la zona con fecha a la zona nula:
     * sin el tercer término del predicado (`last_message_at.is.null`), esas
     * filas quedarían inalcanzables desde cualquier página con cursor
     * no-nulo.
     */
    it("el cursor cruza de la zona con fecha a la zona nula y trae todas las filas sin fecha", async () => {
      const conFecha = Array.from({ length: 20 }, (_, i) => makeRow(i));
      const sinFecha = Array.from({ length: 15 }, (_, i) => ({
        ...makeRow(1000 + i),
        id: `conv-null-${i}`,
        last_message_at: null,
      }));
      const rows = [...conFecha, ...sinFecha];
      const { client } = createFakeSupabase(rows);

      const page1 = await fetchConversations(client, { limit: 20 });
      // La página 1 agota la zona con fecha: sus 20 filas son exactamente
      // `conFecha`, en orden descendente.
      expect(page1.map((c) => c.id).sort()).toEqual(
        conFecha.map((r) => r.id).sort()
      );

      const cursor = cursorAfterPage(page1)!;
      const page2 = await fetchConversations(client, { cursor, limit: 20 });

      expect(page2.map((c) => c.id).sort()).toEqual(sinFecha.map((r) => r.id).sort());
      expect(page2.every((c) => c.lastMessageAt === null)).toBe(true);
    });
  });

  describe("recorrido interno multipágina (continuación por cursor)", () => {
    /**
     * EL ROJO PRINCIPAL. `fetchBoardConversations`/`fetchConversations` sin
     * `limit` (el tablero, Control de IA) recorren internamente varias
     * páginas de `CONVERSATIONS_PAGE_SIZE`. Antes del 29/8/2026 cada vuelta
     * pedía `range(rows.length, rows.length + pageSize - 1)`: una posición
     * sobre un conjunto que se mueve entre peticiones. Si una fila SALE del
     * conjunto activo entre la página interna 1 y la 2 (acá, `conv-1249` se
     * cierra justo ahí), todo lo que queda por debajo de su posición vieja
     * se corre una fila hacia arriba en el conjunto YA filtrado — y la
     * página 2, pedida por posición, salta exactamente la fila que quedó en
     * el borde (`conv-249`) sin que ninguna otra página vuelva a pedirla:
     * pérdida silenciosa, sin error.
     */
    it("la fila del borde no se pierde cuando otra fila sale del conjunto activo entre páginas internas", async () => {
      const total = 1250;
      const filas = Array.from({ length: total }, (_, i) => makeRow(i));
      const { client } = createFakeSupabase(filas, (callIndex) => {
        if (callIndex === 1) {
          filas.find((r) => r.id === "conv-1249")!.status = "closed" as never;
        }
      });

      const result = await fetchBoardConversations(client, { activeOnly: true });
      const ids = result.map((c) => c.id);

      expect(ids).toContain("conv-249");
      expect(new Set(ids).size).toBe(1250);
    });

    /**
     * El límite exacto sigue funcionando con el nuevo `range(0, pageSize-1)`
     * en cada vuelta: cada página interna pide desde 0 sobre el conjunto ya
     * restringido por el cursor de continuación, no desde una posición
     * acumulada.
     */
    it("respeta el límite exacto y cada página interna empieza en range(0, …)", async () => {
      const total = 2500;
      const filas = Array.from({ length: total }, (_, i) => makeRow(i));
      const { client, calls } = createFakeSupabase(filas);

      const result = await fetchConversations(client, { limit: 1200 });

      expect(calls).toEqual([
        { from: 0, to: 999 },
        { from: 0, to: 199 },
      ]);
      expect(new Set(result.map((c) => c.id)).size).toBe(1200);
      expect(result[0].id).toBe("conv-2499");
      expect(result[1199].id).toBe("conv-1300");
      expect(cursorAfterPage(result)).toEqual({
        lastMessageAt: result[1199].lastMessageAt,
        id: result[1199].id,
      });
    });

    /**
     * La continuación interna reemplaza al cursor de entrada (acá no hay
     * ninguno) y se distribuye junto con `unreadOnly` en un solo `.or()`,
     * igual que ya se prueba para el cursor de entrada más arriba. Los
     * timestamps con microsegundos (`ceros a la izquierda`, sin pasar por
     * `Date`) verifican que la continuación viaja con el string crudo, no
     * con algo redondeado.
     *
     * Este test EXIGE el `evalTerm` recursivo del Paso 1: el segundo `.or()`
     * cruza `unreadOnly` (2 términos) con el cursor (3 términos, uno de
     * ellos ya un `and(...)` en sí mismo) — el término del medio queda como
     * `and(unread_i,and(last_message_at.eq...,id.lt...))`, dos niveles de
     * anidado. Un `evalTerm` de un solo nivel manda ese `and(...)` interno a
     * `evalCond` con una columna corrupta y lo descarta en silencio.
     */
    it("la continuación hereda el predicado distribuido con unreadOnly y conserva el timestamp crudo", async () => {
      const total = 1100;
      const filas = Array.from({ length: total }, (_, i) => ({
        ...makeRow(i),
        unread_count: 1,
        last_message_at: `2026-08-29T10:00:00.${String(i).padStart(6, "0")}+00:00`,
      }));
      const { client, filters } = createFakeSupabase(filas);

      const result = await fetchConversations(client, { unreadOnly: true });

      const orFilters = filters.filter((f) => f.op === "or");
      expect(orFilters[0]).toEqual({
        op: "or",
        column: "",
        value: "unread_count.gt.0,manually_unread.is.true",
      });

      // conv-100 es la última fila de la página 1 (1000 filas, de conv-1099
      // a conv-100 en orden descendente): el cursor de continuación retoma
      // justo después de ella.
      const cursorRow = filas.find((r) => r.id === "conv-100")!;
      const dateLiteral = `"${cursorRow.last_message_at}"`;
      const cursorTerms = [
        `last_message_at.lt.${dateLiteral}`,
        `and(last_message_at.eq.${dateLiteral},id.lt."conv-100")`,
        `last_message_at.is.null`,
      ];
      const expectedSegundoOr = ["unread_count.gt.0", "manually_unread.is.true"]
        .flatMap((termino) => cursorTerms.map((c) => `and(${termino},${c})`))
        .join(",");

      expect(orFilters[1]).toEqual({ op: "or", column: "", value: expectedSegundoOr });
      expect(result).toHaveLength(1100);
      expect(result[0].lastMessageAt).toBe(filas.find((r) => r.id === "conv-1099")!.last_message_at);
    });

    /**
     * Límite aceptado, documentado acá con honestidad: una fila que SUBE al
     * tope entre páginas internas (recibe un mensaje nuevo) queda por
     * encima de todo lo ya recorrido — el cursor de continuación, forward
     * only, no vuelve para atrás a buscarla. Es el mismo límite que ya
     * tiene el cursor externo entre cargas (`inbox-paging.ts`): esa fila
     * llega por realtime o en la carga siguiente, no en esta. Lo que SÍ
     * corrige esta entrega es que ya no se entrega dos veces la fila del
     * borde antiguo (acá, `conv-250`, que la posición vieja repetía en la
     * página 2 del código posicional).
     */
    it("una fila que sube al tope entre páginas internas no se entrega dos veces", async () => {
      const total = 1250;
      const filas = Array.from({ length: total }, (_, i) => makeRow(i));
      const { client } = createFakeSupabase(filas, (callIndex) => {
        if (callIndex === 1) {
          filas.find((r) => r.id === "conv-100")!.last_message_at = new Date(2030, 0, 1).toISOString();
        }
      });

      const result = await fetchConversations(client);
      const ids = result.map((c) => c.id);

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toContain("conv-249");
      expect(result).toHaveLength(1249);
      expect(ids).not.toContain("conv-100");
    });

    /**
     * Red de seguridad, no reproduce un bug conocido: el barrido interno
     * tiene que poder cruzar de la zona con fecha a la zona nula Y seguir
     * paginando DENTRO de la zona nula (rama `else` del cursor —
     * `cursorFromRow` con `lastMessageAt: null` —, sin cobertura hasta esta
     * entrega).
     */
    it("cruza a la zona nula y sigue paginando dentro de ella con el predicado de la rama nula", async () => {
      const conFecha = Array.from({ length: 1000 }, (_, i) => makeRow(i));
      const sinFecha = Array.from({ length: 1100 }, (_, i) => ({
        ...makeRow(10000 + i),
        id: `conv-null-${String(i).padStart(4, "0")}`,
        last_message_at: null as string | null,
      }));
      const filas = [...conFecha, ...sinFecha];
      const { client, filters } = createFakeSupabase(filas);

      const result = await fetchConversations(client);

      expect(result).toHaveLength(2100);
      expect(result.slice(1000).every((c) => c.lastMessageAt === null)).toBe(true);

      const orFilters = filters.filter((f) => f.op === "or");
      expect(orFilters[1]).toEqual({
        op: "or",
        column: "",
        value: `and(last_message_at.is.null,id.lt."conv-null-0100")`,
      });
    });
  });

  describe("pendingWindow", () => {
    const AHORA = Date.parse("2026-08-28T12:00:00.000Z");
    const CUTOFF = freeformWindowCutoff(AHORA);

    function conFecha(index: number, lastCustomerMessageAt: string | null) {
      return { ...makeRow(index), last_customer_message_at: lastCustomerMessageAt };
    }

    const DESPUES_DEL_CORTE = new Date(Date.parse(CUTOFF) + 1000).toISOString();
    const ANTES_DEL_CORTE = new Date(Date.parse(CUTOFF) - 1000).toISOString();

    /**
     * `"fresh"` es lo que sigue dentro de la ventana de 24 h: se le puede
     * escribir texto libre ahora mismo. El operador es `gt`, no `gte` —igual
     * que `withinFreeformWindow` (src/lib/dashboard.ts) y que
     * `fetchBacklogCounts` más abajo en este mismo archivo—, así que el
     * instante exacto del corte NO cuenta como "fresh".
     */
    it('con pendingWindow "fresh" emite gt(last_customer_message_at, cutoff) y deja solo lo que sigue dentro de la ventana', async () => {
      const rows = [
        conFecha(0, DESPUES_DEL_CORTE), // dentro de la ventana
        conFecha(1, CUTOFF), // exactamente el corte: no es "mayor que"
        conFecha(2, ANTES_DEL_CORTE), // fuera de la ventana
        conFecha(3, null), // sin fecha de cliente
      ];
      const { client, filters } = createFakeSupabase(rows);

      const result = await fetchConversations(client, { pendingWindow: "fresh", now: AHORA });

      expect(filters).toContainEqual({ op: "gt", column: "last_customer_message_at", value: CUTOFF });
      expect(result.map((c) => c.id)).toEqual(["conv-0"]);
    });

    /**
     * `"stale"` es el complemento exacto de `"fresh"`: todo lo que no siga
     * dentro de la ventana, incluido lo que no tiene fecha de cliente — falla
     * cerrado, mismo criterio que `withinFreeformWindow` y que la partición
     * de `buildInboxSections` (src/lib/inbox-sections.ts). Va por `.or()`
     * porque PostgREST no tiene un "not gt" directo con soporte de null.
     */
    it('con pendingWindow "stale" emite el corte invertido con .or() e incluye lo sin fecha de cliente', async () => {
      const rows = [
        conFecha(0, DESPUES_DEL_CORTE), // dentro de la ventana: queda fuera de "stale"
        conFecha(1, CUTOFF), // exactamente el corte: stale
        conFecha(2, ANTES_DEL_CORTE), // fuera de la ventana: stale
        conFecha(3, null), // sin fecha de cliente: stale (falla cerrado)
      ];
      const { client, filters } = createFakeSupabase(rows);

      const result = await fetchConversations(client, { pendingWindow: "stale", now: AHORA });

      expect(filters).toContainEqual({
        op: "or",
        column: "",
        value: `last_customer_message_at.lte.${CUTOFF},last_customer_message_at.is.null`,
      });
      expect(result.map((c) => c.id).sort()).toEqual(["conv-1", "conv-2", "conv-3"]);
    });

    /**
     * `pendingWindow` ya no tiene consumidor en la bandeja (la píldora
     * "Pendientes" salió en la reforma del 28/8/2026; queda disponible como
     * `neverRepliedOnly`), pero mientras exista tiene que poder combinarse
     * con `limit` como cualquier otro filtro.
     */
    /**
     * D1 del plan "Nada sin leer, un solo catálogo y la factura Saint"
     * (18/9/2026): "habló hoy" **o** "no leída" — antes de esta fecha el
     * grupo tenía solo los dos primeros términos (T1 del plan "Seis
     * frentes del buzón", 8/9/2026) y una conversación sin leer con último
     * mensaje de ayer no pasaba el corte de "hoy". El grupo se combina con
     * `pendingWindow`/`unreadOnly`/`escalatedOnly`/el cursor en el MISMO
     * `.or()` (`orExpression`, `src/lib/ai/pgrst.ts`) — acá alcanza con
     * verlo solo, sin nada más que combinar.
     */
    it('con since emite el OR de cuatro términos ("habló hoy" o "no leída")', async () => {
      const rows = [
        conFecha(0, ANTES_DEL_CORTE),
        { ...makeRow(1), last_message_at: null as string | null },
      ];
      const { client, filters } = createFakeSupabase(rows);

      await fetchConversations(client, { since: "2026-09-08T04:00:00.000Z" });

      expect(filters).toContainEqual({
        op: "or",
        column: "",
        value:
          'last_message_at.gte."2026-09-08T04:00:00.000Z",' +
          'and(last_message_at.is.null,created_at.gte."2026-09-08T04:00:00.000Z"),' +
          "unread_count.gt.0,manually_unread.is.true",
      });
    });

    it('pendingWindow "stale" respeta el limit explícito', async () => {
      const rows = Array.from({ length: 10 }, (_, i) => conFecha(i, ANTES_DEL_CORTE));
      const { client, calls } = createFakeSupabase(rows);

      const result = await fetchConversations(client, {
        pendingWindow: "stale",
        now: AHORA,
        limit: 3,
      });

      expect(result).toHaveLength(3);
      expect(calls).toEqual([{ from: 0, to: 2 }]);
    });
  });
});

/**
 * T1.2 del plan "Bandeja que no pierde" (4/9/2026, scroll infinito, F7): sube
 * `INBOX_PAGE_SIZE` de 30 a 50 — con 30, el margen adelantado del
 * `IntersectionObserver` (`rootMargin: "0px 0px 150% 0px"` en
 * inbox-sidebar.tsx) alcanzaba a pedir la SEGUNDA página antes de que la
 * primera terminara de pintarse en pantallas altas, encadenando cargas de
 * más. El símbolo lo consumen `pillQueryOptions` (inbox-sidebar.tsx, con su
 * propio mock en inbox-sidebar.test.tsx sincronizado a mano al mismo valor)
 * y la siembra de `page.tsx`/`crm-shell.tsx`; acá se prueba contra la fuente
 * real —sin mockear `@/lib/data`— que el valor que de verdad gobierna la
 * paginación es 50, y que ese número viaja hasta el `.range()` real de
 * `fetchConversations` y no solo hasta un mock desincronizado.
 */
describe("INBOX_PAGE_SIZE", () => {
  it("vale 50 y es el límite real que fetchConversations aplica en una sola consulta", async () => {
    expect(INBOX_PAGE_SIZE).toBe(50);

    const { client, calls } = createFakeSupabase(
      Array.from({ length: 5000 }, (_, i) => makeRow(i))
    );

    const result = await fetchConversations(client, { limit: INBOX_PAGE_SIZE });

    expect(result).toHaveLength(INBOX_PAGE_SIZE);
    expect(calls).toEqual([{ from: 0, to: INBOX_PAGE_SIZE - 1 }]);
  });
});

/**
 * T1.3 del plan "Bandeja que no pierde" (5/9/2026): la píldora "Más
 * antiguas" pide la conversación más vieja de TODA la base, no solo invierte
 * en memoria las ~30 filas ya cargadas. `order: "oldest"` da vuelta el orden
 * base (`last_message_at asc nulls first, id asc`) y el cursor de
 * continuación, que se arma distinto porque la zona nula cambia de lugar:
 * en descendente va al final, en ascendente va al principio — ver el
 * comentario de `order` en `FetchConversationsOptions` (src/lib/data.ts)
 * para el detalle completo, incluida la verificación contra PostgREST local.
 *
 * Los cuatro predicados de acá (desc/asc × fecha/nulo) capturan el `.or()`
 * LITERAL que arma cada combinación — los dos descendentes ya estaban
 * ejercitados de otra forma más arriba (paginación real, cruce de zona); acá
 * quedan los cuatro lado a lado, con el mismo cursor de entrada, para que se
 * lea de un vistazo que uno es el espejo exacto del otro.
 */
describe("fetchConversations — cursor con order: \"oldest\" (T1.3, píldora \"Más antiguas\")", () => {
  it('order "recent" (default) + cursor con fecha: last_message_at.lt/eq(...,id.lt)/is.null', async () => {
    const rows = [makeRow(0), makeRow(1)];
    const { client, filters } = createFakeSupabase(rows);
    const cursor = { lastMessageAt: rows[0].last_message_at, id: "conv-0" };

    await fetchConversations(client, { cursor });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value:
        `last_message_at.lt."${cursor.lastMessageAt}",` +
        `and(last_message_at.eq."${cursor.lastMessageAt}",id.lt."conv-0"),` +
        `last_message_at.is.null`,
    });
  });

  it('order "recent" (default) + cursor en zona nula (va al FINAL en desc): and(is.null,id.lt), sin más términos', async () => {
    const rows = [makeRow(0)];
    const { client, filters } = createFakeSupabase(rows);
    const cursor = { lastMessageAt: null, id: "conv-0" };

    await fetchConversations(client, { cursor });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value: `and(last_message_at.is.null,id.lt."conv-0")`,
    });
  });

  it('order "oldest" + cursor con fecha: last_message_at.gt/eq(...,id.gt), sin término de zona nula (ya quedó atrás)', async () => {
    const rows = [makeRow(0), makeRow(1)];
    const { client, filters } = createFakeSupabase(rows);
    const cursor = { lastMessageAt: rows[0].last_message_at, id: "conv-0" };

    await fetchConversations(client, { cursor, order: "oldest" });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value:
        `last_message_at.gt."${cursor.lastMessageAt}",` +
        `and(last_message_at.eq."${cursor.lastMessageAt}",id.gt."conv-0")`,
    });
  });

  it('order "oldest" + cursor en zona nula (va al PRINCIPIO en asc): and(is.null,id.gt) OR not.is.null, para cruzar hacia la zona con fecha', async () => {
    const rows = [makeRow(0)];
    const { client, filters } = createFakeSupabase(rows);
    const cursor = { lastMessageAt: null, id: "conv-0" };

    await fetchConversations(client, { cursor, order: "oldest" });

    expect(filters).toContainEqual({
      op: "or",
      column: "",
      value: `and(last_message_at.is.null,id.gt."conv-0"),last_message_at.not.is.null`,
    });
  });

  /**
   * No solo la cadena: acá se comprueba que el predicado ascendente de
   * verdad recorre las dos zonas en el orden correcto, igual que ya se
   * probaba para el descendente ("el cursor cruza de la zona con fecha a la
   * zona nula...", más arriba). La página 1 agota la zona nula (que en
   * ascendente va PRIMERO) y la página 2, por cursor, cruza hacia la zona
   * con fecha y la trae completa.
   */
  it('con order "oldest", el cursor agota primero la zona nula y luego cruza a la zona con fecha', async () => {
    const sinFecha = Array.from({ length: 15 }, (_, i) => ({
      ...makeRow(1000 + i),
      id: `conv-null-${String(i).padStart(2, "0")}`,
      last_message_at: null as string | null,
    }));
    const conFecha = Array.from({ length: 20 }, (_, i) => makeRow(i));
    const rows = [...sinFecha, ...conFecha];
    const { client } = createFakeSupabase(rows);

    const page1 = await fetchConversations(client, { limit: 15, order: "oldest" });
    expect(page1.map((c) => c.id).sort()).toEqual(sinFecha.map((r) => r.id).sort());
    expect(page1.every((c) => c.lastMessageAt === null)).toBe(true);

    const cursor = cursorAfterPage(page1)!;
    const page2 = await fetchConversations(client, { cursor, limit: 20, order: "oldest" });

    expect(page2.map((c) => c.id).sort()).toEqual(conFecha.map((r) => r.id).sort());
    expect(page2.every((c) => c.lastMessageAt !== null)).toBe(true);
  });
});
