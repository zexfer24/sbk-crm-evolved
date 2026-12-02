import { describe, expect, it } from "vitest";
import {
  INTENTOS_CODIGO,
  LARGO_MINIMO_PASSWORD,
  ErrorAlta,
  altaCuenta,
  crearCuentas,
  crearSesion,
  parsearArgumentos,
  restablecerClave,
  restablecer2fa,
  type Cuentas,
  type Sesion,
} from "./crear-usuario-seguridad";

// ---------------------------------------------------------------------------
// T5, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): el
// script que crea la cuenta `seguridad` con el segundo factor ya puesto. Los
// pasos viven en funciones con dependencias inyectadas: aquí se prueban con
// fakes que anotan TODAS las llamadas, en orden, sin red ni base.
// ---------------------------------------------------------------------------

const EMAIL = "duena@sbk.com";
const ID = "11111111-1111-4111-8111-111111111111";
const CLAVE = "una-clave-larguisima-1";
const CLAVE_NUEVA = "otra-clave-larguisima-2";
const CODIGO = "654321";
const SECRETO = "JBSWY3DPEHPK3PXP";
const URI = `otpauth://totp/SBK:${EMAIL}?secret=${SECRETO}&issuer=SBK`;

interface Opciones {
  rol?: string | null;
  /** Códigos que `verificarTotp` acepta (el resto = incorrecto). */
  codigosBuenos?: string[];
  nivel?: string | null;
  fallaEntrar?: boolean;
  fallaEntrarSiClave?: string;
  fallaBorrarCuenta?: boolean;
  fallaAutorizar?: boolean;
  fallaEnrolar?: boolean;
  fallaBorrarFactor?: boolean;
  fallaCambiarClave?: boolean;
  existe?: boolean;
  factores?: string[];
}

function crearMundo(opts: Opciones = {}) {
  const llamadas: string[] = [];
  const salida: string[] = [];
  const respuestas: string[] = [];
  const preguntas: Array<{ pregunta: string; oculto: boolean }> = [];
  const codigosBuenos = opts.codigosBuenos ?? [CODIGO];
  let sesiones = 0;

  const cuentas: Cuentas = {
    async buscarPorCorreo(email) {
      llamadas.push(`buscarPorCorreo:${email}`);
      return opts.existe === false ? null : { id: ID };
    },
    async crear({ email, nombre }) {
      llamadas.push(`crear:${email}:${nombre}`);
      return { id: ID };
    },
    async borrar(id) {
      llamadas.push(`borrar:${id}`);
      if (opts.fallaBorrarCuenta) throw new ErrorAlta("Auth se negó a borrar");
    },
    async fijarRolSeguridad(id) {
      llamadas.push(`fijarRolSeguridad:${id}`);
    },
    async rolEnAgents(id) {
      llamadas.push(`rolEnAgents:${id}`);
      return opts.rol === undefined ? "seguridad" : opts.rol;
    },
    async listarFactores(id) {
      llamadas.push(`listarFactores:${id}`);
      return opts.factores ?? ["f-viejo-1", "f-viejo-2"];
    },
    async borrarFactor(id, factorId) {
      llamadas.push(`borrarFactor:${id}:${factorId}`);
      if (opts.fallaBorrarFactor) throw new ErrorAlta("no se pudo borrar el factor");
    },
    async autorizarClave(id) {
      llamadas.push(`autorizarClave:${id}`);
      if (opts.fallaAutorizar) throw new ErrorAlta("42501: sin permiso");
    },
    async cambiarClave(id, password) {
      llamadas.push(`cambiarClave:${id}:${password === CLAVE_NUEVA ? "<nueva>" : "<otra>"}`);
      if (opts.fallaCambiarClave) throw new ErrorAlta("Auth rechazó la clave");
    },
  };

  const nuevaSesion = (): Sesion => {
    const n = ++sesiones;
    return {
      async entrar(email, password) {
        llamadas.push(`entrar#${n}:${email}`);
        if (opts.fallaEntrar || (opts.fallaEntrarSiClave !== undefined && password === opts.fallaEntrarSiClave)) {
          throw new ErrorAlta("Auth no aceptó el correo y la contraseña");
        }
      },
      async enrolarTotp() {
        llamadas.push(`enrolarTotp#${n}`);
        if (opts.fallaEnrolar) throw new ErrorAlta("TOTP está desactivado en Auth");
        return { factorId: `f-nuevo-${n}`, secreto: SECRETO, uri: URI };
      },
      async verificarTotp(factorId, codigo) {
        llamadas.push(`verificarTotp#${n}:${factorId}`);
        return codigosBuenos.includes(codigo);
      },
      async nivel() {
        llamadas.push(`nivel#${n}`);
        return opts.nivel === undefined ? "aal2" : opts.nivel;
      },
      async salir() {
        llamadas.push(`salir#${n}`);
      },
    };
  };

  const consola = {
    async pedir(pregunta: string, oculto: boolean) {
      preguntas.push({ pregunta, oculto });
      const r = respuestas.shift();
      if (r === undefined) throw new Error(`el test no preparó respuesta para: ${pregunta}`);
      return r;
    },
    decir(linea: string) {
      salida.push(linea);
    },
  };

  return {
    deps: { cuentas, nuevaSesion, consola },
    llamadas,
    salida,
    preguntas,
    responder: (...r: string[]) => respuestas.push(...r),
  };
}

