"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { haceCuanto, type PanelDeAcceso, type ResultadoDeAccion } from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// La exigencia de equipo autorizado (D1, D11 del plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026). Nace APAGADA. Encenderla deja afuera a
// quien hoy entra sin equipo aprobado, por eso la confirmación muestra ANTES la
// lista `sin_equipo_7d`; y la base no deja encenderla sin al menos un equipo
// aprobado (P0001), así que el botón ni se ofrece en ese caso.
// ---------------------------------------------------------------------------

interface ExigenciaSeccionProps {
  panel: PanelDeAcceso;
  ahora: number;
  cambiar: (exigir: boolean) => Promise<ResultadoDeAccion>;
}

export function ExigenciaSeccion({ panel, ahora, cambiar }: ExigenciaSeccionProps) {
  const [confirmando, setConfirmando] = useState<"encender" | "apagar" | null>(null);
  const aprobados = panel.equipos.filter((e) => e.estado === "aprobado").length;
  const puedeEncender = aprobados > 0;
  const encendida = panel.exigir;

  async function confirmar(exigir: boolean) {
    const r = await cambiar(exigir);
    if (!r.ok) throw new Error(r.mensaje);
  }

  return (
    <section className="seg-card seg-exigencia" data-encendida={encendida} aria-labelledby="seg-t-exigencia">
      <h2 id="seg-t-exigencia" className="seg-h2">
        Exigir equipo autorizado
      </h2>

      <div className="seg-estado">
        <span className="seg-estado-punto" aria-hidden="true" />
        <p className="seg-estado-palabra lm-display">{encendida ? "Encendido" : "Apagado"}</p>
      </div>

      <p className="seg-nota">
        {encendida
          ? "Solo se puede entrar al CRM desde las computadoras aprobadas. Las cuentas de seguridad entran desde cualquier sitio."
          : "Hoy cualquier persona con su correo y su clave entra desde cualquier computadora. Las computadoras que aparezcan aquí se pueden aprobar antes de encender."}
        {panel.exigirCambiadoEn && <> Último cambio {haceCuanto(panel.exigirCambiadoEn, ahora)}.</>}
      </p>

      {encendida ? (
        <Button variant="secondary" className="seg-btn" onPress={() => setConfirmando("apagar")}>
          Apagar la exigencia
        </Button>
      ) : (
        <>
          <Button className="seg-btn" isDisabled={!puedeEncender} onPress={() => setConfirmando("encender")}>
            Encender la exigencia
          </Button>
          {!puedeEncender && (
            <p className="seg-nota seg-nota-aviso">
              Aprueba al menos una computadora antes de encender: si no, nadie podría entrar.
            </p>
          )}
        </>
      )}

      <ConfirmDialog
        isOpen={confirmando === "encender"}
        onOpenChange={(abierto) => !abierto && setConfirmando(null)}
        titulo="¿Encender la exigencia?"
        confirmarEtiqueta="Encender"
        peligro
        onConfirmar={() => confirmar(true)}
        descripcion={
          <div className="seg-confirmacion">
            {panel.sinEquipo7d.length > 0 ? (
              <>
                <p>Estas personas entraron esta semana sin equipo aprobado y no podrán entrar:</p>
                <ul className="seg-lista-simple">
                  {panel.sinEquipo7d.map((p) => (
                    <li key={p.id}>{p.nombre}</li>
                  ))}
                </ul>
                <p>Aprueba sus computadoras primero si necesitan seguir entrando.</p>
              </>
            ) : (
              <p>Nadie entró esta semana sin equipo aprobado. Desde ahora solo se entra desde computadoras aprobadas.</p>
            )}
          </div>
        }
      />

      <ConfirmDialog
        isOpen={confirmando === "apagar"}
        onOpenChange={(abierto) => !abierto && setConfirmando(null)}
        titulo="¿Apagar la exigencia?"
        confirmarEtiqueta="Apagar"
        peligro
        onConfirmar={() => confirmar(false)}
        descripcion={
          <p>
            Cualquier persona con su correo y su clave podrá entrar desde cualquier computadora, aunque no esté aprobada.
          </p>
        }
      />
    </section>
  );
}
