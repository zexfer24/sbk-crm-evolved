"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "@heroui/react";
import type { Agent } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { fetchSombraEntrenamiento } from "@/lib/shadow-data";
import { iniciarEntrenamiento, registrarReinicioEntrenamiento } from "@/lib/mutations";
import { configErrorMessage } from "@/lib/config-write";
import { reglaLabel } from "@/lib/shadow";
import { ENTRENAMIENTO, evaluarEntrenamiento } from "@/lib/seba2/autorrevision";
import {
  entradaDeEntrenamiento,
  fechaHoraCaracas,
  horaCaracas,
  horasTexto,
  porcentajeTexto,
  serieHoraria,
  usdTexto,
  type CorridaDeEntrenamiento,
  type DatosDeEntrenamiento,
} from "@/lib/training";
import "@/components/agent-control/shadow.css";
import "@/components/agent-control/training.css";

// ---------------------------------------------------------------------------
// Pestaña «Entrenamiento» de Control IA (T5 de «Seba v2 entrena 48 h en la
// sombra», 29/11/2026). Solo supervisor y admin: la RPC `sombra_entrenamiento`
// lanza 42501 a cualquier otro y la vista ni siquiera monta la pestaña.
//
// Qué resuelve: Seba v2 entrena 48 h en sombra y el operador quiere ver, con
// números y no a ojo, si la revisión AUTOMÁTICA de cada borrador va mejorando.
// El criterio de «terminado» NO vive acá: lo calcula `evaluarEntrenamiento`
// (`seba2/autorrevision.ts`), la única fuente, con los datos que `training.ts`
// arma desde la RPC. Este componente solo pinta su resultado.
//
// Un número que no se pudo medir se pinta «—», nunca un cero que parezca
// medido. Un único contenedor raíz (`.ac-tr`): ver la trampa del fragmento de
// `AppRail` (CLAUDE.md, 9/9/2026).
// ---------------------------------------------------------------------------

const DASH = "—";
const HORA_MS = 3_600_000;
/** La RPC acota a 7 días; el tablero pinta 48 h y no necesita más. */
const HORAS_DE_LECTURA = 48;
const REFRESCO_MS = 60_000;

const ESTADO_LABEL = { sin_iniciar: "Sin iniciar", en_curso: "En curso", terminado: "Terminado" } as const;
const ESTADO_TONE = { sin_iniciar: "muted", en_curso: "wait", terminado: "good" } as const;

const NUMERO_LABEL: Record<string, string> = {
  fallas: "Fallas",
  casosVenta: "Casos de venta",
  ventaCotizados: "Cotizados contra venta",
  ventaAciertos: "Aciertos contra venta",
  descartados: "Descartados",
};

