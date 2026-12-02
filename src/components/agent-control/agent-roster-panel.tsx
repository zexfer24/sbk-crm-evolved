"use client";

import { useMemo } from "react";
import Link from "next/link";
import { MailWarning, MessageSquare } from "lucide-react";
import type { Agent, AgentMetrics, BoardConversation } from "@/lib/types";
import { contactName, initials } from "@/lib/dashboard";
import { AgentMetricsRow } from "@/components/agent-control/agent-metrics-row";
import { AREAS, AREA_LABELS, type Area } from "@/lib/seba-v2-config";

interface AgentsRosterPanelProps {
  agents: Agent[];
  conversations: BoardConversation[];
  metrics: AgentMetrics[];
  togglingAgentId: string | null;
  /** Supervisor/admin: puede sacar o devolver al reparto a cualquiera (RLS `agents_update_by_supervisor`). */
  canManageAll: boolean;
  /**
   * Un asesor corriente solo puede tocar SU fila (`agents_update_self`,
   * `id = auth.uid()`); en la de otro, la base ignoraba el UPDATE sin error
   * y el interruptor parecía funcionar (T7, 28/9/2026).
   */
  currentAgentId: string;
  onToggleActive: (agent: Agent) => void;
  /**
   * Áreas de cada asesor (Entrega 2 de Seba v2, 16/11/2026). `null` = la base
   * todavía no tiene la columna (falta la migración): no se pinta ninguna
   * casilla, porque cuatro vacías parecerían "sin áreas" cuando es "no sé".
   */
  areasByAgent: Record<string, Area[]> | null;
  /**
   * Los asesores cuyas áreas se están guardando: sus casillas se deshabilitan
   * hasta que termine SU guardado. Es un conjunto y no un id suelto porque dos
   * guardados pueden estar en vuelo a la vez (16/11/2026, revisión de código):
   * con un solo id, terminar el de uno liberaba las casillas del otro.
   */
  savingAreasAgentIds: ReadonlySet<string>;
  onToggleArea: (agent: Agent, area: Area, on: boolean) => void;
}

/** Asesores primero: son los que se revisan a diario para repartir carga. */
const ROLE_ORDER: Record<Agent["role"], number> = { agent: 0, supervisor: 1, admin: 2, caja: 3, seguridad: 4 };

const ROLE_LABEL: Record<Agent["role"], string> = {
  agent: "Asesor",
  supervisor: "Supervisor",
  admin: "Administrador",
  caja: "Caja",
  seguridad: "Seguridad",
};

