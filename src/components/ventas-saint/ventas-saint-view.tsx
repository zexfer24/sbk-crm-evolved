"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PanelMarco } from "@/components/paneles/panel-marco";
import { SlidingPills } from "@/components/sliding-pills";
import { ControlPeriodo } from "@/components/ventas-saint/control-periodo";
import type { ContextoMetas } from "@/components/ventas-saint/meta-de-hoy";
import { MisPedidos } from "@/components/ventas-saint/mis-pedidos";
import { OnlineVentas } from "@/components/ventas-saint/online";
import { ResumenVentas } from "@/components/ventas-saint/resumen";
import { TiendaVentas } from "@/components/ventas-saint/tienda";
import { VISTAS_VENTAS_SAINT, type VistaVentasSaint } from "@/components/ventas-saint/vistas";
import { DEFAULT_BUSINESS_HOURS, type BusinessHours } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import { todayKey } from "@/lib/sales-day";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type {
  AlertaPedidos,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  PaginaPedidos,
  ProductoVendido,
} from "@/lib/ventas-saint/tipos";
import "@/components/ventas-saint/ventas-saint.css";

/** V12 del plan: aviso fijo al pie de las tres pestañas de gerencia. */
export const AVISO_ANULADAS = "Las facturas anuladas en SAINT todavía no se descuentan.";

export interface VentasSaintViewProps {
  /** El instante de la lectura (lo fija el servidor). */
  ahora: Date;
  periodo: PeriodoResuelto;
  vista: VistaVentasSaint;
  /** Supervisor/admin: las tres pestañas. `false` (asesor): solo «Mis pedidos». */
  esGerencia: boolean;
  /** Cada bloque llega SOLO si la pestaña activa lo necesita: la página no lee los demás. */
  totales?: Bloque<FacturadoTotales>;
  /** `null`: no se pudo pedir el período anterior (sin último documento o total caído). */
  anterior?: Bloque<FacturadoTotales> | null;
  productos?: Bloque<ProductoVendido[]>;
  online?: Bloque<FacturadoOnline>;
  tienda?: Bloque<FacturadoTienda>;
  pedidos?: Bloque<PaginaPedidos>;
  alertas?: Bloque<AlertaPedidos[]>;
  /** Las metas diarias (solo gerencia, V-T8b). */
  metas?: Bloque<MetaVenta[]>;
  /** Los últimos 45 días terminando hoy: de ahí sale lo facturado de cada día para la meta (solo gerencia). */
  recientes?: Bloque<FacturadoTotales>;
  /** El horario de la tienda decide qué días tienen meta; sin él, el horario por defecto. */
  horario?: BusinessHours;
}

/** Un bloque que la página no leyó: se avisa en su sitio en vez de lanzar. */
function ausente<T>(): Bloque<T> {
  return { ok: false, motivo: "error", detalle: "Esta pestaña no recibió sus datos. Reintenta." };
}

function PestanasVentas({ vista }: { vista: VistaVentasSaint }) {
  const router = useRouter();
  const pathname = usePathname();
  const actuales = useSearchParams();

  function cambiar(nueva: VistaVentasSaint) {
    // Conserva el período y el rango: la URL es la fuente de verdad.
    const params = new URLSearchParams(actuales?.toString() ?? "");
    params.set("vista", nueva);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="pn-scroll">
      <SlidingPills
        ariaLabel="Vista"
        variant="tablist"
        tone="segmented"
        value={vista}
        onChange={cambiar}
        items={VISTAS_VENTAS_SAINT.map((v) => ({ value: v.id, label: v.etiqueta }))}
      />
    </div>
  );
}

/**
 * «Ventas SAINT» (plan del 2/12/2026, V-T5): el marco de los paneles (`PanelMarco`, que
 * trae el rail, la barra superior y el refresco cada 60 s —V13—) con el período en la
 * cabecera y, debajo, la pestaña activa. Gerencia ve Resumen · Online · Tienda; un asesor
 * ve SOLO «Mis pedidos», sin pestañas ni totales ni el pie de las anuladas (no hay totales
 * a los que aclarar). Aunque la página le pasara una `vista` de gerencia a un asesor, acá
 * no se pinta: la decisión de pantalla no depende de un parámetro de la URL.
 */
export function VentasSaintView({
  ahora,
  periodo,
  vista,
  esGerencia,
  totales,
  anterior = null,
  productos,
  online,
  tienda,
  pedidos,
  alertas,
  metas,
  recientes,
  horario,
}: VentasSaintViewProps) {
  // «Hoy» es el de Caracas en el instante de la lectura, nunca el período elegido: la meta de
  // hoy no cambia al pasar de «hoy» a «30 días».
  const meta: ContextoMetas = {
    metas: metas ?? ausente(),
    recientes: recientes ?? ausente(),
    horario: horario ?? DEFAULT_BUSINESS_HOURS,
    hoy: todayKey(ahora),
  };
  return (
    <PanelMarco
      panel="ventas-saint"
      titulo="Ventas SAINT"
      ahora={ahora}
      verPaneles={esGerencia}
      controles={<ControlPeriodo periodo={periodo} />}
    >
      {esGerencia ? (
        <>
          <PestanasVentas vista={vista} />

          {vista === "resumen" && (
            <ResumenVentas
              ahora={ahora}
              periodo={periodo}
              totales={totales ?? ausente()}
              anterior={anterior}
              productos={productos ?? ausente()}
              meta={meta}
            />
          )}
          {vista === "online" && (
            <OnlineVentas
              periodo={periodo}
              totales={totales ?? ausente()}
              anterior={anterior}
              online={online ?? ausente()}
              pedidos={pedidos ?? ausente()}
              alertas={alertas ?? ausente()}
              productos={productos ?? ausente()}
              meta={meta}
            />
          )}
          {vista === "tienda" && (
            <TiendaVentas
              periodo={periodo}
              totales={totales ?? ausente()}
              anterior={anterior}
              tienda={tienda ?? ausente()}
              productos={productos ?? ausente()}
              meta={meta}
            />
          )}

          <p className="vs-pie">{AVISO_ANULADAS}</p>
        </>
      ) : (
        <MisPedidos periodo={periodo} pedidos={pedidos ?? ausente()} alertas={alertas ?? ausente()} />
      )}
    </PanelMarco>
  );
}
