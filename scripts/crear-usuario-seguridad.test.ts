import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  INTENTOS_CODIGO,
  LARGO_MINIMO_PASSWORD,
  ErrorAlta,
  ErrorAmbiguo,
  altaCuenta,
  generarClaveAleatoria,
  manejarSenales,
  crearCuentas,
  crearSesion,
  parsearArgumentos,
  restablecerClave,
  restablecer2fa,
  type Cuentas,
  type EstadoAlta,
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
  /**
   * Simula que el proceso MUERE (SSH, luz, Ctrl+C) justo antes de la llamada
   * número N (1-based, contando solo cuentas y sesión): esa llamada y todas las
   * siguientes —incluida la limpieza— jamás se ejecutan.
   */
  cortarEn?: number;
}

/** El proceso murió: nada de lo que sigue en el script llega a ejecutarse de verdad. */
class Corte extends Error {
  constructor() {
    super("el proceso murió");
  }
}

function crearMundo(opts: Opciones = {}) {
  const llamadas: string[] = [];
  const salida: string[] = [];
  const respuestas: string[] = [];
  const preguntas: Array<{ pregunta: string; oculto: boolean }> = [];
  const codigosBuenos = opts.codigosBuenos ?? [CODIGO];
  const clavesDeEntrada: string[] = [];
  const salidaDeCrear: string[] = [];
  let sesiones = 0;
  let autorizaciones = 0;
  let cambios = 0;

  // Estado real de la cuenta, para comprobar la invariante de D12 tras CADA
  // llamada: jamás una clave que no sea la aleatoria mientras no haya un factor
  // verificado (salvo que la cuenta ya se haya borrado).
  const cuenta = { existe: false, clave: "ninguna" as "ninguna" | "aleatoria" | "otra", factorVerificado: false, borrada: false };
  const violaciones: string[] = [];
  let muerto = false;
  const estadoAlta: EstadoAlta = { cuentaSinTerminar: null };

  function revisar(marca: string) {
    if (cuenta.existe && !cuenta.borrada && cuenta.clave === "otra" && !cuenta.factorVerificado) {
      violaciones.push(marca);
    }
  }
  /** Registra la llamada (o mata el proceso antes de ella). */
  function paso(marca: string) {
    if (muerto) throw new Corte();
    if (opts.cortarEn !== undefined && llamadas.length + 1 === opts.cortarEn) {
      muerto = true;
      throw new Corte();
    }
    llamadas.push(marca);
  }

  const cuentas: Cuentas = {
    async buscarPorCorreo(email) {
      paso(`buscarPorCorreo:${email}`);
      return opts.existe === false ? null : { id: ID };
    },
    async crear({ email, nombre, password }) {
      const etiqueta = password === ALEATORIA ? "<aleatoria>" : password === CLAVE ? "<real>" : "<otra>";
      paso(`crear:${email}:${nombre}:${etiqueta}`);
      salidaDeCrear.push(password);
      cuenta.existe = true;
      cuenta.clave = password === ALEATORIA ? "aleatoria" : "otra";
      revisar(`crear:${etiqueta}`);
      return { id: ID };
    },
    async borrar(id) {
      paso(`borrar:${id}`);
      if (opts.fallaBorrarCuenta) throw new ErrorAlta("Auth se negó a borrar");
      cuenta.borrada = true;
    },
    async fijarRolSeguridad(id) {
      paso(`fijarRolSeguridad:${id}`);
    },
    async rolEnAgents(id) {
      paso(`rolEnAgents:${id}`);
      return opts.rol === undefined ? "seguridad" : opts.rol;
    },
    async listarFactores(id) {
      paso(`listarFactores:${id}`);
      return opts.factores ?? ["f-viejo-1", "f-viejo-2"];
    },
    async borrarFactor(id, factorId) {
      paso(`borrarFactor:${id}:${factorId}`);
      if (opts.fallaBorrarFactor) throw new ErrorAlta("no se pudo borrar el factor");
    },
    async tieneTotpVerificado(id) {
      paso(`tieneTotpVerificado:${id}`);
      return opts.verificado ?? true;
    },
    async autorizarClave(id) {
      paso(`autorizarClave:${id}`);
      autorizaciones++;
      if (opts.fallaAutorizar || opts.fallaAutorizarEn === autorizaciones) throw new ErrorAlta("42501: sin permiso");
    },
    async cambiarClave(id, password) {
      const etiqueta =
        password === CLAVE_NUEVA ? "<nueva>" : password === ALEATORIA ? "<aleatoria>" : password === CLAVE ? "<real>" : "<otra>";
      paso(`cambiarClave:${id}:${etiqueta}`);
      cambios++;
      if (opts.fallaCambiarClave || opts.fallaCambiarClaveEn === cambios) throw new ErrorAlta("Auth rechazó la clave");
      if (opts.ambiguoCambiarClaveEn === cambios) throw new ErrorAmbiguo("Auth no respondió");
      cuenta.clave = password === ALEATORIA ? "aleatoria" : "otra";
      revisar(`cambiarClave:${etiqueta}`);
    },
  };

  const nuevaSesion = (): Sesion => {
    const n = ++sesiones;
    return {
      async entrar(email, password) {
        paso(`entrar#${n}:${email}`);
        clavesDeEntrada.push(
          password === ALEATORIA ? "<aleatoria>" : password === CLAVE_NUEVA ? "<nueva>" : password === CLAVE ? "<real>" : "<otra>",
        );
        if (opts.fallaEntrar || (opts.fallaEntrarSiClave !== undefined && password === opts.fallaEntrarSiClave)) {
          throw new ErrorAlta("Auth no aceptó el correo y la contraseña");
        }
      },
      async enrolarTotp() {
        paso(`enrolarTotp#${n}`);
        if (opts.fallaEnrolar) throw new ErrorAlta("TOTP está desactivado en Auth");
        return { factorId: `f-nuevo-${n}`, secreto: SECRETO, uri: URI };
      },
      async verificarTotp(factorId, codigo) {
        paso(`verificarTotp#${n}:${factorId}`);
        const bueno = codigosBuenos.includes(codigo);
        if (bueno) cuenta.factorVerificado = true;
        return bueno;
      },
      async nivel() {
        paso(`nivel#${n}`);
        return opts.nivel === undefined ? "aal2" : opts.nivel;
      },
      async salir() {
        paso(`salir#${n}`);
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
    deps: { cuentas, nuevaSesion, consola, claveAleatoria: () => ALEATORIA, estadoAlta },
    estadoAlta,
    cuenta,
    violaciones,
    claveDeCrear: salidaDeCrear,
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

describe("altaCuenta — la cuenta nunca existe con una clave conocida sin segundo factor verificado (D12)", () => {
  // Respuestas de consola del camino feliz: clave, confirmación y código.
  const feliz = [CLAVE, CLAVE, CODIGO];

  it("camino feliz: crea con la clave ALEATORIA, entra con ella, enrola, verifica y SOLO entonces pone la clave real", async () => {
    const m = crearMundo();
    m.responder(...feliz);

    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });

    expect(m.llamadas).toEqual([
      `crear:${EMAIL}:Dueña:<aleatoria>`,
      `fijarRolSeguridad:${ID}`,
      `entrar#1:${EMAIL}`,
      "enrolarTotp#1",
      "verificarTotp#1:f-nuevo-1",
      "nivel#1",
      `autorizarClave:${ID}`,
      `cambiarClave:${ID}:<real>`,
      "salir#1",
    ]);
    // La sesión del script entra con la aleatoria, nunca con la clave real.
    expect(m.clavesDeEntrada).toEqual(["<aleatoria>"]);
    expect(m.claveDeCrear).toEqual([ALEATORIA]);
    expect(m.cuenta.clave).toBe("otra");
    expect(m.cuenta.factorVerificado).toBe(true);
    expect(m.violaciones).toEqual([]);
    const todo = m.salida.join("\n");
    expect(todo).toContain(SECRETO);
    expect(todo).toContain(URI);
    // La contraseña y los códigos se piden SIN eco.
    expect(m.preguntas.every((p) => p.oculto)).toBe(true);
  });

  it("la clave real se pone DESPUÉS de verificar el código y comprobar aal2, con un permiso propio", async () => {
    const m = crearMundo();
    m.responder(...feliz);
    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });

    const i = (marca: string) => m.llamadas.indexOf(marca);
    expect(i(`cambiarClave:${ID}:<real>`)).toBeGreaterThan(i("verificarTotp#1:f-nuevo-1"));
    expect(i(`cambiarClave:${ID}:<real>`)).toBeGreaterThan(i("nivel#1"));
    expect(i(`autorizarClave:${ID}`)).toBe(i(`cambiarClave:${ID}:<real>`) - 1);
    // La sesión del script se cierra al final.
    expect(m.llamadas.at(-1)).toBe("salir#1");
  });

  it("ni la clave real, ni la aleatoria, ni el código aparecen en la salida", async () => {
    const m = crearMundo();
    m.responder(...feliz);
    await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });
    const todo = m.salida.join("\n");
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain(ALEATORIA);
    expect(todo).not.toContain(CODIGO);
  });

  it("pide y valida la clave y su confirmación ANTES de tocar nada: una corta no crea nada", async () => {
    const m = crearMundo();
    m.responder("corta-11-ch", "corta-11-ch");

    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));

    expect(msg).toContain("12");
    expect(m.llamadas).toEqual([]);
  });

  it("si la confirmación de la contraseña no coincide, no crea nada ni hay nada que borrar", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE + "x");
    await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas).toEqual([]);
  });

  it("tres códigos incorrectos borran la cuenta y lo dicen; la clave real jamás llegó a ponerse", async () => {
    const m = crearMundo();
    m.responder(CLAVE, CLAVE, "000001", "000002", "000003");

    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));

    expect(m.llamadas.filter((l) => l.startsWith("verificarTotp"))).toHaveLength(3);
    expect(m.llamadas).toContain(`borrar:${ID}`);
    expect(m.llamadas.some((l) => l.startsWith("cambiarClave") || l.startsWith("autorizarClave"))).toBe(false);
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

  it("si el nivel final no es aal2, borra la cuenta y no pone la clave real", async () => {
    const m = crearMundo({ nivel: "aal1" });
    m.responder(...feliz);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas).toContain(`borrar:${ID}`);
    expect(m.llamadas).not.toContain(`cambiarClave:${ID}:<real>`);
    expect(msg).toContain("aal2");
  });

  it("si se niega el permiso o Auth rechaza la clave real, borra la cuenta (conserva el borrado del alta)", async () => {
    for (const opts of [{ fallaAutorizar: true }, { fallaCambiarClave: true }, { ambiguoCambiarClaveEn: 1 }] as Opciones[]) {
      const m = crearMundo(opts);
      m.responder(...feliz);
      const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
      expect(m.llamadas).toContain(`borrar:${ID}`);
      expect(msg).toMatch(/se borró/i);
      expect(msg).not.toContain(CLAVE);
      expect(msg).not.toContain(ALEATORIA);
      expect(m.llamadas.at(-1)).toBe(`borrar:${ID}`);
      expect(m.llamadas).toContain("salir#1");
    }
  });

  it("si no logra borrar la cuenta, dice que quedó CERRADA y cómo repetir", async () => {
    const m = crearMundo({ fallaEntrar: true, fallaBorrarCuenta: true });
    m.responder(CLAVE, CLAVE);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(msg).toContain(ID);
    expect(msg).toMatch(/No se pudo borrar/);
    expect(msg).toContain(`La cuenta ${EMAIL} quedó cerrada (nadie conoce su clave).`);
    expect(msg).toContain(`Vuelve a correr --restablecer-2fa --email ${EMAIL}.`);
    expect(msg).not.toMatch(/La cuenta se borró/);
    expect(msg).not.toMatch(/SIN segundo factor/);
    expect(msg).not.toContain(CLAVE);
    expect(msg).not.toContain(ALEATORIA);
  });

  it("si falla ANTES de crear la cuenta no hay nada que borrar", async () => {
    const m = crearMundo();
    m.responder(CLAVE, "distinta");
    await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(m.llamadas.some((l) => l.startsWith("borrar:"))).toBe(false);
  });

  it("los errores lanzados tampoco contienen ninguna contraseña", async () => {
    const m = crearMundo({ fallaEntrar: true });
    m.responder(CLAVE, CLAVE);
    const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
    expect(msg).not.toContain(CLAVE);
    expect(msg).not.toContain(ALEATORIA);
  });

  describe("un corte (SSH, luz, Ctrl+C) en CUALQUIER paso deja la cuenta cerrada o borrada, nunca abierta", () => {
    // Cuántas llamadas hace el camino feliz (cuentas + sesión), para recorrer cada corte.
    const total = 9;

    it.each(Array.from({ length: total }, (_, k) => k + 1))("el proceso muere antes de la llamada %i", async (corte) => {
      const m = crearMundo({ cortarEn: corte });
      m.responder(...feliz);

      // Un corte en la última llamada (cerrar la sesión del script) llega con la
      // clave real ya puesta y el factor verificado: el alta termina bien.
      const msg = await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }).then(
        () => "",
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      );
      if (corte < total) expect(msg).not.toBe("");

      // Nunca, en ningún instante, una clave conocida sin factor verificado.
      expect(m.violaciones).toEqual([]);
      if (m.cuenta.existe && !m.cuenta.borrada) {
        // Si la cuenta sobrevive, la única clave que tiene es la aleatoria,
        // salvo que el factor ya estuviera verificado (corte tras ponerla).
        expect(m.cuenta.clave === "aleatoria" || m.cuenta.factorVerificado).toBe(true);
      }
      // Tras el corte nada se ejecuta: no hay ni limpieza ni clave real después de él.
      const cambios = m.llamadas.filter((l) => l.startsWith("cambiarClave"));
      if (cambios.length > 0) expect(m.llamadas).toContain("nivel#1");
      // El error que sale (el script murió, así que en la práctica lo dice el aviso de señal) no filtra secretos.
      expect(msg).not.toContain(CLAVE);
      expect(msg).not.toContain(ALEATORIA);
    });

    it("el camino feliz tiene exactamente las llamadas que recorre el barrido", async () => {
      const m = crearMundo();
      m.responder(...feliz);
      await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });
      expect(m.llamadas).toHaveLength(total);
    });

    it("si el corte llega con la cuenta ya creada y no se puede borrar, el error dice que quedó cerrada", async () => {
      const m = crearMundo({ cortarEn: 4 });
      m.responder(...feliz);
      const msg = await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
      expect(msg).toContain(`La cuenta ${EMAIL} quedó cerrada (nadie conoce su clave).`);
      expect(m.cuenta.clave).toBe("aleatoria");
    });
  });

  describe("estadoAlta: lo que lee el manejador de señales", () => {
    it("marca la cuenta creada y sin terminar desde que existe hasta que la clave real queda puesta", async () => {
      const m = crearMundo();
      m.responder(...feliz);
      expect(m.estadoAlta.cuentaSinTerminar).toBeNull();

      const vistos: Array<string | null> = [];
      const original = m.deps.nuevaSesion;
      m.deps.nuevaSesion = () => {
        vistos.push(m.estadoAlta.cuentaSinTerminar);
        return original();
      };
      await altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" });

      expect(vistos).toEqual([EMAIL]);
      expect(m.estadoAlta.cuentaSinTerminar).toBeNull();
    });

    it("tras borrar la cuenta ya no hay nada sin terminar; si no se pudo borrar, sigue marcada", async () => {
      const borrada = crearMundo({ fallaEntrar: true });
      borrada.responder(CLAVE, CLAVE);
      await mensajeDeError(() => altaCuenta(borrada.deps, { email: EMAIL, nombre: "Dueña" }));
      expect(borrada.estadoAlta.cuentaSinTerminar).toBeNull();

      const viva = crearMundo({ fallaEntrar: true, fallaBorrarCuenta: true });
      viva.responder(CLAVE, CLAVE);
      await mensajeDeError(() => altaCuenta(viva.deps, { email: EMAIL, nombre: "Dueña" }));
      expect(viva.estadoAlta.cuentaSinTerminar).toBe(EMAIL);
    });

    it("antes de crear nada no marca nada", async () => {
      const m = crearMundo();
      m.responder(CLAVE, "distinta");
      await mensajeDeError(() => altaCuenta(m.deps, { email: EMAIL, nombre: "Dueña" }));
      expect(m.estadoAlta.cuentaSinTerminar).toBeNull();
    });
  });
});

