import { describe, expect, it } from "vitest";
import {
  INTENTOS_CODIGO,
  LARGO_MINIMO_PASSWORD,
  ErrorAlta,
  ErrorAmbiguo,
  altaCuenta,
  generarClaveAleatoria,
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
// La clave aleatoria que el script le pone a la cuenta mientras la reconstruye.
const ALEATORIA = "Zk3-aleatoria-que-nadie-conoce_xQ9";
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
  /** Número (1-based) de la llamada a `autorizarClave` que falla. */
  fallaAutorizarEn?: number;
  /** Número (1-based) de la llamada a `cambiarClave` que falla con un rechazo claro de Auth. */
  fallaCambiarClaveEn?: number;
  /** Número (1-based) de la llamada a `cambiarClave` que falla SIN saber si Auth la aplicó. */
  ambiguoCambiarClaveEn?: number;
  /** ¿La cuenta tiene un TOTP verificado? (por defecto sí) */
  verificado?: boolean;
  existe?: boolean;
  factores?: string[];
}

function crearMundo(opts: Opciones = {}) {
  const llamadas: string[] = [];
  const salida: string[] = [];
  const respuestas: string[] = [];
  const preguntas: Array<{ pregunta: string; oculto: boolean }> = [];
  const codigosBuenos = opts.codigosBuenos ?? [CODIGO];
  const clavesDeEntrada: string[] = [];
  let sesiones = 0;
  let autorizaciones = 0;
  let cambios = 0;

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
    async tieneTotpVerificado(id) {
      llamadas.push(`tieneTotpVerificado:${id}`);
      return opts.verificado ?? true;
    },
    async autorizarClave(id) {
      llamadas.push(`autorizarClave:${id}`);
      autorizaciones++;
      if (opts.fallaAutorizar || opts.fallaAutorizarEn === autorizaciones) throw new ErrorAlta("42501: sin permiso");
    },
    async cambiarClave(id, password) {
      const etiqueta = password === CLAVE_NUEVA ? "<nueva>" : password === ALEATORIA ? "<aleatoria>" : "<otra>";
      llamadas.push(`cambiarClave:${id}:${etiqueta}`);
      cambios++;
      if (opts.fallaCambiarClave || opts.fallaCambiarClaveEn === cambios) throw new ErrorAlta("Auth rechazó la clave");
      if (opts.ambiguoCambiarClaveEn === cambios) throw new ErrorAmbiguo("Auth no respondió");
    },
  };

  const nuevaSesion = (): Sesion => {
    const n = ++sesiones;
    return {
      async entrar(email, password) {
        llamadas.push(`entrar#${n}:${email}`);
        clavesDeEntrada.push(password === ALEATORIA ? "<aleatoria>" : password === CLAVE_NUEVA ? "<nueva>" : "<otra>");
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
    deps: { cuentas, nuevaSesion, consola, claveAleatoria: () => ALEATORIA },
    llamadas,
    clavesDeEntrada,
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

/** Igual que `mensajeDeError`, pero devuelve el error mismo para mirar su clase. */
async function mensajeDeErrorTipo(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (err) {
    return err;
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

describe("restablecer2fa — nunca deja una cuenta abierta a quien solo tenga la contraseña (T9)", () => {
  // Respuestas de consola: clave nueva, su confirmación y el código de la app.
  const feliz = [CLAVE_NUEVA, CLAVE_NUEVA, CODIGO];

  it("camino feliz: clave aleatoria, borra factores, enrola con la aleatoria y SOLO con el factor verificado pone la clave nueva", async () => {
    const m = crearMundo();
    m.responder(...feliz);

    await restablecer2fa(m.deps, { email: EMAIL });

    expect(m.llamadas).toEqual([
      `buscarPorCorreo:${EMAIL}`,
      `rolEnAgents:${ID}`,
      `autorizarClave:${ID}`,
      `cambiarClave:${ID}:<aleatoria>`,
      `listarFactores:${ID}`,
      `borrarFactor:${ID}:f-viejo-1`,
      `borrarFactor:${ID}:f-viejo-2`,
      `entrar#1:${EMAIL}`,
      "enrolarTotp#1",
      "verificarTotp#1:f-nuevo-1",
      "nivel#1",
      `autorizarClave:${ID}`,
      `cambiarClave:${ID}:<nueva>`,
      "salir#1",
    ]);
    // La sesión del script entra con la aleatoria, nunca con la clave nueva.
    expect(m.clavesDeEntrada).toEqual(["<aleatoria>"]);
  });

  it("ya NO pide la clave actual: solo la nueva y su confirmación, y el código, siempre sin eco", async () => {
    const m = crearMundo();
    m.responder(...feliz);

    await restablecer2fa(m.deps, { email: EMAIL });

    expect(m.preguntas).toHaveLength(3);
    expect(m.preguntas.some((p) => /actual/i.test(p.pregunta))).toBe(false);
    expect(m.preguntas.every((p) => p.oculto)).toBe(true);
  });

  it("la clave aleatoria se pone ANTES de borrar el primer factor, y la nueva DESPUÉS de verificarlo", async () => {
    const m = crearMundo();
    m.responder(...feliz);
    await restablecer2fa(m.deps, { email: EMAIL });

    const i = (marca: string) => m.llamadas.indexOf(marca);
    expect(i(`cambiarClave:${ID}:<aleatoria>`)).toBeGreaterThan(-1);
    expect(i(`cambiarClave:${ID}:<aleatoria>`)).toBeLessThan(i(`borrarFactor:${ID}:f-viejo-1`));
    expect(i(`cambiarClave:${ID}:<nueva>`)).toBeGreaterThan(i("verificarTotp#1:f-nuevo-1"));
    expect(i(`cambiarClave:${ID}:<nueva>`)).toBeGreaterThan(i("nivel#1"));
  });

  it("ni la clave aleatoria, ni la nueva, ni el código aparecen en la salida", async () => {
    const m = crearMundo();
    m.responder(...feliz);
    await restablecer2fa(m.deps, { email: EMAIL });
    const todo = m.salida.join("\n");
    expect(todo).toContain(SECRETO);
    expect(todo).not.toContain(ALEATORIA);
    expect(todo).not.toContain(CLAVE_NUEVA);
    expect(todo).not.toContain(CODIGO);
  });

  it("una cuenta que no es seguridad no se toca ni se pide nada", async () => {
    const m = crearMundo({ rol: "admin" });

    const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

    expect(msg).toContain("seguridad");
    expect(m.preguntas).toHaveLength(0);
    expect(m.llamadas).toEqual([`buscarPorCorreo:${EMAIL}`, `rolEnAgents:${ID}`]);
  });

  it("un correo que no existe no toca nada", async () => {
    const m = crearMundo({ existe: false });
    await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));
    expect(m.llamadas).toEqual([`buscarPorCorreo:${EMAIL}`]);
  });

  it("una clave nueva corta o mal confirmada se rechaza ANTES de tocar la cuenta", async () => {
    const corta = crearMundo();
    corta.responder("corta", "corta");
    const msgCorta = await mensajeDeError(() => restablecer2fa(corta.deps, { email: EMAIL }));
    expect(msgCorta).toContain("12");
    expect(corta.llamadas).toEqual([`buscarPorCorreo:${EMAIL}`, `rolEnAgents:${ID}`]);

    const distinta = crearMundo();
    distinta.responder(CLAVE_NUEVA, CLAVE_NUEVA + "x");
    await mensajeDeError(() => restablecer2fa(distinta.deps, { email: EMAIL }));
    expect(distinta.llamadas).toEqual([`buscarPorCorreo:${EMAIL}`, `rolEnAgents:${ID}`]);
  });

  describe("si algo falla, la cuenta queda como se promete", () => {
    it("si el permiso se niega (paso 3), NADA cambió y lo dice: no hay clave nueva ni se borra ningún factor", async () => {
      const m = crearMundo({ fallaAutorizarEn: 1 });
      m.responder(CLAVE_NUEVA, CLAVE_NUEVA);

      const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

      expect(msg).toMatch(/nada cambió/i);
      expect(msg).not.toMatch(/quedó cerrada/i);
      expect(m.llamadas.some((l) => l.startsWith("cambiarClave") || l.startsWith("borrarFactor") || l.startsWith("listarFactores"))).toBe(false);
    });

    it("si Auth rechaza la clave aleatoria (paso 3), NADA cambió y los factores siguen", async () => {
      const m = crearMundo({ fallaCambiarClaveEn: 1 });
      m.responder(CLAVE_NUEVA, CLAVE_NUEVA);

      const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

      expect(msg).toMatch(/nada cambió/i);
      expect(m.llamadas.some((l) => l.startsWith("borrarFactor") || l.startsWith("listarFactores"))).toBe(false);
    });

    it("si no se sabe si Auth aplicó la clave aleatoria, lo dice, no borra factores y manda repetir", async () => {
      const m = crearMundo({ ambiguoCambiarClaveEn: 1 });
      m.responder(CLAVE_NUEVA, CLAVE_NUEVA);

      const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

      expect(msg).toMatch(/no se pudo confirmar/i);
      expect(msg).toContain("--restablecer-2fa");
      expect(msg).not.toMatch(/nada cambió/i);
      expect(m.llamadas.some((l) => l.startsWith("borrarFactor") || l.startsWith("listarFactores"))).toBe(false);
    });

    const casosCerrada: Array<[string, Opciones, string[]]> = [
      ["no se pueden listar/borrar los factores (paso 4)", { fallaBorrarFactor: true }, feliz],
      ["Auth rechaza el enrolamiento (paso 5)", { fallaEnrolar: true }, [CLAVE_NUEVA, CLAVE_NUEVA]],
      ["la sesión con la aleatoria no entra (paso 5)", { fallaEntrar: true }, [CLAVE_NUEVA, CLAVE_NUEVA]],
      ["tres códigos incorrectos (paso 5)", {}, [CLAVE_NUEVA, CLAVE_NUEVA, "000001", "000002", "000003"]],
      ["el nivel final no es aal2 (paso 5)", { nivel: "aal1" }, feliz],
      ["se niega el segundo permiso (paso 6)", { fallaAutorizarEn: 2 }, feliz],
      ["Auth rechaza la clave nueva (paso 6)", { fallaCambiarClaveEn: 2 }, feliz],
    ];

    it.each(casosCerrada)("%s: la cuenta queda CERRADA, sin clave conocida, sin borrarse y se dice cómo repetir", async (_nombre, opts, respuestas) => {
      const m = crearMundo(opts);
      m.responder(...respuestas);

      const msg = await mensajeDeError(() => restablecer2fa(m.deps, { email: EMAIL }));

      expect(msg).toMatch(/quedó cerrada/i);
      expect(msg).toMatch(/nadie conoce su clave/i);
      expect(msg).toContain(`--restablecer-2fa --email ${EMAIL}`);
      expect(msg).not.toMatch(/SIN segundo factor/);
      expect(msg).not.toMatch(/la base igual la rechaza/);
      // Jamás se borra la cuenta, y la clave de la persona no llegó a ponerse
      // salvo en el paso 6 (que es el que está fallando o ya terminó).
      expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
      if (!_nombre.includes("paso 6")) {
        expect(m.llamadas).not.toContain(`cambiarClave:${ID}:<nueva>`);
      }
      // Los errores tampoco filtran ninguna clave.
      expect(msg).not.toContain(ALEATORIA);
      expect(msg).not.toContain(CLAVE_NUEVA);
    });

    it("un reintento después de un corte a la mitad empieza igual y puede terminar bien (re-ejecutable)", async () => {
      const corte = crearMundo({ fallaEnrolar: true, factores: ["f-viejo-1"] });
      corte.responder(CLAVE_NUEVA, CLAVE_NUEVA);
      await mensajeDeError(() => restablecer2fa(corte.deps, { email: EMAIL }));

      // Segunda corrida: la cuenta tiene un factor sin verificar a medias.
      const reintento = crearMundo({ factores: ["f-nuevo-1"] });
      reintento.responder(...feliz);
      await restablecer2fa(reintento.deps, { email: EMAIL });

      expect(reintento.llamadas).toContain(`borrarFactor:${ID}:f-nuevo-1`);
      expect(reintento.llamadas).toContain(`cambiarClave:${ID}:<nueva>`);
    });
  });
});

describe("generarClaveAleatoria", () => {
  it("es fuerte, cabe en el máximo de 72 bytes de bcrypt y no se repite", () => {
    const a = generarClaveAleatoria();
    const b = generarClaveAleatoria();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(Buffer.byteLength(a)).toBeLessThanOrEqual(72);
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
      `tieneTotpVerificado:${ID}`,
      `autorizarClave:${ID}`,
      `cambiarClave:${ID}:<nueva>`,
    ]);
    expect(m.salida.join("\n")).not.toContain(CLAVE_NUEVA);
    expect(m.preguntas.every((p) => p.oculto)).toBe(true);
  });

  it("se NIEGA si la cuenta no tiene un segundo factor verificado: no pide nada ni llama a Auth", async () => {
    const m = crearMundo({ verificado: false });

    const msg = await mensajeDeError(() => restablecerClave(m.deps, { email: EMAIL }));

    expect(msg).toContain("--restablecer-2fa");
    expect(msg).toMatch(/segundo factor/i);
    expect(m.preguntas).toHaveLength(0);
    expect(m.llamadas.some((l) => l.startsWith("autorizarClave") || l.startsWith("cambiarClave"))).toBe(false);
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
  it("tieneTotpVerificado: solo un TOTP en estado verified cuenta (uno sin verificar o de otro tipo, no)", async () => {
    const con = (factors: unknown[]) =>
      crearCuentas({ auth: { admin: { mfa: { listFactors: async () => ({ data: { factors }, error: null }) } } } } as never);

    expect(await con([]).tieneTotpVerificado(ID)).toBe(false);
    expect(await con([{ id: "a", factor_type: "totp", status: "unverified" }]).tieneTotpVerificado(ID)).toBe(false);
    expect(await con([{ id: "a", factor_type: "phone", status: "verified" }]).tieneTotpVerificado(ID)).toBe(false);
    expect(
      await con([
        { id: "a", factor_type: "totp", status: "unverified" },
        { id: "b", factor_type: "totp", status: "verified" },
      ]).tieneTotpVerificado(ID),
    ).toBe(true);
  });

  it("cambiarClave: un rechazo 4xx de Auth es claro; sin respuesta o 5xx es AMBIGUO", async () => {
    const con = (error: unknown) =>
      crearCuentas({ auth: { admin: { updateUserById: async () => ({ data: null, error }) } } } as never);

    const claro = await mensajeDeErrorTipo(() => con({ status: 422, message: "clave débil" }).cambiarClave(ID, CLAVE));
    expect(claro).not.toBeInstanceOf(ErrorAmbiguo);
    expect(claro).toBeInstanceOf(ErrorAlta);

    for (const e of [{ status: 0, message: "fetch failed" }, { status: 502, message: "bad gateway" }, { message: "se cortó" }]) {
      expect(await mensajeDeErrorTipo(() => con(e).cambiarClave(ID, CLAVE))).toBeInstanceOf(ErrorAmbiguo);
    }
  });
});
