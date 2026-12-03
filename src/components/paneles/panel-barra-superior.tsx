import { LayoutDashboard } from "lucide-react";
import { AppTopNav } from "@/components/app-rail";
import { BUSINESS_NAME } from "@/lib/brand";
import type { PanelActivo } from "@/lib/paneles/panel-activo";

/**
 * Barra superior de los paneles (15/11/2026, `code-review` del plan "Paneles").
 * En el teléfono `.dash-rail` es `display: none` (dashboard.css, 760 px) y el
 * resto de las pantallas compensan con esta barra; en `/panel` faltaba y un
 * supervisor no podía salir sin el botón atrás. Misma estructura que `SalesView`.
 *
 * Va DENTRO del `main` (primer hijo de `.dash-content`), NUNCA como hijo directo
 * de `.dash-frame`: ese grid tiene dos columnas (trampa del FRAGMENTO, CLAUDE.md
 * 9/9/2026). Solo supervisor/admin llegan a `/panel`, así que `verPaneles` va fijo.
 * `activo` es el panel de la pantalla (15/11/2026: «Paneles» se partió en tres
 * entradas del menú y cada pantalla marca la suya).
 * Sin avatar a la derecha: no hay agente a mano y no se agregan lecturas.
 *
 * 2/12/2026 («Ventas SAINT», V-T5): esa pantalla usa el mismo marco y SÍ la abre un
 * asesor, así que `verPaneles` (por defecto `true`, como siempre) deja de ir fijo:
 * con `false` la barra sigue ahí —en el teléfono es su única salida— pero sin las
 * entradas de los paneles.
 */
export function PanelBarraSuperior({ activo, verPaneles = true }: { activo: PanelActivo; verPaneles?: boolean }) {
  return (
    <header className="dash-topbar">
      <p className="dash-brand">
        <span className="dash-brand-mark" aria-hidden="true">
          <LayoutDashboard size={14} />
        </span>
        <span className="dash-brand-name">{BUSINESS_NAME}</span>
      </p>

      <AppTopNav active={activo} verPaneles={verPaneles} />
    </header>
  );
}
