"use client";

import { Check, Flame, Target, Trophy, X } from "lucide-react";
import type { BusinessHours } from "@/lib/business-hours";
import type { MetaVenta } from "@/lib/paneles/parse";
import { metaDiariaDelDia, porcentaje, racha } from "@/lib/paneles/rendimiento";
import { formatoDivisa } from "@/lib/ventas-saint/moneda";
import "./metas.css";

/**
 * «Cumplimiento de la meta diaria» (V-T8a, 2/12/2026): los últimos 30 días
 * hábiles de un canal, cada uno cumplido o no contra la meta que regía ese día,
 * con la racha, el mejor día y cuántos se cumplieron. Se mudó de Analíticas
 * (`analiticas/rendimiento.tsx`), donde medía lo ENVIADO a SAINT; acá mide lo
 * FACTURADO, en divisa y sin IVA (plan «Ventas SAINT», V8 y V9).
 *
 * Reglas que se conservan del calendario original:
 * - Un día cerrado según el horario, o anterior a toda meta, no tiene meta: no
 *   entra al calendario y no corta la racha ni la suma.
 * - Hoy aparece «en curso»: no cuenta como cumplido ni como incumplido.
 *
 * Y una nueva: `valor: null` es «la base no dio el facturado de ese día». Se
 * pinta «—» y no cuenta ni como incumplido ni como cero (nunca un cero que
 * parezca verdad), y tampoco corta la racha por sí solo: la racha lo salta igual
 * que a un día sin meta. Un `0` de verdad sí es un día incumplido.
 *
 * En `resumen` la meta es la SUMA de las vigentes de online y tienda ese día,
 * siempre; no depende de `CANAL_TIENDA_VISIBLE` (ver `metaDiariaDelDia`).
 */

const DIAS_A_MOSTRAR = 30;

type Canal = "online" | "tienda" | "resumen";

interface DiaDelCalendario {
  dia: string;
  valor: number | null;
  meta: number;
  enCurso: boolean;
  /** `null` mientras no se sabe: hoy, o un día sin dato. */
  cumplida: boolean | null;
}