/** Corre algo que debe lanzar y devuelve el mensaje del error. */
async function mensajeDeError(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error("se esperaba que lanzara");
}

describe("parsearArgumentos", () => {
  it("el alta pide correo y nombre", () => {
    expect(parsearArgumentos(["--email", "Duena@SBK.com", "--nombre", "  Dueña  "])).toEqual({
      ok: true,
      valor: { modo: "alta", email: "duena@sbk.com", nombre: "Dueña" },
    });
    expect(parsearArgumentos(["--email", EMAIL]).ok).toBe(false);
    expect(parsearArgumentos(["--nombre", "X"]).ok).toBe(false);
  });

  it("--restablecer-2fa y --restablecer-clave solo piden el correo", () => {
    expect(parsearArgumentos(["--restablecer-2fa", "--email", EMAIL])).toEqual({
      ok: true,
      valor: { modo: "restablecer-2fa", email: EMAIL },
    });
    expect(parsearArgumentos(["--email=" + EMAIL, "--restablecer-clave"])).toEqual({
      ok: true,
      valor: { modo: "restablecer-clave", email: EMAIL },
    });
  });

  it("rechaza los dos modos a la vez, banderas desconocidas y repetidas", () => {
    expect(parsearArgumentos(["--email", EMAIL, "--restablecer-2fa", "--restablecer-clave"]).ok).toBe(false);
    expect(parsearArgumentos(["--email", EMAIL, "--nombre", "X", "--otra", "y"]).ok).toBe(false);
    expect(parsearArgumentos(["--email", EMAIL, "--email", EMAIL, "--nombre", "X"]).ok).toBe(false);
  });

  it("la contraseña NUNCA viaja por argumento: --password se rechaza y se explica", () => {
    for (const argv of [
      ["--email", EMAIL, "--nombre", "X", "--password", CLAVE],
      ["--email", EMAIL, "--nombre", "X", `--password=${CLAVE}`],
      ["--email", EMAIL, "--nombre", "X", "--codigo", "123456"],
    ]) {
      const r = parsearArgumentos(argv);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toMatch(/consola/i);
        expect(r.error).not.toContain(CLAVE);
      }
    }
  });

  it("el largo mínimo de la contraseña es 12", () => {
    expect(LARGO_MINIMO_PASSWORD).toBe(12);
    expect(INTENTOS_CODIGO).toBe(3);
  });
});

describe("altaCuenta — la cuenta nunca existe solo con contraseña (D12)", () => {
  it("camino feliz: crea, fija el rol, enrola, muestra secreto y URI, verifica el código y comprueba aal2", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE, CODIGO);

    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });

    expect(m.llamadas).toEqual([
      `crear:${EMAIL}:Dueña`,
      `fijarRolSeguridad:${ID}`,
      `entrar#1:${EMAIL}`,
      "enrolarTotp#1",
      "verificarTotp#1:f-nuevo-1",
      "nivel#1",
      "salir#1",
    ]);
    const todo = m.salida.join("\n");
    expect(todo).toContain(SECRETO);
    expect(todo).toContain(URI);
    // La contraseña y los códigos se piden SIN eco.
    expect(m.preguntas.every((p) => p.oculto)).toBe(true);
  });

  it("ninguna salida contiene la contraseña ni el código tecleado", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE, CODIGO);
    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });
    const todo = m.salida.join("\n");
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain(CODIGO);
  });

  it("una contraseña de menos de 12 caracteres no crea nada", async () => {
    const m = crearMundo();
    m.responder("corta-11-ch", "corta-11-ch");

    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));

    expect(msg).toContain("12");
    expect(m.llamadas).toEqual([]);
  });

  it("si la confirmación de la contraseña no coincide, no crea nada", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE + "x");
    await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas).toEqual([]);
  });

  it("tres códigos incorrectos borran la cuenta y lo dicen", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE, "000001", "000002", "000003");

    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));

    expect(m.llamadas.filter((l) => l.startsWith("verificarTotp"))).toHaveLength(3);
    expect(m.llamadas).toContain(`borrar:${ID}`);
    expect(msg).toMatch(/se borró/i);
  });

  it("un código bueno al segundo intento sirve (sin borrar nada)", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE, "000001", CODIGO);

    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });

    expect(m.llamadas.filter((l) => l.startsWith("verificarTotp"))).toHaveLength(2);
    expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
  });

  it("si Auth rechaza el enrolamiento (TOTP apagado), borra la cuenta", async () => {
    const m = crearMundo({ fallaEnrolar: true });
    m.responder(CLAVE, CLAVE);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas).toContain(`borrar:${ID}`);
    expect(msg).toContain("TOTP");
    expect(msg).toMatch(/se borró/i);
  });

  it("si el nivel final no es aal2, borra la cuenta", async () => {
    const m = crearMundo({ nivel: "aal1" });
    m.responder(CLAVE, CLAVE, CODIGO);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas).toContain(`borrar:${ID}`);
    expect(msg).toContain("aal2");
  });

  it("si no logra borrar la cuenta, lo grita con el id", async () => {
    const m = crearMundo({ fallaEntrar: true, fallaBorrarCuenta: true });
    m.responder(CLAVE, CLAVE);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(msg).toContain(ID);
    expect(msg).toMatch(/NO se pudo borrar/);
    expect(msg).not.toMatch(/La cuenta se borró/);
  });

  it("si falla ANTES de crear la cuenta no hay nada que borrar", async () => {
    const m = crearMundo();
    m.responder(CLAVE, "distinta");
    await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
  });

  it("los errores lanzados tampoco contienen la contraseña", async () => {
    const m = crearMundo({ fallaEntrar: true });
    m.responder(CLAVE, CLAVE);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(msg).not.toContain(CLAVE);
  });
});

