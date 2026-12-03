"use client";

import { useState } from "react";
import { Button, Input, Label, Modal, toast } from "@heroui/react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import type { CuentaDelPanel } from "@/lib/acceso/panel-data";
import {
  PASSWORD_MIN_SEGURIDAD,
  validateAgentAccountDraft,
  type AgentAccountField,
  type AgentAccountPatchResponse,
} from "@/lib/agent-account";

// ---------------------------------------------------------------------------
// «Editar nombre o clave» de una cuenta, dentro de «Cuentas» de `/seguridad`
// (T7, plan "El CRM solo abre en las computadoras del negocio", 2/12/2026,
// D14–D17). Viene de la pestaña «Equipo» de Control IA (T6, "Ronda del
// cliente", 30/9/2026), que desapareció: el nombre visible y la contraseña
// solo se cambian aquí, porque la base los protege con la cuenta `seguridad`
// y su segundo factor — un admin ya no puede.
//
// La guarda de verdad vive en `PATCH /api/acceso/cuentas/[id]` (y detrás, en la
// base). Esta pantalla solo evita pedir lo que se sabe rechazado: una cuenta
// `seguridad` ajena (D4/D16) no tiene botón, solo la nota del script.
//
// El modal manda solo lo que cambió (una clave vacía no viaja), valida campo
// por campo con `validateAgentAccountDraft` —los mismos mensajes que la ruta—
// y borra las claves del estado al cerrarse. El estado vive aquí, no en el
// panel: el refresco de 15 s cambia el objeto `cuenta` pero no desmonta esta
// pieza, así que no borra lo que se está escribiendo.
// ---------------------------------------------------------------------------

interface EditarCuentaProps {
  cuenta: CuentaDelPanel;
  /** La cuenta con la que se entró (`agent_id` de la sesión): entre las de seguridad, solo esa se edita. */
  agenteActualId: string;
  /** El permiso de la base venció (403): hay que volver a pedir el código. */
  onRequiereCodigo: () => void;
  /** Algo se guardó: refresca el panel. */
  onGuardado: () => void | Promise<unknown>;
  /**
   * La cuenta con la que se entró cambió SU clave: la base ya cerró esa sesión,
   * así que el panel no se refresca (daría 42501 y pediría el código) y quien
   * llama cierra la sesión local y va a `/login`.
   */
  onClavePropiaCambiada: () => void | Promise<unknown>;
}

/** Los UUID se comparan normalizados: el mismo id puede llegar en mayúsculas. */
function mismoId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function EditarCuenta({
  cuenta,
  agenteActualId,
  onRequiereCodigo,
  onGuardado,
  onClavePropiaCambiada,
}: EditarCuentaProps) {
  const [abierto, setAbierto] = useState(false);

  if (cuenta.rol === "seguridad" && !mismoId(cuenta.id, agenteActualId)) {
    return <span className="seg-solo-script">Solo con el script del servidor</span>;
  }

  return (
    <>
      <Button
        variant="secondary"
        className="seg-btn"
        aria-label={`Editar nombre o clave de ${cuenta.nombre}`}
        onPress={() => setAbierto(true)}
      >
        Editar nombre o clave
      </Button>
      {abierto && (
        <ModalDeEdicion
          cuenta={cuenta}
          propia={mismoId(cuenta.id, agenteActualId)}
          onCerrar={() => setAbierto(false)}
          onRequiereCodigo={onRequiereCodigo}
          onGuardado={onGuardado}
          onClavePropiaCambiada={onClavePropiaCambiada}
        />
      )}
    </>
  );
}

