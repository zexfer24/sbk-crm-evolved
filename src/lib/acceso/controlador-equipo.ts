import type { SupabaseClient } from "@supabase/supabase-js";
import { registrarSalidaAutomatica } from "./anti-rebote";
import { leerEstadoDeAcceso } from "./leer-estado";
import { ErrorDeVinculo } from "./llave";
import type { EstadoDeAcceso } from "./tipos";

// ---------------------------------------------------------------------------
// El motor de la pantalla `/equipo` (T3, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026, sección 6.3). TypeScript plano, sin
// React, para poder probar el ciclo entero con timers falsos; el componente
// (`components/acceso/pantalla-de-equipo.tsx`) solo pinta lo que este motor
// le va avisando.
//
// Qué hace:
//   · Al abrir, vincula esta computadora (`vincularEsteEquipo`).
//   · Si la base dice que ya puede entrar, sale a `volver` con una navegación
//     COMPLETA (el layout y todo lo cargado se rehacen).
//   · Si no, muestra su código y comprueba cada 10 s (y al volver a la
//     pestaña), sin solapar llamadas. Con motivo `vencido` o `sin_equipo` vuelve
//     a vincular (como mucho cada 30 s).
//
// Y los tres frenos contra el bucle (la regla de la entrega: la pantalla es
// navegación, no puede ser una trampa):
//   · Toda salida automática hacia `volver` tiene un tope (`anti-rebote.ts`):
//     si el proxy y la base discreparan, a la tercera se queda quieta con un
//     botón manual.
//   · Un 503 (la migración todavía no está) deja entrar UNA vez; si rebota,
//     queda el aviso.
//   · Una persona sin perfil de asesor (`rol: null`) no se re-vincula: no hay a
//     quién vincular y insistir solo gastaría llamadas.
// ---------------------------------------------------------------------------

export const INTERVALO_DE_COMPROBACION_MS = 10_000;
const MINIMO_ENTRE_VINCULOS_MS = 30_000;
const VENTANA_DE_SALIDAS_MS = 60_000;
const MAXIMO_DE_SALIDAS_POR_VENTANA = 2;
const VENTANA_SIN_MIGRACION_MS = 5 * 60_000;

export type VistaDeEquipo =
  | { tipo: "comprobando" }
  /** La base respondió que no: pendiente, revocado, móvil, cuenta bloqueada, sin perfil… `sinConexion` si la última comprobación no pudo preguntar. */
  | { tipo: "no_autorizada"; estado: EstadoDeAcceso; sinConexion?: boolean }
  | { tipo: "otro_equipo" }
  /** T8: la contraseña de la cuenta cambió después de emitirse el token; se cierra la sesión local y se va a /login. */
  | { tipo: "sesion_cerrada" }
  | { tipo: "red" }
  | { tipo: "servidor" }
  | { tipo: "sin_soporte" }
  /** El control todavía no existe en la base (503): se dejó entrar una vez. */
  | { tipo: "no_disponible" }
  /** Ya tiene acceso pero la salida automática ya se usó: queda un botón manual. */
  | { tipo: "aprobada_sin_salida" };

export interface OpcionesDelControlador {
  /** Ruta interna ya validada con `volverSeguro`. */
  volver: string;
  supabase: Pick<SupabaseClient, "rpc" | "auth">;
  vincular: () => Promise<EstadoDeAcceso>;
  /** Navegación COMPLETA (`window.location.replace`). */
  ir: (url: string) => void;
  alCambiar: (vista: VistaDeEquipo) => void;
}

export interface ControladorDeEquipo {
  /** «Volver a comprobar»: vuelve a vincular ya, si no hay otra llamada en curso. */
  comprobar: () => void;
  detener: () => void;
}