/** `revisadosHumanos` → «Revisados humanos»: una clave que el tablero no conoce se lee igual. */
function etiquetaDeClave(clave: string): string {
  if (NUMERO_LABEL[clave]) return NUMERO_LABEL[clave];
  const texto = clave.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function numerosDelResumen(corrida: CorridaDeEntrenamiento): [string, number][] {
  if (!corrida.resumen) return [];
  return Object.entries(corrida.resumen)
    .filter((par): par is [string, number] => typeof par[1] === "number" && Number.isFinite(par[1]))
    .map(([clave, valor]) => [etiquetaDeClave(clave), valor]);
}

function Tarjeta({ testId, value, label, sub }: { testId: string; value: string; label: string; sub?: string }) {
  return (
    <div className="ac-sh-stat" data-testid={testId}>
      <span className="ac-sh-stat-n">{value}</span>
      <span className="ac-sh-stat-label">{label}</span>
      {sub && <span className="ac-sh-stat-sub">{sub}</span>}
    </div>
  );
}

// ------------------------------- Gráfico -----------------------------------

const TONO_DE_SERIE = { limpio: "good", dudoso: "wait", falla: "hot" } as const;

function GraficoPorHora({ datos, ahora }: { datos: DatosDeEntrenamiento; ahora: string }) {
  const serie = useMemo(() => serieHoraria(datos, ahora, HORAS_DE_LECTURA), [datos, ahora]);
  const maximo = Math.max(1, ...serie.map((h) => h.limpio + h.dudoso + h.falla));
  const total = serie.reduce(
    (acc, h) => ({ limpio: acc.limpio + h.limpio, dudoso: acc.dudoso + h.dudoso, falla: acc.falla + h.falla }),
    { limpio: 0, dudoso: 0, falla: 0 }
  );

  return (
    <>
      <ul className="ac-tr-legend" aria-label="Leyenda del gráfico">
        {(["limpio", "dudoso", "falla"] as const).map((k) => (
          <li key={k}>
            <span className="ac-tr-swatch" data-serie={TONO_DE_SERIE[k]} aria-hidden="true" />
            {k === "limpio" ? "Limpio" : k === "dudoso" ? "Dudoso" : "Falla"}: {total[k]}
          </li>
        ))}
      </ul>

      <div className="ac-tr-chart-scroll" role="group" aria-label="Gráfico por hora, desplazable" tabIndex={0}>
        <div
          className="ac-tr-chart"
          role="img"
          aria-label={`Borradores revisados por hora, últimas ${HORAS_DE_LECTURA} horas: ${total.limpio} limpios, ${total.dudoso} dudosos y ${total.falla} fallas. La tabla de abajo trae el detalle.`}
        >
          <span className="ac-tr-chart-max" aria-hidden="true">
            {maximo}
          </span>
          <div className="ac-tr-bars">
            {serie.map((h, index) => {
              const suma = h.limpio + h.dudoso + h.falla;
              return (
                <div
                  className="ac-tr-col"
                  key={h.hora}
                  title={`${fechaHoraCaracas(h.hora)}: ${h.limpio} limpios, ${h.dudoso} dudosos, ${h.falla} fallas`}
                  data-vacia={suma === 0}
                >
                  {(["falla", "dudoso", "limpio"] as const).map((k) =>
                    h[k] > 0 ? (
                      <span
                        key={k}
                        className="ac-tr-seg"
                        data-serie={TONO_DE_SERIE[k]}
                        style={{ height: `${(h[k] / maximo) * 100}%` }}
                      />
                    ) : null
                  )}
                  {index % 6 === 0 && <span className="ac-tr-tick">{horaCaracas(h.hora)}</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <details className="ac-tr-detalle">
        <summary>Ver como tabla</summary>
        <div className="ac-sh-table-scroll" role="group" aria-label="Tabla por hora, desplazable" tabIndex={0}>
          <table className="ac-sh-table" aria-label="Borradores por hora">
            <thead>
              <tr>
                <th scope="col">Hora (Caracas)</th>
                <th scope="col">Limpios</th>
                <th scope="col">Dudosos</th>
                <th scope="col">Fallas</th>
              </tr>
            </thead>
            <tbody>
              {[...serie].reverse().map((h) => (
                <tr key={h.hora}>
                  <th scope="row">{fechaHoraCaracas(h.hora)}</th>
                  <td>{h.limpio}</td>
                  <td>{h.dudoso}</td>
                  <td>{h.falla}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function CorridaCard({ testId, titulo, corrida }: { testId: string; titulo: string; corrida: CorridaDeEntrenamiento | undefined }) {
  const numeros = corrida ? numerosDelResumen(corrida) : [];
  return (
    <div className="ac-sh-stat ac-tr-corrida" data-testid={testId}>
      <span className="ac-sh-stat-label">{titulo}</span>
      {!corrida ? (
        <span className="ac-sh-muted">Todavía no hay una corrida.</span>
      ) : (
        <>
          <span className="ac-sh-stat-n">{fechaHoraCaracas(corrida.createdAt)}</span>
          <span className="ac-sh-stat-sub">Costo: {usdTexto(corrida.costoUsd)}</span>
          {numeros.length > 0 && (
            <dl className="ac-tr-numeros">
              {numeros.map(([etiqueta, valor]) => (
                <div key={etiqueta}>
                  <dt>{etiqueta}</dt>
                  <dd>{valor}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------- Panel -------------------------------------

interface TrainingPanelProps {
  currentAgent: Agent;
  /**
   * Lleva a la pestaña «Sombra» con el filtro «Para revisar». Con `draftId`
   * la pestaña intenta abrir ese borrador; sin él, solo filtra.
   */
  onVerEnSombra: (draftId: string | null) => void;
}

interface Cargado {
  datos: DatosDeEntrenamiento;
  /** Cuándo se leyó: el reloj del tablero es el de la lectura, no el del render. */
  ahora: string;
}

export function TrainingPanel({ currentAgent, onVerEnSombra }: TrainingPanelProps) {
  // `undefined` = cargando; `null` = la RPC no existe todavía (falta la migración).
  const [cargado, setCargado] = useState<Cargado | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  const [reload, setReload] = useState(0);
  const [confirmando, setConfirmando] = useState<"iniciar" | "reinicio" | null>(null);
  // Por defecto NO se cambia el modo: pasar un Seba v2 que atiende en vivo a
  // sombra lo dejaría sin contestar. El operador lo marca a propósito.
  const [pasarASombra, setPasarASombra] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  // Refresco cada 60 s. El `setState` va dentro del callback del temporizador,
  // nunca síncrono en el cuerpo del efecto (react-hooks/set-state-in-effect).
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), REFRESCO_MS);
    return () => clearInterval(id);
  }, []);

  // Inline, con `.then()` y bandera `cancelado`: la regla sigue la referencia de
  // un `useCallback` hasta su `setState` aunque viva tras un `await`.
  useEffect(() => {
    let cancelado = false;
    const desde = new Date(Date.now() - HORAS_DE_LECTURA * HORA_MS).toISOString();
    fetchSombraEntrenamiento(createClient(), desde)
      .then((datos) => {
        if (cancelado) return;
        setCargado(datos === null ? null : { datos, ahora: new Date().toISOString() });
        setLoadError(false);
      })
      .catch((error: unknown) => {
        console.error("No se pudo cargar el entrenamiento de Seba v2:", error);
        if (!cancelado) setLoadError(true);
      });
    return () => {
      cancelado = true;
    };
  }, [tick, reload]);

  const estado = useMemo(
    () => (cargado ? evaluarEntrenamiento(entradaDeEntrenamiento(cargado.datos, cargado.ahora)) : null),
    [cargado]
  );

  async function confirmar() {
    if (confirmando === null) return;
    setOcupado(true);
    try {
      if (confirmando === "iniciar") {
        await iniciarEntrenamiento(createClient(), currentAgent, { pasarASombra });
        toast.success(pasarASombra ? "Entrenamiento iniciado y Seba v2 en modo sombra." : "Entrenamiento iniciado.");
      } else {
        await registrarReinicioEntrenamiento(createClient(), currentAgent);
        toast.success("Reinicio registrado: la ventana limpia cuenta desde ahora.");
      }
      setConfirmando(null);
      setPasarASombra(false);
      setReload((n) => n + 1);
    } catch (error) {
      toast.danger(
        configErrorMessage(
          error,
          confirmando === "iniciar" ? "No se pudo iniciar el entrenamiento." : "No se pudo registrar el reinicio."
        )
      );
    } finally {
      setOcupado(false);
    }
  }

  function reintentar() {
    setCargado(undefined);
    setLoadError(false);
    setReload((n) => n + 1);
  }

  if (loadError) {
    return (
      <div className="ac-tr">
        <section className="dash-panel" aria-label="Entrenamiento de Seba v2">
          <div className="ac-sh-body ac-tr-solo">
            <div className="ac-sh-error" role="alert">
              <span>No se pudo cargar el entrenamiento. Reintenta en un momento.</span>
              <button type="button" className="crm-pill" onClick={reintentar}>
                Reintentar
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (cargado === null) {
    return (
      <div className="ac-tr">
        <section className="dash-panel" aria-label="Entrenamiento de Seba v2">
          <div className="ac-sh-body ac-tr-solo">
            <p className="ac-sh-muted">No disponible: falta aplicar la migración 20261129010000</p>
          </div>
        </section>
      </div>
    );
  }

  if (cargado === undefined || estado === null) {
    return (
      <div className="ac-tr">
        <section className="dash-panel" aria-label="Entrenamiento de Seba v2">
          <div className="ac-sh-body ac-tr-solo">
            <p className="ac-sh-muted">Cargando…</p>
          </div>
        </section>
      </div>
    );
  }

  const { datos, ahora } = cargado;
  const m = estado.metricas;
  const iniciado = estado.estado !== "sin_iniciar";
  // Sin iniciar no hay nada medido: «—», no un cero.
  const n = (valor: number) => (iniciado ? String(valor) : DASH);
  const conTope = (valor: number, tope: number) => (iniciado ? `${valor} / ${tope}` : DASH);
  const reproduccion = datos.corridas.find((c) => c.tipo === "reproduccion");
  const autorrevision = datos.corridas.find((c) => c.tipo === "autorrevision");
  const gasto =
    datos.gastoHoy === null ? DASH : datos.topeDiario === null ? usdTexto(datos.gastoHoy) : `${usdTexto(datos.gastoHoy)} de ${usdTexto(datos.topeDiario)}`;

  return (
    <div className="ac-tr">
      <section className="dash-panel" aria-label="Entrenamiento de Seba v2">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Entrenamiento de Seba v2</h2>
          <span className="ac-badge" data-tone={ESTADO_TONE[estado.estado]} data-testid="tr-estado">
            {ESTADO_LABEL[estado.estado]}
          </span>
          <span className="dash-panel-spacer" />
          <div className="ac-sh-periods">
            {!iniciado ? (
              <button
                type="button"
                className="crm-pill"
                data-variant="solid"
                onClick={() => setConfirmando("iniciar")}
                disabled={confirmando !== null}
              >
                Iniciar entrenamiento
              </button>
            ) : (
              <button type="button" className="crm-pill" onClick={() => setConfirmando("reinicio")} disabled={confirmando !== null}>
                Registrar reinicio (deploy)
              </button>
            )}
          </div>
        </div>

        <div className="ac-sh-body">
          {confirmando !== null && (
            <div className="ac-tr-confirm" role="group" aria-label="Confirmar">
              {confirmando === "iniciar" ? (
                <>
                  <p>Empieza a contar 48 h desde ahora. ¿Pasar también Seba v2 a modo sombra?</p>
                  <label className="ac-tr-check">
                    <input type="checkbox" checked={pasarASombra} onChange={(e) => setPasarASombra(e.target.checked)} />
                    <span>Pasar también Seba v2 a modo sombra</span>
                  </label>
                </>
              ) : (
                <p>
                  La ventana limpia de 24 h empezará a contar desde ahora. Úsalo cuando se haga un deploy. ¿Registrar el
                  reinicio?
                </p>
              )}
              <div className="ac-sh-actions">
                <button type="button" className="crm-pill" data-variant="solid" onClick={confirmar} disabled={ocupado}>
                  Confirmar
                </button>
                <button type="button" className="crm-pill" onClick={() => setConfirmando(null)} disabled={ocupado}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {iniciado ? (
            <div className="ac-tr-reloj">
              <p data-testid="tr-reloj">
                Han pasado {horasTexto(m.horasDesdeInicio)} de {ENTRENAMIENTO.horasTotales}
              </p>
              <p data-testid="tr-ventana">
                Ventana limpia: {horasTexto(m.horasVentana)} de {ENTRENAMIENTO.horasVentana}
                {estado.ventanaDesde ? ` (desde ${fechaHoraCaracas(estado.ventanaDesde)})` : ""}
              </p>
              {datos.reinicios.length > 0 && (
                <p className="ac-sh-muted">
                  {datos.reinicios.length === 1 ? "1 reinicio registrado" : `${datos.reinicios.length} reinicios registrados`}; el último
                  fue {fechaHoraCaracas(datos.reinicios[datos.reinicios.length - 1])}.
                </p>
              )}
            </div>
          ) : (
            <p className="ac-sh-muted">El entrenamiento no ha empezado: nada se está contando todavía.</p>
          )}

          <h3 className="ac-tr-sub">Lo que falta</h3>
          <ul className="ac-tr-faltan" data-testid="tr-faltan">
            {estado.faltan.length === 0 ? (
              <li>Nada: el entrenamiento cumplió el criterio.</li>
            ) : (
              estado.faltan.map((frase) => <li key={frase}>{frase}</li>)
            )}
          </ul>
        </div>
      </section>

      <section className="dash-panel" aria-label="Números de las últimas 24 horas">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Últimas 24 horas</h2>
        </div>
        <div className="ac-sh-body">
          <div className="ac-sh-stats">
            <Tarjeta
              testId="tr-card-busquedas"
              value={conTope(m.busquedasVivo24h, ENTRENAMIENTO.minBusquedasVivo)}
              label="Búsquedas en vivo"
            />
            <Tarjeta testId="tr-card-fallas" value={n(m.fallasVivo24h)} label="Fallas" />
            <Tarjeta testId="tr-card-dudosos" value={n(m.dudososVivo24h)} label="Dudosos" />
            <Tarjeta
              testId="tr-card-humanas"
              value={conTope(m.humanas24h, ENTRENAMIENTO.minHumanas)}
              label="Revisiones humanas"
              sub={`Acierto: ${iniciado ? porcentajeTexto(m.aciertoHumano) : DASH}`}
            />
            <Tarjeta
              testId="tr-card-venta"
              value={iniciado ? porcentajeTexto(m.aciertoVenta) : DASH}
              label="Acierto contra ventas"
              sub={`Descartes: ${iniciado ? porcentajeTexto(m.descartes) : DASH}`}
            />
            <Tarjeta testId="tr-card-gasto" value={gasto} label="Gasto de la sombra hoy" sub="contra el tope diario" />
          </div>
        </div>
      </section>

      <section className="dash-panel" aria-label="Borradores por hora">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Por hora, últimas {HORAS_DE_LECTURA} h</h2>
        </div>
        <div className="ac-sh-body">
          <GraficoPorHora datos={datos} ahora={ahora} />
        </div>
      </section>

      <section className="dash-panel" aria-label="Hallazgos por regla">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Fallas por regla</h2>
        </div>
        <div className="ac-sh-body">
          {datos.porRegla.length === 0 ? (
            <p className="ac-sh-muted">Sin hallazgos en las últimas {HORAS_DE_LECTURA} h.</p>
          ) : (
            <div className="ac-sh-table-scroll" role="group" aria-label="Tabla de hallazgos, desplazable" tabIndex={0}>
              <table className="ac-sh-table ac-tr-reglas" aria-label="Hallazgos por regla">
                <thead>
                  <tr>
                    <th scope="col">Regla</th>
                    <th scope="col">Tipo</th>
                    <th scope="col">Cantidad</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.porRegla.map((r) => (
                    <tr key={`${r.regla}-${r.tipo}`}>
                      <th scope="row">{reglaLabel(r.regla)}</th>
                      <td>{r.tipo === "falla" ? "Falla" : "Dudoso"}</td>
                      <td>{r.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="dash-panel" aria-label="Últimas fallas y dudosos">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Últimas fallas y dudosos</h2>
          <span className="dash-panel-spacer" />
          <button type="button" className="crm-pill" onClick={() => onVerEnSombra(null)}>
            Ver todos los de «Para revisar»
          </button>
        </div>
        <div className="ac-sh-body">
          {datos.ultimos.length === 0 ? (
            <p className="ac-sh-muted">Ninguna falla ni duda en las últimas {HORAS_DE_LECTURA} h.</p>
          ) : (
            <ul className="ac-tr-ultimos" aria-label="Últimas fallas y dudosos">
              {datos.ultimos.map((u) => (
                <li key={u.id} className="ac-tr-ultimo">
                  <span className="ac-tr-ultimo-hora">{fechaHoraCaracas(u.createdAt)}</span>
                  <span className="ac-badge" data-tone={u.veredicto === "falla" ? "hot" : "wait"}>
                    {u.veredicto === "falla" ? "Falla" : "Dudoso"}
                  </span>
                  <span className="ac-tr-ultimo-reglas">
                    {u.reglas.length === 0 ? DASH : u.reglas.map((r) => reglaLabel(r)).join(" · ")}
                  </span>
                  <button type="button" className="crm-pill" onClick={() => onVerEnSombra(u.id)}>
                    Ver en Sombra
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="dash-panel" aria-label="Corridas de los scripts">
        <div className="ac-sh-head">
          <h2 className="dash-panel-title">Última reproducción y última autorrevisión</h2>
        </div>
        <div className="ac-sh-body">
          <div className="ac-sh-stats">
            <CorridaCard testId="tr-corrida-reproduccion" titulo="Reproducción de turnos pasados" corrida={reproduccion} />
            <CorridaCard testId="tr-corrida-autorrevision" titulo="Autorrevisión" corrida={autorrevision} />
          </div>
        </div>
      </section>
    </div>
  );
}
