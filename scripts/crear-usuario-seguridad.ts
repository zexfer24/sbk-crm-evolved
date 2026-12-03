// Alta y mantenimiento de la cuenta de SEGURIDAD (2/12/2026, plan "El CRM solo
// abre en las computadoras del negocio", T5; migración
// 20261202010000_acceso_por_equipo.sql).
//
// La cuenta `seguridad` (D2) entra desde cualquier equipo y ve SOLO `/seguridad`,
// donde los dueños aprueban las computadoras del negocio. Por eso (D3, D12) NUNCA
// puede existir solo con contraseña: este script la crea y deja puesto el segundo
// factor (TOTP) en el mismo paso. Nadie del CRM, ni un admin, puede crearla ni
// tocarla (D4): solo `service_role`, por este script, en el VPS. Se recomiendan
// DOS cuentas: la segunda es el respaldo de la primera.
//
// La contraseña, la nueva contraseña y el código de la app autenticadora se piden
// por consola SIN eco: nunca por argumento (quedaría en el historial del shell y
// en la lista de procesos) y nunca se imprimen ni se escriben en ningún log. El
// secreto del TOTP y su URI `otpauth` SÍ se muestran una vez: la dueña del dato
// es la persona frente al terminal y es quien los carga en su aplicación.
//
// Uso (Node 22.18+ corre TypeScript sin banderas; en uno anterior, con
// `--experimental-strip-types`). No hay `tsx` en el proyecto:
//
//   # Alta (pide contraseña, confirmación y el código de la app; la cuenta nace
//   # con una clave aleatoria y la contraseña real se pone al final: ver "Alta"):
//   node --env-file=.env.local scripts/crear-usuario-seguridad.ts \
//     --email duena@sbk.com --nombre "Dueña"
//
//   # Perdió el teléfono: pide la contraseña NUEVA (dos veces), cierra la cuenta
//   # con una clave aleatoria que nadie conoce, borra los factores, enrola uno
//   # nuevo y SOLO entonces pone la contraseña nueva (ver "Restablecer el 2FA").
//   node --env-file=.env.local scripts/crear-usuario-seguridad.ts \
//     --restablecer-2fa --email duena@sbk.com
//
//   # Perdió la contraseña: pide la nueva (dos veces) y la cambia. Se NIEGA si la
//   # cuenta no tiene un segundo factor verificado (usa --restablecer-2fa).
//   node --env-file=.env.local scripts/crear-usuario-seguridad.ts \
//     --restablecer-clave --email duena@sbk.com
//
// Variables de entorno: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY y
// SUPABASE_SERVICE_ROLE_KEY (las del contenedor de la app). La llave anon sirve
// para que la cuenta entre y active su factor con su PROPIA sesión, en un cliente
// aparte que no guarda sesión en disco. No importa `server-only` a propósito: es
// un script de consola, no código de Next. Se escribe en un solo archivo (y no en
// `scripts/lib/`) porque Node corre los imports relativos con extensión `.ts` y
// `tsc` de este proyecto no los admite; el test importa las funciones de aquí.
//
// Restablecer el 2FA (T9, 2/12/2026): sin ningún factor verificado, GoTrue deja
// enrolar un TOTP con una sesión `aal1` (solo contraseña). La primera versión
// pedía la clave actual, borraba los factores y pedía el código: si algo fallaba
// o se cortaba a la mitad, la cuenta quedaba con una clave CONOCIDA y sin factor,
// y cualquiera con esa clave podía enrolar SU autenticador y quedarse con ella
// (el aviso decía que "la base igual la rechaza", y no era verdad). Ahora el
// orden es: 1) comprobar la cuenta; 2) pedir la clave nueva y validarla; 3) poner
// una clave ALEATORIA (`crypto.randomBytes(32)`, nunca se imprime ni se guarda) con
// el permiso de un minuto; 4) borrar TODOS los factores; 5) entrar con la
// aleatoria, enrolar y verificar el código; 6) con el factor verificado, pedir
// otro permiso y poner la clave nueva. Desde el paso 3 la cuenta nunca tiene una
// clave que alguien conozca sin un factor verificado: si algo falla, queda
// cerrada (nadie conoce su clave) y se vuelve a correr el mismo comando, que es
// re-ejecutable desde cualquier punto. Ya no se pide la clave actual: quien corre
// esto tiene la llave `service_role`, pedirla no protegía nada y dejaba sin salida
// un reintento tras un corte.
//
// Alta (F2, 2/12/2026, decisión D12): la primera versión creaba la cuenta con la
// contraseña REAL y después pedía el código; si el proceso moría ahí (SSH que se
// cae, un corte de luz, Ctrl+C), la cuenta quedaba con una clave conocida y sin
// segundo factor, el mismo hueco que `--restablecer-2fa` ya había cerrado (T9).
// Ahora el alta usa el mismo orden: se piden y validan correo, nombre, clave y
// confirmación ANTES de tocar nada; la cuenta se crea con una clave ALEATORIA que
// nadie conoce; se entra con ella, se enrola el TOTP y se verifica el código
// (3 intentos, nivel final `aal2`); recién entonces se pide el permiso de D15 y se
// pone la clave real. Los pasos que se repiten con `--restablecer-2fa` viven en
// `asegurarFactorYPonerClave`: no están duplicados.
//
// Sale con código 0 solo si TODO quedó hecho; con cualquier otro resultado sale
// con 1 y dice por qué. Si falla un paso posterior a la creación de la cuenta, la
// BORRA y, si no logra borrarla, avisa que quedó cerrada (con la clave aleatoria)
// y que `--restablecer-2fa` la recupera. Una señal (SIGINT/SIGTERM/SIGHUP, o
// Ctrl+C que readline se queda) con la cuenta creada y el alta sin terminar no
// limpia nada —no hace falta, está cerrada— pero imprime ese mismo aviso y sale con
// 128 + la señal (`manejarSenales`). La clave aleatoria, la real y el código no
// salen nunca en pantalla, errores ni logs.
//
// El aviso MODULE_TYPELESS_PACKAGE_JSON de Node es inofensivo (package.json no
// declara "type").

