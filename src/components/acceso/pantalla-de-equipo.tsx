"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { createClient } from "@/lib/supabase/client";
import { APP_TITLE } from "@/lib/brand";
import { SbkMark } from "@/components/sbk-logo";
import { codigoParaLector, formatearCodigo } from "@/lib/acceso/codigo";
import { crearControladorDeEquipo, type ControladorDeEquipo, type VistaDeEquipo } from "@/lib/acceso/controlador-equipo";
import { vincularEsteEquipo } from "@/lib/acceso/llave";
import { irA } from "@/lib/acceso/navegar";
import type { EstadoDeAcceso } from "@/lib/acceso/tipos";
import "@/components/auth/login.css";
import "@/components/acceso/equipo.css";

// ---------------------------------------------------------------------------
// «Esta computadora no está autorizada» (T3, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026, sección 5). Es una página SIN `AppRail`
// con el estilo de la pantalla de acceso: quien llega acá no puede ver ninguna
// sección. Esta pantalla es navegación; quien niega los datos es la base.
//
// Qué muestra depende del motivo que devuelve la base. El motor que vincula,
// comprueba cada 10 s y sale solo cuando hay acceso es `controlador-equipo.ts`:
// acá solo se pinta lo que él avisa.
// ---------------------------------------------------------------------------

interface Props {
  /** Ruta interna ya validada (`volverSeguro`) adonde se vuelve al quedar autorizada. */
  volver: string;
  /** El correo de la sesión, solo para mostrarlo ("¿con qué cuenta entré?"). */
  cuenta: string | null;
}

function Cargando({ texto }: { texto: string }) {
  return (
    <p className="equipo-estado" role="status">
      <span className="login-spinner" aria-hidden="true" />
      {texto}
    </p>
  );
}

function Codigo({ codigo }: { codigo: string }) {
  const [copiado, setCopiado] = useState(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (temporizador.current) clearTimeout(temporizador.current);
    },
    []
  );

  async function copiar() {
    try {
      await navigator.clipboard.writeText(formatearCodigo(codigo));
      setCopiado(true);
      if (temporizador.current) clearTimeout(temporizador.current);
      temporizador.current = setTimeout(() => setCopiado(false), 2000);
    } catch {
      /* sin portapapeles (contexto no seguro): el código se puede seleccionar con un clic */
    }
  }

  return (
    <>
      <div className="equipo-codigo lm-num" role="group" aria-label={`Código de esta computadora: ${codigoParaLector(codigo)}`}>
        <span aria-hidden="true">{formatearCodigo(codigo)}</span>
      </div>
      <Button variant="ghost" size="sm" onPress={copiar}>
        {copiado ? "Copiado" : "Copiar código"}
      </Button>
    </>
  );
}

function Cuenta({ cuenta }: { cuenta: string | null }) {
  if (!cuenta) return null;
  return <p className="equipo-cuenta">Cuenta: {cuenta}</p>;
}

function Titulo({ children }: { children: string }) {
  return <h1 className="equipo-titulo lm-display">{children}</h1>;
}

function ContenidoNoAutorizada({
  estado,
  sinConexion,
  cuenta,
  comprobar,
  salir,
}: {
  estado: EstadoDeAcceso;
  sinConexion: boolean;
  cuenta: string | null;
  comprobar: () => void;
  salir: () => void;
}) {
  const acciones = { comprobar, salir };
  const botones = (conComprobar: boolean) => (
    <div className="equipo-acciones">
      {conComprobar && (
        <Button variant="primary" onPress={acciones.comprobar}>
          Volver a comprobar
        </Button>
      )}
      <Button variant="secondary" onPress={acciones.salir}>
        Salir
      </Button>
    </div>
  );
  const aviso = sinConexion ? (
    <p className="equipo-aviso" role="alert">
      No se pudo comprobar. Reintentando…
    </p>
  ) : null;

  // Una persona que no tiene fila de asesor: no hay a quién vincular ni código que aprobar.
  if (estado.rol === null) {
    return (
      <>
        <Titulo>Tu cuenta no tiene un perfil en el CRM</Titulo>
        <p className="equipo-texto">Pide a quien administra los accesos que te dé de alta.</p>
        <Cuenta cuenta={cuenta} />
        {botones(false)}
      </>
    );
  }

  switch (estado.motivo) {
    case "cuenta_bloqueada":
      return (
        <>
          <Titulo>Tu cuenta está bloqueada</Titulo>
          <p className="equipo-texto">Habla con quien administra los accesos para que la desbloquee.</p>
          <Cuenta cuenta={cuenta} />
          {botones(true)}
        </>
      );
    case "movil":
      return (
        <>
          <Titulo>El CRM solo abre en computadoras</Titulo>
          <p className="equipo-texto">
            Un teléfono o una tableta no se puede autorizar. Abre el CRM desde una computadora del negocio.
          </p>
          {estado.codigo && <Codigo codigo={estado.codigo} />}
          <Cuenta cuenta={cuenta} />
          {aviso}
          {botones(true)}
        </>
      );
    case "demasiados_pendientes":
      // T8: la base dejó de crear equipos nuevos para esta cuenta (10 en 24 h).
      return (
        <>
          <Titulo>Esta computadora no está autorizada</Titulo>
          <p className="equipo-texto">
            Se pidieron demasiadas autorizaciones hoy con esta cuenta. Avisa a quien administra los accesos.
          </p>
          <Cuenta cuenta={cuenta} />
          {aviso}
          {botones(true)}
        </>
      );
    case "vencido":
    case "sin_equipo":
      // La próxima vuelta del motor vuelve a vincular esta computadora.
      return <Cargando texto="Comprobando esta computadora…" />;
    default:
      return (
        <>
          <Titulo>Esta computadora no está autorizada</Titulo>
          {estado.motivo === "revocado" && (
            <p className="equipo-texto">Esta computadora perdió el acceso al CRM.</p>
          )}
          {estado.codigo ? (
            <>
              <Codigo codigo={estado.codigo} />
              <p className="equipo-texto">Dile este código a quien administra los accesos.</p>
            </>
          ) : (
            <p className="equipo-texto">Pide a quien administra los accesos que la autorice.</p>
          )}
          <Cuenta cuenta={cuenta} />
          {aviso}
          {botones(true)}
        </>
      );
  }
}

