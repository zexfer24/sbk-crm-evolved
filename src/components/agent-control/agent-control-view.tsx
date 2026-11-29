"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, toast } from "@heroui/react";
import { BookOpen, Bot, Eye, GraduationCap, FlaskConical, KeyRound, Search, ShieldAlert, Sparkles, Users, Wrench, Zap } from "lucide-react";
import type { BacklogCounts } from "@/lib/data";
import { BUSINESS_NAME } from "@/lib/brand";
import type {
  Agent,
  AgentIntent,
  AgentSettings,
  AgentMetrics,
  AgentSuggestion,
  AgentTool,
  AgentTurn,
  AgentTurnAction,
  AiLesson,
  BoardConversation,
  CatalogLink,
  KnowledgeCategory,
  KnowledgeEntry,
  ModelPricing,
  ModelUsageSummary,
  Playbook,
  QuickReply,
  Tag,
  TokenUsageSummary,
  TurnCallsByPhase,
  WhatsappChannelHealth,
} from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import {
  fetchAgentSettings,
  fetchAgentSuggestions,
  fetchAgentTools,
  fetchAgentTurns,
  fetchAgentMetrics,
  fetchAgentAreas,
  fetchAllAgents,
  fetchBoardConversationRow,
  fetchBoardConversations,
  fetchCatalogLinks,
  fetchKnowledgeCategories,
  fetchKnowledgeEntries,
  fetchLessons,
  fetchModelPricing,
  fetchBacklogCounts,
  fetchPaymentMethods,
  fetchPlaybooks,
  fetchSearchSummary,
  fetchSebaV2Config,
  fetchTokenUsageSummary,
  fetchTurnCallsByPhase,
  fetchUnmatchedTurns,
} from "@/lib/data";
import { readListIfTableExists } from "@/app/agent-control/degradable-reads";
import {
  createAgentSuggestion,
  createCatalogLink,
  createPaymentMethod,
  deleteCatalogLink,
  deletePaymentMethod,
  intervene,
  markSuggestionReviewed,
  setAgentActive,
  setAgentAreas,
  setAgentToolEnabled,
  setAiEnabled,
  setAiGloballyEnabled,
  setCatalogLinkActive,
  setDailySpendCap,
  setDemoraActiva,
  setPaymentMethodActive,
  setSebaV2Mode,
  updateBusinessHours,
  updateCasheaSettings,
  updateCatalogLink,
  updateModelPricing,
  updatePaymentMethod,
  updateShadowLimits,
  updateWelcomeTexts,
} from "@/lib/mutations";
import type { CatalogLinkDraft } from "@/lib/catalog-links";
import type { PaymentMethodConfig, PaymentMethodDraft } from "@/lib/payment-methods";
import { toggleArea, type Area, type SebaV2Config, type SebaV2Mode, type WelcomeDraft } from "@/lib/seba-v2-config";
import { configErrorMessage } from "@/lib/config-write";
import { contactName, initials } from "@/lib/dashboard";
import type { BusinessHours } from "@/lib/business-hours";
import { TOOL_KEYS } from "@/lib/agent-tool-keys";
import { formatTime12h } from "@/lib/format";
import { useLiveConversations } from "@/lib/use-live-conversations";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { AgentsRosterPanel } from "@/components/agent-control/agent-roster-panel";
import { TeamPanel } from "@/components/agent-control/team-panel";
import { AgentToolsPanel } from "@/components/agent-control/agent-tools-panel";
import { SebaV2Panel } from "@/components/agent-control/seba-v2-panel";
import { ShadowPanel } from "@/components/agent-control/shadow-panel";
import { TrainingPanel } from "@/components/agent-control/training-panel";
import { WelcomePanel } from "@/components/agent-control/welcome-panel";
import { PaymentMethodsPanel } from "@/components/agent-control/payment-methods-panel";
import { KnowledgePanel } from "@/components/agent-control/knowledge-panel";
import { LessonsPanel } from "@/components/agent-control/lessons-panel";
import { CatalogSearchesPanel } from "@/components/agent-control/catalog-searches-panel";
import { periodStart } from "@/lib/catalog-searches";
import { PlaybooksPanel } from "@/components/agent-control/playbooks-panel";
import { FilterScroller } from "@/components/inbox/filter-scroller";
import { SlidingPills } from "@/components/sliding-pills";
import { AppRail, AppTopNav } from "@/components/app-rail";
import { puedeVerPaneles } from "@/lib/paneles/acceso";
import { ChannelHealthPanel } from "@/components/agent-control/channel-health-panel";
import { SpendCapPanel } from "@/components/agent-control/spend-cap-panel";
import { BusinessHoursPanel } from "@/components/agent-control/business-hours-panel";
import { DemoraPanel } from "@/components/agent-control/demora-panel";
import { TokenUsageChart } from "@/components/agent-control/token-usage-chart";
// crm.css trae .crm-pill, que esta vista usa para los botones de acción de
// cada conversación. Sin este import quedaban sin estilo: el ícono se
// apilaba encima del texto y no se veían como botones.
import "@/components/crm.css";
import "@/components/dashboard/dashboard.css";
import "@/components/agent-control/agent-control.css";

interface AgentControlViewProps {
  currentAgent: Agent;
  initialConversations: BoardConversation[];
  initialTurns: AgentTurn[];
  initialSettings: AgentSettings;
  initialAgents: Agent[];
  initialTokenUsage: TokenUsageSummary;
  initialPricing: ModelPricing[];
  initialSuggestions: AgentSuggestion[];
  initialAgentMetrics: AgentMetrics[];
  initialPlaybooks: Playbook[];
  initialUnmatchedTurns: AgentTurn[];
  initialQuickReplies: QuickReply[];
  initialAgentTools: AgentTool[];
  initialKnowledgeCategories: KnowledgeCategory[];
  initialKnowledgeEntries: KnowledgeEntry[];
  /**
   * "Lecciones de Seba" (T6, plan "Seba atiende el mostrador", 18/9/2026,
   * requisito 7 del cliente): correcciones que los asesores le escribieron a
   * la IA desde el chat ("Enseñar a Seba…"), activas e inactivas — el panel
   * administra las dos, igual que `initialKnowledgeEntries`.
   */
  initialLessons: AiLesson[];
  /** Catálogo de etiquetas del CRM: lo elige el formulario de escenarios. */
  initialTags: Tag[];
  /**
   * Enlaces de catálogo (T4a, plan "Nada sin leer, un solo catálogo y la
   * factura Saint", 18/9/2026, D3): la fuente única que reemplaza las URLs
   * de Drive pegadas a mano. Lista completa (activos e inactivos) — la
   * administra el panel de "Respuestas predeterminadas".
   */
  initialCatalogLinks: CatalogLink[];
  /**
   * Salud del número (T3.4, 5/9/2026). Opcional y con default null: no vive
   * en el ciclo de refresco del resto del panel (informativa, sin canal de
   * realtime propio) y los tests existentes de esta vista no la pasan.
   */
  initialChannelHealth?: WhatsappChannelHealth | null;
  /**
   * Entrega 2 de Seba v2 (16/11/2026): las formas de pago de contado (tabla
   * nueva `payment_methods`, `page.tsx` la degrada a `[]` si falta).
   */
  initialPaymentMethods: PaymentMethodConfig[];
  /** `null` = falta la migración 20261116030000 (columnas nuevas de `agent_settings`). */
  initialSebaV2Config: SebaV2Config | null;
  /** Áreas por asesor, por id; `null` = falta la misma migración (`agents.areas`). */
  initialAgentAreas: Record<string, Area[]> | null;
  modelLabel: string;
}

type AgentControlTab =
  | "ia"
  | "seba"
  | "sombra"
  | "entrenamiento"
  | "respuestas"
  | "biblioteca"
  | "lecciones"
  | "busquedas"
  | "herramientas"
  | "agentes"
  | "equipo";

// ---------------------------------------------------------------------------
// Ritmo del repaso del atraso, para poder decírselo a quien aprieta el botón.
// Espeja MAX_PER_RUN de src/lib/ai/queue.ts y el intervalo del cron de
// docs/PRODUCCION.md. Es una estimación que se muestra, no un parámetro: si
// alguno de los dos cambia, acá solo se desactualiza el texto.
// ---------------------------------------------------------------------------
const TURNOS_POR_PASADA = 10;
const MINUTOS_ENTRE_PASADAS = 5;

function duracionDelLote(conversaciones: number): string {
  const minutos = Math.ceil(conversaciones / TURNOS_POR_PASADA) * MINUTOS_ENTRE_PASADAS;
  if (minutos <= 5) return "unos minutos";
  if (minutos < 60) return `unos ${minutos} minutos`;
  const horas = Math.round((minutos / 60) * 2) / 2;
  return horas === 1 ? "una hora" : `unas ${horas.toLocaleString("es-VE")} horas`;
}

const INTENT_LABEL: Record<AgentIntent, string> = {
  consulta_disponibilidad: "Consulta",
  devolucion: "Devolución",
  queja: "Queja",
  otro: "Otro",
};

