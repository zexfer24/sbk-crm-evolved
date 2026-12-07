// ---------------------------------------------------------------------------
// Lo que pinta `/seguridad` y lo que ese panel le pide a la base (T4, plan "El
// CRM solo abre en las computadoras del negocio", 2/12/2026).
//
// La migración 20261202010000 define las RPC del panel de equipos y cuentas.
// La política de inactividad agrega su propio ajuste. Este módulo es puro
// (sin `server-only`, sin React): lo usa el panel del navegador y su test.
//
// Regla de oro del parser: una clave que la base no manda es un ERROR visible,
// nunca un cero ni una lista vacía. Un panel que dijera "0 equipos por aprobar"
// porque la RPC cambió de forma haría creer a los dueños que no hay nada que
// revisar (mismo criterio que `agent_day_summary`: `null` pinta "—", no 0).
// ---------------------------------------------------------------------------

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

export const ZONA_HORARIA = "America/Caracas";
export const MINIMO_DE_INACTIVIDAD = 1;
export const MAXIMO_DE_INACTIVIDAD = 720;

const MENSAJE_PLAZO_INVALIDO =
  `Escribe un número entero entre ${MINIMO_DE_INACTIVIDAD} y ${MAXIMO_DE_INACTIVIDAD} minutos.`;

export function esPlazoDeInactividad(minutos: number): boolean {
  return Number.isInteger(minutos) && minutos >= MINIMO_DE_INACTIVIDAD && minutos <= MAXIMO_DE_INACTIVIDAD;
}

export type RpcCliente = Pick<SupabaseClient<Database>, "rpc">;

export type EstadoDeEquipo = "pendiente" | "aprobado" | "revocado";
export type TipoDeEquipo = "computadora" | "movil";

export interface EquipoDelPanel {
  id: string;
  huella: string;
  /** 6 caracteres sin guion; `formatearCodigo` pone el guion. */
  codigo: string;
  tipo: TipoDeEquipo;
  estado: EstadoDeEquipo;
  nombre: string | null;
  navegador: string | null;
  sistema: string | null;
  pedidoPorNombre: string | null;
  creadoEn: string;
  vistoEn: string | null;
  ultimaIp: string | null;
  ultimoAgenteNombre: string | null;
  /** Solo en la lista de equipos (aprobados y revocados). */
  aprobadoPorNombre: string | null;
  aprobadoEn: string | null;
  revocadoEn: string | null;
}

export interface CuentaDelPanel {
  id: string;
  nombre: string;
  rol: string;
  enReparto: boolean;
  bloqueada: boolean;
  chatsAbiertos: number;
}

export interface EventoDelPanel {
  id: number;
  en: string;
  actor: string | null;
  actorNombre: string | null;
  accion: string;
  equipoId: string | null;
  equipoNombre: string | null;
  agentId: string | null;
  agentNombre: string | null;
  detalle: Record<string, unknown>;
}

export interface PanelDeAcceso {
  exigir: boolean;
  exigirCambiadoEn: string | null;
  /** Sin ajuste si la base todavía devuelve el panel anterior a la migración. */
  inactividadMinutos: number | null;
  sinEquipo7d: { id: string; nombre: string }[];
  pendientes: EquipoDelPanel[];
  equipos: EquipoDelPanel[];
  cuentas: CuentaDelPanel[];
  eventos: EventoDelPanel[];
}

export type ResultadoDeParseo = { ok: true; panel: PanelDeAcceso } | { ok: false; error: string };

// -- Parseo -----------------------------------------------------------------

class FormaInvalida extends Error {}

type Crudo = Record<string, unknown>;

function objeto(valor: unknown, donde: string): Crudo {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) {
    throw new FormaInvalida(`${donde} no es un objeto`);
  }
  return valor as Crudo;
}

function lista(valor: unknown, donde: string): unknown[] {
  if (!Array.isArray(valor)) throw new FormaInvalida(`${donde} no es una lista`);
  return valor;
}

function requerida(o: Crudo, clave: string, donde: string): unknown {
  if (!(clave in o)) throw new FormaInvalida(`falta ${donde}.${clave}`);
  return o[clave];
}

function texto(o: Crudo, clave: string, donde: string): string {
  const v = requerida(o, clave, donde);
  if (typeof v !== "string") throw new FormaInvalida(`${donde}.${clave} no es texto`);
  return v;
}

function textoONulo(o: Crudo, clave: string, donde: string): string | null {
  const v = requerida(o, clave, donde);
  if (v === null) return null;
  if (typeof v !== "string") throw new FormaInvalida(`${donde}.${clave} no es texto`);
  return v;
}