export function PantallaDeEquipo({ volver, cuenta }: Props) {
  const [vista, setVista] = useState<VistaDeEquipo>({ tipo: "comprobando" });
  const controlador = useRef<ControladorDeEquipo | null>(null);

  useEffect(() => {
    const supabase = createClient();
    const motor = crearControladorDeEquipo({
      volver,
      supabase,
      vincular: vincularEsteEquipo,
      ir: irA,
      alCambiar: setVista,
    });
    controlador.current = motor;
    return () => {
      motor.detener();
      controlador.current = null;
    };
  }, [volver]);

  const comprobar = () => controlador.current?.comprobar();

  async function salir() {
    try {
      await createClient().auth.signOut({ scope: "local" });
    } catch {
      /* igual se va al login: sin cookie, el proxy lo muestra */
    }
    irA("/login");
  }

  let cuerpo;
  switch (vista.tipo) {
    case "comprobando":
      cuerpo = <Cargando texto="Comprobando esta computadora…" />;
      break;
    case "no_autorizada":
      cuerpo = (
        <ContenidoNoAutorizada
          estado={vista.estado}
          sinConexion={vista.sinConexion === true}
          cuenta={cuenta}
          comprobar={comprobar}
          salir={salir}
        />
      );
      break;
    case "otro_equipo":
      cuerpo = (
        <>
          <Titulo>Esta sesión pertenece a otra computadora</Titulo>
          <p className="equipo-texto">Por seguridad se cierra la sesión en este navegador. Inicia sesión de nuevo.</p>
        </>
      );
      break;
    case "sesion_cerrada":
      cuerpo = (
        <>
          <Titulo>Tu sesión se cerró</Titulo>
          <p className="equipo-texto">La contraseña de esta cuenta cambió. Inicia sesión de nuevo.</p>
        </>
      );
      break;
    case "red":
    case "servidor":
      cuerpo = (
        <>
          <Titulo>No se pudo comprobar esta computadora</Titulo>
          <p className="equipo-aviso" role="alert">
            {vista.tipo === "red"
              ? "No hay conexión con el servidor. Reintentando…"
              : "No pudimos comprobar esta computadora. Reintentando…"}
          </p>
          <Cuenta cuenta={cuenta} />
          <div className="equipo-acciones">
            <Button variant="primary" onPress={comprobar}>
              Reintentar
            </Button>
            <Button variant="secondary" onPress={salir}>
              Salir
            </Button>
          </div>
        </>
      );
      break;
    case "sin_soporte":
      cuerpo = (
        <>
          <Titulo>Este navegador no sirve para entrar</Titulo>
          <p className="equipo-texto">
            Este navegador no puede guardar la llave: usa Chrome o Edge actualizado, sin ventana de incógnito
          </p>
          <Cuenta cuenta={cuenta} />
          <div className="equipo-acciones">
            <Button variant="secondary" onPress={salir}>
              Salir
            </Button>
          </div>
        </>
      );
      break;
    case "no_disponible":
      cuerpo = (
        <>
          <Titulo>Control de acceso no disponible</Titulo>
          <p className="equipo-texto">El control de acceso por equipo todavía no está disponible.</p>
          <div className="equipo-acciones">
            <Button variant="primary" onPress={() => irA(volver)}>
              Continuar
            </Button>
            <Button variant="secondary" onPress={salir}>
              Salir
            </Button>
          </div>
        </>
      );
      break;
    case "aprobada_sin_salida":
      cuerpo = (
        <>
          <Titulo>Esta computadora ya está autorizada</Titulo>
          <p className="equipo-texto">Si la página anterior no se abrió, pulsa Continuar.</p>
          <div className="equipo-acciones">
            <Button variant="primary" onPress={() => irA(volver)}>
              Continuar
            </Button>
            <Button variant="secondary" onPress={salir}>
              Salir
            </Button>
          </div>
        </>
      );
      break;
  }

  return (
    <main className="login-screen">
      <div className="login-card equipo-card lm-panel">
        <div className="login-mark" aria-hidden="true">
          <SbkMark size={56} />
        </div>
        <p className="lm-eyebrow">{APP_TITLE}</p>
        {cuerpo}
      </div>
    </main>
  );
}
