"use client";

import type { BusinessHours } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import { VISTAS, type Vista } from "@/lib/paneles/canal";
import type { PanelVentas } from "@/lib/paneles/parse";
import { etiquetaDiaMes } from "@/lib/paneles/periodos";
import { MIN_DIAS_CURVA, curvaHoraria, diasConVentasParaCurva, proyeccion } from "@/lib/paneles/rendimiento";
import { crmMinuteOfDay } from "@/lib/time-zone";
import { formatoUsd } from "@/components/paneles/panel-marco";
import {
  acumuladoPorHora,
  canalDeVista,
  horaEnteraDeCaracas,
  proximaApertura,
  ventanaDeHoy,
} from "@/components/paneles/dashboard/calculos";
import { Cifra } from "@/components/paneles/dashboard/cifra";
import { GraficoRitmo } from "@/components/paneles/dashboard/grafico-ritmo";

/**
 * La tarjeta héroe oscura del Dashboard (plan "Paneles", C4, 13/11/2026): lo
 * enviado a SAINT hoy, su proyección y su ritmo por hora. Es la ÚNICA tarjeta
 * oscura de la página.
 *
 * Decisiones:
 * - «Enviado hoy» es lo ENVIADO a SAINT hoy (lo mismo que la tarjeta de ingresos).
 * - Hasta el 2/12/2026 (V-T8a) la tarjeta también medía el día contra la meta
 *   diaria: anillo de avance, «Faltan», «Meta cumplida», el lápiz para editarla, la
 *   línea de meta del ritmo y la racha. La meta se mudó a «Ventas SAINT» y se mide
 *   contra lo FACTURADO (plan «Ventas SAINT», V8 y V9), porque un envío es una
 *   espera creada, no una venta cobrada. Acá se conservan el monto enviado, la
 *   proyección, el ritmo por hora (solo la línea real) y, en un día cerrado, la
 *   próxima apertura.
 * - Un día cerrado (15/11/2026) dice cuándo abre; lo que no se pueda calcular
 *   (horario sin ningún día abierto) es «—».
 */
export function TarjetaRendimiento({
  hoy,
  historia,
  horario,
  vista,
  ahora,
  piso = null,
}: {
  hoy: PanelVentas;
  historia: Bloque<PanelVentas>;
  horario: BusinessHours;
  vista: Vista;
  ahora: Date;
  /** El piso de datos de los paneles (`rangos.piso`): la curva no mira días anteriores. */
  piso?: Date | null;
}) {
  const ventana = ventanaDeHoy(horario, ahora);
  const abre = ventana !== null;
  const enviado = canalDeVista(hoy, vista).ingresos;
  const apertura = abre ? null : proximaApertura(horario, ahora);

  const horaActual = crmMinuteOfDay(ahora) / 60;
  const perfilDeLaVista = historia.ok
    ? historia.dato.perfil_horario.map((d) => ({
        dia: d.dia,
        porHora: vista === "online" ? d.online : vista === "tienda" ? d.tienda : d.online.map((v, h) => v + d.tienda[h]),
      }))
    : [];
  const curva = historia.ok ? curvaHoraria(perfilDeLaVista, piso) : null;
  // «van N»: los días con ventas que ya cuentan para la curva (los mismos que ella acepta).
  const diasDeCurva = diasConVentasParaCurva(perfilDeLaVista, piso);
  const proyectado = enviado !== null ? proyeccion(enviado, horaActual, curva) : null;

  const etiquetaVista = VISTAS.find((v) => v.id === vista)?.etiqueta ?? "";

  // El eje del ritmo: del inicio de la atención al cierre (incluye una hora de gracia si se vende después).
  const desdeHora = ventana ? Math.floor(ventana.desde) : 0;
  const hastaHora = ventana ? Math.min(23, Math.ceil(ventana.hasta)) : 23;
  const horaEntera = horaEnteraDeCaracas(ahora);
  const real = acumuladoPorHora(hoy, vista, horaEntera);

  return (
    <section aria-label="Enviado hoy a SAINT" className="pn-card pn-card--panel pn-card--hero pd-hero">
      <div className="pn-card__cab">
        <div>
          <p className="pn-eyebrow">Hoy</p>
          <h2 className="pn-card__titulo">Enviado hoy a SAINT</h2>
        </div>
        <span className="pn-chip">{etiquetaVista}</span>
      </div>

      {!abre ? (
        <div className="pd-cerrado">
          <p className="pd-cerrado__txt">Hoy la tienda no abre</p>
          {enviado !== null && enviado > 0 && (
            <p className="pn-subtitulo">Aun así se enviaron {formatoUsd(enviado)} a SAINT.</p>
          )}
          <dl className="pd-cerrado__datos">
            <div>
              <dt className="pn-eyebrow">Próxima apertura</dt>
              <dd>{apertura ? `${apertura.etiqueta} a las ${apertura.hora}` : "—"}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <>
          <div className="pd-hero__top">
            <div className="pd-hero__datos">
              <Cifra valor={enviado} formato={formatoUsd} className="pd-logrado" />
              <p className="pd-etq">enviado hoy</p>
            </div>
          </div>

          <p className="pd-proyeccion">
            {!historia.ok ? (
              "La proyección no está disponible ahora."
            ) : curva === null ? (
              `La proyección aparece con ${MIN_DIAS_CURVA} días con envíos${piso ? ` desde el ${etiquetaDiaMes(piso)}` : ""} (van ${diasDeCurva})`
            ) : proyectado === null ? (
              "Todavía es temprano para proyectar el día."
            ) : (
              <>
                A este ritmo hoy enviarías <b className="lm-num">{formatoUsd(proyectado)}</b>.
              </>
            )}
          </p>

          <div className="pd-ritmo-bloque">
            <div className="pd-ritmo-bloque__tit">
              <span className="pn-eyebrow">Ritmo por hora</span>
              <span className="pd-leyenda-ritmo">
                <span className="pd-leyenda-ritmo__real">Acumulado real</span>
              </span>
            </div>
            <GraficoRitmo
              real={real}
              desdeHora={desdeHora}
              hastaHora={hastaHora}
              horaActual={horaEntera}
              ariaLabel={`Envíos por hora: llevas ${formatoUsd(real[real.length - 1] ?? 0)} enviados hoy`}
            />
          </div>
        </>
      )}
    </section>
  );
}
