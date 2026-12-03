"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@heroui/react";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { leerEstadoDeAcceso } from "@/lib/acceso/leer-estado";
import {
  aprobarEquipo,
  bloquearCuenta,
  cambiarExigencia,
  renombrarEquipo,
  revocarEquipo,
  type RpcCliente,
} from "@/lib/acceso/panel-data";
import { ExigenciaSeccion } from "./exigencia-seccion";
import { PendientesSeccion } from "./pendientes-seccion";
import { EquiposSeccion } from "./equipos-seccion";
import { CuentasSeccion } from "./cuentas-seccion";
import { EditarCuenta } from "./cuentas-panel";
import { HistorialSeccion } from "./historial-seccion";
import { PedidoDeCodigo, type ClienteDeMfa } from "./pedido-de-codigo";
import { usePanelDeAcceso } from "./use-panel-de-acceso";
import "./seguridad.css";

// ---------------------------------------------------------------------------
// `/seguridad`: donde los dueños aprueban y revocan computadoras, encienden la
// exigencia y bloquean cuentas (T4, plan "El CRM solo abre en las computadoras
// del negocio", 2/12/2026). La cuenta `seguridad` no puede leer nada más del
// CRM, así que esta pantalla NO usa `AppRail` ni `fetchCurrentAgent`: solo las
// RPC `acceso_*` y el segundo factor de GoTrue.
//
// `acceso_panel()` exige `aal2` EN LA BASE. Aquí además NO se le pregunta sin
// `aal2` (no tiene sentido pedir lo que se sabe rechazado): `nivelInicial` lo
// decide la página de servidor, y cualquier 42501 posterior (pasaron las 12 h
// del código) devuelve al pedido de código.
// ---------------------------------------------------------------------------

interface SeguridadVistaProps {
  nivelInicial: "aal1" | "aal2";
  /**
   * La cuenta con la que se entró (`agent_id` de `estado_de_acceso()`, lo que
   * `page.tsx` ya obtiene): entre las cuentas `seguridad`, solo ella se edita
   * desde aquí (D16). Una función no cruza de un componente de servidor a uno
   * de cliente, así que el botón de edición se engancha dentro de esta vista.
   */
  agenteActualId: string;
  /** Solo para pruebas; en producción es el cliente de navegador. */
  supabase?: RpcCliente & ClienteDeMfa;
}

export function SeguridadVista({ nivelInicial, agenteActualId, supabase: inyectado }: SeguridadVistaProps) {
  const [cliente] = useState(() => inyectado ?? createClient());
  const router = useRouter();
  const [pidiendoCodigo, setPidiendoCodigo] = useState(nivelInicial !== "aal2");
  const [codigoVencido, setCodigoVencido] = useState(false);

  const salir = useCallback(async () => {
    try {
      await cliente.auth.signOut({ scope: "local" });
    } catch {
      // La sesión puede estar ya cerrada en la base (p. ej. tras cambiar la
      // clave propia): un `signOut` que falla no puede dejar a nadie aquí.
    } finally {
      router.replace("/login");
    }
  }, [cliente, router]);

  // Un 42501 casi siempre es «pasaron las 12 h del código»: se pide el código.
  // T8 (2/12/2026): pero también lo es de una pestaña cuya contraseña se cambió
  // desde otra (token cerrado, `sesion_cerrada`): ahí ningún código lo reabre y
  // el siguiente intento fallaría contra una sesión borrada. Se pregunta primero
  // al estado y, si es eso, se sale a /login. Cualquier otra respuesta (o no
  // poder preguntar) deja el comportamiento de siempre: pedir el código.
  const pedirCodigo = useCallback(() => {
    void (async () => {
      const lectura = await leerEstadoDeAcceso(cliente);
      if (lectura.tipo === "ok" && lectura.estado.motivo === "sesion_cerrada") {
        await salir();
        return;
      }
      setCodigoVencido(true);
      setPidiendoCodigo(true);
    })();
  }, [cliente, salir]);

  const { panel, errorDeCarga, ahora, minutosSinActualizar, ejecutar, refrescar } = usePanelDeAcceso({
    supabase: cliente,
    activo: !pidiendoCodigo,
    onRequiereCodigo: pedirCodigo,
  });

  return (
    <div className="seg">
      <header className="seg-cabecera">
        <div>
          <h1 className="seg-titulo lm-display">Accesos del CRM</h1>
          <p className="seg-subtitulo">Qué computadoras y qué cuentas pueden entrar.</p>
        </div>
        <Button variant="ghost" className="seg-btn" onPress={() => void salir()}>
          <LogOut size={16} aria-hidden="true" />
          Salir
        </Button>
      </header>

      <main className="seg-contenido">
        {pidiendoCodigo ? (
          <PedidoDeCodigo
            supabase={cliente}
            vencido={codigoVencido}
            onVerificado={() => {
              setCodigoVencido(false);
              setPidiendoCodigo(false);
            }}
          />
        ) : panel ? (
          <>
            {minutosSinActualizar !== null && (
              <p className="seg-aviso" role="status">
                Sin actualizar desde hace {minutosSinActualizar} min. Lo que ves puede estar desfasado.
                <Button variant="ghost" size="sm" className="seg-btn" onPress={() => void refrescar(true)}>
                  Reintentar
                </Button>
              </p>
            )}

            <ExigenciaSeccion
              panel={panel}
              ahora={ahora}
              cambiar={(exigir) =>
                ejecutar(
                  () => cambiarExigencia(cliente, exigir),
                  exigir ? "Exigencia encendida." : "Exigencia apagada.",
                )
              }
            />
            <PendientesSeccion
              pendientes={panel.pendientes}
              ahora={ahora}
              aprobar={(equipo, nombre) =>
                ejecutar(() => aprobarEquipo(cliente, equipo.id, nombre), "Computadora aprobada.")
              }
            />
            <EquiposSeccion
              equipos={panel.equipos}
              exigir={panel.exigir}
              ahora={ahora}
              renombrar={(equipo, nombre) =>
                ejecutar(() => renombrarEquipo(cliente, equipo.id, nombre), "Nombre actualizado.")
              }
              revocar={(equipo) => ejecutar(() => revocarEquipo(cliente, equipo.id), "Computadora revocada.")}
              volverAAprobar={(equipo) =>
                ejecutar(() => aprobarEquipo(cliente, equipo.id, equipo.nombre ?? ""), "Computadora aprobada de nuevo.")
              }
            />
            <CuentasSeccion
              cuentas={panel.cuentas}
              accionesExtra={(cuenta) => (
                <EditarCuenta
                  cuenta={cuenta}
                  agenteActualId={agenteActualId}
                  onRequiereCodigo={pedirCodigo}
                  onGuardado={() => refrescar(true)}
                  onClavePropiaCambiada={salir}
                />
              )}
              bloquear={(cuenta, bloquear) =>
                ejecutar(
                  () => bloquearCuenta(cliente, cuenta.id, bloquear),
                  bloquear ? "Cuenta bloqueada." : "Cuenta desbloqueada.",
                )
              }
            />
            <HistorialSeccion eventos={panel.eventos} />
          </>
        ) : errorDeCarga ? (
          <div className="seg-card" role="alert">
            <h2 className="seg-h2">No se pudo cargar el panel</h2>
            <p className="seg-nota">{errorDeCarga}</p>
            <Button className="seg-btn" onPress={() => void refrescar(true)}>
              Reintentar
            </Button>
          </div>
        ) : (
          <p className="seg-nota" role="status">
            Cargando…
          </p>
        )}
      </main>
    </div>
  );
}
