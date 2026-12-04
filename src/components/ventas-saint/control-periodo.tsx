"use client";

import { useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { SlidingPills } from "@/components/sliding-pills";
import { hrefPeriodo, PERIODOS_VENTAS, type PeriodoResuelto, type PeriodoVentas } from "@/lib/ventas-saint/periodos";
import "@/components/ventas-saint/ventas-saint.css";

/**
 * Selector de período de «Ventas SAINT» (plan del 2/12/2026): Hoy · 7 días · 30 días ·
 * Este mes · Este año · «Del–al». Igual que los controles de los paneles NO guarda el
 * período: cambia la URL con `router.replace(..., { scroll: false })` y el servidor
 * vuelve a leer — la URL es la fuente de verdad y se puede compartir. `hrefPeriodo` arma
 * la URL conservando lo demás (sobre todo `?vista=`) y descarta `desde`/`hasta` al salir
 * de un rango libre.
 *
 * «Del–al» no navega por sí sola: despliega dos `input type="date"` y un botón Aplicar.
 * Un rango inválido NO se valida acá: se manda y `resolverPeriodo` (el único que sabe las
 * reglas: orden, futuro, tope de 400 días) devuelve un `error` que se muestra debajo, con
 * la pantalla en «hoy». Las fechas que escribió el visitante se leen de la URL para que no
 * se pierdan al fallar.
 *
 * La tira de períodos va en un carril `.pn-scroll` (scroll horizontal propio a 390 px):
 * nunca se le pone `overflow` directo a `.lm-pills` (trampa del 30/9/2026).
 */
export function ControlPeriodo({ periodo }: { periodo: PeriodoResuelto }) {
  const router = useRouter();
  const pathname = usePathname();
  const actuales = useSearchParams();
  const consulta = actuales?.toString() ?? "";
  const [editando, setEditando] = useState(false);
  const [desde, setDesde] = useState(actuales?.get("desde") ?? "");
  const [hasta, setHasta] = useState(actuales?.get("hasta") ?? "");

  const enUrl = actuales?.get("periodo") === "rango";
  const mostrarFechas = editando || enUrl;
  const base = consulta ? `${pathname}?${consulta}` : pathname;

  function ir(seleccion: { periodo: PeriodoVentas; desde?: string; hasta?: string }) {
    router.replace(hrefPeriodo(base, seleccion), { scroll: false });
  }

  function elegir(valor: PeriodoVentas) {
    if (valor === "rango") {
      setEditando(true);
      return;
    }
    setEditando(false);
    ir({ periodo: valor });
  }

  function aplicar(evento: FormEvent) {
    evento.preventDefault();
    ir({ periodo: "rango", desde, hasta });
  }

  return (
    <div className="vs-periodo">
      <div className="pn-scroll">
        <SlidingPills
          ariaLabel="Período"
          tone="segmented"
          value={mostrarFechas ? "rango" : periodo.periodo}
          onChange={elegir}
          items={PERIODOS_VENTAS.map((p) => ({ value: p.id, label: p.etiqueta }))}
        />
      </div>

      {mostrarFechas && (
        <form className="vs-fechas" onSubmit={aplicar}>
          <label className="vs-fecha">
            <span>Desde</span>
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </label>
          <label className="vs-fecha">
            <span>Hasta</span>
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </label>
          <button type="submit" className="pn-boton">
            Aplicar
          </button>
        </form>
      )}

      {periodo.error && (
        <p className="vs-aviso" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          {periodo.error}
        </p>
      )}
    </div>
  );
}