function ModalDeEdicion({
  cuenta,
  propia,
  onCerrar,
  onRequiereCodigo,
  onGuardado,
  onClavePropiaCambiada,
}: {
  cuenta: CuentaDelPanel;
  propia: boolean;
  onCerrar: () => void;
  onRequiereCodigo: () => void;
  onGuardado: () => void | Promise<unknown>;
  onClavePropiaCambiada: () => void | Promise<unknown>;
}) {
  // La clave propia de una cuenta de seguridad exige 12; la de las demás, 8.
  const claveMinima = propia && cuenta.rol === "seguridad" ? PASSWORD_MIN_SEGURIDAD : undefined;
  // El nombre de referencia se mueve si un 207 dejó guardado el nombre: así un
  // segundo intento solo reenvía lo que falló.
  const [nombreOriginal, setNombreOriginal] = useState(cuenta.nombre);
  const [nombre, setNombre] = useState(cuenta.nombre);
  const [clave, setClave] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [verClaves, setVerClaves] = useState(false);
  const [errores, setErrores] = useState<Partial<Record<AgentAccountField, string>>>({});
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const borrador = { passwordMinLength: claveMinima, originalDisplayName: nombreOriginal, displayName: nombre, password: clave, confirmPassword: confirmacion };
  const { hasChanges } = validateAgentAccountDraft(borrador);

  function limpiarError(campo: AgentAccountField) {
    setErrores((prev) => {
      if (!prev[campo]) return prev;
      const next = { ...prev };
      delete next[campo];
      return next;
    });
  }

  function cerrar() {
    // Las claves no sobreviven al modal (el componente se desmonta, pero se
    // vacían igual por si un cierre llega mientras la petición vuela).
    setClave("");
    setConfirmacion("");
    onCerrar();
  }

  async function guardar() {
    if (guardando) return;
    const resultado = validateAgentAccountDraft(borrador);
    setErrores(resultado.errors);
    if (!resultado.isValid) return;

    setGuardando(true);
    setAviso(null);
    let status: number;
    let cuerpo: AgentAccountPatchResponse | { error?: string } = {};
    try {
      const res = await fetch(`/api/acceso/cuentas/${cuenta.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(resultado.patch),
      });
      status = res.status;
      cuerpo = (await res.json().catch(() => ({}))) as typeof cuerpo;
    } catch {
      toast.danger("No se pudo conectar con el servidor. Revisa la conexión y vuelve a intentar.");
      setGuardando(false);
      return;
    }
    setGuardando(false);

    const respuesta = cuerpo as AgentAccountPatchResponse;

    // 403: la base no reconoce el código de dos pasos (venció). Mismo camino que
    // un 42501 del panel: se cierra el modal, con las claves borradas, y se pide el código.
    if (status === 403) {
      cerrar();
      onRequiereCodigo();
      return;
    }

    if (respuesta.nameUpdated && resultado.patch.displayName !== undefined) {
      setNombreOriginal(resultado.patch.displayName);
    }

    // Clave PROPIA cambiada (200 o 207): la base ya cerró esta sesión. No se
    // refresca el panel (daría 42501 y mostraría el pedido de código): se avisa
    // y se sale. Si era un 207 y el nombre pedido no quedó, el mismo aviso lo dice.
    if (propia && respuesta.passwordUpdated) {
      const nombreFallo = resultado.patch.displayName !== undefined && !respuesta.nameUpdated;
      const base = "Tu clave cambió. Entra de nuevo con la clave nueva.";
      if (nombreFallo) toast.warning(`${base} No se pudo cambiar el nombre visible.`);
      else toast.success(base);
      cerrar();
      void onClavePropiaCambiada();
      return;
    }

    if (respuesta.nameUpdated || respuesta.passwordUpdated) void onGuardado();

    if (status === 200 && respuesta.ok) {
      const partes = [respuesta.nameUpdated && "nombre visible", respuesta.passwordUpdated && "contraseña"].filter(Boolean);
      toast.success(`Se guardó: ${partes.join(" y ")}.`);
      cerrar();
      return;
    }

    if (status === 207) {
      const quedo = [
        respuesta.nameUpdated && "El nombre visible se guardó.",
        respuesta.passwordUpdated && "La contraseña se cambió.",
      ]
        .filter(Boolean)
        .join(" ");
      if (respuesta.passwordUpdated) {
        setClave("");
        setConfirmacion("");
      }
      // Se queda dentro del modal, a la vista: un toast se va y esto dice qué falta.
      setAviso(`${quedo} ${respuesta.error ?? ""}`.trim());
      return;
    }

    if (status === 401) {
      toast.danger("Tu sesión terminó. Vuelve a entrar.");
      return;
    }
    toast.danger(cuerpo.error ?? "No se pudo guardar el cambio.");
  }

  const tipoClave = verClaves ? "text" : "password";
  const idBase = `seg-edit-${cuenta.id}`;

  return (
    <Modal isOpen onOpenChange={(abre) => !abre && cerrar()}>
      <Modal.Backdrop>
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Icon>
                <KeyRound size={18} />
              </Modal.Icon>
              <Modal.Heading>Editar a {cuenta.nombre}</Modal.Heading>
              <Modal.CloseTrigger />
            </Modal.Header>
            <Modal.Body className="seg-modal-cuerpo">
              {/* F3 (revisión de seguridad, 2/12/2026): el permiso de clave es por cuenta,
                  así que quien tenga la sesión abierta —o un correo SMTP activo— puede
                  ponerse otra clave. Lo que saca a alguien es «Bloquear cuenta». En la
                  cuenta propia no hay a quién bloquear: ahí el aviso sobra. */}
              {!propia && (
                <p className="seg-nota seg-nota-aviso">
                  Si esta persona ya no trabaja aquí, primero bloquea la cuenta: cambiar la clave no basta.
                </p>
              )}
              <div className="seg-campo">
                <Label htmlFor={`${idBase}-nombre`}>Nombre visible</Label>
                <Input
                  id={`${idBase}-nombre`}
                  value={nombre}
                  maxLength={60}
                  onChange={(e) => {
                    setNombre(e.target.value);
                    limpiarError("displayName");
                  }}
                  fullWidth
                />
                {errores.displayName && (
                  <p role="alert" className="lm-field-error">
                    {errores.displayName}
                  </p>
                )}
              </div>

              <div className="seg-campo">
                <div className="seg-campo-cabecera">
                  <Label htmlFor={`${idBase}-clave`}>Contraseña nueva</Label>
                  <Button
                    variant="ghost"
                    isIconOnly
                    className="seg-btn"
                    aria-pressed={verClaves}
                    aria-label={verClaves ? "Ocultar contraseñas" : "Mostrar contraseñas"}
                    onPress={() => setVerClaves((v) => !v)}
                  >
                    {verClaves ? <EyeOff size={16} /> : <Eye size={16} />}
                  </Button>
                </div>
                <Input
                  id={`${idBase}-clave`}
                  type={tipoClave}
                  autoComplete="new-password"
                  value={clave}
                  onChange={(e) => {
                    setClave(e.target.value);
                    limpiarError("password");
                    limpiarError("confirmPassword");
                  }}
                  fullWidth
                />
                <p className="seg-nota">
                  Déjala vacía para no cambiarla. Mínimo {claveMinima ?? 8} caracteres.
                </p>
                {errores.password && (
                  <p role="alert" className="lm-field-error">
                    {errores.password}
                  </p>
                )}
              </div>

              <div className="seg-campo">
                <Label htmlFor={`${idBase}-confirmacion`}>Confirmar contraseña</Label>
                <Input
                  id={`${idBase}-confirmacion`}
                  type={tipoClave}
                  autoComplete="new-password"
                  value={confirmacion}
                  onChange={(e) => {
                    setConfirmacion(e.target.value);
                    limpiarError("confirmPassword");
                  }}
                  fullWidth
                />
                {errores.confirmPassword && (
                  <p role="alert" className="lm-field-error">
                    {errores.confirmPassword}
                  </p>
                )}
              </div>

              {clave !== "" && (
                <p className="seg-nota seg-nota-aviso" role="status">
                  {propia
                    ? "Se cerrará tu sesión y tendrás que entrar con la clave nueva."
                    : "Se cerrará su sesión y tendrá que entrar con la clave nueva."}
                </p>
              )}
              {aviso && (
                <p className="seg-nota seg-nota-aviso" role="alert">
                  {aviso}
                </p>
              )}
            </Modal.Body>
            <Modal.Footer className="seg-modal-pie">
              <Button variant="secondary" className="seg-btn" onPress={cerrar}>
                Cancelar
              </Button>
              <Button className="seg-btn" isDisabled={!hasChanges || guardando} onPress={() => void guardar()}>
                {guardando ? "Guardando…" : "Guardar"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
