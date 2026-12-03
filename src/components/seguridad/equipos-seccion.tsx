"use client";

import { useState } from "react";
import { Button, Input } from "@heroui/react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { haceCuanto, type EquipoDelPanel, type ResultadoDeAccion } from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// Equipos aprobados y revocados. Revocar corta el acceso de quien use esa
// computadora en menos de un minuto (el guardia del navegador consulta cada 60
// s y la base ya lo niega); un equipo revocado se puede volver a aprobar con el
// mismo nombre. El nombre en edición vive en el estado de la fila, así que el
// refresco de 15 s no lo pisa.
// ---------------------------------------------------------------------------

interface EquiposSeccionProps {
  equipos: EquipoDelPanel[];
  /** La exigencia está encendida: sin ningún equipo aprobado, nadie entra al CRM. */
  exigir: boolean;
  ahora: number;
  renombrar: (equipo: EquipoDelPanel, nombre: string) => Promise<ResultadoDeAccion>;
  revocar: (equipo: EquipoDelPanel) => Promise<ResultadoDeAccion>;
  volverAAprobar: (equipo: EquipoDelPanel) => Promise<ResultadoDeAccion>;
}

export function EquiposSeccion({ equipos, exigir, ahora, renombrar, revocar, volverAAprobar }: EquiposSeccionProps) {
  const aprobados = equipos.filter((e) => e.estado === "aprobado");
  const revocados = equipos.filter((e) => e.estado === "revocado");

  return (
    <section className="seg-card" aria-labelledby="seg-t-equipos">
      <h2 id="seg-t-equipos" className="seg-h2">
        Equipos
        {aprobados.length > 0 && <span className="seg-cuenta"> ({aprobados.length} {aprobados.length === 1 ? "aprobado" : "aprobados"})</span>}
      </h2>

      {aprobados.length === 0 ? (
        <p className="seg-vacio">Todavía no hay computadoras aprobadas. Aprueba una desde «Por aprobar».</p>
      ) : (
        <ul className="seg-lista">
          {aprobados.map((e) => (
            <FilaEquipo
              key={e.id}
              equipo={e}
              ahora={ahora}
              ultimoConExigencia={exigir && aprobados.length === 1}
              renombrar={renombrar}
              revocar={revocar}
            />
          ))}
        </ul>
      )}

      {revocados.length > 0 && (
        <>
          <h3 className="seg-h3">Revocados</h3>
          <ul className="seg-lista">
            {revocados.map((e) => (
              <FilaRevocada key={e.id} equipo={e} ahora={ahora} volverAAprobar={volverAAprobar} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// T8 (2/12/2026): también la última IP, como ya hacía «Por aprobar»: para saber
// si una computadora aprobada se está usando desde otra red. Es texto corrido
// dentro de `.seg-fila-detalle` (`overflow-wrap: anywhere`), así que ni una IPv6
// larga desborda en 390 px.
function quienYCuando(e: EquipoDelPanel, ahora: number) {
  const ip = e.ultimaIp ? ` · IP ${e.ultimaIp}` : "";
  return `Última persona: ${e.ultimoAgenteNombre ?? "nadie todavía"} · visto ${haceCuanto(e.vistoEn, ahora)}${ip}`;
}

function FilaEquipo({
  equipo,
  ahora,
  ultimoConExigencia,
  renombrar,
  revocar,
}: {
  equipo: EquipoDelPanel;
  ahora: number;
  /** Es el único aprobado y la exigencia está encendida: revocarlo deja a todos afuera (F3, 2/12/2026). */
  ultimoConExigencia: boolean;
  renombrar: EquiposSeccionProps["renombrar"];
  revocar: EquiposSeccionProps["revocar"];
}) {
  const nombre = equipo.nombre ?? "Sin nombre";
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);

  async function guardar() {
    if (guardando || borrador.trim() === "") return;
    setGuardando(true);
    try {
      const r = await renombrar(equipo, borrador);
      if (r.ok) setEditando(false);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <li className="seg-fila" aria-label={`Equipo ${nombre}`}>
      <div className="seg-fila-datos">
        {editando ? (
          <div className="seg-aprobar">
            <Input
              aria-label={`Nuevo nombre de ${nombre}`}
              value={borrador}
              maxLength={60}
              fullWidth
              autoFocus
              onChange={(e) => setBorrador(e.target.value)}
            />
            <Button className="seg-btn" isDisabled={guardando || borrador.trim() === ""} onPress={guardar}>
              {guardando ? "Guardando…" : "Guardar nombre"}
            </Button>
            <Button variant="ghost" className="seg-btn" isDisabled={guardando} onPress={() => setEditando(false)}>
              Cancelar
            </Button>
          </div>
        ) : (
          <p className="seg-fila-titulo">{nombre}</p>
        )}
        <p className="seg-fila-detalle">{quienYCuando(equipo, ahora)}</p>
      </div>

      {!editando && (
        <div className="seg-acciones">
          <Button
            variant="secondary"
            className="seg-btn"
            aria-label={`Renombrar ${nombre}`}
            onPress={() => {
              setBorrador(equipo.nombre ?? "");
              setEditando(true);
            }}
          >
            Renombrar
          </Button>
          <Button
            variant="danger-soft"
            className="seg-btn"
            aria-label={`Revocar ${nombre}`}
            onPress={() => setConfirmando(true)}
          >
            Revocar
          </Button>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmando}
        onOpenChange={setConfirmando}
        titulo={`¿Revocar «${nombre}»?`}
        confirmarEtiqueta={ultimoConExigencia ? "Revocar de todas formas" : "Revocar"}
        peligro
        onConfirmar={async () => {
          const r = await revocar(equipo);
          if (!r.ok) throw new Error(r.mensaje);
        }}
        descripcion={
          ultimoConExigencia ? (
            <p>
              Es la única computadora aprobada y la exigencia está encendida: nadie podrá entrar al CRM hasta que apruebes otra.
            </p>
          ) : (
            <p>
              Quien esté usando esta computadora saldrá en un minuto y no podrá volver a entrar hasta que la apruebes de nuevo.
            </p>
          )
        }
      />
    </li>
  );
}

function FilaRevocada({
  equipo,
  ahora,
  volverAAprobar,
}: {
  equipo: EquipoDelPanel;
  ahora: number;
  volverAAprobar: EquiposSeccionProps["volverAAprobar"];
}) {
  const nombre = equipo.nombre ?? "Sin nombre";
  const [ocupado, setOcupado] = useState(false);

  return (
    <li className="seg-fila seg-revocado" aria-label={`Equipo revocado ${nombre}`}>
      <div className="seg-fila-datos">
        <p className="seg-fila-titulo">{nombre}</p>
        <p className="seg-fila-detalle">
          Revocado {haceCuanto(equipo.revocadoEn, ahora)} · {quienYCuando(equipo, ahora)}
        </p>
      </div>
      {equipo.tipo === "computadora" && (
        <div className="seg-acciones">
          <Button
            variant="secondary"
            className="seg-btn"
            aria-label={`Volver a aprobar ${nombre}`}
            isDisabled={ocupado}
            onPress={async () => {
              setOcupado(true);
              try {
                await volverAAprobar(equipo);
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? "Aprobando…" : "Volver a aprobar"}
          </Button>
        </div>
      )}
    </li>
  );
}