/** Como `textoONulo`, pero la clave puede faltar (solo en `pendientes`: aún no hay aprobación). */
function textoONuloOpcional(o: Crudo, clave: string, donde: string): string | null {
  return clave in o ? textoONulo(o, clave, donde) : null;
}

function booleano(o: Crudo, clave: string, donde: string): boolean {
  const v = requerida(o, clave, donde);
  if (typeof v !== "boolean") throw new FormaInvalida(`${donde}.${clave} no es verdadero o falso`);
  return v;
}

function numero(o: Crudo, clave: string, donde: string): number {
  const v = requerida(o, clave, donde);
  if (typeof v !== "number" || !Number.isFinite(v)) throw new FormaInvalida(`${donde}.${clave} no es un número`);
  return v;
}

function parseEquipo(valor: unknown, donde: string, conAprobacion: boolean): EquipoDelPanel {
  const o = objeto(valor, donde);
  const tipo = texto(o, "tipo", donde);
  if (tipo !== "computadora" && tipo !== "movil") throw new FormaInvalida(`${donde}.tipo desconocido`);
  const estado = texto(o, "estado", donde);
  if (estado !== "pendiente" && estado !== "aprobado" && estado !== "revocado") {
    throw new FormaInvalida(`${donde}.estado desconocido`);
  }
  const lee = conAprobacion ? textoONulo : textoONuloOpcional;
  return {
    id: texto(o, "id", donde),
    huella: texto(o, "huella", donde),
    codigo: texto(o, "codigo", donde),
    tipo,
    estado,
    nombre: textoONulo(o, "nombre", donde),
    navegador: textoONulo(o, "navegador", donde),
    sistema: textoONulo(o, "sistema", donde),
    pedidoPorNombre: textoONulo(o, "pedido_por_nombre", donde),
    creadoEn: texto(o, "creado_en", donde),
    vistoEn: textoONulo(o, "visto_en", donde),
    ultimaIp: textoONulo(o, "ultima_ip", donde),
    ultimoAgenteNombre: textoONulo(o, "ultimo_agente_nombre", donde),
    aprobadoPorNombre: lee(o, "aprobado_por_nombre", donde),
    aprobadoEn: lee(o, "aprobado_en", donde),
    revocadoEn: lee(o, "revocado_en", donde),
  };
}

function parseCuenta(valor: unknown, donde: string): CuentaDelPanel {
  const o = objeto(valor, donde);
  return {
    id: texto(o, "id", donde),
    nombre: texto(o, "nombre", donde),
    rol: texto(o, "rol", donde),
    enReparto: booleano(o, "en_reparto", donde),
    bloqueada: booleano(o, "bloqueada", donde),
    chatsAbiertos: numero(o, "chats_abiertos", donde),
  };
}

function parseEvento(valor: unknown, donde: string): EventoDelPanel {
  const o = objeto(valor, donde);
  const detalleCrudo = requerida(o, "detalle", donde);
  return {
    id: numero(o, "id", donde),
    en: texto(o, "en", donde),
    actor: textoONulo(o, "actor", donde),
    actorNombre: textoONulo(o, "actor_nombre", donde),
    accion: texto(o, "accion", donde),
    equipoId: textoONulo(o, "equipo_id", donde),
    equipoNombre: textoONulo(o, "equipo_nombre", donde),
    agentId: textoONulo(o, "agent_id", donde),
    agentNombre: textoONulo(o, "agent_nombre", donde),
    detalle:
      detalleCrudo !== null && typeof detalleCrudo === "object" && !Array.isArray(detalleCrudo)
        ? (detalleCrudo as Record<string, unknown>)
        : {},
  };
}

