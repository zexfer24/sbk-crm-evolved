"use client";

import { useEffect } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@heroui/react";
import "@/components/seguridad/seguridad.css";

/**
 * Límite de errores de `/seguridad` (T4, plan "El CRM solo abre en las
 * computadoras del negocio", 2/12/2026). Sin `AppRail`: esta cuenta no ve el
 * resto del CRM. Este Next (16.3.1) trae `retry` estable —re-pide y
 * re-renderiza el segmento—, no `reset` (ver `agent-control/error.tsx`). La
 * hoja se importa a propio: el componente de vista que normalmente la trae NO
 * se monta cuando la página lanza antes de renderizarlo.
 */
export default function SeguridadError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error("No se pudo cargar /seguridad:", error);
  }, [error]);

  return (
    <div className="seg">
      <main className="seg-contenido">
        <div className="seg-card" role="alert">
          <AlertTriangle size={26} aria-hidden="true" />
          <h1 className="seg-h2">No se pudo abrir el panel de accesos</h1>
          <p className="seg-nota">
            Hubo un problema al comprobar tu sesión. Tu acceso no cambió: reintenta en unos segundos.
          </p>
          <Button className="seg-btn" onPress={() => retry()}>
            <RefreshCw size={14} aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      </main>
    </div>
  );
}
