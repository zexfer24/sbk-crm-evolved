"use client";

import { useState } from "react";
import { Button, Input } from "@heroui/react";
import {
  formatearCodigo,
  haceCuanto,
  type EquipoDelPanel,
  type ResultadoDeAccion,
} from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// Computadoras que pidieron permiso (D7, D9). El código es lo que evita aprobar
// por error la PC de la casa de alguien: la pantalla bloqueada lo muestra y los
// dueños aprueban solo el que alguien les lee desde esa computadora. Un teléfono
// o tableta se ve aquí pero NO se aprueba: la base lo rechaza igual (D9).
//
// El nombre que se está escribiendo vive en el estado de CADA fila (clave =
// id del equipo): el refresco de 15 s cambia las props pero no lo toca.
// ---------------------------------------------------------------------------

interface PendientesSeccionProps {
  pendientes: EquipoDelPanel[];
  ahora: number;
  aprobar: (equipo: EquipoDelPanel, nombre: string) => Promise<ResultadoDeAccion>;
}

export function PendientesSeccion({ pendientes, ahora, aprobar }: PendientesSeccionProps) {
  return (
    <section className="seg-card" aria-labelledby="seg-t-pendientes">
      <h2 id="seg-t-pendientes" className="seg-h2">
        Por aprobar
        {pendientes.length > 0 && <span className="seg-cuenta"> ({pendientes.length})</span>}
      </h2>
      <p className="seg-nota">Aprueba solo si alguien te lee este código desde esa computadora.</p>

      {pendientes.length === 0 ? (
        <p className="seg-vacio">No hay computadoras esperando aprobación.</p>
      ) : (
        <ul className="seg-lista">
          {pendientes.map((e) => (
            <FilaPendiente key={e.id} equipo={e} ahora={ahora} aprobar={aprobar} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FilaPendiente({
  equipo,
  ahora,
  aprobar,
}: {
  equipo: EquipoDelPanel;
  ahora: number;
  aprobar: PendientesSeccionProps["aprobar"];
}) {
  const [nombre, setNombre] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const codigo = formatearCodigo(equipo.codigo);
  const esMovil = equipo.tipo === "movil";
  const dispositivo = [equipo.navegador, equipo.sistema].filter(Boolean).join(" en ") || "Navegador sin identificar";

  async function pulsarAprobar() {
    if (ocupado) return;
    setOcupado(true);
    try {
      await aprobar(equipo, nombre);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <li className="seg-fila seg-pendiente" aria-label={`Computadora ${codigo}`}>
      <p className="seg-ticket lm-num" aria-label={`Código ${codigo}`}>
        {codigo}
      </p>
      <div className="seg-fila-datos">
        <p className="seg-fila-titulo">{dispositivo}</p>
        <p className="seg-fila-detalle">
          {equipo.pedidoPorNombre ?? "Alguien"} pidió entrar · visto {haceCuanto(equipo.vistoEn ?? equipo.creadoEn, ahora)}
          {equipo.ultimaIp && <> · IP {equipo.ultimaIp}</>}
        </p>
      </div>

      {esMovil ? (
        <p className="seg-movil">Teléfono o tableta: no se puede aprobar</p>
      ) : (
        <div className="seg-aprobar">
          <Input
            aria-label={`Nombre para la computadora ${codigo}`}
            placeholder="Nombre, por ejemplo: PC Mostrador 1"
            value={nombre}
            maxLength={60}
            fullWidth
            onChange={(e) => setNombre(e.target.value)}
          />
          <Button className="seg-btn" isDisabled={nombre.trim() === "" || ocupado} onPress={pulsarAprobar}>
            {ocupado ? "Aprobando…" : "Aprobar"}
          </Button>
        </div>
      )}
    </li>
  );
}