/** Nunca lanza: una forma rota sale como `{ ok: false, error }` con el nombre de la clave que falta. */
export function parsePanelDeAcceso(valor: unknown): ResultadoDeParseo {
  try {
    const o = objeto(valor, "panel");
    const inactividadMinutos = "inactividad_minutos" in o ? numero(o, "inactividad_minutos", "panel") : null;
    if (inactividadMinutos !== null && !esPlazoDeInactividad(inactividadMinutos)) {
      throw new FormaInvalida("panel.inactividad_minutos está fuera del rango permitido");
    }
    const panel: PanelDeAcceso = {
      exigir: booleano(o, "exigir", "panel"),
      exigirCambiadoEn: textoONulo(o, "exigir_cambiado_en", "panel"),
      inactividadMinutos,
      sinEquipo7d: lista(requerida(o, "sin_equipo_7d", "panel"), "sin_equipo_7d").map((p, i) => {
        const persona = objeto(p, `sin_equipo_7d[${i}]`);
        return { id: texto(persona, "id", `sin_equipo_7d[${i}]`), nombre: texto(persona, "nombre", `sin_equipo_7d[${i}]`) };
      }),
      pendientes: lista(requerida(o, "pendientes", "panel"), "pendientes").map((e, i) =>
        parseEquipo(e, `pendientes[${i}]`, false),
      ),
      equipos: lista(requerida(o, "equipos", "panel"), "equipos").map((e, i) => parseEquipo(e, `equipos[${i}]`, true)),
      cuentas: lista(requerida(o, "cuentas", "panel"), "cuentas").map((c, i) => parseCuenta(c, `cuentas[${i}]`)),
      eventos: lista(requerida(o, "eventos", "panel"), "eventos").map((e, i) => parseEvento(e, `eventos[${i}]`)),
    };
    return { ok: true, panel };
  } catch (err) {
    if (err instanceof FormaInvalida) return { ok: false, error: `El panel llegó incompleto (${err.message}).` };
    throw err;
  }
}

// -- Presentación -----------------------------------------------------------

/** `K7F3QM` -> `K7F-3QM`. Un código que no tiene 6 caracteres se deja como llegó. */
export function formatearCodigo(codigo: string): string {
  return codigo.length === 6 ? `${codigo.slice(0, 3)}-${codigo.slice(3)}` : codigo;
}

export function haceCuanto(iso: string | null, ahora: number): string {
  if (!iso) return "nunca";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "nunca";
  const minutos = Math.floor(Math.max(0, ahora - t) / 60_000);
  if (minutos < 1) return "hace un momento";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "hace 1 día" : `hace ${dias} días`;
}

/** "2 dic, 3:05 p. m." en la hora de la tienda, no la del navegador. */
export function fechaCaracas(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: ZONA_HORARIA,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(t));
}

export const ROL_EN_ESPANOL: Record<string, string> = {
  agent: "Asesor",
  supervisor: "Supervisor",
  admin: "Administrador",
  caja: "Caja",
  seguridad: "Seguridad",
};

export function rolEnEspanol(rol: string): string {
  return ROL_EN_ESPANOL[rol] ?? rol;
}

const CAMPOS_AUTORIZADOS: Record<string, string> = { nombre: "el nombre", clave: "la clave" };

/**
 * Una línea del historial en español llano. Una acción que este mapa no
 * conoce se muestra CRUDA: una migración futura puede sumar acciones y el
 * historial no puede romperse ni esconderlas.
 */
export function eventoEnPalabras(e: Omit<EventoDelPanel, "actor"> & { actor?: string | null }): string {
  const quien = e.actorNombre ?? "Alguien";
  const persona = e.agentNombre ?? "una persona";
  const equipo = e.equipoNombre ? `el equipo «${e.equipoNombre}»` : "un equipo";
  switch (e.accion) {
    case "equipo_nuevo":
      return `${persona} pidió permiso desde una computadora nueva.`;
    case "equipo_movil_detectado":
      return `${persona} entró desde un teléfono o tableta, que no se puede aprobar.`;
    case "aprobar_equipo":
      return `${quien} aprobó ${equipo}.`;
    case "renombrar_equipo":
      return `${quien} renombró ${equipo}.`;
    case "revocar_equipo":
      return `${quien} revocó ${equipo}.`;
    case "sesion_de_otro_equipo":
      return `${persona} intentó usar su sesión en otra computadora y no pasó.`;
    case "exigir_encender":
      return `${quien} encendió la exigencia de equipo autorizado.`;
    case "exigir_apagar":
      return `${quien} apagó la exigencia de equipo autorizado.`;
    case "inactividad_cambiar":
      return typeof e.detalle.minutos === "number"
        ? `${quien} fijó el cierre por inactividad en ${e.detalle.minutos} min.`
        : `${quien} cambió el plazo de cierre por inactividad.`;
    case "bloquear_cuenta":
      return `${quien} bloqueó la cuenta de ${persona}.`;
    case "desbloquear_cuenta":
      return `${quien} desbloqueó la cuenta de ${persona}.`;
    case "autorizar_cuenta": {
      const campos = Array.isArray(e.detalle.campos)
        ? (e.detalle.campos as unknown[]).map((c) => (typeof c === "string" ? (CAMPOS_AUTORIZADOS[c] ?? c) : "")).filter(Boolean)
        : [];
      return `${quien} autorizó cambiar ${campos.length > 0 ? campos.join(" y ") : "datos"} de ${persona}.`;
    }
    default:
      return e.accion;
  }
}