const INTENT_TONE: Record<AgentIntent, string> = {
  consulta_disponibilidad: "link",
  devolucion: "wait",
  queja: "hot",
  otro: "muted",
};

const ACTION_LABEL: Record<AgentTurnAction, string> = {
  answered: "Respondió",
  escalated: "Escaló",
  error: "Falló",
};

const ACTION_TONE: Record<AgentTurnAction, string> = {
  answered: "good",
  escalated: "plum",
  error: "hot",
};

/**
 * T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026): las
 * cuatro fases que reconoce `agent_turn_calls.phase` (migración
 * 20260921040000) — `Record<string, string>` y no `Record<AgentTurnCallPhase,
 * string>` a propósito: ese tipo vive en `@/lib/ai/turn-telemetry`, que es
 * `server-only` y no se puede importar desde un componente cliente. Una fase
 * que la RPC devuelva y este mapa no reconozca cae a su propio código crudo
 * (`row.phase`), nunca a un texto inventado.
 */
const PHASE_LABEL: Record<string, string> = {
  escenario: "Escenario",
  clasificar: "Clasificar",
  redactar: "Redactar",
  identidad: "Identidad",
};

const TAB_TITLE: Record<AgentControlTab, string> = {
  ia: "Control del agente de IA",
  seba: "Seba v2",
  sombra: "Sombra de Seba v2",
  entrenamiento: "Entrenamiento de Seba v2",
  respuestas: "Respuestas predeterminadas",
  biblioteca: "Biblioteca de conocimiento",
  lecciones: "Lecciones de Seba",
  busquedas: "Búsquedas del catálogo",
  herramientas: "Herramientas de la IA",
  agentes: "Control de agentes",
  equipo: "Equipo",
};

const TAB_SUBTITLE: Record<AgentControlTab, string> = {
  ia: "Interruptor general, qué está haciendo la IA ahora mismo, y un simulador para probarla sin necesidad de WhatsApp real.",
  seba: "El modo de la Seba nueva, la bienvenida que recibe cada cliente y las formas de pago que entrega.",
  sombra:
    "Lo que Seba v2 habría respondido, al lado de lo que contestó el asesor. Revisa cada borrador y deja dicho qué estuvo mal.",
  entrenamiento:
    "Cómo va el entrenamiento de 48 h de Seba v2 en la sombra: qué ha revisado el código solo, qué falla y qué falta para darlo por terminado.",
  respuestas:
    "Los casos que la IA ya sabe resolver con un texto tuyo, y los mensajes de clientes que todavía no calzan con ninguno.",
  biblioteca:
    "Lo que la IA sabe de la tienda más allá del catálogo: envíos, pagos, garantías, horarios… Escríbelo o importa un .md y la IA lo usa al responder.",
  lecciones:
    'Correcciones y sinónimos que los asesores le escribieron a Seba desde el chat con "Enseñar a Seba…": tienen prioridad sobre su criterio al responder.',
  busquedas:
    "Qué buscó Seba en el catálogo, qué decidió y en qué terminó: resultados, avisos, correcciones y lo que no encuentra.",
  herramientas:
    "Enciende o apaga cada capacidad de la IA por separado, sin apagarla completa: ella sigue atendiendo con lo que tenga disponible.",
  agentes:
    "Quién está disponible para que la IA le pase conversaciones, cuánta carga lleva encima y cómo viene rindiendo: hoy y en los últimos 30 días.",
  equipo: "Cambia el nombre visible o la contraseña de cualquier cuenta del CRM, sin entrar a Supabase.",
};

function timeLabel(iso: string): string {
  return formatTime12h(iso);
}