/** «vie 13 nov» para una clave `YYYY-MM-DD` (sin zona horaria de por medio: es una fecha plana). */
function etiquetaDeDia(clave: string): string {
  // `es-VE` imprime «nov.» en Node 26 y «nov» en otras versiones de ICU: se quita el punto.
  return new Intl.DateTimeFormat("es-VE", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
    .format(new Date(`${clave}T12:00:00Z`))
    .replace(/[.,]/g, "");
}

/**
 * El monto del cuadrito de un día: entero y sin espacio, para que quepa en 64 px (`$1.250`).
 * Con más de 6 cifras pasa a la forma corta (`$1,04 M`): a 390 px `$1.019.826` desbordaba el
 * cuadrito (revisión visual del 3/12/2026). El monto completo sigue en `title` y `aria-label`.
 */
function montoCompacto(n: number): string {
  const entero = Math.round(n);
  if (Math.abs(entero) >= 1_000_000) {
    const millones = (entero / 1_000_000).toFixed(2).replace(".", ",");
    return `$${millones} M`;
  }
  return `$${entero.toLocaleString("es-VE")}`;
}

function armarDias(
  dias: { dia: string; valor: number | null }[],
  metas: MetaVenta[],
  canal: Canal,
  horario: BusinessHours,
  hoy: string
): DiaDelCalendario[] {
  const armados: DiaDelCalendario[] = [];
  for (const { dia, valor } of [...dias].sort((a, b) => a.dia.localeCompare(b.dia))) {
    if (dia > hoy) continue;
    const meta = metaDiariaDelDia(metas, canal, dia, horario);
    if (meta === null) continue;
    const enCurso = dia === hoy;
    armados.push({ dia, valor, meta, enCurso, cumplida: enCurso || valor === null ? null : valor >= meta });
  }
  return armados.slice(-DIAS_A_MOSTRAR);
}

function resumir(dias: DiaDelCalendario[]) {
  // Un día sin dato no cuenta para nada: ni racha, ni cumplidas, ni evaluadas, ni mejor día.
  const conDato = dias.filter((d): d is DiaDelCalendario & { valor: number } => d.valor !== null);
  const terminados = conDato.filter((d) => !d.enCurso);
  const mejor = conDato.reduce<{ dia: string; valor: number } | null>(
    (m, d) => (m === null || d.valor > m.valor ? { dia: d.dia, valor: d.valor } : m),
    null
  );
  return {
    racha: racha(terminados.map((d) => ({ dia: d.dia, logrado: d.valor, meta: d.meta }))),
    mejor: mejor && mejor.valor > 0 ? mejor : null,
    cumplidas: terminados.filter((d) => d.cumplida).length,
    evaluadas: terminados.length,
  };
}

function Dia({ d }: { d: DiaDelCalendario }) {
  const corto = etiquetaDeDia(d.dia).split(" ").slice(0, 2).join(" ");
  if (d.valor === null && !d.enCurso) {
    const sinDato = `${etiquetaDeDia(d.dia)}: sin dato`;
    return (
      <li className="vm-dia vm-dia--sin-dato" aria-label={sinDato} title={sinDato}>
        <span>{corto}</span>
        <b>—</b>
        <small>sin dato</small>
      </li>
    );
  }
  const estado = d.enCurso ? "Día en curso" : d.cumplida ? "Meta cumplida" : "No se cumplió la meta";
  const pct = porcentaje(d.valor, d.meta);
  const detalle = `${etiquetaDeDia(d.dia)}: ${formatoDivisa(d.valor)} de ${formatoDivisa(d.meta)}${pct === null ? "" : ` (${Math.round(pct)} %)`}. ${estado}`;
  return (
    <li
      className={`vm-dia ${d.enCurso ? "vm-dia--curso" : d.cumplida ? "vm-dia--si" : "vm-dia--no"}`}
      aria-label={detalle}
      title={detalle}
    >
      <span>{corto}</span>
      {d.enCurso ? <small>en curso</small> : d.cumplida ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
      <b>{d.valor === null ? "—" : montoCompacto(d.valor)}</b>
    </li>
  );
}

export function CalendarioMetas({
  dias,
  metas,
  canal,
  horario,
  hoy,
}: {
  /** El facturado de cada día en divisa (sin IVA); `null` = sin dato. Un día que no esté en la lista no se pinta. */
  dias: { dia: string; valor: number | null }[];
  metas: MetaVenta[];
  canal: Canal;
  horario: BusinessHours;
  /** `YYYY-MM-DD` de hoy en Caracas (`todayKey`). */
  hoy: string;
}) {
  const calendario = armarDias(dias, metas, canal, horario, hoy);

  return (
    <section className="pn-card pn-card--panel" aria-labelledby="vm-cumpl-titulo">
      <div className="pn-card__cab">
        <div>
          <p className="pn-eyebrow">Últimos 30 días hábiles · contra lo facturado</p>
          <h2 className="pn-card__titulo" id="vm-cumpl-titulo">
            Cumplimiento de la meta diaria
          </h2>
        </div>
      </div>
      {calendario.length === 0 ? (
        <div className="pn-vacio">
          <Target size={20} aria-hidden="true" />
          <p style={{ margin: 0 }}>
            Todavía no hay una meta diaria para este canal, o ninguno de estos días fue hábil con meta vigente.
          </p>
        </div>
      ) : (
        <Contenido calendario={calendario} />
      )}
    </section>
  );
}

function Contenido({ calendario }: { calendario: DiaDelCalendario[] }) {
  const resumen = resumir(calendario);
  // La meta vigente es la del último día del calendario: todos los que se pintan tienen meta.
  const ultima = calendario[calendario.length - 1];
  const hayDiasSinDato = calendario.some((d) => d.valor === null && !d.enCurso);

  return (
    <div className="vm-cumpl">
      <div>
        <ol className="vm-cal" aria-label={`Cumplimiento de la meta, últimos ${calendario.length} días hábiles`}>
          {calendario.map((d) => (
            <Dia key={d.dia} d={d} />
          ))}
        </ol>
        <div className="vm-leyenda">
          <span>
            <Check size={14} aria-hidden="true" />
            Meta cumplida
          </span>
          <span>
            <X size={14} aria-hidden="true" />
            No se cumplió
          </span>
          {hayDiasSinDato && (
            <span>
              <i className="vm-leyenda__sin-dato" aria-hidden="true" />
              Sin dato
            </span>
          )}
        </div>
      </div>
      <div className="vm-lado">
        <div className="vm-stat" role="group" aria-label="Meta diaria">
          <span>
            <Target size={14} aria-hidden="true" />
            Meta diaria
          </span>
          <b>{formatoDivisa(ultima.meta)}</b>
          <small>vigente el {etiquetaDeDia(ultima.dia)}</small>
        </div>
        <div className="vm-stat" role="group" aria-label="Racha">
          <span>
            <Flame size={14} aria-hidden="true" />
            Racha
          </span>
          <b>{resumen.racha}</b>
          <small>{resumen.racha === 1 ? "día seguido" : "días seguidos"} sin contar hoy</small>
        </div>
        <div className="vm-stat" role="group" aria-label="Mejor día">
          <span>
            <Trophy size={14} aria-hidden="true" />
            Mejor día
          </span>
          <b>{resumen.mejor ? formatoDivisa(resumen.mejor.valor) : "—"}</b>
          <small>{resumen.mejor ? etiquetaDeDia(resumen.mejor.dia) : "Sin facturado en estos días"}</small>
        </div>
        <div className="vm-stat" role="group" aria-label="Cumplidas">
          <span>
            <Check size={14} aria-hidden="true" />
            Cumplidas
          </span>
          <b>
            {resumen.cumplidas} de {resumen.evaluadas}
          </b>
          <small>días terminados con meta</small>
        </div>
      </div>
    </div>
  );
}
