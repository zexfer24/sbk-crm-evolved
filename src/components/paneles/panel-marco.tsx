"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { AppRail } from "@/components/app-rail";
import { PanelBarraSuperior } from "@/components/paneles/panel-barra-superior";
import type { PanelActivo } from "@/lib/paneles/panel-activo";
import { SlidingPills } from "@/components/sliding-pills";
import { PERIODOS, type PeriodoId } from "@/lib/paneles/periodos";
import { VISTAS_DEL_SELECTOR, type Vista } from "@/lib/paneles/canal";
import { CRM_TIME_ZONE } from "@/lib/time-zone";
import { useRefrescoDelPanel } from "@/components/paneles/use-refresco-del-panel";
import type { Bloque } from "@/lib/paneles-data";
// `.dash`, `.dash-frame`, `.dash-main`, `.dash-content`, `.dash-title`: el marco
// de siempre del CRM. `paneles.css` pone encima lo propio de los paneles.
import "@/components/dashboard/dashboard.css";
import "@/components/paneles/paneles.css";

/**
 * Marco común de los tres paneles (plan "Paneles", 13/11/2026):
 * `.dash > .dash-frame > AppRail + main`. El grid de `.dash-frame` tiene DOS
 * columnas, así que el rail y el `main` son sus ÚNICOS hijos directos (trampa
 * del FRAGMENTO de CLAUDE.md, 9/9/2026: un tercer hijo le roba la columna al
 * contenido y desarma la pantalla; jsdom no lo ve, por eso `panel-marco.test`
 * cuenta los hijos).
 *
 * En el teléfono el rail no se ve: la barra superior (`PanelBarraSuperior`, 15/11/2026)
 * va DENTRO del `main`, nunca como tercer hijo del grid.
 *
 * Sin pestañas internas (15/11/2026): el menú —rail y barra superior— ya tiene
 * una entrada por panel, y esas entradas arrastran el período y el canal
 * (`lib/paneles/hrefs.ts`). Por eso el marco ya no recibe `periodo` ni `vista`.
 *
 * Los controles de período y de vista NO guardan estado propio: cambian los
 * `searchParams` con `router.replace(..., { scroll: false })` y el servidor
 * vuelve a leer — la URL es la fuente de verdad y se puede compartir.
 */

// 2/12/2026 («Ventas SAINT», V-T5): el marco también sirve a `/ventas-saint`, que
// vive fuera de `/panel`; `PanelActivo` es la lista de pantallas que lo usan.
export type PanelId = PanelActivo;