describe("restablecer2fa", () => {
  it("camino feliz: comprueba el rol, VERIFICA la contraseña, borra los factores y repite el alta del factor", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CODIGO);

    await restablecer2fa(m.deps, { email: EMAIL });

    expect(m.llamadas).toEqual([
      `buscarPorCorreo:${EMAIL}`,
      `rolEnAgents:${ID}`,
      `entrar#1:${EMAIL}`,
      "salir#1",
      `listarFactores:${ID}`,
      `borrarFactor:${ID}:f-viejo-1`,
      `borrarFactor:${ID}:f-viejo-2`,
      `entrar#2:${EMAIL}`,
      "enrolarTotp#2",
      "verificarTotp#2:f-nuevo-2",
      "nivel#2",
      "salir#2",
    ]);
    const todo = m.salida.join("\n");
    expect(todo).toContain(SECRETO);
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain(CODIGO);
  });

  it("una contraseña actual equivocada NO borra ningún factor", async () => {
    const m = crearMundo({ fallaEntrar: true });
    m.responder("clave-equivocada-1");

    await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

    expect(m.llamadas.some((l) => l.startsWith("borrarFactor") || l.startsWith("listarFactores"))).toBe(false);
  });

  it("una cuenta que no es seguridad no se toca ni se pide la contraseña", async () => {
    const m = crearMundo({ rol: "admin" });

    const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

    expect(msg).toContain("seguridad");
    expect(m.preguntas).toHaveLength(0);
    expect(m.llamadas.some((l) => l.startsWith("entrar") || l.startsWith("borrarFactor"))).toBe(false);
  });

  it("un correo que no existe no toca nada", async () => {
    const m = crearMundo({ existe: false });
    await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));
    expect(m.llamadas).toEqual([`buscarPorCorreo:${EMAIL}`]);
  });

  it("si falla después de borrar, avisa que la cuenta quedó SIN segundo factor y cómo repetir", async () => {
    const m = crearMundo({ fallaEnrolar: true });
    m.responder(CLAVE);

    const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

    expect(m.llamadas).toContain(`borrarFactor:${ID}:f-viejo-1`);
    expect(msg).toMatch(/SIN segundo factor/);
    expect(msg).toContain("--restablecer-2fa");
    // La cuenta NO se borra: ya existía y es de los dueños.
    expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
  });

  it("tres códigos incorrectos tras borrar también avisan que quedó sin segundo factor", async () => {
    const m = crearMundo();
    m.responder(CLAVE, "000001", "000002", "000003");
    const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));
    expect(msg).toMatch(/SIN segundo factor/);
    expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
  });
});