describe("manejarSenales — SIGINT/SIGTERM/SIGHUP durante el alta", () => {
  function montar(estado: EstadoAlta) {
    const proceso = new EventEmitter();
    const escritos: string[] = [];
    const salidas: number[] = [];
    const quitar = manejarSenales(estado, {
      proceso: proceso as never,
      escribir: (t) => escritos.push(t),
      salir: (c) => salidas.push(c),
    });
    return { proceso, escritos, salidas, quitar };
  }

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ])("%s con la cuenta creada y el alta sin terminar: imprime el aviso y sale con código %i", (senal, codigo) => {
    const m = montar({ cuentaSinTerminar: EMAIL });
    m.proceso.emit(senal);
    const texto = m.escritos.join("\n");
    expect(texto).toContain(`La cuenta ${EMAIL} quedó cerrada (nadie conoce su clave).`);
    expect(texto).toContain(`Vuelve a correr --restablecer-2fa --email ${EMAIL}.`);
    expect(m.salidas).toEqual([codigo]);
    expect(codigo).not.toBe(0);
  });

  it("sin cuenta creada no hay aviso de cuenta cerrada, pero sigue saliendo con código distinto de 0", () => {
    const m = montar({ cuentaSinTerminar: null });
    m.proceso.emit("SIGINT");
    expect(m.escritos.join("\n")).not.toMatch(/quedó cerrada/);
    expect(m.salidas).toEqual([130]);
  });

  it("lee el estado en el momento de la señal, no al instalar el manejador", () => {
    const estado: EstadoAlta = { cuentaSinTerminar: null };
    const m = montar(estado);
    estado.cuentaSinTerminar = EMAIL;
    m.proceso.emit("SIGTERM");
    expect(m.escritos.join("\n")).toContain(EMAIL);
  });

  it("una segunda señal no repite el aviso ni sale dos veces", () => {
    const m = montar({ cuentaSinTerminar: EMAIL });
    m.proceso.emit("SIGINT");
    m.proceso.emit("SIGTERM");
    expect(m.salidas).toHaveLength(1);
    expect(m.escritos.filter((t) => /quedó cerrada/.test(t))).toHaveLength(1);
  });

  it("si la plataforma no deja escuchar SIGHUP (Windows), no rompe y las otras señales siguen", () => {
    const proceso = new EventEmitter();
    const original = proceso.on.bind(proceso);
    proceso.on = ((evento: string, f: (...a: unknown[]) => void) => {
      if (evento === "SIGHUP") throw new Error("ENOSYS");
      return original(evento, f);
    }) as never;
    const salidas: number[] = [];
    expect(() =>
      manejarSenales({ cuentaSinTerminar: null }, { proceso: proceso as never, escribir: () => {}, salir: (c) => salidas.push(c) }),
    ).not.toThrow();
    proceso.emit("SIGINT");
    expect(salidas).toEqual([130]);
  });

  it("quitar() desinstala los manejadores", () => {
    const m = montar({ cuentaSinTerminar: EMAIL });
    m.quitar();
    m.proceso.emit("SIGINT");
    expect(m.salidas).toEqual([]);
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