import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Largo mínimo de la contraseña de la cuenta de seguridad. */
export const LARGO_MINIMO_PASSWORD = 12;
/** Cuántas veces se le deja teclear el código de la app antes de desistir. */
export const INTENTOS_CODIGO = 3;

const MIGRACION = "20261202010000_acceso_por_equipo.sql";

const USO =
  'Uso: node --env-file=.env.local scripts/crear-usuario-seguridad.ts --email <correo> --nombre "<nombre>" ' +
  "(alta: la cuenta nace cerrada con una clave aleatoria y la contraseña real se pone al verificar el código)  |  " +
  "--restablecer-2fa --email <correo> (pide la clave NUEVA, no la actual)  |  " +
  "--restablecer-clave --email <correo> (solo si la cuenta ya tiene segundo factor verificado). " +
  "La contraseña y el código se piden por consola, nunca por argumento.";

export type Modo = "alta" | "restablecer-2fa" | "restablecer-clave";

export type ResultadoArgumentos =
  | { ok: true; valor: { modo: "alta"; email: string; nombre: string } }
  | { ok: true; valor: { modo: "restablecer-2fa" | "restablecer-clave"; email: string } }
  | { ok: false; error: string };

/**
 * Parsea `--email x --nombre y` (también `--email=x`) y los dos modos de
 * mantenimiento. Pura. Una bandera de contraseña o de código se RECHAZA con una
 * explicación: esos datos solo viajan por la consola, sin eco.
 */