export function AgentControlView({
  currentAgent,
  initialConversations,
  initialTurns,
  initialSettings,
  initialAgents,
  initialTokenUsage,
  initialPricing,
  initialSuggestions,
  initialAgentMetrics,
  initialPlaybooks,
  initialUnmatchedTurns,
  initialQuickReplies,
  initialAgentTools,
  initialKnowledgeCategories,
  initialKnowledgeEntries,
  initialLessons,
  initialTags,
  initialCatalogLinks,
  initialChannelHealth = null,
  initialPaymentMethods,
  initialSebaV2Config,
  initialAgentAreas,
  modelLabel,
}: AgentControlViewProps) {
  const supabase = useMemo(() => createClient(), []);

  const [tab, setTab] = useState<AgentControlTab>("ia");
  // T5, «Seba v2 entrena 48 h en la sombra» (29/11/2026): «Ver en Sombra» del
  // tablero «Entrenamiento» abre la pestaña Sombra ya en «Para revisar» y, si
  // hay id, con ese borrador abierto. Vive solo mientras se está en Sombra: al
  // elegir cualquier otra pestaña se borra, y entrar a Sombra a mano abre limpia.
  const [sombraSalto, setSombraSalto] = useState<{ draftId: string | null } | null>(null);
  const changeTab = useCallback((next: AgentControlTab) => {
    setTab(next);
    if (next !== "sombra") setSombraSalto(null);
  }, []);
  // La lista viva de conversaciones va por su propio carril: el hook aplica
  // en memoria lo que el evento ya trae y solo refetchea lo que arrastra
  // relaciones. Se pide únicamente el trabajo vivo: la cola de la IA y el
  // roster no miran conversaciones cerradas, y pedir el histórico completo
  // hacía crecer este panel con cada cliente nuevo.
  const fetcher = useCallback(
    () => fetchBoardConversations(supabase, { activeOnly: true }),
    [supabase]
  );
  // Un cambio de asesor o de venta sobre una conversación que ya está en el
  // panel se resuelve pidiendo esa fila, no rearmando la lista entera.
  const fetchRow = useCallback(
    (id: string) => fetchBoardConversationRow(supabase, id),
    [supabase]
  );
  const { conversations, refreshConversations } = useLiveConversations(supabase, initialConversations, {
    fetcher,
    fetchRow,
    channelName: "agent-control-conversations",
  });
  const [turns, setTurns] = useState(initialTurns);
  const [settings, setSettings] = useState(initialSettings);
  const [agents, setAgents] = useState(initialAgents);
  const [tokenUsage, setTokenUsage] = useState(initialTokenUsage);
  /**
   * T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026):
   * SIN prop `initial*` desde `page.tsx` a propósito — la tarea no incluía
   * ese archivo en su alcance ("Archivos:" del plan), y este componente YA
   * hace su propio refresco client-side con el Supabase del navegador (ver
   * `refresh`, más abajo) para el resto del panel. `[]` de arranque, cargado
   * al montar (efecto de más abajo) y en cada `refresh()`; `readListIfTableExists`
   * lo degrada a `[]` si la migración 20260921040000 (RPC
   * `agent_turn_calls_by_phase`) todavía no corrió en esta base (`PGRST202`),
   * sin tumbar el resto del panel.
   */
  const [turnCallsByPhase, setTurnCallsByPhase] = useState<TurnCallsByPhase[]>([]);
  const [pricing, setPricing] = useState(initialPricing);
  const [suggestions, setSuggestions] = useState(initialSuggestions);
  const [agentMetrics, setAgentMetrics] = useState(initialAgentMetrics);
  const [playbooks, setPlaybooks] = useState(initialPlaybooks);
  const [unmatchedTurns, setUnmatchedTurns] = useState(initialUnmatchedTurns);
  const [agentTools, setAgentTools] = useState(initialAgentTools);
  const [knowledgeCategories, setKnowledgeCategories] = useState(initialKnowledgeCategories);
  const [knowledgeEntries, setKnowledgeEntries] = useState(initialKnowledgeEntries);
  const [lessons, setLessons] = useState(initialLessons);
  const [catalogLinks, setCatalogLinks] = useState(initialCatalogLinks);
  // T9 de A2 (30/9/2026): el contador de la pestaña «Búsquedas» (las de HOY) y
  // el token con el que el panel sabe que tiene que volver a pedir sus datos.
  // `undefined` = sin dato (la RPC falló o falta la migración): sin contador.
  const [searchesToday, setSearchesToday] = useState<number | undefined>(undefined);
  const [searchesRefreshToken, setSearchesRefreshToken] = useState(0);
  // Entrega 2 de Seba v2 (16/11/2026). `sebaV2Config` y `agentAreas` en `null`
  // significan "falta la migración": los paneles lo pintan como «No
  // disponible» y el roster no pinta casillas, nunca valores en cero.
  const [paymentMethods, setPaymentMethods] = useState(initialPaymentMethods);
  const [sebaV2Config, setSebaV2Config] = useState(initialSebaV2Config);
  const [agentAreas, setAgentAreasState] = useState(initialAgentAreas);
  // 16/11/2026 (revisión de código): el candado de guardado es POR ASESOR. Con
  // un solo id, un segundo guardado en vuelo pisaba al primero y terminar uno
  // liberaba las casillas del otro. El Set se actualiza de forma inmutable.
  const [savingAreasAgentIds, setSavingAreasAgentIds] = useState<ReadonlySet<string>>(() => new Set());
  // Espejo del estado de áreas para que dos cambios seguidos, antes de que React
  // repinte, parta cada uno de lo último y no de la copia vieja de su cierre.
  const agentAreasRef = useRef(agentAreas);
  useEffect(() => {
    agentAreasRef.current = agentAreas;
  }, [agentAreas]);
  // 16/11/2026 (revisión de código): `cashea` conserva su identidad mientras no
  // cambie la configuración; un objeto nuevo en cada render hacía que el panel
  // de formas de pago lo viera como "datos nuevos del padre" sin que lo fueran.
  const casheaSettings = useMemo(
    () =>
      sebaV2Config
        ? {
            datosText: sebaV2Config.casheaDatosText,
            minimoUsd: sebaV2Config.casheaMinimoUsd,
            seisCuotasDesdeUsd: sebaV2Config.casheaSeisCuotasDesdeUsd,
          }
        : null,
    [sebaV2Config]
  );
  const [togglingKillSwitch, setTogglingKillSwitch] = useState(false);
  const [confirmingAiOn, setConfirmingAiOn] = useState(false);
  // null mientras se cuenta. El diálogo no deja encender hasta tener el
  // número: encender a ciegas es exactamente lo que ya pasó una vez.
  const [backlog, setBacklog] = useState<BacklogCounts | null>(null);
  const [backlogFailed, setBacklogFailed] = useState(false);
  const [busyConversationId, setBusyConversationId] = useState<string | null>(null);
  const [togglingAgentId, setTogglingAgentId] = useState<string | null>(null);
  const [togglingToolKey, setTogglingToolKey] = useState<string | null>(null);

  const [simText, setSimText] = useState("");
  const [simConversationId, setSimConversationId] = useState<string | null>(null);
  const [simSending, setSimSending] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simOk, setSimOk] = useState<string | null>(null);

  const [suggestionText, setSuggestionText] = useState("");
  const [sendingSuggestion, setSendingSuggestion] = useState(false);
  const [resolvingSuggestionId, setResolvingSuggestionId] = useState<string | null>(null);

  /**
   * T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026):
   * APARTE del `Promise.all` de `refresh` (más abajo), a propósito —
   * `fetchTurnCallsByPhase` pega contra la RPC `agent_turn_calls_by_phase`
   * (migración 20260921040000, la más nueva del panel a esta fecha) y, sin
   * `readListIfTableExists`, un `PGRST202` (función todavía no migrada)
   * tiraría el `Promise.all` ENTERO junto con turnos/consumo/escenarios —
   * exactamente el hallazgo A4/hallazgo 6 que motivó esa función (ver
   * `degradable-reads.ts`). Un error genérico (timeout, 5xx) SÍ se relanza y
   * lo atrapa el mismo `catch` silencioso de `refresh`: el siguiente evento
   * de tiempo real reintenta.
   */
  const refreshTurnCallsByPhase = useCallback(async () => {
    try {
      const next = await readListIfTableExists(fetchTurnCallsByPhase(supabase), "las llamadas por fase");
      setTurnCallsByPhase(next);
    } catch {
      // Mismo criterio que el catch de `refresh`: el siguiente cambio en
      // tiempo real reintentará la sincronización.
    }
  }, [supabase]);

  /**
   * Entrega 2 de Seba v2 (16/11/2026): las tres lecturas de la pestaña «Seba
   * v2» y de las áreas del roster corren APARTE del `Promise.all` de `refresh`,
   * igual que `refreshTurnCallsByPhase`: en una base sin migrar fallan y no
   * pueden tumbar el refresco del resto. Cada una que resuelva actualiza su
   * estado (un `null` legítimo —falta la migración— SÍ se guarda); una que
   * falle (timeout, 5xx) deja el estado anterior, nunca lo vacía: pintar un
   * panel en blanco por un corte de red sería mentir.
   */
  const refreshSebaV2 = useCallback(async () => {
    const [metodos, config, areas] = await Promise.allSettled([
      readListIfTableExists(fetchPaymentMethods(supabase), "las formas de pago"),
      fetchSebaV2Config(supabase),
      fetchAgentAreas(supabase),
    ]);
    if (metodos.status === "fulfilled") setPaymentMethods(metodos.value);
    if (config.status === "fulfilled") setSebaV2Config(config.value);
    if (areas.status === "fulfilled") setAgentAreasState(areas.value);
  }, [supabase]);

  // Todo lo del panel menos las conversaciones, que van por su propio carril.
  const refresh = useCallback(async () => {
    try {
      const [
        nextTurns,
        nextSettings,
        nextAgents,
        nextTokenUsage,
        nextPricing,
        nextSuggestions,
        nextPlaybooks,
        nextAgentMetrics,
        nextUnmatched,
        nextAgentTools,
        nextKnowledgeCategories,
        nextKnowledgeEntries,
        nextLessons,
        nextCatalogLinks,
      ] = await Promise.all([
        fetchAgentTurns(supabase),
        fetchAgentSettings(supabase),
        fetchAllAgents(supabase),
        fetchTokenUsageSummary(supabase),
        fetchModelPricing(supabase),
        fetchAgentSuggestions(supabase),
        fetchPlaybooks(supabase),
        fetchAgentMetrics(supabase),
        fetchUnmatchedTurns(supabase),
        fetchAgentTools(supabase),
        fetchKnowledgeCategories(supabase),
        fetchKnowledgeEntries(supabase),
        fetchLessons(supabase),
        fetchCatalogLinks(supabase),
      ]);
      setTurns(nextTurns);
      setSettings(nextSettings);
      setAgents(nextAgents);
      setTokenUsage(nextTokenUsage);
      setPricing(nextPricing);
      setSuggestions(nextSuggestions);
      setPlaybooks(nextPlaybooks);
      setAgentMetrics(nextAgentMetrics);
      setUnmatchedTurns(nextUnmatched);
      setAgentTools(nextAgentTools);
      setKnowledgeCategories(nextKnowledgeCategories);
      setKnowledgeEntries(nextKnowledgeEntries);
      setLessons(nextLessons);
      setCatalogLinks(nextCatalogLinks);
    } catch {
      // El siguiente cambio en tiempo real reintentará la sincronización.
      // No incluye `turnCallsByPhase`: esa lectura corre APARTE, envuelta en
      // `readListIfTableExists` (ver `refreshTurnCallsByPhase`, arriba) — un
      // fallo ahí no puede tirar el resto de este refresco, que sí tiene que
      // reflejar los cambios reales del panel.
    }
    await refreshTurnCallsByPhase();
    await refreshSebaV2();
    // Aparte y fuera del `Promise.all` de arriba, igual que `turnCallsByPhase`:
    // la RPC `resumen_busquedas` puede faltar en una base sin migrar y no
    // puede tumbar el refresco de todo lo demás. El panel de Búsquedas pide
    // sus propios datos cuando este token cambia.
    try {
      const resumen = await fetchSearchSummary(supabase, periodStart("hoy"));
      setSearchesToday(resumen ? resumen.busquedas : undefined);
    } catch {
      setSearchesToday(undefined);
    }
    setSearchesRefreshToken((token) => token + 1);
  }, [supabase, refreshTurnCallsByPhase, refreshSebaV2]);

  // Agrupado y consciente de la pestaña: los eventos de estas tablas no
  // deben costar trece consultas cada uno en un panel que nadie está mirando.
  const scheduleRefresh = useLiveRefresh(refresh);

  // Primera carga: `turnCallsByPhase` no llega como prop `initial*` desde
  // `page.tsx` (ver el docblock de su `useState`, arriba) — sin este efecto
  // la tabla "Por fase" se vería vacía hasta el primer evento de tiempo real
  // o hasta la pasada de fondo de `useLiveRefresh` (hasta 5 minutos).
  //
  // Escrito inline, SIN llamar a `refreshTurnCallsByPhase` por nombre desde
  // acá: `react-hooks/set-state-in-effect` sigue la referencia de una
  // función `useCallback` hasta su `setTurnCallsByPhase` interno y la marca
  // como "setState síncrono en el efecto" aunque esa escritura viva después
  // de un `await`, dentro de su propio `try` — no distingue la asincronía.
  // El `.then()` de acá abajo es la forma que el propio mensaje de la regla
  // recomienda ("calling setState in a callback function"), y `cancelado`
  // evita escribir el estado si el componente se desmontó antes de que la
  // lectura resuelva.
  useEffect(() => {
    let cancelado = false;
    readListIfTableExists(fetchTurnCallsByPhase(supabase), "las llamadas por fase")
      .then((next) => {
        if (!cancelado) setTurnCallsByPhase(next);
      })
      .catch(() => {
        // Mismo criterio que el catch de `refreshTurnCallsByPhase`: el
        // siguiente evento de tiempo real (o la pasada de fondo) reintenta.
      });
    return () => {
      cancelado = true;
    };
  }, [supabase]);

  // Primera carga del contador de «Búsquedas» (T9 de A2): inline y con
  // `.then()` por la misma razón que el efecto de arriba
  // (`react-hooks/set-state-in-effect`).
  useEffect(() => {
    let cancelado = false;
    fetchSearchSummary(supabase, periodStart("hoy"))
      .then((resumen) => {
        if (!cancelado) setSearchesToday(resumen ? resumen.busquedas : undefined);
      })
      .catch(() => {
        // Sin contador: la pestaña muestra su propio aviso al abrirla.
      });
    return () => {
      cancelado = true;
    };
  }, [supabase]);

  useEffect(() => {
    const channel = supabase
      .channel("agent-control-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "agent_turns" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "agent_settings" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "agents" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_suggestions" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "ai_playbooks" }, () => scheduleRefresh())
      // Las etiquetas de un escenario viven en su propia tabla: sin esto, el
      // guardado que solo las cambia llegaría después del refresco y no se vería.
      .on("postgres_changes", { event: "*", schema: "public", table: "ai_playbook_tags" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "agent_tools" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "knowledge_categories" }, () => scheduleRefresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "knowledge_entries" }, () => scheduleRefresh())
      // "Enseñar a Seba…" (T6, 18/9/2026): otro asesor puede escribir una
      // lección o desactivarla mientras este panel está abierto.
      .on("postgres_changes", { event: "*", schema: "public", table: "ai_lessons" }, () => scheduleRefresh())
      // Enlaces de catálogo (T4a, 18/9/2026): otro supervisor puede cargar o
      // apagar un catálogo mientras este panel está abierto. Publicada en
      // Realtime desde la propia migración 20260918010000 (con
      // autoverificación, ver la trampa del canal muerto del 8/9/2026).
      .on("postgres_changes", { event: "*", schema: "public", table: "catalog_links" }, () => scheduleRefresh())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, scheduleRefresh]);

  /**
   * Quién puede cambiar configuración (T7, 28/9/2026). Es el mismo criterio
   * que la RLS (`is_supervisor_or_admin()`), calculado con el rol que llegó
   * del servidor al cargar la página: si el rol cambió después, la pantalla
   * no se entera hasta recargar, pero el guardado ya no miente —
   * `assertRowsAffected` lanza y el toast dice por qué.
   */
  const canEditConfig = currentAgent.role === "supervisor" || currentAgent.role === "admin";
  // T6, "Ronda del cliente" (30/9/2026): «Equipo» cambia nombres y contraseñas
  // con service_role, así que ni siquiera se monta para un supervisor. La
  // guarda de verdad es la de `PATCH /api/agents/[id]`; esto es solo pantalla.
  const canManageAccounts = currentAgent.role === "admin";

  // El nombre nuevo ya quedó en la base: se refleja acá sin esperar al
  // refresco por Realtime (que igual llega, por el UPDATE de `agents`).
  const renameAgentLocally = useCallback((agentId: string, displayName: string) => {
    setAgents((prev) => prev.map((a) => (a.id === agentId ? { ...a, displayName } : a)));
  }, []);

  async function toggleTool(tool: AgentTool) {
    setTogglingToolKey(tool.key);
    try {
      await setAgentToolEnabled(supabase, currentAgent, tool.key, !tool.isEnabled);
      await refresh();
    } catch (error) {
      // T7 (28/9/2026): antes el rechazo salía como promesa sin atrapar y el
      // asesor no veía nada; ahora se ve el motivo (p. ej. "Solo un supervisor…").
      toast.danger(configErrorMessage(error, "No se pudo cambiar la herramienta."));
    } finally {
      setTogglingToolKey(null);
    }
  }

  async function toggleAgentActive(agent: Agent) {
    setTogglingAgentId(agent.id);
    try {
      await setAgentActive(supabase, agent.id, !agent.isActive);
      await refresh();
    } catch (error) {
      toast.danger(configErrorMessage(error, "No se pudo cambiar el reparto de este asesor."));
    } finally {
      setTogglingAgentId(null);
    }
  }

  /**
   * Qué tan manca está la IA ahora mismo. Sin biblioteca y sin catálogo saluda
   * bien y no puede responder casi nada de fondo: termina pasando el caso a un
   * asesor. Con 117 conversaciones eso no es una respuesta automática, es un
   * reparto de trabajo, y quien aprieta el botón tiene que saberlo antes.
   */
  const carenciaDeLaIa = useMemo(() => {
    const bibliotecaVacia = knowledgeEntries.length === 0;
    const catalogoApagado = !agentTools.some((tool) => tool.key === TOOL_KEYS.catalog && tool.isEnabled);

    if (bibliotecaVacia && catalogoApagado) {
      return "La biblioteca de conocimiento está vacía y la consulta de productos está apagada: la IA va a saludar bien y terminar pasando casi todo a un asesor.";
    }
    if (bibliotecaVacia) {
      return "La biblioteca de conocimiento está vacía: la IA no va a poder responder nada sobre envíos, pagos ni garantías.";
    }
    if (catalogoApagado) {
      return "La consulta de productos está apagada: la IA no va a poder decir si hay un repuesto ni cuánto cuesta.";
    }
    return null;
  }, [agentTools, knowledgeEntries]);

  const liveConversations = useMemo(
    () =>
      conversations
        .filter((c) => c.aiEnabled && !c.assignedAgent && c.status !== "closed")
        .sort((a, b) => new Date(b.lastMessageAt ?? b.createdAt).getTime() - new Date(a.lastMessageAt ?? a.createdAt).getTime()),
    [conversations]
  );

  const pricingByModel = useMemo(() => new Map(pricing.map((p) => [p.model, p])), [pricing]);

  /**
   * Apagar es inmediato: es el freno de emergencia y no se le pone un paso
   * más. Encender pasa por confirmación: es el único botón del CRM que le
   * escribe a clientes reales sin revisión previa, y ya se encendió por
   * error una vez — en el minuto que tardó en notarse salieron dos
   * respuestas automáticas a un cliente de verdad.
   */
  function toggleKillSwitch() {
    if (!settings.aiGloballyEnabled) {
      // El número se cuenta en la base cada vez que se abre el diálogo. Antes
      // se mostraba el largo de la lista cargada en memoria, que es otra cosa:
      // decía a cuántas conversaciones PODRÍA escribirles cuando el cliente
      // volviera a escribir, no a cuántas les va a escribir ahora mismo.
      setBacklog(null);
      setBacklogFailed(false);
      setConfirmingAiOn(true);
      void fetchBacklogCounts(supabase)
        .then(setBacklog)
        .catch(() => setBacklogFailed(true));
      return;
    }
    void switchAi(false);
  }

  async function switchAi(next: boolean) {
    setTogglingKillSwitch(true);
    try {
      if (!next) {
        // Apagar NO es escribir el interruptor y ya. Eso dejaba vivos los
        // turnos en vuelo y la cola llena, y el dueño veía salir mensajes
        // después de haber apagado. La ruta apaga y vacía lo pendiente en la
        // misma operación. Ver src/app/api/agent/stop/route.ts.
        const response = await fetch("/api/agent/stop", { method: "POST" });
        const payload = (await response.json().catch(() => null)) as {
          discarded?: number | null;
          warning?: string;
        } | null;

        if (!response.ok) {
          toast.danger("No se pudo apagar la IA. Vuelve a intentarlo.");
          return;
        }

        setSettings((s) => ({ ...s, aiGloballyEnabled: false }));

        if (payload?.warning) toast.danger(payload.warning);
        else if (payload?.discarded) {
          toast.info(
            payload.discarded === 1
              ? "IA apagada. Se descartó 1 turno que estaba esperando."
              : `IA apagada. Se descartaron ${payload.discarded} turnos que estaban esperando.`
          );
        }

        setConfirmingAiOn(false);
        return;
      }

      try {
        await setAiGloballyEnabled(supabase, currentAgent, true);
      } catch (error) {
        // T7 (28/9/2026): sin permiso la base ignoraba el UPDATE y la pantalla
        // igual mostraba la IA "encendida". Ahora el interruptor no cambia y
        // el motivo se ve.
        toast.danger(configErrorMessage(error, "No se pudo encender la IA. Vuelve a intentarlo."));
        setConfirmingAiOn(false);
        return;
      }
      setSettings((s) => ({ ...s, aiGloballyEnabled: true }));

      // El interruptor ya quedó encendido. Si el repaso falla, la IA sigue
      // atendiendo lo que entre de ahora en adelante —el comportamiento de
      // siempre— y el atraso se queda esperando: se avisa y no se revierte,
      // porque apagar la IA por su cuenta sería una sorpresa peor.
      const response = await fetch("/api/agent/backlog", { method: "POST" });
      if (!response.ok) {
        toast.danger("La IA quedó encendida, pero no se pudo repasar lo que ya estaba esperando.");
      }

      setConfirmingAiOn(false);
    } finally {
      setTogglingKillSwitch(false);
    }
  }

  async function saveSpendCap(capUsd: number | null) {
    await setDailySpendCap(supabase, currentAgent, capUsd);
    setSettings((s) => ({ ...s, dailySpendCapUsd: capUsd }));
  }

  // T10b-5 (29/9/2026): al encender, la mutación devuelve la fecha que escribió
  // en `demora_activa_desde`; se refleja sin releer la fila entera.
  async function saveDemoraActiva(activa: boolean) {
    const desde = await setDemoraActiva(supabase, currentAgent, activa);
    setSettings((s) => ({
      ...s,
      demoraActiva: activa,
      demoraActivaDesde: desde ?? s.demoraActivaDesde ?? null,
    }));
  }

  async function saveBusinessHours(hours: BusinessHours) {
    await updateBusinessHours(supabase, currentAgent, hours);
    setSettings((s) => ({ ...s, businessHours: hours }));
  }

  // Enlaces de catálogo (T4a, 18/9/2026): `CatalogLinksPanel` (dentro de
  // `PlaybooksPanel`) valida el borrador ANTES de llamar acá; estas cuatro
  // solo tocan la base y refrescan — mismo patrón que `toggleTool`/
  // `toggleAgentActive` de más arriba, no el de `saveSpendCap`/
  // `saveBusinessHours` (que actualizan un único objeto de settings): acá
  // cambia la FORMA de la lista (una fila más, una fila menos), así que se
  // vuelve a pedir completa en vez de parchar el arreglo a mano.
  async function createCatalogLinkEntry(draft: CatalogLinkDraft) {
    await createCatalogLink(supabase, currentAgent, draft);
    await refresh();
  }

  async function updateCatalogLinkEntry(id: string, draft: CatalogLinkDraft) {
    await updateCatalogLink(supabase, currentAgent, id, draft);
    await refresh();
  }

  async function deleteCatalogLinkEntry(id: string) {
    await deleteCatalogLink(supabase, id);
    await refresh();
  }

  async function toggleCatalogLinkEntry(id: string, isActive: boolean) {
    await setCatalogLinkActive(supabase, currentAgent, id, isActive);
    await refresh();
  }

  // Entrega 2 de Seba v2 (16/11/2026). Todos estos callbacks LANZAN si la
  // escritura falla: los paneles atrapan el error y muestran su toast, y un
  // callback que se lo tragara haría creer que se guardó. Lo que vive en
  // `agent_settings` parcha el objeto en estado (mismo patrón que
  // `saveSpendCap`); la lista de formas de pago se vuelve a pedir entera.
  async function changeSebaV2Mode(modo: SebaV2Mode) {
    await setSebaV2Mode(supabase, currentAgent, modo);
    setSebaV2Config((c) => (c ? { ...c, modo } : c));
  }

  async function saveShadowLimits(limits: { capUsd: number; samplePct: number }) {
    await updateShadowLimits(supabase, currentAgent, limits);
    setSebaV2Config((c) => (c ? { ...c, shadowDailyCapUsd: limits.capUsd, shadowSamplePct: limits.samplePct } : c));
  }

  async function saveWelcome(draft: WelcomeDraft) {
    await updateWelcomeTexts(supabase, currentAgent, draft);
    setSebaV2Config((c) =>
      c ? { ...c, welcomeText: draft.welcomeText, welcomeFollowups: draft.followups } : c
    );
  }

  async function saveCashea(settings: { datosText: string; minimoUsd: number; seisCuotasDesdeUsd: number }) {
    await updateCasheaSettings(supabase, currentAgent, settings);
    setSebaV2Config((c) =>
      c
        ? {
            ...c,
            casheaDatosText: settings.datosText,
            casheaMinimoUsd: settings.minimoUsd,
            casheaSeisCuotasDesdeUsd: settings.seisCuotasDesdeUsd,
          }
        : c
    );
  }

  async function createPaymentMethodEntry(draft: PaymentMethodDraft, sortOrder: number) {
    await createPaymentMethod(supabase, currentAgent, draft, sortOrder);
    setPaymentMethods(await fetchPaymentMethods(supabase));
  }

  async function updatePaymentMethodEntry(key: string, draft: Omit<PaymentMethodDraft, "key">) {
    await updatePaymentMethod(supabase, currentAgent, key, draft);
    setPaymentMethods(await fetchPaymentMethods(supabase));
  }

  async function deletePaymentMethodEntry(key: string) {
    await deletePaymentMethod(supabase, key);
    setPaymentMethods(await fetchPaymentMethods(supabase));
  }

  async function togglePaymentMethodEntry(key: string, isActive: boolean) {
    await setPaymentMethodActive(supabase, currentAgent, key, isActive);
    setPaymentMethods(await fetchPaymentMethods(supabase));
  }

  /**
   * Casilla de área de un asesor: optimista, con reversión si la base la
   * rechaza (un asesor corriente recibe 42501 del trigger, que `setAgentAreas`
   * traduce a `ConfigWriteDeniedError`). Sin lectura de áreas (`null`, falta la
   * migración) o sin ese asesor no hay nada que cambiar.
   */
  async function toggleAgentArea(agent: Agent, area: Area, on: boolean) {
    const actuales = agentAreasRef.current;
    if (!actuales || !actuales[agent.id]) return;
    setSavingAreasAgentIds((prev) => new Set(prev).add(agent.id));
    const anterior = actuales[agent.id];
    const siguiente = toggleArea(anterior, area, on);
    agentAreasRef.current = { ...actuales, [agent.id]: siguiente };
    setAgentAreasState((prev) => (prev ? { ...prev, [agent.id]: siguiente } : prev));
    try {
      await setAgentAreas(supabase, agent.id, siguiente);
    } catch (error) {
      const revertidas = agentAreasRef.current;
      if (revertidas) agentAreasRef.current = { ...revertidas, [agent.id]: anterior };
      setAgentAreasState((prev) => (prev ? { ...prev, [agent.id]: anterior } : prev));
      toast.danger(configErrorMessage(error, "No se pudieron cambiar las áreas de este asesor."));
    } finally {
      // Solo se quita el id propio: el guardado de otro asesor sigue en vuelo.
      setSavingAreasAgentIds((prev) => {
        const next = new Set(prev);
        next.delete(agent.id);
        return next;
      });
    }
  }

  async function pauseAi(conversationId: string) {
    setBusyConversationId(conversationId);
    try {
      await setAiEnabled(supabase, conversationId, currentAgent, false);
      // La conversación cambió por una acción de quien mira: se refresca ya,
      // sin esperar a que el evento de realtime dé la vuelta.
      await Promise.all([refresh(), refreshConversations()]);
    } finally {
      setBusyConversationId(null);
    }
  }

  async function takeOver(conversationId: string) {
    setBusyConversationId(conversationId);
    try {
      await intervene(supabase, conversationId, currentAgent);
      await Promise.all([refresh(), refreshConversations()]);
    } finally {
      setBusyConversationId(null);
    }
  }

  async function sendSimulatedMessage() {
    if (!simText.trim()) return;
    setSimSending(true);
    setSimError(null);
    setSimOk(null);
    try {
      const res = await fetch("/api/dev/simulate-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: simConversationId, text: simText.trim() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error ?? "El turno del agente falló.");
      setSimConversationId(body.conversationId);
      setSimOk("Mensaje enviado. Mira la conversación de prueba y el feed de abajo.");
      setSimText("");
      await refresh();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : "No se pudo enviar el mensaje de prueba.");
    } finally {
      setSimSending(false);
    }
  }

  async function savePricing(model: string, inputPricePerMillion: number, outputPricePerMillion: number) {
    await updateModelPricing(supabase, model, inputPricePerMillion, outputPricePerMillion, currentAgent);
    await refresh();
  }

  async function sendSuggestion() {
    if (!suggestionText.trim()) return;
    setSendingSuggestion(true);
    try {
      await createAgentSuggestion(supabase, currentAgent, suggestionText.trim());
      setSuggestionText("");
      await refresh();
    } finally {
      setSendingSuggestion(false);
    }
  }

  async function resolveSuggestion(id: string) {
    setResolvingSuggestionId(id);
    try {
      await markSuggestionReviewed(supabase, id, currentAgent);
      await refresh();
    } catch (error) {
      toast.danger(configErrorMessage(error, "No se pudo marcar la sugerencia como revisada."));
    } finally {
      setResolvingSuggestionId(null);
    }
  }

  return (
    <div className="dash">
      <div className="dash-frame">
        <AppRail active="control" verPaneles={puedeVerPaneles(currentAgent.role)} />

        <main className="dash-main">
          <div className="dash-content">
            <header className="dash-topbar">
              <p className="dash-brand">
                <span className="dash-brand-mark" aria-hidden="true">
                  <Bot size={14} />
                </span>
                <span className="dash-brand-name">{BUSINESS_NAME}</span>
              </p>

              <AppTopNav active="control" verPaneles={puedeVerPaneles(currentAgent.role)} />

              <div className="dash-topbar-actions">
                <span className="dash-icon-btn dash-icon-static" title={currentAgent.displayName}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{initials(currentAgent.displayName)}</span>
                </span>
              </div>
            </header>

            <div className="dash-header">
              <div>
                <h1 className="dash-title dash-display">{TAB_TITLE[tab]}</h1>
                <p className="dash-subtitle">{TAB_SUBTITLE[tab]}</p>
              </div>
            </div>

            {/* Carril que scrollea: a 390 px las ocho pestañas (nueve para un admin) no caben (ver agent-control.css). */}
            <FilterScroller className="ac-tabs-scroll no-scrollbar">
              <SlidingPills
                className="ac-tabs"
                tone="segmented"
                variant="tablist"
                ariaLabel="Secciones de control"
                value={tab}
                onChange={changeTab}
                items={[
                  { value: "ia", label: "Control de IA" },
                  { value: "seba", label: "Seba v2", icon: <Sparkles size={13} /> },
                  // Entrega 3 de Seba v2 (17/11/2026): los borradores solo los lee
                  // un supervisor o admin (RLS), así que a un asesor la pestaña ni
                  // se le ofrece.
                  ...(canEditConfig ? [{ value: "sombra" as const, label: "Sombra", icon: <Eye size={13} /> }] : []),
                  // T5 de «Seba v2 entrena 48 h en la sombra» (29/11/2026): la RPC
                  // `sombra_entrenamiento` lanza 42501 a quien no es supervisor/admin.
                  ...(canEditConfig
                    ? [{ value: "entrenamiento" as const, label: "Entrenamiento", icon: <FlaskConical size={13} /> }]
                    : []),
                  { value: "respuestas", label: "Respuestas", icon: <Zap size={13} />, count: playbooks.length },
                  {
                    value: "biblioteca",
                    label: "Biblioteca",
                    icon: <BookOpen size={13} />,
                    count: knowledgeEntries.length,
                  },
                  {
                    value: "lecciones",
                    label: "Lecciones",
                    icon: <GraduationCap size={13} />,
                    count: lessons.length,
                  },
                  {
                    value: "busquedas",
                    label: "Búsquedas",
                    icon: <Search size={13} />,
                    count: searchesToday,
                  },
                  {
                    value: "herramientas",
                    label: "Herramientas",
                    icon: <Wrench size={13} />,
                    count: agentTools.length,
                  },
                  { value: "agentes", label: "Agentes", icon: <Users size={13} />, count: agents.filter((a) => a.role !== "caja").length },
                  ...(canManageAccounts
                    ? [{ value: "equipo" as const, label: "Equipo", icon: <KeyRound size={13} /> }]
                    : []),
                ]}
              />
            </FilterScroller>
            {tab === "ia" && (
            <>
            <section className="dash-panel ac-kill" data-on={settings.aiGloballyEnabled}>
              <div className="ac-kill-status">
                <span className="ac-kill-dot" aria-hidden="true" />
                <div>
                  <p className="ac-kill-title">
                    {settings.aiGloballyEnabled ? "La IA está activa en todo el CRM" : "La IA está apagada en todo el CRM"}
                  </p>
                  <p className="ac-kill-note">
                    {settings.aiGloballyEnabled
                      ? // 19/9/2026, plan "El precio se lee en bolívares" (T2): el texto
                        // viejo ("sin asesor asignado") quedó falso desde D2 de "Seba
                        // atiende el mostrador" (18/9/2026) — la escalada ya no apaga a
                        // Seba, así que sigue respondiendo con un asesor ya asignado
                        // hasta que ESE asesor le escribe de verdad al cliente.
                        "Responde en toda conversación hasta que un asesor le escribe al cliente."
                      : "No va a responder en ninguna conversación hasta que la reactives."}
                    {!canEditConfig && " Solo un supervisor o admin puede cambiarlo."}
                  </p>
                </div>
              </div>

              <span className="ac-model-tag">{modelLabel}</span>

              <button
                className="ac-switch"
                type="button"
                data-on={settings.aiGloballyEnabled}
                onClick={toggleKillSwitch}
                disabled={togglingKillSwitch || !canEditConfig}
                aria-label="Interruptor global de la IA"
              />
            </section>

            <Modal isOpen={confirmingAiOn} onOpenChange={(open) => !open && setConfirmingAiOn(false)}>
              <Modal.Backdrop>
                <Modal.Container size="sm" placement="center">
                  <Modal.Dialog>
                    <Modal.Header>
                      <Modal.Heading>¿Encender la IA para todo el CRM?</Modal.Heading>
                      <Modal.CloseTrigger />
                    </Modal.Header>
                    <Modal.Body className="flex flex-col gap-2">
                      {backlogFailed ? (
                        <p className="text-sm">
                          No se pudo contar cuántas conversaciones están esperando respuesta. Cierra y
                          vuelve a intentar: encender sin ese número es disparar a ciegas.
                        </p>
                      ) : backlog === null ? (
                        <p className="text-sm text-muted">Contando cuántas conversaciones están esperando…</p>
                      ) : (
                        <>
                          <p className="text-sm">
                            Ahora mismo hay <strong className="lm-num">{backlog.inWindow}</strong>{" "}
                            {backlog.inWindow === 1
                              ? "conversación esperando respuesta"
                              : "conversaciones esperando respuesta"}{" "}
                            dentro de la ventana de 24 h.{" "}
                            <strong>
                              {backlog.inWindow === 1 ? "Le va a escribir" : "Les va a escribir a todas"}
                            </strong>{" "}
                            — clientes reales, sin revisión previa.
                          </p>

                          {backlog.inWindow > 0 && (
                            <p className="text-xs text-muted">
                              No salen de golpe: unas {TURNOS_POR_PASADA} cada {MINUTOS_ENTRE_PASADAS} minutos,{" "}
                              {duracionDelLote(backlog.inWindow)} el lote completo. Apagar la IA detiene en
                              seco lo que quede sin enviar.
                            </p>
                          )}

                          {backlog.outOfWindow > 0 && (
                            <p className="text-xs text-muted">
                              Otras <strong className="lm-num">{backlog.outOfWindow}</strong> llevan más de
                              24 h esperando: a esas <strong>no</strong> les escribe. Pasado ese punto
                              WhatsApp solo acepta una plantilla aprobada.
                            </p>
                          )}

                          {carenciaDeLaIa && <p className="ac-kill-warn">{carenciaDeLaIa}</p>}
                        </>
                      )}

                      <p className="text-xs text-muted">
                        Si venías a apagar algo, este no es el botón: la IA está apagada ahora.
                      </p>
                    </Modal.Body>
                    <Modal.Footer className="justify-end gap-2">
                      <Button size="sm" variant="secondary" onPress={() => setConfirmingAiOn(false)}>
                        Cancelar
                      </Button>
                      <Button
                        size="sm"
                        isDisabled={togglingKillSwitch || backlog === null}
                        onPress={() => void switchAi(true)}
                      >
                        <Zap size={14} />
                        Encender la IA
                      </Button>
                    </Modal.Footer>
                  </Modal.Dialog>
                </Modal.Container>
              </Modal.Backdrop>
            </Modal>

            <SpendCapPanel
              settings={settings}
              canEdit={canEditConfig}
              onSave={saveSpendCap}
            />

            <BusinessHoursPanel
              settings={settings}
              canEdit={canEditConfig}
              onSave={saveBusinessHours}
            />

            <DemoraPanel settings={settings} canEdit={canEditConfig} onToggle={saveDemoraActiva} />

            <ChannelHealthPanel health={initialChannelHealth} />

            <div className="dash-lower">
              <section className="dash-panel">
                <div className="dash-panel-head">
                  <h2 className="dash-panel-title">Conversaciones con la IA ahora</h2>
                  <span className="dash-panel-spacer" />
                  <span className="dash-panel-note">{liveConversations.length} activas</span>
                </div>

                <div className="ac-live-list">
                  {liveConversations.length === 0 ? (
                    <p className="ac-live-empty">No hay conversaciones en manos de la IA en este momento.</p>
                  ) : (
                    liveConversations.map((c) => {
                      const name = contactName(c);
                      return (
                        <div className="ac-live-row" key={c.id}>
                          <span className="ac-live-avatar" aria-hidden="true">
                            {initials(name)}
                          </span>
                          <div className="ac-live-body">
                            <span className="ac-live-name">{name}</span>
                            <span className="ac-live-meta">
                              {c.intent && (
                                <span
                                  className="ac-badge"
                                  data-tone={INTENT_TONE[c.intent as AgentIntent] ?? "muted"}
                                >
                                  {INTENT_LABEL[c.intent as AgentIntent] ?? c.intent}
                                </span>
                              )}
                              {c.activeTool && <span className="ac-badge" data-tone="plum">{c.activeTool}</span>}
                              {!c.intent && !c.activeTool && <span>Esperando al cliente</span>}
                            </span>
                          </div>
                          <div className="ac-live-actions">
                            <button
                              className="crm-pill"
                              type="button"
                              onClick={() => pauseAi(c.id)}
                              disabled={busyConversationId === c.id}
                            >
                              Pausar
                            </button>
                            <button
                              className="crm-pill"
                              data-variant="danger"
                              type="button"
                              onClick={() => takeOver(c.id)}
                              disabled={busyConversationId === c.id}
                            >
                              <ShieldAlert size={13} />
                              Tomar
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              <section className="dash-panel">
                <div className="dash-panel-head">
                  <h2 className="dash-panel-title">Actividad en vivo</h2>
                  <span className="dash-panel-spacer" />
                  <span className="dash-panel-note">últimos {turns.length}</span>
                </div>

                <div className="ac-feed">
                  {turns.length === 0 ? (
                    <p className="ac-feed-empty">Todavía no ha corrido ningún turno del agente.</p>
                  ) : (
                    turns.map((t) => {
                      // El nombre viaja con el turno: buscarlo en la lista de
                      // conversaciones fallaba en cuanto el hilo se cerraba y
                      // salía de la lista del panel.
                      const name = t.contactName ?? "Conversación de prueba";
                      return (
                        <div className="ac-feed-row" key={t.id}>
                          <div className="ac-feed-head">
                            <span className="ac-feed-name">{name}</span>
                            {t.intent && (
                              <span className="ac-badge" data-tone={INTENT_TONE[t.intent]}>
                                {INTENT_LABEL[t.intent]}
                              </span>
                            )}
                            <span className="ac-badge" data-tone={ACTION_TONE[t.action]}>
                              {ACTION_LABEL[t.action]}
                            </span>
                            {/*
                              T4b, "La escalada se hace una vez y la búsqueda
                              responde" (21/9/2026): el hallazgo que motivó
                              medir esto fueron dos turnos reales del
                              21/9/2026 con ~65.800 tokens de SALIDA contra un
                              mensaje visible de ~40 — la sospecha es
                              razonamiento interno sin freno. El badge solo
                              aparece con reasoningTokens > 0: la columna nace
                              en 0 para la enorme mayoría de los turnos (sin
                              razonamiento medido, o el proveedor no lo separó
                              de la redacción), y pintarlo siempre habría
                              tapado el feed con "Razonamiento: 0" en cada
                              fila sin decir nada — acá 0 es dato real, no
                              ambigüedad ("—" de CLAUDE.md), pero no es una
                              anomalía que valga la pena señalar en la lista.
                            */}
                            {t.reasoningTokens > 0 && (
                              <span className="ac-badge" data-tone="hot">
                                Razonamiento: {t.reasoningTokens.toLocaleString("es-VE")}
                              </span>
                            )}
                            {/*
                              T4, plan "Nada se pierde en un corte ni en un
                              deploy" (21-22/9/2026): mismo criterio que el
                              badge de razonamiento de arriba -- solo aparece
                              con `cachedInputTokens` positivo (`0`/`null` no
                              dicen nada nuevo en la lista) y `> 0` para
                              distinguir "cacheó de verdad" de "la columna
                              nunca se llenó" (`null`, turnos de antes de esta
                              tarea).
                            */}
                            {t.cachedInputTokens !== null && t.cachedInputTokens > 0 && (
                              <span className="ac-badge" data-tone="good">
                                Caché: {t.cachedInputTokens.toLocaleString("es-VE")}
                              </span>
                            )}
                            <span className="ac-feed-time">{timeLabel(t.createdAt)}</span>
                          </div>
                          {t.summary && <p className="ac-feed-summary">{t.summary}</p>}
                          {/*
                            T4, plan "Nada se pierde en un corte ni en un
                            deploy" (21-22/9/2026): "N pasos · herramientas"
                            solo si `steps` se midió (turnos de antes de la
                            migración 20260921040000 quedan sin esta línea, no
                            con un "null pasos" que no dice nada). Herramientas
                            en blanco es un dato real (corrió y no usó
                            ninguna), se pinta como "(ninguna)".
                          */}
                          {t.steps !== null && (
                            <p className="ac-feed-summary">
                              {t.steps.toLocaleString("es-VE")} pasos · {t.toolsUsed?.trim() ? t.toolsUsed : "(ninguna)"}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </div>

            <section className="dash-panel">
              <div className="dash-panel-head">
                <h2 className="dash-panel-title">Consumo de tokens</h2>
                <span className="dash-panel-spacer" />
                <span className="dash-panel-note">últimos 30 días</span>
              </div>

              <div className="ac-tokens-stats">
                <div className="ac-tokens-stat">
                  <span className="ac-tokens-stat-value dash-num">{tokenUsage.totalTokens.toLocaleString("es-VE")}</span>
                  <span className="ac-tokens-stat-label">tokens totales</span>
                </div>
                <div className="ac-tokens-stat">
                  <span className="ac-tokens-stat-value dash-num">
                    {tokenUsage.hasUnpricedModels ? "≥ " : ""}
                    {formatUsd(tokenUsage.totalUsd)}
                  </span>
                  <span className="ac-tokens-stat-label">equivalente en USD</span>
                </div>
                {/*
                  T4, plan "Nada se pierde en un corte ni en un deploy"
                  (21-22/9/2026): los dos totales que `agent_token_usage`
                  suma desde la migración 20260921040000 -- responden en dato
                  si el prefijo estático de escenarios (T6 del mismo plan)
                  de verdad hizo cachear más, y cuánto de la salida es
                  razonamiento interno sin freno (el hallazgo que motivó todo
                  el plan: dos turnos con ~65.800 tokens de salida contra un
                  mensaje visible de ~40).
                */}
                <div className="ac-tokens-stat">
                  <span className="ac-tokens-stat-value dash-num">
                    {tokenUsage.totalCachedInputTokens.toLocaleString("es-VE")}
                  </span>
                  <span className="ac-tokens-stat-label">tokens de caché</span>
                </div>
                <div className="ac-tokens-stat">
                  <span className="ac-tokens-stat-value dash-num">
                    {tokenUsage.totalReasoningTokens.toLocaleString("es-VE")}
                  </span>
                  <span className="ac-tokens-stat-label">tokens de razonamiento</span>
                </div>
              </div>

              <TokenUsageChart data={tokenUsage.byDay} />

              <div className="ac-model-list">
                {tokenUsage.byModel.length === 0 ? (
                  <p className="ac-live-empty">Todavía no hay consumo registrado.</p>
                ) : (
                  tokenUsage.byModel.map((usage) => (
                    <ModelPricingRow
                      key={usage.model}
                      usage={usage}
                      pricing={pricingByModel.get(usage.model)}
                      canEdit={canEditConfig}
                      onSave={savePricing}
                    />
                  ))
                )}
              </div>

              {/*
                T4, plan "Nada se pierde en un corte ni en un deploy"
                (21-22/9/2026): la tabla chica "Por fase" -- responde en dato
                la promesa 7.4 del informe del VPS del 21/9/2026
                ("maxOutputTokens/toolChoice sin prueba directa"). Nunca se
                lee `agent_turn_calls` directo (RLS sin política, ver la
                migración 20260921040000): esto sale de la RPC
                `agent_turn_calls_by_phase`, envuelta en
                `readListIfTableExists` (`refreshTurnCallsByPhase`, arriba).
              */}
              <div className="dash-panel-head">
                <h3 className="dash-panel-title">Por fase</h3>
              </div>
              <div className="ac-model-list">
                {turnCallsByPhase.length === 0 ? (
                  <p className="ac-live-empty">Todavía no hay llamadas medidas por fase.</p>
                ) : (
                  turnCallsByPhase.map((row) => (
                    <div className="ac-model-row" key={row.phase}>
                      <div className="ac-model-row-head">
                        <span className="ac-model-name">{PHASE_LABEL[row.phase] ?? row.phase}</span>
                        <span className="ac-model-tokens">{row.calls.toLocaleString("es-VE")} llamadas</span>
                        <span className="ac-model-usd">
                          {row.toolChoiceNoneCalls.toLocaleString("es-VE")} sin herramientas
                        </span>
                      </div>
                      <span className="ac-model-tokens">
                        Entrada: {row.inputTokens.toLocaleString("es-VE")} · Caché:{" "}
                        {row.cachedInputTokens.toLocaleString("es-VE")} · Razonamiento:{" "}
                        {row.reasoningTokens.toLocaleString("es-VE")} · Techo:{" "}
                        {row.maxOutputTokensMax === null ? "—" : row.maxOutputTokensMax.toLocaleString("es-VE")}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="dash-panel">
              <div className="dash-panel-head">
                <h2 className="dash-panel-title">Sugerencias al supervisor</h2>
                <span className="dash-panel-spacer" />
                <span className="dash-panel-note">
                  {suggestions.filter((s) => s.status === "pending").length} pendientes
                </span>
              </div>

              <div className="ac-suggest">
                <div className="ac-suggest-row">
                  <textarea
                    className="ac-sim-textarea"
                    placeholder="Ej: los clientes preguntan mucho por envíos a Maracaibo y el bot no sabe responder eso todavía."
                    value={suggestionText}
                    onChange={(e) => setSuggestionText(e.target.value)}
                    disabled={sendingSuggestion}
                  />
                  <button
                    className="crm-pill"
                    data-variant="solid"
                    type="button"
                    onClick={sendSuggestion}
                    disabled={sendingSuggestion || !suggestionText.trim()}
                  >
                    {sendingSuggestion ? "Enviando…" : "Enviar"}
                  </button>
                </div>

                <div className="ac-suggest-list">
                  {suggestions.length === 0 ? (
                    <p className="ac-feed-empty">Todavía no hay sugerencias registradas.</p>
                  ) : (
                    suggestions.map((s) => (
                      <div className="ac-feed-row" key={s.id}>
                        <div className="ac-feed-head">
                          <span className="ac-feed-name">{s.agentName ?? "Asesor"}</span>
                          <span className="ac-badge" data-tone={s.status === "pending" ? "wait" : "good"}>
                            {s.status === "pending" ? "Pendiente" : "Revisada"}
                          </span>
                          <span className="ac-feed-time">{timeLabel(s.createdAt)}</span>
                          {s.status === "pending" && currentAgent.role !== "agent" && (
                            <button
                              className="crm-pill"
                              type="button"
                              onClick={() => resolveSuggestion(s.id)}
                              disabled={resolvingSuggestionId === s.id}
                            >
                              Marcar revisada
                            </button>
                          )}
                        </div>
                        <p className="ac-feed-summary">{s.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>

            <section className="dash-panel">
              <div className="dash-panel-head">
                <h2 className="dash-panel-title">Probar el agente</h2>
                <span className="dash-panel-spacer" />
                <span className="dash-panel-note">No sale nada por WhatsApp real</span>
              </div>

              <div className="ac-sim">
                <p className="ac-sim-hint">
                  Escribe como si fueras el cliente. Corre sobre una conversación de prueba dedicada — nunca
                  toca un número real de WhatsApp.
                </p>
                <div className="ac-sim-row">
                  <textarea
                    className="ac-sim-textarea"
                    placeholder="Ej: ¿Tienes carburador para una Bera SBR 200?"
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    disabled={simSending}
                  />
                  <button
                    className="crm-pill"
                    data-variant="solid"
                    type="button"
                    onClick={sendSimulatedMessage}
                    disabled={simSending || !simText.trim()}
                  >
                    {simSending ? "Enviando…" : "Enviar"}
                  </button>
                </div>
                {simError && <p className="ac-sim-error">{simError}</p>}
                {simOk && <p className="ac-sim-ok">{simOk}</p>}
              </div>
            </section>
            </>
            )}

            {tab === "respuestas" && (
              <PlaybooksPanel
                playbooks={playbooks}
                unmatchedTurns={unmatchedTurns}
                quickReplies={initialQuickReplies}
                tags={initialTags}
                canEdit={canEditConfig}
                catalogLinks={catalogLinks}
                onCreateCatalogLink={createCatalogLinkEntry}
                onUpdateCatalogLink={updateCatalogLinkEntry}
                onDeleteCatalogLink={deleteCatalogLinkEntry}
                onToggleCatalogLink={toggleCatalogLinkEntry}
              />
            )}

            {tab === "biblioteca" && (
              <KnowledgePanel
                currentAgent={currentAgent}
                categories={knowledgeCategories}
                entries={knowledgeEntries}
                canEdit={canEditConfig}
              />
            )}

            {tab === "lecciones" && (
              // 19/9/2026 (T2): `refresh` directo, NO `scheduleRefresh` — el 19/9 se
              // vio la base en `is_active = false` con la pantalla diciendo "Activa"
              // porque el panel solo se ponía al día por el canal Realtime de
              // `ai_lessons`, que `scheduleRefresh` pospone con la pestaña oculta y
              // que no llega nunca si el canal está caído (ver la trampa del canal
              // muerto de `conversation_handoffs`, 8/9/2026, en CLAUDE.md).
              <LessonsPanel currentAgent={currentAgent} lessons={lessons} onChanged={refresh} />
            )}

            {tab === "busquedas" && (
              <CatalogSearchesPanel
                currentAgent={currentAgent}
                lessons={lessons}
                refreshToken={searchesRefreshToken}
                onLessonsChanged={refresh}
              />
            )}

            {tab === "seba" && (
              <>
                <SebaV2Panel
                  config={sebaV2Config}
                  canEdit={canEditConfig}
                  onModeChange={changeSebaV2Mode}
                  onSaveLimits={saveShadowLimits}
                />
                <WelcomePanel config={sebaV2Config} canEdit={canEditConfig} onSave={saveWelcome} />
                <PaymentMethodsPanel
                  methods={paymentMethods}
                  cashea={casheaSettings}
                  canEdit={canEditConfig}
                  onCreate={createPaymentMethodEntry}
                  onUpdate={updatePaymentMethodEntry}
                  onDelete={deletePaymentMethodEntry}
                  onToggleActive={togglePaymentMethodEntry}
                  onSaveCashea={saveCashea}
                />
              </>
            )}

            {tab === "sombra" && canEditConfig && (
              // Carga perezosa: el panel pide sus datos al montarse, o sea recién
              // al abrir la pestaña (no suma lecturas al `refresh` del panel).
              <ShadowPanel
                currentAgent={currentAgent}
                dailyCapUsd={sebaV2Config?.shadowDailyCapUsd ?? null}
                initialAuto={sombraSalto ? "para_revisar" : undefined}
                // Los borradores del tablero pueden ser de ayer: «hoy» no los traería.
                initialPeriod={sombraSalto ? "7" : undefined}
                initialOpenId={sombraSalto?.draftId ?? null}
              />
            )}

            {tab === "entrenamiento" && canEditConfig && (
              <TrainingPanel
                currentAgent={currentAgent}
                onVerEnSombra={(draftId) => {
                  setSombraSalto({ draftId });
                  setTab("sombra");
                }}
              />
            )}

            {tab === "herramientas" && (
              <AgentToolsPanel
                tools={agentTools}
                canEdit={canEditConfig}
                togglingKey={togglingToolKey}
                onToggle={toggleTool}
              />
            )}

            {tab === "agentes" && (
              <AgentsRosterPanel
                agents={agents}
                conversations={conversations}
                metrics={agentMetrics}
                togglingAgentId={togglingAgentId}
                canManageAll={canEditConfig}
                currentAgentId={currentAgent.id}
                onToggleActive={toggleAgentActive}
                areasByAgent={agentAreas}
                savingAreasAgentIds={savingAreasAgentIds}
                onToggleArea={toggleAgentArea}
              />
            )}

            {tab === "equipo" && canManageAccounts && (
              <TeamPanel agents={agents} currentAgentId={currentAgent.id} onAgentRenamed={renameAgentLocally} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function ModelPricingRow({
  usage,
  pricing,
  canEdit,
  onSave,
}: {
  usage: ModelUsageSummary;
  pricing: ModelPricing | undefined;
  /** Solo supervisor/admin cambian tarifas (RLS `model_pricing_*`); un asesor las ve, sin inputs ni botón. */
  canEdit: boolean;
  onSave: (model: string, inputPricePerMillion: number, outputPricePerMillion: number) => Promise<void>;
}) {
  const [inputPrice, setInputPrice] = useState(String(pricing?.inputPricePerMillion ?? ""));
  const [outputPrice, setOutputPrice] = useState(String(pricing?.outputPricePerMillion ?? ""));
  const [saving, setSaving] = useState(false);

  async function save() {
    if (inputPrice.trim() === "" || outputPrice.trim() === "") return;
    const input = Number(inputPrice);
    const output = Number(outputPrice);
    if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return;
    setSaving(true);
    try {
      await onSave(usage.model, input, output);
    } catch (error) {
      toast.danger(configErrorMessage(error, "No se pudo guardar la tarifa."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ac-model-row">
      <div className="ac-model-row-head">
        <span className="ac-model-name">{usage.model}</span>
        <span className="ac-model-tokens dash-num">{usage.totalTokens.toLocaleString("es-VE")} tokens</span>
        <span className="ac-model-usd dash-num">
          {usage.usdCost !== null ? formatUsd(usage.usdCost) : "sin tarifa"}
          {usage.usdCost !== null && !pricing?.updatedBy && <span className="ac-model-usd-note"> · tarifa de ejemplo</span>}
        </span>
      </div>
      {canEdit ? (
        <div className="ac-model-pricing">
          <label className="ac-pricing-field">
            $/1M input
            <input
              type="number"
              step="0.0001"
              min="0"
              className="ac-pricing-input"
              value={inputPrice}
              onChange={(e) => setInputPrice(e.target.value)}
              disabled={saving}
            />
          </label>
          <label className="ac-pricing-field">
            $/1M output
            <input
              type="number"
              step="0.0001"
              min="0"
              className="ac-pricing-input"
              value={outputPrice}
              onChange={(e) => setOutputPrice(e.target.value)}
              disabled={saving}
            />
          </label>
          <button
            className="crm-pill"
            type="button"
            onClick={save}
            disabled={saving || !inputPrice.trim() || !outputPrice.trim()}
          >
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      ) : (
        <span className="ac-model-tokens">
          $/1M input: {pricing?.inputPricePerMillion ?? "—"} · $/1M output: {pricing?.outputPricePerMillion ?? "—"} · Solo
          un supervisor o admin puede cambiar las tarifas.
        </span>
      )}
    </div>
  );
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
