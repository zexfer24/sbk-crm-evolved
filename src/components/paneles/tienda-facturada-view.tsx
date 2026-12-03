"use client";

import Link from "next/link";
import { ControlPeriodo, ControlVista, PanelMarco } from "@/components/paneles/panel-marco";
import type { ContextoMetas } from "@/components/ventas-saint/meta-de-hoy";
import { TiendaVentas } from "@/components/ventas-saint/tienda";
import { AVISO_ANULADAS } from "@/components/ventas-saint/ventas-saint-view";
import { DEFAULT_BUSINESS_HOURS, type BusinessHours } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import type { PeriodoId } from "@/lib/paneles/periodos";
import { todayKey } from "@/lib/sales-day";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, ProductoVendido } from "@/lib/ventas-saint/tipos";
import "@/components/ventas-saint/ventas-saint.css";

/**
 * «En tienda» de Analíticas (3/12/2026, plan «Ventas SAINT», V-T13; del Dashboard también hasta V-T15, el mismo día,
 * que le dio su propia pantalla unificada). Pedido del
 * operador: «a juro tiene que verse el "en tienda"». Con `?vista=tienda` el panel ya no
 * pintan lo ENVIADO a SAINT desde Inventario (siempre ~$0: ese canal sigue oculto, ver
 * `CANAL_TIENDA_VISIBLE`) sino lo FACTURADO en el mostrador, la misma lectura y la misma
 * pantalla de la pestaña «En tienda» de «Ventas SAINT» (`TiendaVentas`, con su meta de hoy y
 * su calendario). Llega con los bloques ya leídos por `leerGerencia`: una lectura caída pinta
 * «No disponible» en su bloque y el resto sigue.
 *
 * Se queda en el marco de su panel (`PanelMarco`, con el rail y la barra superior), con el
 * selector «Resumen · Online · En tienda» y el período de los paneles, y enlaza a «Ventas
 * SAINT» para ver todo (el período viaja en la URL).
 */

export interface TiendaFacturadaViewProps {
  /** El panel que lo muestra: decide el título y qué entrada del menú queda marcada. Desde el 3/12/2026 (V-T15) solo Analíticas: el Dashboard unificó sus tres vistas en `DashboardView`. */
  panel: "analiticas";
  /** El período de los paneles (`?periodo=`), ya normalizado: es el que pinta el selector y viaja en el enlace. */
  periodo: PeriodoId;
  /** El mismo período resuelto para la lectura de SAINT (con su anterior). */
  rango: PeriodoResuelto;
  /** El instante de la lectura (lo fija el servidor). */
  ahora: Date;
  totales: Bloque<FacturadoTotales>;
  /** `null`: no se pudo pedir el período anterior. */
  anterior: Bloque<FacturadoTotales> | null;
  productos: Bloque<ProductoVendido[]>;
  /** Llega solo si la página leyó la vista `tienda`; sin él se avisa en su sitio en vez de lanzar. */
  tienda?: Bloque<FacturadoTienda>;
  metas: Bloque<MetaVenta[]>;
  /** Los últimos 45 días terminando hoy: de ahí sale lo facturado de cada día para la meta. */
  recientes: Bloque<FacturadoTotales>;
  horario?: BusinessHours;
}

const TITULOS = { analiticas: "Analíticas" } as const;

/** Un bloque que la página no leyó: se avisa en su sitio en vez de lanzar. */
function ausente<T>(): Bloque<T> {
  return { ok: false, motivo: "error", detalle: "Esta vista no recibió sus datos. Reintenta." };
}

export function TiendaFacturadaView({
  panel,
  periodo,
  rango,
  ahora,
  totales,
  anterior,
  productos,
  tienda,
  metas,
  recientes,
  horario,
}: TiendaFacturadaViewProps) {
  // «Hoy» es el de Caracas en el instante de la lectura, nunca el período elegido: la meta de hoy
  // no cambia al pasar de «hoy» a «30 días».
  const meta: ContextoMetas = { metas, recientes, horario: horario ?? DEFAULT_BUSINESS_HOURS, hoy: todayKey(ahora) };

  return (
    <PanelMarco
      panel={panel}
      titulo={TITULOS[panel]}
      ahora={ahora}
      controles={
        <>
          <ControlVista vista="tienda" />
          <ControlPeriodo periodo={periodo} />
        </>
      }
    >
      <TiendaVentas
        periodo={rango}
        totales={totales}
        anterior={anterior}
        tienda={tienda ?? ausente()}
        productos={productos}
        meta={meta}
      />

      <p className="vs-pie">{AVISO_ANULADAS}</p>
      <p className="vs-pie">
        <Link href={`/ventas-saint?periodo=${periodo}&vista=tienda`}>Ver todo en Ventas SAINT</Link>
      </p>
    </PanelMarco>
  );
}