export function parsearArgumentos(argv: readonly string[]): ResultadoArgumentos {
  const conValor = new Set(["email", "nombre"]);
  const modos = new Set(["restablecer-2fa", "restablecer-clave"]);
  const prohibidas = new Set(["password", "clave", "contrasena", "contraseña", "codigo", "código", "code", "totp"]);
  const valores = new Map<string, string>();
  const activados = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      return { ok: false, error: `Argumento inesperado "${token}". ${USO}` };
    }
    const igual = token.indexOf("=");
    const clave = (igual === -1 ? token.slice(2) : token.slice(2, igual)).trim();
    if (prohibidas.has(clave)) {
      return {
        ok: false,
        error: `La bandera "--${clave}" no existe a propósito: la contraseña y el código se piden por consola, sin eco, para que no queden en el historial del shell.`,
      };
    }
    if (modos.has(clave)) {
      if (igual !== -1) return { ok: false, error: `La bandera "--${clave}" no lleva valor. ${USO}` };
      if (activados.has(clave)) return { ok: false, error: `La bandera "--${clave}" está repetida. ${USO}` };
      activados.add(clave);
      continue;
    }
    if (!conValor.has(clave)) {
      return { ok: false, error: `Bandera desconocida "--${clave}". ${USO}` };
    }
    if (valores.has(clave)) {
      return { ok: false, error: `La bandera "--${clave}" está repetida. ${USO}` };
    }
    let valor: string | undefined;
    if (igual !== -1) {
      valor = token.slice(igual + 1);
    } else {
      valor = argv[i + 1];
      if (valor === undefined || valor.startsWith("--")) {
        return { ok: false, error: `Falta el valor de "--${clave}". ${USO}` };
      }
      i++;
    }
    valores.set(clave, valor);
  }

  if (activados.size > 1) {
    return { ok: false, error: `Elige un solo modo: --restablecer-2fa o --restablecer-clave. ${USO}` };
  }

  const email = valores.get("email")?.trim().toLowerCase();
  if (!email) return { ok: false, error: `Falta "--email". ${USO}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: `El correo "${email}" no parece un correo válido.` };
  }

  const [modo] = [...activados];
  if (modo === "restablecer-2fa" || modo === "restablecer-clave") {
    if (valores.has("nombre")) {
      return { ok: false, error: `"--nombre" solo se usa en el alta. ${USO}` };
    }
    return { ok: true, valor: { modo, email } };
  }

  const nombre = valores.get("nombre")?.trim();
  if (!nombre) return { ok: false, error: `Falta "--nombre". ${USO}` };
  return { ok: true, valor: { modo: "alta", email, nombre } };
}

/** Error de uso o de entorno que el script explica y convierte en código de salida 1. */
export class ErrorAlta extends Error {}

/**
 * El resultado de un cambio de clave no se pudo conocer (sin respuesta de Auth, o
 * un 5xx): puede haberse aplicado o no. Se distingue de un rechazo claro (4xx),
 * donde se sabe que NADA cambió.
 */
export class ErrorAmbiguo extends ErrorAlta {}

/** Clave que nadie conoce: 32 bytes aleatorios en base64url (43 caracteres, bajo el tope de 72 bytes de bcrypt). */
export function generarClaveAleatoria(): string {
  return randomBytes(32).toString("base64url");
}

function falla(mensaje: string): never {
  throw new ErrorAlta(mensaje);
}

// ---------------------------------------------------------------------------
// Puertos: lo único que los pasos necesitan del mundo. Los de producción
// (`crearCuentas`, `crearSesion`, `crearConsola`) los arman sobre Supabase y la
// terminal; los tests, con fakes que anotan cada llamada.
// ---------------------------------------------------------------------------

/** Lo que el script hace con la llave `service_role`. Cada método lanza `ErrorAlta` con un mensaje claro. */
export interface Cuentas {
  buscarPorCorreo(email: string): Promise<{ id: string } | null>;
  crear(datos: { email: string; password: string; nombre: string }): Promise<{ id: string }>;
  borrar(id: string): Promise<void>;
  /** Fija `role = 'seguridad'` e `is_active = false` en `agents` y lo confirma leyéndolo de vuelta. */
  fijarRolSeguridad(id: string): Promise<void>;
  rolEnAgents(id: string): Promise<string | null>;
  listarFactores(id: string): Promise<string[]>;
  /** ¿Tiene al menos un factor TOTP en estado `verified`? Uno sin verificar no cuenta. */
  tieneTotpVerificado(id: string): Promise<boolean>;
  borrarFactor(id: string, factorId: string): Promise<void>;
  /** `acceso_autorizar_cuenta(p_agent_id, p_nombre=false, p_clave=true)`: el permiso de 1 minuto de D15. */
  autorizarClave(id: string): Promise<void>;
  /** Lanza `ErrorAmbiguo` si no se sabe si Auth aplicó el cambio; `ErrorAlta` si lo rechazó con claridad. */
  cambiarClave(id: string, password: string): Promise<void>;
}

/** Una sesión de la propia cuenta (cliente anon, sin persistir sesión). */
export interface Sesion {
  entrar(email: string, password: string): Promise<void>;
  enrolarTotp(): Promise<{ factorId: string; secreto: string; uri: string }>;
  /** `false` = código incorrecto o vencido; cualquier otro fallo lanza. */
  verificarTotp(factorId: string, codigo: string): Promise<boolean>;
  nivel(): Promise<string | null>;
  salir(): Promise<void>;
}

export interface Consola {
  pedir(pregunta: string, oculto: boolean): Promise<string>;
  decir(linea: string): void;
}

/**
 * Lo que el manejador de señales necesita saber del alta en curso: el correo de
 * la cuenta que YA existe y cuyo alta no terminó, o `null`. Lo escribe
 * `altaCuenta`; lo lee `manejarSenales` en el instante de la señal.
 */
export interface EstadoAlta {
  cuentaSinTerminar: string | null;
}

export interface Dependencias {
  cuentas: Cuentas;
  /** Cada llamada devuelve un cliente nuevo: una sesión nunca se reutiliza entre pasos. */
  nuevaSesion: () => Sesion;
  consola: Consola;
  /** Clave aleatoria de `--restablecer-2fa`; solo los tests la inyectan. */
  claveAleatoria?: () => string;
  /** Solo el alta lo llena (ver `EstadoAlta`); sin él, el alta funciona igual. */
  estadoAlta?: EstadoAlta;
}

function motivoDe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function salirSeguro(sesion: Sesion): Promise<void> {
  try {
    await sesion.salir();
  } catch {
    // Cerrar la sesión local no es motivo para tapar el error real.
  }
}

/** Pide una contraseña nueva dos veces y la valida ANTES de tocar cualquier cuenta. */
async function pedirPasswordNueva(consola: Consola, pregunta: string): Promise<string> {
  const primera = await consola.pedir(`${pregunta} (mínimo ${LARGO_MINIMO_PASSWORD} caracteres, no se ve al escribir): `, true);
  if (primera.length < LARGO_MINIMO_PASSWORD) {
    falla(`La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`);
  }
  const segunda = await consola.pedir("Repítela para confirmar: ", true);
  if (primera !== segunda) falla("Las dos contraseñas no coinciden. No se hizo ningún cambio.");
  return primera;
}

/** La cuenta existe y es de seguridad; si no, el script no la toca (no cambia claves ni factores ajenos). */
async function resolverCuentaSeguridad(cuentas: Cuentas, email: string): Promise<string> {
  const cuenta = await cuentas.buscarPorCorreo(email);
  if (!cuenta) falla(`No existe ninguna cuenta con el correo ${email}.`);
  const rol = await cuentas.rolEnAgents(cuenta.id);
  if (rol !== "seguridad") {
    falla(
      `La cuenta ${email} no es de seguridad (rol: ${rol ?? "sin fila en agents"}). Este script solo administra cuentas de seguridad y no la tocó.`,
    );
  }
  return cuenta.id;
}

/**
 * Enrola un TOTP en la sesión ya abierta, muestra el secreto y pide el código
 * hasta `INTENTOS_CODIGO` veces; al final exige `aal2`. Lanza si no lo consigue.
 */
async function activarSegundoFactor(consola: Consola, sesion: Sesion): Promise<void> {
  const factor = await sesion.enrolarTotp();
  consola.decir("");
  consola.decir("Segundo factor (aplicación autenticadora). Cárgalo AHORA: el secreto no se vuelve a mostrar.");
  consola.decir(`  Secreto: ${factor.secreto}`);
  consola.decir(`  URI otpauth: ${factor.uri}`);
  consola.decir("");

  let verificado = false;
  for (let intento = 1; intento <= INTENTOS_CODIGO && !verificado; intento++) {
    const codigo = (await consola.pedir(`Código de 6 dígitos de la aplicación (intento ${intento} de ${INTENTOS_CODIGO}): `, true)).trim();
    if (!/^\d{6}$/.test(codigo)) {
      consola.decir("El código tiene 6 dígitos.");
      continue;
    }
    if (await sesion.verificarTotp(factor.factorId, codigo)) {
      verificado = true;
    } else {
      consola.decir("Ese código no coincide.");
    }
  }
  if (!verificado) {
    falla(`El código de la aplicación no coincidió en ${INTENTOS_CODIGO} intentos.`);
  }

  const nivel = await sesion.nivel();
  if (nivel !== "aal2") {
    falla(`Tras verificar el código la sesión quedó en ${nivel ?? "ningún nivel"} y no en aal2.`);
  }
}

/** El aviso que sirve tras un corte o un fallo: la cuenta existe pero nadie conoce su clave. */
function avisoCuentaCerrada(email: string): string {
  return `La cuenta ${email} quedó cerrada (nadie conoce su clave). Vuelve a correr --restablecer-2fa --email ${email}.`;
}

/**
 * Lo que `alta` y `--restablecer-2fa` comparten desde que la cuenta tiene una
 * clave ALEATORIA: entrar con ella, enrolar y verificar el factor y, con el factor
 * ya verificado, pedir el permiso y poner la clave real. `alClaveAplicada` avisa
 * en el instante exacto en que la clave real quedó puesta.
 */
async function asegurarFactorYPonerClave(
  deps: Dependencias,
  datos: { id: string; email: string; aleatoria: string; clave: string; alClaveAplicada?: () => void },
): Promise<void> {
  const sesion = deps.nuevaSesion();
  try {
    await sesion.entrar(datos.email, datos.aleatoria);
    await activarSegundoFactor(deps.consola, sesion);
    // Con el factor ya verificado, la clave que conoce la persona deja de ser un riesgo.
    await deps.cuentas.autorizarClave(datos.id);
    await deps.cuentas.cambiarClave(datos.id, datos.clave);
    datos.alClaveAplicada?.();
  } finally {
    await salirSeguro(sesion);
  }
}

/**
 * Alta: cuenta + rol + segundo factor, todo o nada. La cuenta NACE con una clave
 * aleatoria que nadie conoce (D12, 2/12/2026): la real solo se pone cuando el
 * factor ya está verificado, así que un corte en cualquier punto la deja cerrada.
 */
export async function altaCuenta(deps: Dependencias, datos: { email: string; nombre: string }): Promise<void> {
  const { cuentas, consola, estadoAlta } = deps;
  const { email, nombre } = datos;

  // Todo lo que no toca la base va ANTES de crear: así un descuido al teclear no deja nada.
  const password = await pedirPasswordNueva(consola, `Contraseña de ${email}`);
  const aleatoria = (deps.claveAleatoria ?? generarClaveAleatoria)();

  const { id } = await cuentas.crear({ email, password: aleatoria, nombre });
  // Ventana mínima aceptada: una señal entre el POST a Auth y esta línea no avisa.
  if (estadoAlta) estadoAlta.cuentaSinTerminar = email;

  // A partir de acá la cuenta existe SIN la clave real: si algo falla, se BORRA
  // (y si no se puede, queda cerrada con la aleatoria).
  try {
    await cuentas.fijarRolSeguridad(id);
    await asegurarFactorYPonerClave(deps, {
      id,
      email,
      aleatoria,
      clave: password,
      alClaveAplicada: () => {
        if (estadoAlta) estadoAlta.cuentaSinTerminar = null;
      },
    });
  } catch (err) {
    const ambiguo =
      err instanceof ErrorAmbiguo
        ? " (Si el cambio de la contraseña llegó a aplicarse, igual hace falta el código de la app para entrar.)"
        : "";
    let sufijo = " La cuenta se borró.";
    try {
      await cuentas.borrar(id);
      if (estadoAlta) estadoAlta.cuentaSinTerminar = null;
    } catch (errBorrar) {
      // La cuenta sigue ahí, pero con la clave aleatoria: cerrada. Si falló antes
      // de fijarle el rol, `--restablecer-2fa` no la reconoce y hay que borrarla en Auth.
      sufijo = ` No se pudo borrar la cuenta ${id} (${motivoDe(errBorrar)}). ${avisoCuentaCerrada(email)}`;
    }
    throw new ErrorAlta(`${motivoDe(err)}${ambiguo}${sufijo}`);
  }

  consola.decir(`Cuenta de seguridad creada: ${email} (${nombre}), id ${id}, con segundo factor verificado (aal2).`);
  consola.decir("Conviene crear una SEGUNDA cuenta de seguridad como respaldo de esta.");
}

/**
 * `--restablecer-2fa`: la cuenta pasa por una clave aleatoria que nadie conoce
 * mientras no tenga un factor verificado, y la clave nueva solo se pone DESPUÉS
 * de verificarlo. Ver la cabecera del archivo.
 */
export async function restablecer2fa(deps: Dependencias, datos: { email: string }): Promise<void> {
  const { cuentas, consola } = deps;
  const { email } = datos;
  const id = await resolverCuentaSeguridad(cuentas, email);

  // Todo lo que no toca la cuenta va ANTES de tocarla: un descuido al teclear no deja nada.
  const nueva = await pedirPasswordNueva(consola, `Contraseña NUEVA de ${email}`);
  const aleatoria = (deps.claveAleatoria ?? generarClaveAleatoria)();

  // Paso 3: cerrar la cuenta. Hasta que esto termina bien, NADA ha cambiado.
  try {
    await cuentas.autorizarClave(id);
    await cuentas.cambiarClave(id, aleatoria);
  } catch (err) {
    const base = `${motivoDe(err)} `;
    if (err instanceof ErrorAmbiguo) {
      throw new ErrorAlta(
        `${base}No se pudo confirmar si la cuenta ${email} pasó a una clave que nadie conoce. ` +
          "No se borró ningún factor. Vuelve a correr --restablecer-2fa --email " + email + ".",
      );
    }
    throw new ErrorAlta(`${base}Nada cambió: la cuenta ${email} sigue como estaba y no se borró ningún factor.`);
  }

  // Desde acá la cuenta está CERRADA (nadie conoce su clave): cualquier falla la deja así.
  const cerrada = (motivo: string) => new ErrorAlta(`${motivo} ${avisoCuentaCerrada(email)}`);
  try {
    const factores = await cuentas.listarFactores(id);
    for (const factorId of factores) {
      await cuentas.borrarFactor(id, factorId);
    }
    consola.decir(`Factores anteriores borrados (${factores.length}).`);

    // Sesión nueva: las anteriores se cerraron al cambiar la clave.
    await asegurarFactorYPonerClave(deps, { id, email, aleatoria, clave: nueva });
  } catch (err) {
    const ambiguo =
      err instanceof ErrorAmbiguo
        ? " (Si el cambio de la clave nueva llegó a aplicarse, igual hace falta el código de la app para entrar.)"
        : "";
    throw cerrada(`${motivoDe(err)}${ambiguo}`);
  }

  consola.decir(`Segundo factor restablecido para ${email}. Su sesión abierta se cerró: entra con la contraseña nueva y el código.`);
}

/** `--restablecer-clave`: el permiso de D15 va ANTES de cambiar la clave. */
export async function restablecerClave(deps: Dependencias, datos: { email: string }): Promise<void> {
  const { cuentas, consola } = deps;
  const { email } = datos;
  const id = await resolverCuentaSeguridad(cuentas, email);

  // Una clave conocida sobre una cuenta sin segundo factor verificado deja que
  // cualquiera con esa clave enrole SU autenticador (T9): se niega sin tocar nada.
  if (!(await cuentas.tieneTotpVerificado(id))) {
    falla(
      `La cuenta ${email} no tiene ningún segundo factor verificado: ponerle una clave conocida la dejaría abierta a quien la sepa. ` +
        `Usa --restablecer-2fa --email ${email} (cambia la clave y el factor juntos). No se tocó nada.`,
    );
  }

  // La clave se pide ANTES del permiso: este vale 1 minuto y un solo uso.
  const nueva = await pedirPasswordNueva(consola, `Contraseña NUEVA de ${email}`);

  await cuentas.autorizarClave(id);
  await cuentas.cambiarClave(id, nueva);

  consola.decir(`Contraseña de ${email} cambiada. Sus sesiones abiertas se cerraron.`);
}

// ---------------------------------------------------------------------------
// Señales (SIGINT/SIGTERM/SIGHUP)
// ---------------------------------------------------------------------------

/** Códigos de salida convencionales: 128 + número de la señal. */
const CODIGO_DE_SENAL: Record<string, number> = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

export interface OpcionesSenales {
  /** Solo los tests lo inyectan; por defecto, `process`. */
  proceso?: Pick<NodeJS.Process, "on" | "off">;
  escribir?: (texto: string) => void;
  salir?: (codigo: number) => void;
}

/**
 * Un corte (Ctrl+C, SSH que se cae, `kill`) durante el alta no necesita limpiar
 * nada —la cuenta nace con una clave aleatoria, ya está cerrada— pero el
 * operador tiene que enterarse de que la cuenta quedó ahí y qué comando la
 * recupera. Sale con 128 + señal, nunca 0. Devuelve la función que desinstala
 * los manejadores. SIGHUP se registra a prueba de fallos: en Windows se comporta
 * distinto y una plataforma que no lo admita no debe romper el script.
 */
export function manejarSenales(estado: EstadoAlta, opciones: OpcionesSenales = {}): () => void {
  const proceso = opciones.proceso ?? process;
  const escribir = opciones.escribir ?? ((texto: string) => console.error(texto));
  const salir =
    opciones.salir ??
    ((codigo: number) => {
      process.exitCode = codigo;
      process.exit(codigo);
    });
  let atendida = false;

  const registrados: Array<[string, () => void]> = [];
  for (const [senal, codigo] of Object.entries(CODIGO_DE_SENAL)) {
    const manejador = () => {
      if (atendida) return;
      atendida = true;
      const email = estado.cuentaSinTerminar;
      escribir(
        email
          ? `crear-usuario-seguridad: interrumpido (${senal}) con el alta sin terminar. ${avisoCuentaCerrada(email)}`
          : `crear-usuario-seguridad: interrumpido (${senal}). No quedó ninguna cuenta a medio crear. Si estabas restableciendo un acceso, vuelve a correr el mismo comando.`,
      );
      salir(codigo);
    };
    try {
      proceso.on(senal as NodeJS.Signals, manejador);
      registrados.push([senal, manejador]);
    } catch {
      // Esta plataforma no admite escuchar esa señal: las demás siguen valiendo.
    }
  }

  return () => {
    for (const [senal, manejador] of registrados) {
      try {
        proceso.off(senal as NodeJS.Signals, manejador);
      } catch {
        // Nada que desinstalar.
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Adaptadores de producción
// ---------------------------------------------------------------------------

interface ErrorSupabase {
  code?: string | null;
  message?: string | null;
}

function codigoDe(error: ErrorSupabase | null | undefined): string {
  return String(error?.code ?? "");
}

function textoDe(error: ErrorSupabase | null | undefined): string {
  return error?.message ?? "respuesta vacía";
}

function esFuncionInexistente(error: ErrorSupabase): boolean {
  return (
    ["PGRST202", "42883"].includes(codigoDe(error)) ||
    /could not find the function|function .* does not exist/i.test(textoDe(error))
  );
}

function faltaMigracion(detalle: string): never {
  return falla(`${detalle} ¿Está aplicada la migración ${MIGRACION}?`);
}

export function crearCuentas(supabase: SupabaseClient): Cuentas {
  return {
    async buscarPorCorreo(email) {
      // `listUsers` pagina; el correo no tiene filtro propio en esta versión del SDK.
      const porPagina = 1000;
      for (let pagina = 1; pagina <= 50; pagina++) {
        const { data, error } = await supabase.auth.admin.listUsers({ page: pagina, perPage: porPagina });
        if (error) falla(`No se pudo buscar la cuenta en Auth: ${textoDe(error)}`);
        const hallado = data.users.find((u) => u.email?.toLowerCase() === email);
        if (hallado) return { id: hallado.id };
        if (data.users.length < porPagina) return null;
      }
      return null;
    },

    async crear({ email, password, nombre }) {
      const { data, error } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        // El rol viaja en `app_metadata` (solo lo escribe el servidor), nunca en `user_metadata`.
        app_metadata: { role: "seguridad" },
        user_metadata: { display_name: nombre, full_name: nombre },
      });
      if (error || !data.user) {
        falla(`No se pudo crear la cuenta: ${error ? textoDe(error) : "respuesta vacía de Auth"}`);
      }
      return { id: data.user.id };
    },

    async borrar(id) {
      const { error } = await supabase.auth.admin.deleteUser(id);
      if (error) falla(textoDe(error));
    },

    async fijarRolSeguridad(id) {
      // GoTrue hace el INSERT con el app_metadata de fábrica y recién después el
      // UPDATE con el que se le pasó (medido con el alta de caja, 13/10/2026): el
      // trigger AFTER INSERT puede ver la fila sin el rol. Se fija acá con
      // service_role (que pasa `enforce_agents_role_guard`) y se lee de vuelta.
      const { error: errorRol } = await supabase
        .from("agents")
        .update({ role: "seguridad", is_active: false })
        .eq("id", id);
      if (errorRol) {
        if (codigoDe(errorRol) === "23514") {
          faltaMigracion(`La base no admite el rol seguridad (${textoDe(errorRol)}).`);
        }
        falla(`No se pudo fijar el rol seguridad: ${textoDe(errorRol)}`);
      }
      const { data: fila, error: errorLeer } = await supabase
        .from("agents")
        .select("id, role, is_active")
        .eq("id", id)
        .maybeSingle();
      if (errorLeer) falla(`No se pudo leer la fila de agents: ${textoDe(errorLeer)}`);
      if (!fila) faltaMigracion("La cuenta no tiene fila en agents.");
      if (fila.role !== "seguridad" || fila.is_active !== false) {
        faltaMigracion(`La cuenta quedó con role=${fila.role} is_active=${fila.is_active}; se esperaba role=seguridad is_active=false.`);
      }
    },

    async rolEnAgents(id) {
      const { data, error } = await supabase.from("agents").select("role").eq("id", id).maybeSingle();
      if (error) falla(`No se pudo leer el rol de la cuenta: ${textoDe(error)}`);
      return (data as { role: string } | null)?.role ?? null;
    },

    async listarFactores(id) {
      const { data, error } = await supabase.auth.admin.mfa.listFactors({ userId: id });
      if (error) falla(`No se pudieron listar los factores: ${textoDe(error)}`);
      return data.factors.map((f) => f.id);
    },

    async borrarFactor(id, factorId) {
      const { error } = await supabase.auth.admin.mfa.deleteFactor({ id: factorId, userId: id });
      if (error) falla(`No se pudo borrar el factor ${factorId}: ${textoDe(error)}`);
    },

    async tieneTotpVerificado(id) {
      const { data, error } = await supabase.auth.admin.mfa.listFactors({ userId: id });
      if (error) falla(`No se pudieron listar los factores: ${textoDe(error)}`);
      return data.factors.some((f) => f.factor_type === "totp" && f.status === "verified");
    },

    async autorizarClave(id) {
      const { error } = await supabase.rpc("acceso_autorizar_cuenta", {
        p_agent_id: id,
        p_nombre: false,
        p_clave: true,
      });
      if (error) {
        if (esFuncionInexistente(error)) {
          faltaMigracion("La base no tiene acceso_autorizar_cuenta.");
        }
        falla(`La base no dio el permiso para cambiar la clave: ${textoDe(error)}`);
      }
    },

    async cambiarClave(id, password) {
      const { error } = await supabase.auth.admin.updateUserById(id, { password });
      if (error) {
        // Un rechazo 4xx dice que NADA cambió; sin respuesta o un 5xx, no se sabe.
        const estado = (error as { status?: number }).status;
        const claro = typeof estado === "number" && estado >= 400 && estado < 500;
        const mensaje = `No se pudo cambiar la contraseña: ${textoDe(error)}`;
        if (claro) falla(mensaje);
        throw new ErrorAmbiguo(mensaje);
      }
    },
  };
}

export function crearSesion(anon: SupabaseClient): Sesion {
  return {
    async entrar(email, password) {
      const { error } = await anon.auth.signInWithPassword({ email, password });
      if (error) {
        if (codigoDe(error) === "invalid_credentials") falla("El correo o la contraseña no son correctos.");
        falla(`La cuenta no pudo entrar: ${textoDe(error)}`);
      }
    },

    async enrolarTotp() {
      const { data, error } = await anon.auth.mfa.enroll({ factorType: "totp" });
      if (error || !data) {
        if (
          codigoDe(error) === "mfa_totp_enroll_not_enabled" ||
          /enroll.*(disabled|not enabled)|totp.*(disabled|not enabled)/i.test(textoDe(error))
        ) {
          falla(
            "TOTP está desactivado en Auth: activa la verificación en dos pasos por TOTP " +
              "([auth.mfa.totp] enroll_enabled = true y verify_enabled = true en supabase/config.toml; " +
              "GOTRUE_MFA_TOTP_ENROLL_ENABLED y GOTRUE_MFA_TOTP_VERIFY_ENABLED en el VPS).",
          );
        }
        falla(`No se pudo crear el segundo factor: ${textoDe(error)}`);
      }
      return { factorId: data.id, secreto: data.totp.secret, uri: data.totp.uri };
    },

    async verificarTotp(factorId, codigo) {
      const { error } = await anon.auth.mfa.challengeAndVerify({ factorId, code: codigo });
      if (!error) return true;
      if (
        ["mfa_verification_failed", "mfa_challenge_expired"].includes(codigoDe(error)) ||
        /invalid totp code/i.test(textoDe(error))
      ) {
        return false;
      }
      return falla(`No se pudo verificar el código: ${textoDe(error)}`);
    },

    async nivel() {
      const { data, error } = await anon.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error) falla(`No se pudo leer el nivel de la sesión: ${textoDe(error)}`);
      return data.currentLevel;
    },

    async salir() {
      await anon.auth.signOut();
    },
  };
}

/** Terminal real: un solo `readline` para toda la corrida; con `oculto`, lo tecleado no se repinta. */
function crearConsola(): { consola: Consola; cerrar: () => void } {
  let mudo = false;
  let cerrada = false;
  let alCerrar: (() => void) | null = null;
  const salida = new Writable({
    write(chunk, codificacion, siguiente) {
      if (!mudo) process.stdout.write(chunk, codificacion);
      siguiente();
    },
  });
  const rl = createInterface({ input: process.stdin, output: salida, terminal: Boolean(process.stdin.isTTY) });

  // Con `terminal: true`, readline se queda con Ctrl+C y NO lo manda al proceso:
  // se lo reenviamos para que lo atienda `manejarSenales`.
  rl.on("SIGINT", () => {
    process.emit("SIGINT");
  });
  // Un Ctrl+D o un stdin cerrado dejaría la pregunta colgada y Node saldría con
  // código 0 a media alta: se convierte en un fallo para que el alta lo trate como tal.
  rl.on("close", () => {
    cerrada = true;
    alCerrar?.();
  });

  return {
    consola: {
      pedir(pregunta, oculto) {
        return new Promise((resolver, rechazar) => {
          if (cerrada) {
            rechazar(new ErrorAlta("Se cerró la entrada del terminal antes de terminar."));
            return;
          }
          process.stdout.write(pregunta);
          mudo = oculto;
          alCerrar = () => {
            mudo = false;
            rechazar(new ErrorAlta("Se cerró la entrada del terminal antes de terminar."));
          };
          rl.question("", (respuesta) => {
            alCerrar = null;
            mudo = false;
            if (oculto) process.stdout.write("\n");
            resolver(respuesta);
          });
        });
      },
      decir(linea) {
        console.log(linea);
      },
    },
    cerrar: () => {
      alCerrar = null;
      rl.close();
    },
  };
}

async function principal(): Promise<void> {
  const args = parsearArgumentos(process.argv.slice(2));
  if (!args.ok) falla(args.error);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llaveServicio = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const llaveAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url) falla("falta NEXT_PUBLIC_SUPABASE_URL en el entorno.");
  if (!llaveServicio) falla("falta SUPABASE_SERVICE_ROLE_KEY en el entorno.");
  if (!llaveAnon) falla("falta NEXT_PUBLIC_SUPABASE_ANON_KEY en el entorno.");

  const sinSesion = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, llaveServicio, sinSesion);
  const { consola, cerrar } = crearConsola();

  const estadoAlta: EstadoAlta = { cuentaSinTerminar: null };
  const deps: Dependencias = {
    cuentas: crearCuentas(admin),
    nuevaSesion: () => crearSesion(createClient(url, llaveAnon, sinSesion)),
    consola,
    estadoAlta,
  };
  const quitarSenales = manejarSenales(estadoAlta);

  try {
    if (args.valor.modo === "alta") await altaCuenta(deps, args.valor);
    else if (args.valor.modo === "restablecer-2fa") await restablecer2fa(deps, args.valor);
    else await restablecerClave(deps, args.valor);
  } finally {
    quitarSenales();
    cerrar();
  }
}

// Solo corre al invocarlo como script, no al importarlo desde el test. Se usa
// `process.exitCode` y no `process.exit()`: cortar de golpe con una conexión
// abierta tira un assert de libuv en Windows (y deja el código en 127).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((err: unknown) => {
    const mensaje = err instanceof Error ? err.message : String(err);
    console.error(`crear-usuario-seguridad: ${err instanceof ErrorAlta ? "" : "error inesperado: "}${mensaje}`);
    process.exitCode = 1;
  });
}