describe("restablecerClave (D15/D16)", () => {
  it("pide el permiso ANTES de cambiar la clave, y la clave nueva viaja solo a Auth", async () => {
    const m = crearMundo();
    m.responder(CLAVE_NUEVA, CLAVE_NUEVA);

    await restablecerClave(m.deps, { email: EMAIL });

    expect(m.llamadas).toEqual([
      `buscarPorCorreo:${EMAIL}`,
      `rolEnAgents:${ID}`,
      `autorizarClave:${ID}`,
      `cambiarClave:${ID}:<nueva>`,
    ]);
    expect(m.salida.join("\n")).not.toContain(CLAVE_NUEVA);
    expect(m.preguntas.every((p) => p.oculto)).toBe(true);
  });

  it("no cambia la clave de una cuenta que no es seguridad (ni pide el permiso)", async () => {
    const m = crearMundo({ rol: "agent" });

    await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));

    expect(m.llamadas.some((l) => l.startsWith("autorizarClave") || l.startsWith("cambiarClave"))).toBe(false);
    expect(m.preguntas).toHaveLength(0);
  });

  it("si el permiso se niega, no cambia la clave", async () => {
    const m = crearMundo({ fallaAutorizar: true });
    m.responder(CLAVE_NUEVA, CLAVE_NUEVA);

    await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));

    expect(m.llamadas.some((l) => l.startsWith("cambiarClave"))).toBe(false);
  });

  it("una clave nueva de menos de 12 caracteres no pide ni el permiso", async () => {
    const m = crearMundo();
    m.responder("corta", "corta");
    await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));
    expect(m.llamadas.some((l) => l.startsWith("autorizarClave") || l.startsWith("cambiarClave"))).toBe(false);
  });

  it("si la confirmación no coincide, no pide el permiso", async () => {
    const m = crearMundo();
    m.responder(CLAVE_NUEVA, CLAVE_NUEVA + "x");
    await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));
    expect(m.llamadas.some((l) => l.startsWith("autorizarClave"))).toBe(false);
  });

  it("un error al cambiar no filtra la contraseña", async () => {
    const m = crearMundo({ fallaCambiarClave: true });
    m.responder(CLAVE_NUEVA, CLAVE_NUEVA);
    const msg = await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));
    expect(msg).not.toContain(CLAVE_NUEVA);
  });
});

// ---------------------------------------------------------------------------
// Los adaptadores traducen los errores de Supabase a mensajes que dicen qué
// hacer. Se prueban con objetos que imitan SOLO lo que el script llama.
// ---------------------------------------------------------------------------

describe("adaptadores de Supabase", () => {
  it("autorizarClave: una RPC inexistente dice que falta aplicar la migración", async () => {
    const supabase = {
      rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }),
    };
    const cuentas = crearCuentas(supabase as never);

    const msg = await mensajeDeError(() => cuentas.autorizarClave(ID));

    expect(msg).toContain("20261202010000");
  });

  it("autorizarClave: llama a la RPC con nombre=false y clave=true", async () => {
    const llamadas: unknown[] = [];
    const supabase = {
      rpc: async (nombre: string, args: unknown) => {
        llamadas.push([nombre, args]);
        return { data: {}, error: null };
      },
    };
    await crearCuentas(supabase as never).autorizarClave(ID);
    expect(llamadas).toEqual([["acceso_autorizar_cuenta", { p_agent_id: ID, p_nombre: false, p_clave: true }]]);
  });

  it("enrolarTotp: TOTP apagado en Auth se explica", async () => {
    const anon = {
      auth: {
        mfa: {
          enroll: async () => ({ data: null, error: { code: "mfa_totp_enroll_not_enabled", message: "x" } }),
        },
      },
    };
    const msg = await mensajeDeError(() => crearSesion(anon as never).enrolarTotp());
    expect(msg).toMatch(/TOTP/);
    expect(msg).toMatch(/Auth/);
  });

  it("verificarTotp: un código incorrecto devuelve false; otro error lanza", async () => {
    const mal = {
      auth: {
        mfa: { challengeAndVerify: async () => ({ data: null, error: { code: "mfa_verification_failed", message: "x" } }) },
      },
    };
    expect(await crearSesion(mal as never).verificarTotp("f", "000000")).toBe(false);

    const roto = {
      auth: { mfa: { challengeAndVerify: async () => ({ data: null, error: { code: "unexpected_failure", message: "se cayó" } }) } },
    };
    await mensajeDeError(() => crearSesion(roto as never).verificarTotp("f", "000000"));
  });

  it("fijarRolSeguridad: escribe rol e is_active=false y exige leerlos de vuelta", async () => {
    const escrituras: unknown[] = [];
    const supabase = {
      from: () => ({
        update: (v: unknown) => {
          escrituras.push(v);
          return { eq: async () => ({ error: null }) };
        },
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { id: ID, role: "agent", is_active: true }, error: null }) }),
        }),
      }),
    };
    const msg = await mensajeDeError(() => crearCuentas(supabase as never).fijarRolSeguridad(ID));
    expect(escrituras).toEqual([{ role: "seguridad", is_active: false }]);
    expect(msg).toContain("role=agent");
  });
});
