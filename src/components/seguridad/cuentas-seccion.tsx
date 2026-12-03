"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@heroui/react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { rolEnEspanol, type CuentaDelPanel, type ResultadoDeAccion } from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// Cuentas (D6, D4). «Bloquear» corta el acceso en el acto aunque la exigencia
// de equipo esté apagada: la persona queda fuera del reparto y sus chats
// abiertos se quedan sin dueño (caen en «Sin dueño»). Desbloquear NO los
// devuelve ni la pone de nuevo en el reparto. Las cuentas `seguridad` se
// listan marcadas y sin Bloquear: la base lo rechaza (D4).
//
// PUNTO DE ENGANCHE PARA T7: `accionesExtra(cuenta)` pinta lo que T7 quiera al
// lado de «Bloquear» en cada fila (ahí va «Editar nombre o clave», que mueve
// desde Control IA el panel «Equipo»). Sin esa prop no se pinta nada: nada de
// botones muertos mientras T7 no llegue.
// ---------------------------------------------------------------------------

interface CuentasSeccionProps {
  cuentas: CuentaDelPanel[];
  bloquear: (cuenta: CuentaDelPanel, bloquear: boolean) => Promise<ResultadoDeAccion>;
  accionesExtra?: (cuenta: CuentaDelPanel) => ReactNode;
}

export function CuentasSeccion({ cuentas, bloquear, accionesExtra }: CuentasSeccionProps) {
  return (
    <section className="seg-card" aria-labelledby="seg-t-cuentas">
      <h2 id="seg-t-cuentas" className="seg-h2">
        Cuentas
        <span className="seg-cuenta"> ({cuentas.length})</span>
      </h2>

      {cuentas.length === 0 ? (
        <p className="seg-vacio">No hay cuentas para mostrar.</p>
      ) : (
        <ul className="seg-lista">
          {cuentas.map((c) => (
            <FilaCuenta key={c.id} cuenta={c} bloquear={bloquear} extra={accionesExtra?.(c)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

function FilaCuenta({
  cuenta,
  bloquear,
  extra,
}: {
  cuenta: CuentaDelPanel;
  bloquear: CuentasSeccionProps["bloquear"];
  extra: ReactNode;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const esSeguridad = cuenta.rol === "seguridad";
  const chats = cuenta.chatsAbiertos;

  return (
    <li className="seg-fila seg-cuenta-fila" aria-label={`Cuenta de ${cuenta.nombre}`}>
      <span className="lm-avatar" aria-hidden="true">
        {iniciales(cuenta.nombre)}
      </span>
      <div className="seg-fila-datos">
        <p className="seg-fila-titulo">{cuenta.nombre}</p>
        <p className="seg-fila-detalle">
          <span className="seg-rol" data-seguridad={esSeguridad}>
            {rolEnEspanol(cuenta.rol)}
          </span>
          {cuenta.enReparto && <span className="seg-marca seg-marca-buena">En reparto</span>}
          {cuenta.bloqueada && <span className="seg-marca seg-marca-mala">Bloqueada</span>}
        </p>
      </div>

      <div className="seg-acciones" data-slot="acciones-de-cuenta">
        {extra}
        {!esSeguridad && (
          <Button
            variant={cuenta.bloqueada ? "secondary" : "danger-soft"}
            className="seg-btn"
            aria-label={`${cuenta.bloqueada ? "Desbloquear" : "Bloquear"} a ${cuenta.nombre}`}
            onPress={() => setConfirmando(true)}
          >
            {cuenta.bloqueada ? "Desbloquear" : "Bloquear"}
          </Button>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmando}
        onOpenChange={setConfirmando}
        titulo={cuenta.bloqueada ? `¿Desbloquear a ${cuenta.nombre}?` : `¿Bloquear a ${cuenta.nombre}?`}
        confirmarEtiqueta={cuenta.bloqueada ? "Desbloquear" : "Bloquear"}
        peligro={!cuenta.bloqueada}
        onConfirmar={async () => {
          const r = await bloquear(cuenta, !cuenta.bloqueada);
          if (!r.ok) throw new Error(r.mensaje);
        }}
        descripcion={
          cuenta.bloqueada ? (
            <p>
              Podrá volver a entrar. Desbloquear no le devuelve sus chats ni la pone de nuevo en el reparto: eso se hace
              aparte.
            </p>
          ) : (
            <div className="seg-confirmacion">
              <p>
                {cuenta.nombre} no podrá entrar al CRM ahora mismo, desde ninguna computadora, y dejará de recibir chats.
              </p>
              <p>
                {chats === 0
                  ? "No tiene chats abiertos."
                  : `${chats === 1 ? "Tiene 1 chat abierto" : `Tiene ${chats} chats abiertos`} que se quedará${chats === 1 ? "" : "n"} sin dueño y caerá${chats === 1 ? "" : "n"} en «Sin dueño».`}
              </p>
            </div>
          )
        }
      />
    </li>
  );
}