// -- Llamadas a la base -----------------------------------------------------

const MENSAJE_VENCIDO = "Tu verificación en dos pasos venció. Escribe el código de nuevo.";
const MENSAJE_FALLO_DE_RED = "No se pudo conectar con el servidor. Revisa la conexión y vuelve a intentar.";

export type ResultadoDeLectura =
  | { ok: true; panel: PanelDeAcceso }
  | { ok: false; requiereCodigo: boolean; mensaje: string };

export type ResultadoDeAccion = { ok: true } | { ok: false; mensaje: string; requiereCodigo: boolean };

interface ErrorDeRpc {
  code?: string;
  message: string;
}

function esFaltaDePermiso(error: ErrorDeRpc): boolean {
  return error.code === "42501";
}

/** `acceso_panel()`. El llamador NO debe invocarla sin `aal2`: la base lo rechazaría igual, pero no se le pregunta. */
export async function leerPanelDeAcceso(supabase: RpcCliente): Promise<ResultadoDeLectura> {
  try {
    const { data, error } = await supabase.rpc("acceso_panel");
    if (error) {
      return esFaltaDePermiso(error)
        ? { ok: false, requiereCodigo: true, mensaje: MENSAJE_VENCIDO }
        : { ok: false, requiereCodigo: false, mensaje: error.message };
    }
    const parseado = parsePanelDeAcceso(data);
    if (!parseado.ok) return { ok: false, requiereCodigo: false, mensaje: parseado.error };
    return { ok: true, panel: parseado.panel };
  } catch {
    return { ok: false, requiereCodigo: false, mensaje: MENSAJE_FALLO_DE_RED };
  }
}

async function ejecutar(promesa: () => PromiseLike<{ error: ErrorDeRpc | null }>): Promise<ResultadoDeAccion> {
  try {
    const { error } = await promesa();
    if (!error) return { ok: true };
    // El mensaje de la base va tal cual (P0001 de "no hay equipos aprobados", etc.):
    // está escrito en español para quien administra los accesos.
    return esFaltaDePermiso(error)
      ? { ok: false, requiereCodigo: true, mensaje: MENSAJE_VENCIDO }
      : { ok: false, requiereCodigo: false, mensaje: error.message };
  } catch {
    return { ok: false, requiereCodigo: false, mensaje: MENSAJE_FALLO_DE_RED };
  }
}

function sinNombre(): ResultadoDeAccion {
  return { ok: false, requiereCodigo: false, mensaje: "Escribe un nombre para la computadora." };
}

export async function aprobarEquipo(supabase: RpcCliente, equipoId: string, nombre: string) {
  const limpio = nombre.trim();
  if (!limpio) return sinNombre();
  return ejecutar(() => supabase.rpc("acceso_aprobar_equipo", { p_equipo_id: equipoId, p_nombre: limpio }));
}

export async function renombrarEquipo(supabase: RpcCliente, equipoId: string, nombre: string) {
  const limpio = nombre.trim();
  if (!limpio) return sinNombre();
  return ejecutar(() => supabase.rpc("acceso_renombrar_equipo", { p_equipo_id: equipoId, p_nombre: limpio }));
}

export async function revocarEquipo(supabase: RpcCliente, equipoId: string) {
  return ejecutar(() => supabase.rpc("acceso_revocar_equipo", { p_equipo_id: equipoId }));
}

export async function cambiarExigencia(supabase: RpcCliente, exigir: boolean) {
  return ejecutar(() => supabase.rpc("acceso_exigir", { p_exigir: exigir }));
}

export async function cambiarInactividad(supabase: RpcCliente, minutos: number): Promise<ResultadoDeAccion> {
  if (!esPlazoDeInactividad(minutos)) return { ok: false, requiereCodigo: false, mensaje: MENSAJE_PLAZO_INVALIDO };
  return ejecutar(() => supabase.rpc("acceso_cambiar_inactividad", { p_minutos: minutos }));
}

export async function bloquearCuenta(supabase: RpcCliente, agentId: string, bloquear: boolean) {
  return ejecutar(() => supabase.rpc("acceso_bloquear_cuenta", { p_agent_id: agentId, p_bloquear: bloquear }));
}
