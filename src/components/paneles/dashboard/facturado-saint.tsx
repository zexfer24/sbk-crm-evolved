"use client";

import Link from "next/link";
import { PanelBloque } from "@/components/paneles/panel-marco";
import { BloqueMetaDeHoy, type ContextoMetas } from "@/components/ventas-saint/meta-de-hoy";
import { TarjetaReparto, TarjetasVentas } from "@/components/ventas-saint/tarjetas";
import { comparaPorModulo, textoContra } from "@/components/ventas-saint/variacion";
import type { FacturadoDelPanel } from "@/app/ventas-saint/leer";
import type { BusinessHours } from "@/lib/business-hours";
import { todayKey } from "@/lib/sales-day";
import "@/components/ventas-saint/ventas-saint.css";
import "@/components/paneles/dashboard/dashboard.css";

/**
 * «Facturado en SAINT» arriba del Dashboard (3/12/2026, plan «Ventas SAINT», V-T13). Hasta hoy
 * el Dashboard solo mostraba lo ENVIADO a SAINT (una espera creada, sin cobrar); el operador
 * pidió ver arriba, en Resumen y Online, lo FACTURADO de verdad y la meta de hoy. Reutiliza las
 * piezas de «Ventas SAINT»: las cuatro tarjetas (`TarjetasVentas`, con el reparto
 * Online/Tienda como cuarta, `TarjetaReparto`) y `BloqueMetaDeHoy`.
 *
 * - Resumen: el total, igual que `resumen.tsx`.
 * - Online: su módulo, con la misma regla V6 de `online.tsx` (`comparaPorModulo`: antes del
 *   3/12/2026 no hay variación por módulo). El aviso de V6 lo trae `TarjetaReparto` —es la
 *   cuarta tarjeta—, así que sale UNA sola vez; ponerlo también arriba lo duplicaría.
 * - Sin calendario de metas: ese vive en «Ventas SAINT» (el enlace de la cabecera lleva allá).
 *
 * Lo que dice «venta» o «facturado» vive SOLO acá: el resto del Dashboard sigue sin llamar así
 * a lo enviado (`sin-palabra-venta.test.tsx` excluye esta sección y nada más).
 *
 * Cada bloque degrada por su cuenta: si cae la lectura, «No disponible» sale en esta sección y
 * el resto del Dashboard sigue.
 */

export function FacturadoSaint({
  vista,
  facturado,
  horario,
  ahora,
}: {
  vista: "resumen" | "online";
  facturado: FacturadoDelPanel;
  /** El horario de la tienda decide qué días tienen meta (el que ya lee la página). */
  horario: BusinessHours;
  /** El instante de la lectura: «hoy» de la meta es el de Caracas en ese instante. */
  ahora: Date;
}) {
  const { periodo } = facturado;
  const meta: ContextoMetas = { metas: facturado.metas, recientes: facturado.recientes, horario, hoy: todayKey(ahora) };
  const anteriorDato = facturado.anterior?.ok ? facturado.anterior.dato : null;

  return (
    <section className="pd-facturado" aria-label="Facturado en SAINT">
      <div className="pd-facturado__cab">
        <h2 className="vs-subtitulo">Facturado en SAINT</h2>
        <Link className="pd-facturado__enlace" href={`/ventas-saint?periodo=${periodo.periodo}&vista=${vista}`}>
          Ver todo en Ventas SAINT
        </Link>
      </div>

      <PanelBloque bloque={facturado.totales} nombre="Totales facturados en SAINT">
        {(t) => {
          const comparable = comparaPorModulo(periodo, t, anteriorDato);
          const reparto = <TarjetaReparto totales={t} comparable={comparable} />;
          if (vista === "resumen") {
            return (
              <TarjetasVentas
                resumen={t.total}
                anterior={anteriorDato?.total ?? null}
                contra={textoContra(periodo)}
                cuarta={reparto}
              />
            );
          }
          return (
            <TarjetasVentas
              resumen={t.modulos.online}
              anterior={comparable ? (anteriorDato?.modulos.online ?? null) : null}
              sinVariacion={!comparable}
              contra={textoContra(periodo)}
              cuarta={reparto}
            />
          );
        }}
      </PanelBloque>

      <BloqueMetaDeHoy canal={vista} contexto={meta} periodo={periodo} />
    </section>
  );
}
