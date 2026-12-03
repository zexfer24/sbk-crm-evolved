"use client";

import { useEffect } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@heroui/react";
import { AppRail } from "@/components/app-rail";
// `.dash-frame`/`.dash-empty*` los define esta hoja, y el componente de vista —quien la
// importaría— no se monta cuando la página lanza antes de renderizarlo (mismo hallazgo del
// 19/9/2026 que `ventas/error.tsx` y `agent-control/error.tsx`).
import "@/components/dashboard/dashboard.css";

/**
 * Límite de errores de «Ventas SAINT» (2/12/2026). Lo que llega acá es un fallo de la
 * página misma —sesión, una función `facturado_*` que respondió 42501, etc.—: un bloque
 * que simplemente no está disponible se pinta dentro de la pantalla (`Bloque`) y NO pasa
 * por aquí. En este Next (16.3.1) la prop del boundary es `retry`, no `reset`. Marco de
 * dos hijos directos de `.dash-frame` (trampa del FRAGMENTO, 9/9/2026). Sin saber el rol,
 * el rail va sin las entradas de los paneles (falla cerrado).
 */
export default function VentasSaintError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    // Boundary de cliente: no hay `lib/log.ts` (es `server-only`).
    console.error("No se pudo cargar Ventas SAINT:", error);
  }, [error]);

  return (
    <div className="dash">
      <div className="dash-frame">
        <AppRail active="ventas-saint" />

        <main className="dash-main">
          <div className="dash-content">
            <div className="dash-empty" role="alert">
              <AlertTriangle size={28} aria-hidden="true" />
              <p className="dash-empty-title">Ventas SAINT no pudo cargar</p>
              <p className="dash-empty-hint">
                Hubo un problema al traer las ventas facturadas. Intenta de nuevo en unos segundos.
              </p>
              <Button variant="primary" onPress={() => retry()}>
                <RefreshCw size={14} aria-hidden="true" />
                Reintentar
              </Button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