export function AgentsRosterPanel({
  agents: allAccounts,
  conversations,
  metrics,
  togglingAgentId,
  canManageAll,
  currentAgentId,
  onToggleActive,
  areasByAgent,
  savingAreasAgentIds,
  onToggleArea,
}: AgentsRosterPanelProps) {
  // La caja (13/10/2026) solo ve el Inventario y no entra al reparto: no es un
  // asesor, así que no tiene tarjeta aquí. La pestaña «Equipo» la administra.
  // La cuenta `seguridad` (2/12/2026) tampoco: nadie del CRM la administra (solo
  // el script del VPS) y no recibe chats.
  const agents = useMemo(
    () => allAccounts.filter((a) => a.role !== "caja" && a.role !== "seguridad"),
    [allAccounts]
  );
  const activeCount = agents.filter((a) => a.isActive).length;
  const metricsByAgent = useMemo(() => new Map(metrics.map((m) => [m.agentId, m])), [metrics]);

  // Asesores primero: son los que se miran a diario para repartir carga.
  const ordered = useMemo(
    () => [...agents].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName)),
    [agents]
  );

  // Solo el número sobrevive (para la nota del encabezado): la tarjeta que
  // listaba uno por uno los chats sin asesor se retiró el 10/9/2026 ("Los
  // números del día") — con cientos de leads abiertos en producción ocupaba
  // la página entera y tapaba la navegación. Esa cola ya vive paginada en la
  // píldora "Sin dueño" de la bandeja; no hace falta repetirla acá sin
  // paginar.
  const unassigned = useMemo(() => conversations.filter((c) => !c.assignedAgent && c.status !== "closed"), [conversations]);

  return (
    <section className="dash-panel">
      <div className="dash-panel-head">
        <h2 className="dash-panel-title">Agentes en la operación</h2>
        <span className="dash-panel-spacer" />
        <span className="dash-panel-note">
          {agents.length} en total · {activeCount} en el reparto ·{" "}
          <Link href="/inbox" title="Se ven en la píldora Sin dueño de la bandeja">
            {unassigned.length} sin asignar
          </Link>
        </span>
      </div>

      {agents.length === 0 ? (
        <div className="dash-empty">
          <p className="dash-empty-title">Todavía no hay agentes registrados</p>
        </div>
      ) : (
        <div className="ac-roster">
          {ordered.map((agent) => {
            const assigned = conversations.filter(
              (c) => c.assignedAgent?.id === agent.id && c.status !== "closed"
            );
            const unanswered = assigned.filter((c) => c.unreadCount > 0);
            const isToggling = togglingAgentId === agent.id;
            const canToggle = canManageAll || agent.id === currentAgentId;
            const agentAreas = areasByAgent?.[agent.id];
            // A diferencia del interruptor del reparto, las áreas SOLO las cambia
            // un supervisor o admin (un trigger lo impone en la base): ni el
            // propio asesor puede tocar las suyas.
            const areasLocked = !canManageAll || savingAreasAgentIds.has(agent.id);

            return (
              <div className="ac-agent-card" key={agent.id}>
                <div className="ac-agent-card-head">
                  <span className="ac-live-avatar" aria-hidden="true">
                    {initials(agent.displayName)}
                  </span>
                  <div className="ac-agent-card-who">
                    <span className="ac-agent-card-name">{agent.displayName}</span>
                    <span className="ac-agent-card-role">{ROLE_LABEL[agent.role]}</span>
                  </div>

                  <div className="ac-agent-card-toggle">
                    {/* El interruptor SOLO gobierna el reparto de la IA: apagado,
                        la IA no le asigna chats nuevos. El acceso al CRM no se
                        toca — atarlo acá dejó una vez al dueño fuera de su
                        propio CRM, dos veces en doce horas. Por lo mismo, ya
                        no se bloquea sobre la propia fila: apagarse a sí mismo
                        es un caso real y no encierra a nadie. */}
                    <span className="ac-agent-card-toggle-label">
                      {agent.isActive ? "Recibe chats de la IA" : "Fuera del reparto"}
                    </span>
                    <button
                      className="ac-switch"
                      type="button"
                      data-on={agent.isActive}
                      onClick={() => onToggleActive(agent)}
                      disabled={isToggling || !canToggle}
                      title={canToggle ? undefined : "Solo un supervisor o admin puede cambiar el reparto de otro asesor."}
                      aria-label={
                        agent.isActive
                          ? `Sacar a ${agent.displayName} del reparto: la IA no le asignará chats nuevos`
                          : `Devolver a ${agent.displayName} al reparto de la IA`
                      }
                    />
                  </div>
                </div>

                <div className="ac-agent-card-stats">
                  <span className="ac-badge" data-tone="link">
                    <MessageSquare size={11} />
                    {assigned.length} asignados
                  </span>
                  <span className="ac-badge" data-tone={unanswered.length > 0 ? "hot" : "muted"}>
                    <MailWarning size={11} />
                    {unanswered.length} sin responder
                  </span>
                </div>

                {agentAreas && (
                  <fieldset className="ac-agent-card-areas">
                    <legend>Áreas</legend>
                    <div className="ac-agent-card-areas-list">
                      {AREAS.map((area) => (
                        <label key={area} className="ac-agent-card-area">
                          <input
                            type="checkbox"
                            checked={agentAreas.includes(area)}
                            disabled={areasLocked}
                            onChange={(e) => onToggleArea(agent, area, e.target.checked)}
                            aria-label={`${AREA_LABELS[area]}: ${agent.displayName}`}
                          />
                          {AREA_LABELS[area]}
                        </label>
                      ))}
                    </div>
                    {canManageAll && agentAreas.length === 0 && (
                      <p className="ac-agent-card-areas-hint">Sin áreas: Seba no le pasa casos por área.</p>
                    )}
                  </fieldset>
                )}

                <AgentMetricsRow metrics={metricsByAgent.get(agent.id)} role={agent.role} />

                {assigned.length > 0 && (
                  <div className="ac-agent-card-chats">
                    {assigned.slice(0, 5).map((c) => (
                      <Link
                        key={c.id}
                        href={`/inbox?conversation=${c.id}`}
                        className="ac-agent-card-chat"
                        data-unread={c.unreadCount > 0}
                      >
                        {contactName(c)}
                      </Link>
                    ))}
                    {assigned.length > 5 && (
                      <span className="ac-agent-card-chat-more">+{assigned.length - 5} más</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
