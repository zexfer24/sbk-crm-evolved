"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@heroui/react";
import { Check, Pencil, X } from "lucide-react";
import { configErrorMessage } from "@/lib/config-write";
import { guardarMetaVenta } from "@/lib/mutations";
import { createClient } from "@/lib/supabase/client";
import type { CanalId } from "@/lib/paneles/parse";
import { todayKey } from "@/lib/sales-day";
import { formatoDivisa } from "@/lib/ventas-saint/moneda";
import "./metas.css";

/**
 * El lápiz de la meta diaria de UN canal (V-T8a, 2/12/2026). Antes vivía dentro
 * de la tarjeta oscura del Dashboard (`tarjeta-rendimiento.tsx`), que editaba los
 * canales visibles y, en el resumen, abría dos campos; la meta se mudó a «Ventas
 * SAINT» y se mide contra lo FACTURADO, así que este editor es de un solo canal y
 * lo monta la pestaña de ese canal (la del resumen es la suma y no se escribe).
 *
 * Decisiones que se conservan de la tarjeta:
 * - Editarla escribe una fila `vigente_desde = hoy` (`guardarMetaVenta`): rige
 *   desde hoy y hasta que alguien la cambie, no solo hoy. «Hoy» es el de Caracas
 *   (`todayKey`), nunca el del navegador.
 * - Se edita aunque hoy la tienda esté cerrada: la fila nueva fija la meta del
 *   próximo día hábil, que es la que un supervisor quiere dejar un domingo.
 * - Mismos textos y validación (`DIA_FALLO`) y mismos toasts. La meta es en
 *   divisa y sin IVA, como la factura de SAINT.
 */

const ETIQUETA: Record<CanalId, string> = {
  online: "Meta diaria online (divisa, sin IVA)",
  tienda: "Meta diaria de tienda (divisa, sin IVA)",
};

const NOMBRE_CORTO: Record<CanalId, string> = { online: "online", tienda: "de tienda" };

const DIA_FALLO = "La meta tiene que ser un monto en dólares mayor que cero.";

function montoDelCampo(texto: string): number {
  return Number(texto.trim().replace(",", "."));
}

export function MetaEditor({
  canal,
  metaActual,
  onGuardada,
}: {
  canal: CanalId;
  /** La meta vigente hoy en este canal, o `null` si todavía no hay ninguna. */
  metaActual: number | null;
  /** Se llama una vez guardada (después de `router.refresh()`), por si la pantalla necesita reaccionar. */
  onGuardada?: () => void;
}) {
  const router = useRouter();
  const idCampo = useId();
  const [editando, setEditando] = useState(false);
  const [campo, setCampo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  function abrir() {
    setCampo(metaActual?.toString() ?? "");
    setError(null);
    setEditando(true);
  }

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    const monto = montoDelCampo(campo);
    if (!Number.isFinite(monto) || monto <= 0) {
      setError(DIA_FALLO);
      return;
    }
    setError(null);
    setGuardando(true);
    try {
      await guardarMetaVenta(createClient(), canal, monto, todayKey(new Date()));
      toast.success("Meta guardada.");
      setEditando(false);
      router.refresh();
      onGuardada?.();
    } catch (fallo) {
      toast.danger(configErrorMessage(fallo, "No se pudo guardar la meta. Vuelve a intentarlo."));
    } finally {
      setGuardando(false);
    }
  }

  if (!editando) {
    return (
      <div className="vm-meta">
        <span className="vm-meta__rotulo">{ETIQUETA[canal]}</span>
        <span className="vm-meta__valor lm-num">{metaActual === null ? "Sin meta" : formatoDivisa(metaActual)}</span>
        <button type="button" className="vm-meta__lapiz" aria-label={`Editar la meta diaria ${NOMBRE_CORTO[canal]}`} onClick={abrir}>
          <Pencil size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <form className="vm-meta-form" onSubmit={guardar} noValidate>
      <label className="vm-meta-form__campo" htmlFor={`${idCampo}-${canal}`}>
        <span>{ETIQUETA[canal]}</span>
        <input
          id={`${idCampo}-${canal}`}
          className="vm-meta-form__input"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={campo}
          onChange={(e) => setCampo(e.target.value)}
          disabled={guardando}
        />
      </label>
      {error && (
        <p className="vm-meta-form__error" role="alert">
          {error}
        </p>
      )}
      <div className="vm-meta-form__acciones">
        <button type="submit" className="pn-boton" disabled={guardando}>
          <Check size={14} aria-hidden="true" />
          Guardar meta
        </button>
        <button type="button" className="pn-boton" onClick={() => setEditando(false)} disabled={guardando}>
          <X size={14} aria-hidden="true" />
          Cancelar
        </button>
      </div>
    </form>
  );
}
