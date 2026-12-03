"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@heroui/react";
import {
  leerPanelDeAcceso,
  type PanelDeAcceso,
  type ResultadoDeAccion,
  type RpcCliente,
} from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// El estado vivo de `/seguridad` (T4, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026).
//
// Reglas de este hook, todas pedidas por el plan:
//  - Refresca cada 15 s y al volver a la pestaña; en pausa con la pestaña
//    oculta; un refresco no empieza si el anterior sigue en vuelo.
//  - Una respuesta que SALIÓ antes de una acción propia se descarta: si no, un
//    refresco lento que arrancó antes de "Revocar" podía devolver el panel
//    viejo y el equipo revocado reaparecería como aprobado. Se resuelve con un
//    contador (`epoca`): cada acción y cada refresco toman un número, y un
//    refresco solo aplica su resultado si el número sigue siendo el último.
//  - Si el refresco falla conserva lo que hay y expone desde cuándo no se
//    actualiza; un 42501 (pasaron las 12 h del segundo factor) avisa a quien
//    llama para que pida el código.
// ---------------------------------------------------------------------------

export const INTERVALO_DE_REFRESCO_MS = 15_000;

interface Opciones {
  supabase: RpcCliente;
  /** Falso mientras se pide el código: no se le pregunta nada a la base. */
  activo: boolean;
  onRequiereCodigo: () => void;
}

export function usePanelDeAcceso({ supabase, activo, onRequiereCodigo }: Opciones) {
  const [panel, setPanel] = useState<PanelDeAcceso | null>(null);
  const [errorDeCarga, setErrorDeCarga] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [ultimoExito, setUltimoExito] = useState<number | null>(null);
  const [refrescoFallido, setRefrescoFallido] = useState(false);

  const epoca = useRef(0);
  const enVuelo = useRef(false);
  const montado = useRef(true);
  const tienePanel = useRef(false);
  const onRequiereCodigoRef = useRef(onRequiereCodigo);
  useEffect(() => {
    onRequiereCodigoRef.current = onRequiereCodigo;
  }, [onRequiereCodigo]);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  const refrescar = useCallback(
    async (forzar = false) => {
      if (!forzar && enVuelo.current) return;
      const miEpoca = ++epoca.current;
      enVuelo.current = true;
      const resultado = await leerPanelDeAcceso(supabase);
      // Solo el refresco más reciente libera el "en vuelo": uno viejo que
      // termina tarde no puede dejar pasar a un tercero por encima del nuevo.
      if (miEpoca === epoca.current) enVuelo.current = false;
      if (!montado.current || miEpoca !== epoca.current) return;

      setAhora(Date.now());
      if (resultado.ok) {
        tienePanel.current = true;
        setPanel(resultado.panel);
        setErrorDeCarga(null);
        setRefrescoFallido(false);
        setUltimoExito(Date.now());
        return;
      }
      if (resultado.requiereCodigo) {
        tienePanel.current = false;
        setPanel(null);
        onRequiereCodigoRef.current();
        return;
      }
      // Con un panel ya cargado se conserva y solo se avisa; sin él, es un error de carga.
      setRefrescoFallido(true);
      if (!tienePanel.current) setErrorDeCarga(resultado.mensaje);
    },
    [supabase],
  );

  // Carga al activarse (al montar con aal2, o tras verificar el código).
  useEffect(() => {
    if (!activo) return;
    // Inline con `.then()`: la regla `react-hooks/set-state-in-effect` sigue la
    // referencia de `refrescar` hasta su `setState` aunque viva tras un `await`.
    void Promise.resolve().then(() => refrescar(true));
  }, [activo, refrescar]);

  // Refresco periódico y al volver a la pestaña.
  useEffect(() => {
    if (!activo) return;
    const tick = () => {
      if (document.hidden) return;
      void refrescar();
    };
    const id = setInterval(tick, INTERVALO_DE_REFRESCO_MS);
    const alVolver = () => {
      if (!document.hidden) void refrescar();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [activo, refrescar]);

  /**
   * Corre una acción de la base. Bumpea la época antes y después (para que
   * ningún refresco que la cruce pueda pisar el resultado), avisa con un toast
   * y refresca al terminar. Devuelve el resultado: quien llama decide si lanza
   * (los diálogos de confirmación se quedan abiertos si la acción falla).
   */
  const ejecutar = useCallback(
    async (accion: () => Promise<ResultadoDeAccion>, mensajeOk?: string): Promise<ResultadoDeAccion> => {
      epoca.current++;
      const resultado = await accion();
      epoca.current++;
      enVuelo.current = false;
      if (!resultado.ok) {
        toast.danger(resultado.mensaje);
        if (resultado.requiereCodigo && montado.current) {
          tienePanel.current = false;
          setPanel(null);
          onRequiereCodigoRef.current();
        }
        return resultado;
      }
      if (mensajeOk) toast.success(mensajeOk);
      if (montado.current) await refrescar(true);
      return resultado;
    },
    [refrescar],
  );

  const minutosSinActualizar =
    refrescoFallido && ultimoExito !== null ? Math.max(1, Math.floor((ahora - ultimoExito) / 60_000)) : null;

  return { panel, errorDeCarga, ahora, minutosSinActualizar, ejecutar, refrescar };
}