/** Dólares con separador de miles; `null` es "no se puede calcular" y se pinta «—», nunca $0. */
export function formatoUsd(valor: number | null | undefined): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return "—";
  return `$${valor.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** «viernes, 13 de noviembre»: hoy en hora de Caracas, sea cual sea la zona del navegador. */
export function fechaLargaDeHoy(ahora: Date): string {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: CRM_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(ahora);
}

/**
 * «9:42 a. m.»: la hora de la lectura en Caracas. Los espacios que mete el ICU
 * (U+00A0 y U+202F, el estrecho de Node 20+) se normalizan a un espacio común
 * para que el texto sea el mismo en cualquier navegador y se pueda buscar.
 */
export function horaDeLectura(ahora: Date): string {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: CRM_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(ahora)
    .replace(/[  ]/g, " ");
}

export function PanelMarco({
  panel,
  titulo,
  ahora,
  controles,
  verPaneles = true,
  children,
}: {
  panel: PanelId;
  titulo: string;
  /** El instante de la lectura (lo fija el servidor: cliente y servidor pintan la misma fecha). */
  ahora: Date;
  /** Slot de controles (período, vista…) a la derecha de la cabecera. */
  controles?: ReactNode;
  /**
   * `false` para quien no es supervisor/admin (un asesor en «Ventas SAINT»): ni el rail ni
   * la barra superior ofrecen las entradas de los paneles. Los tres paneles de siempre
   * no la pasan y siguen con `true`. Es de pantalla; el candado de verdad está en la base.
   */
  verPaneles?: boolean;
  children: ReactNode;
}) {
  // Relectura automática cada 60 s con la pestaña visible (T5, 21/11/2026).
  const { refrescar, refrescando } = useRefrescoDelPanel();
  return (
    <div className="dash">
      <div className="dash-frame">
        <AppRail active={panel} verPaneles={verPaneles} />

        <main className="dash-main">
          <div className="dash-content pn-contenido">
            <PanelBarraSuperior activo={panel} verPaneles={verPaneles} />
            <header className="pn-cab">
              <div className="pn-cab__titulos">
                <p className="pn-eyebrow">{fechaLargaDeHoy(ahora)}</p>
                <h1 className="dash-title dash-display">{titulo}</h1>
                <div className="pn-cab__lectura-fila">
                  <p className="pn-cab__lectura">Actualizado a las {horaDeLectura(ahora)}</p>
                  <button
                    type="button"
                    className="pn-boton pn-boton--refrescar"
                    aria-label="Refrescar ahora"
                    aria-busy={refrescando}
                    data-refrescando={refrescando ? "true" : undefined}
                    onClick={refrescar}
                    disabled={refrescando}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {controles && <div className="pn-cab__controles">{controles}</div>}
            </header>

            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controles que cambian la URL
// ---------------------------------------------------------------------------

function useCambiarParametro() {
  const router = useRouter();
  const pathname = usePathname();
  const actuales = useSearchParams();
  return (clave: string, valor: string) => {
    const params = new URLSearchParams(actuales?.toString() ?? "");
    params.set(clave, valor);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };
}

export function ControlPeriodo({ periodo }: { periodo: PeriodoId }) {
  const cambiar = useCambiarParametro();
  return (
    <div className="pn-scroll">
      <SlidingPills
        ariaLabel="Período"
        tone="segmented"
        value={periodo}
        onChange={(v) => cambiar("periodo", v)}
        items={PERIODOS.map((p) => ({ value: p.id, label: p.etiqueta }))}
      />
    </div>
  );
}

// 3/12/2026 (V-T13): ofrece SIEMPRE Resumen · Online · En tienda (`VISTAS_DEL_SELECTOR`), también con el canal
// «tienda» de lo enviado oculto: «En tienda» pinta lo facturado en el mostrador.
export function ControlVista({ vista }: { vista: Vista }) {
  const cambiar = useCambiarParametro();
  return (
    <div className="pn-scroll">
      <SlidingPills
        ariaLabel="Canal"
        tone="segmented"
        value={vista}
        onChange={(v) => cambiar("vista", v)}
        items={VISTAS_DEL_SELECTOR.map((v) => ({ value: v.id, label: v.etiqueta }))}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bloque con degradación
// ---------------------------------------------------------------------------

/**
 * Pinta el dato de un `Bloque`, o "No disponible: <motivo>" con Reintentar si la
 * lectura falló (`paneles-data.ts`). Un bloque caído no tumba a los demás.
 * Reintentar hace `router.refresh()`: el servidor vuelve a leer TODA la página.
 */
export function PanelBloque<T>({
  bloque,
  nombre,
  children,
}: {
  bloque: Bloque<T>;
  /** Qué es el bloque, para el lector de pantalla («Ventas»). */
  nombre: string;
  children: (dato: T) => ReactNode;
}) {
  const router = useRouter();
  if (bloque.ok) return <>{children(bloque.dato)}</>;
  return (
    <div className="pn-degradado" role="alert" aria-label={nombre}>
      <AlertTriangle size={18} aria-hidden="true" />
      <p className="pn-degradado__txt">
        <b>No disponible:</b> {bloque.detalle}
      </p>
      <button type="button" className="pn-boton" onClick={() => router.refresh()}>
        <RefreshCw size={13} aria-hidden="true" />
        Reintentar
      </button>
    </div>
  );
}