export function crearControladorDeEquipo(op: OpcionesDelControlador): ControladorDeEquipo {
  let detenido = false;
  let ocupado = false;
  let vinculado = false;
  let ultimoVinculo = 0;
  let ultimoEstado: EstadoDeAcceso | null = null;
  let reloj: ReturnType<typeof setInterval> | null = null;

  function detenerReloj() {
    if (reloj) clearInterval(reloj);
    reloj = null;
    document.removeEventListener("visibilitychange", alVolver);
    window.removeEventListener("focus", alVolver);
  }

  function sinMigracion() {
    detenerReloj();
    op.alCambiar({ tipo: "no_disponible" });
    // UNA vez: si rebota de vuelta a /equipo, queda el aviso y un botón.
    if (registrarSalidaAutomatica("sin_migracion", 1, VENTANA_SIN_MIGRACION_MS)) op.ir(op.volver);
  }

  async function aplicar(estado: EstadoDeAcceso) {
    if (estado.motivo === "sesion_inactiva") {
      detenerReloj();
      return;
    }
    if (estado.permitido) {
      detenerReloj();
      if (registrarSalidaAutomatica("permitido", MAXIMO_DE_SALIDAS_POR_VENTANA, VENTANA_DE_SALIDAS_MS)) {
        op.ir(op.volver);
      } else {
        op.alCambiar({ tipo: "aprobada_sin_salida" });
      }
      return;
    }
    if (estado.motivo === "sesion_de_otro_equipo") {
      detenerReloj();
      op.alCambiar({ tipo: "otro_equipo" });
      try {
        // Solo la sesión de ESTE navegador: la base ya no le abre nada a esta sesión.
        await op.supabase.auth.signOut({ scope: "local" });
      } catch {
        /* igual se va al login */
      }
      op.ir("/login");
      return;
    }
    if (estado.motivo === "sesion_cerrada") {
      // T8 (2/12/2026): la contraseña cambió después de emitirse este token. No
      // hay equipo que probar ni código que mostrar: se cierra la sesión local
      // (el token ya no sirve en la base) y se va a /login, igual que con
      // `sesion_de_otro_equipo`. Rige también con la exigencia apagada.
      detenerReloj();
      op.alCambiar({ tipo: "sesion_cerrada" });
      try {
        await op.supabase.auth.signOut({ scope: "local" });
      } catch {
        /* igual se va al login */
      }
      op.ir("/login");
      return;
    }
    ultimoEstado = estado;
    op.alCambiar({ tipo: "no_autorizada", estado });
  }

  function falloDeVinculo(err: unknown) {
    if (err instanceof ErrorDeVinculo) {
      if (err.code === "sin_soporte") {
        detenerReloj();
        op.alCambiar({ tipo: "sin_soporte" });
        return;
      }
      if (err.code === "red") {
        op.alCambiar({ tipo: "red" });
        return;
      }
      if (err.status === 503) return sinMigracion();
      if (err.status === 401) {
        detenerReloj();
        op.ir("/login");
        return;
      }
    }
    op.alCambiar({ tipo: "servidor" });
  }

  async function hacerVinculo() {
    ultimoVinculo = Date.now();
    try {
      const estado = await op.vincular();
      if (detenido) return;
      vinculado = true;
      await aplicar(estado);
    } catch (err) {
      if (detenido) return;
      falloDeVinculo(err);
    }
  }

  async function ciclo(forzarVinculo: boolean) {
    if (ocupado || detenido) return;
    ocupado = true;
    try {
      // Mientras no haya un vínculo que haya salido bien, cada vuelta lo reintenta.
      if (forzarVinculo || !vinculado) {
        await hacerVinculo();
        return;
      }
      const lectura = await leerEstadoDeAcceso(op.supabase);
      if (detenido) return;
      if (lectura.tipo === "sin_migracion") return sinMigracion();
      if (lectura.tipo === "error") {
        // No pudo preguntar: lo dice, sin tocar lo que ya se ve, y reintenta.
        if (ultimoEstado) op.alCambiar({ tipo: "no_autorizada", estado: ultimoEstado, sinConexion: true });
        else op.alCambiar({ tipo: "red" });
        return;
      }
      // T8: con `demasiados_pendientes` la base no creó ningún equipo, así que
      // esta lectura (sin JWT de equipo) dice `sin_equipo`. Se conserva el motivo
      // que vio el último vínculo para no parpadear entre dos pantallas; solo el
      // botón «Volver a comprobar» (forzado) lo vuelve a intentar.
      const estado: EstadoDeAcceso =
        lectura.estado.motivo === "sin_equipo" && ultimoEstado?.motivo === "demasiados_pendientes"
          ? { ...lectura.estado, motivo: "demasiados_pendientes" }
          : lectura.estado;
      const hayQueVolverAVincular =
        !estado.permitido &&
        (estado.motivo === "vencido" || estado.motivo === "sin_equipo") &&
        estado.rol !== null &&
        Date.now() - ultimoVinculo >= MINIMO_ENTRE_VINCULOS_MS;
      if (hayQueVolverAVincular) {
        await hacerVinculo();
        return;
      }
      await aplicar(estado);
    } finally {
      ocupado = false;
    }
  }

  function alVolver() {
    if (document.visibilityState === "hidden") return;
    void ciclo(false);
  }

  op.alCambiar({ tipo: "comprobando" });
  document.addEventListener("visibilitychange", alVolver);
  window.addEventListener("focus", alVolver);
  reloj = setInterval(() => void ciclo(false), INTERVALO_DE_COMPROBACION_MS);
  void ciclo(true);

  return {
    comprobar: () => void ciclo(true),
    detener: () => {
      detenido = true;
      detenerReloj();
    },
  };
}
