import { describe, expect, it } from "vitest";
import { decidirNavegacion, type Decision, type EntradaDeNavegacion } from "./navegacion";
import { MOTIVOS_DE_ACCESO, type EstadoDeAcceso, type MotivoDeAcceso } from "./tipos";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): la
 * tabla de decisiones del proxy, sin red ni Next. Lo que más importa acá es lo
 * que NO se ve en un caso suelto: que ninguna combinación de rol × motivo ×
 * exigencia × ruta mande a alguien de un lado a otro sin parar.
 */

const ROLES = ["agent", "supervisor", "admin", "caja", "seguridad", null] as const;
type Rol = (typeof ROLES)[number];

function estadoDe(motivo: MotivoDeAcceso, exigir: boolean, rol: string | null = "agent"): EstadoDeAcceso {
  // Mismo cálculo que `acceso_estado_de` en la base: sin fila de agente no pasa nunca,
  // una cuenta bloqueada tampoco; con la exigencia apagada, lo demás pasa.
  const permitido = rol !== null && motivo !== "cuenta_bloqueada" && (motivo === "ok" || !exigir);
  return {
    agent_id: "11111111-1111-4111-8111-111111111111",
    session_id: "22222222-2222-4222-8222-222222222222",
    rol,
    exigir,
    permitido: motivo === "sesion_de_otro_equipo" || motivo === "sesion_cerrada" ? false : permitido,
    motivo,
    codigo: motivo === "pendiente" || motivo === "movil" || motivo === "revocado" ? "K7F3QM" : null,
    valido_hasta: null,
  };
}

function entrada(ruta: string, rol: Rol, extra: Partial<EntradaDeNavegacion> = {}): EntradaDeNavegacion {
  const [pathname, resto] = ruta.split("?");
  return { pathname, search: resto ? `?${resto}` : "", haySesion: true, rol, ...extra };
}

/** Una decisión completa: la primera pasada y, si pide el estado, la segunda con él. */
function decidir(ruta: string, rol: Rol, estado: EstadoDeAcceso | null, extra: Partial<EntradaDeNavegacion> = {}): Decision {
  const e = entrada(ruta, rol, extra);
  const primera = decidirNavegacion(e, undefined);
  if (primera.tipo !== "consultar") return primera;
  return decidirNavegacion(e, estado);
}

describe("sin sesión", () => {
  it.each(["/", "/inbox", "/equipo", "/seguridad", "/inventario"])("%s manda a /login", (ruta) => {
    expect(decidir(ruta, null, null, { haySesion: false })).toEqual({ tipo: "redirige", destino: "/login" });
  });

  it("/login se muestra", () => {
    expect(decidir("/login", null, null, { haySesion: false })).toEqual({ tipo: "pasa" });
  });

  it("no pide el estado de nadie sin sesión", () => {
    expect(decidirNavegacion(entrada("/inbox", null, { haySesion: false }), undefined)).toEqual({
      tipo: "redirige",
      destino: "/login",
    });
  });
});

describe("rol seguridad: solo /seguridad", () => {
  it.each(["/", "/inbox", "/inventario", "/equipo", "/clientes", "/panel"])("%s redirige a /seguridad", (ruta) => {
    // Sin preguntar el estado: la cuenta de seguridad no depende de ningún equipo.
    expect(decidirNavegacion(entrada(ruta, "seguridad"), undefined)).toEqual({ tipo: "redirige", destino: "/seguridad" });
  });

  // T8 (2/12/2026): /seguridad y /login SÍ preguntan el estado de la cuenta de
  // seguridad, solo para detectar un token cerrado por un cambio de contraseña.
  it.each(["/seguridad", "/seguridad/equipos", "/login"])("%s pide el estado (y una precarga no)", (ruta) => {
    expect(decidirNavegacion(entrada(ruta, "seguridad"), undefined)).toEqual({ tipo: "consultar" });
    const precarga = decidirNavegacion(entrada(ruta, "seguridad", { prefetch: true }), undefined);
    expect(precarga).toEqual(ruta === "/login" ? { tipo: "redirige", destino: "/seguridad" } : { tipo: "pasa" });
  });

  it.each(["/seguridad", "/seguridad/equipos"])("%s pasa con un estado legible", (ruta) => {
    expect(decidir(ruta, "seguridad", estadoDe("ok", true, "seguridad"))).toEqual({ tipo: "pasa" });
  });

  it("/login con un estado legible va a /seguridad", () => {
    expect(decidir("/login", "seguridad", estadoDe("ok", true, "seguridad"))).toEqual({ tipo: "redirige", destino: "/seguridad" });
  });

  it("si el estado no se pudo leer: /seguridad pasa y /login va a /seguridad (D10)", () => {
    expect(decidir("/seguridad", "seguridad", null)).toEqual({ tipo: "pasa" });
    expect(decidir("/login", "seguridad", null)).toEqual({ tipo: "redirige", destino: "/seguridad" });
  });

  it("con sesion_cerrada: /seguridad va a /login y /login se muestra (sin bucle)", () => {
    const cerrada = estadoDe("sesion_cerrada", true, "seguridad");
    expect(decidir("/seguridad", "seguridad", cerrada)).toEqual({ tipo: "redirige", destino: "/login" });
    expect(decidir("/seguridad/equipos", "seguridad", cerrada)).toEqual({ tipo: "redirige", destino: "/login" });
    expect(decidir("/login", "seguridad", cerrada)).toEqual({ tipo: "pasa" });
  });

  it("un prefijo parecido (/seguridadX) NO es el panel", () => {
    expect(decidirNavegacion(entrada("/seguridadX", "seguridad"), undefined)).toEqual({
      tipo: "redirige",
      destino: "/seguridad",
    });
  });

  it("los estáticos (manifest, íconos) pasan", () => {
    expect(decidirNavegacion(entrada("/manifest.webmanifest", "seguridad"), undefined)).toEqual({ tipo: "pasa" });
  });
});

describe("los demás roles no entran a /seguridad", () => {
  it.each([
    ["agent", "/"],
    ["supervisor", "/"],
    ["admin", "/"],
    ["caja", "/inventario"],
    [null, "/"],
  ] as const)("%s -> %s", (rol, destino) => {
    expect(decidirNavegacion(entrada("/seguridad", rol), undefined)).toEqual({ tipo: "redirige", destino });
  });
});

describe("consulta del estado", () => {
  it("una página normal de un asesor pide el estado", () => {
    expect(decidirNavegacion(entrada("/inbox", "agent"), undefined)).toEqual({ tipo: "consultar" });
  });

  it("los estáticos no lo piden", () => {
    expect(decidirNavegacion(entrada("/manifest.webmanifest", "agent"), undefined)).toEqual({ tipo: "pasa" });
  });

  it("un prefetch no lo pide: pasa", () => {
    expect(decidirNavegacion(entrada("/inbox", "agent", { prefetch: true }), undefined)).toEqual({ tipo: "pasa" });
  });

  it("un prefetch sin sesión sí manda a /login (eso no cuesta nada)", () => {
    expect(decidirNavegacion(entrada("/inbox", null, { haySesion: false, prefetch: true }), undefined)).toEqual({
      tipo: "redirige",
      destino: "/login",
    });
  });

  it("caja en una página que no es suya: a /inventario sin preguntar el estado", () => {
    expect(decidirNavegacion(entrada("/inbox", "caja"), undefined)).toEqual({ tipo: "redirige", destino: "/inventario" });
  });
});

describe("permitido: false -> /equipo con la ruta de regreso", () => {
  const sinEquipo = estadoDe("pendiente", true);

  it("conserva la ruta con su query", () => {
    expect(decidir("/inbox?filtro=hoy&p=2", "agent", sinEquipo)).toEqual({
      tipo: "redirige",
      destino: "/equipo?volver=%2Finbox%3Ffiltro%3Dhoy%26p%3D2",
    });
  });

  it("también la caja (D5) y el supervisor", () => {
    expect(decidir("/inventario?q=casco", "caja", sinEquipo)).toEqual({
      tipo: "redirige",
      destino: "/equipo?volver=%2Finventario%3Fq%3Dcasco",
    });
    expect(decidir("/", "supervisor", sinEquipo)).toEqual({ tipo: "redirige", destino: "/equipo?volver=%2F" });
  });

  it("/login con sesión y estado legible: también a /equipo, no al CRM", () => {
    expect(decidir("/login", "agent", sinEquipo)).toEqual({ tipo: "redirige", destino: "/equipo?volver=%2F" });
  });

  it("/equipo se muestra", () => {
    expect(decidir("/equipo?volver=%2Finbox", "agent", sinEquipo)).toEqual({ tipo: "pasa" });
  });
});

describe("sesion_cerrada (T8): la contraseña cambió después de emitirse el token", () => {
  it.each(["agent", "supervisor", "admin", "caja"] as const)("%s: cualquier página va a /login, con la exigencia encendida o no", (rol) => {
    for (const exigir of [true, false]) {
      const cerrada = estadoDe("sesion_cerrada", exigir, rol);
      // La caja solo llega a la consulta en su propio inventario (lo demás la devuelve ahí sin preguntar).
      const pagina = rol === "caja" ? "/inventario" : "/inbox";
      expect(decidir(pagina, rol, cerrada)).toEqual({ tipo: "redirige", destino: "/login" });
      expect(decidir("/equipo?volver=%2Finbox", rol, cerrada)).toEqual({ tipo: "redirige", destino: "/login" });
    }
  });

  it("/login se muestra (el proxy no manda a quien ya no tiene sesión de vuelta)", () => {
    expect(decidir("/login", "agent", estadoDe("sesion_cerrada", true))).toEqual({ tipo: "pasa" });
    expect(decidir("/login", "agent", estadoDe("sesion_cerrada", false))).toEqual({ tipo: "pasa" });
  });
});

describe("cierre de sesión por inactividad", () => {
  it.each([
    ["agent", "/inbox"],
    ["supervisor", "/panel"],
    ["admin", "/panel"],
    ["caja", "/inventario"],
    ["seguridad", "/seguridad"],
    ["agent", "/equipo"],
  ] as const)("muestra el motivo en el login para %s que abre %s", (rol, ruta) => {
    const inactiva = { ...estadoDe("sesion_inactiva", true, rol), permitido: false };
    expect(decidir(ruta, rol, inactiva)).toEqual({ tipo: "redirige", destino: "/login?motivo=inactividad" });
    expect(decidir("/login?motivo=inactividad", rol, inactiva)).toEqual({ tipo: "pasa" });
  });
});

describe("D10: si el estado no se pudo leer, pasa", () => {
  it("una página normal pasa", () => {
    expect(decidir("/inbox", "agent", null)).toEqual({ tipo: "pasa" });
  });

  it("/login se muestra (evita el bucle / <-> /login)", () => {
    expect(decidir("/login", "agent", null)).toEqual({ tipo: "pasa" });
  });

  it("/equipo se muestra", () => {
    expect(decidir("/equipo", "agent", null)).toEqual({ tipo: "pasa" });
  });

  it("caja: sus reglas de siempre siguen valiendo", () => {
    expect(decidir("/inventario", "caja", null)).toEqual({ tipo: "pasa" });
    expect(decidir("/inbox", "caja", null)).toEqual({ tipo: "redirige", destino: "/inventario" });
  });
});

describe("permitido: true", () => {
  const ok = estadoDe("ok", true);

  it("una página normal pasa", () => {
    expect(decidir("/inbox", "agent", ok)).toEqual({ tipo: "pasa" });
  });

  it("/login con sesión va al inicio de su rol", () => {
    expect(decidir("/login", "agent", ok)).toEqual({ tipo: "redirige", destino: "/" });
    expect(decidir("/login", "caja", estadoDe("ok", true, "caja"))).toEqual({ tipo: "redirige", destino: "/inventario" });
  });

  it("/equipo vuelve a `volver`", () => {
    expect(decidir("/equipo?volver=%2Finbox%3Fx%3D1", "agent", ok)).toEqual({ tipo: "redirige", destino: "/inbox?x=1" });
  });

  it("/equipo sin `volver` va al inicio del rol", () => {
    expect(decidir("/equipo", "agent", ok)).toEqual({ tipo: "redirige", destino: "/" });
    expect(decidir("/equipo", "caja", estadoDe("ok", true, "caja"))).toEqual({ tipo: "redirige", destino: "/inventario" });
  });

  it.each(["https://x.example", "//x.example", "/\\x", "/%5cx", "javascript:alert(1)", "/equipo", "/login"])(
    "/equipo con volver=%s se ignora y va al inicio",
    (volver) => {
      expect(decidir(`/equipo?volver=${encodeURIComponent(volver)}`, "agent", ok)).toEqual({ tipo: "redirige", destino: "/" });
    }
  );

  it("la caja no vuelve a una ruta que no es suya: va a /inventario", () => {
    expect(decidir("/equipo?volver=%2Finbox", "caja", estadoDe("ok", true, "caja"))).toEqual({
      tipo: "redirige",
      destino: "/inventario",
    });
  });

  it("la caja vuelve a su inventario con su query", () => {
    expect(decidir("/equipo?volver=%2Finventario%3Fq%3Dx", "caja", estadoDe("ok", true, "caja"))).toEqual({
      tipo: "redirige",
      destino: "/inventario?q=x",
    });
  });
});

describe("/ventas-saint: cruce con acceso por equipo y roles", () => {
  it("rol seguridad redirige a /seguridad sin consultar el estado", () => {
    expect(decidirNavegacion(entrada("/ventas-saint", "seguridad"), undefined)).toEqual({
      tipo: "redirige",
      destino: "/seguridad",
    });
  });

  it("rol caja redirige a /inventario sin consultar el estado", () => {
    expect(decidirNavegacion(entrada("/ventas-saint", "caja"), undefined)).toEqual({
      tipo: "redirige",
      destino: "/inventario",
    });
  });

  it.each(["agent", "supervisor"] as const)(
    "%s con permitido: false (equipo pendiente o sin equipo con exigencia activa) redirige a /equipo?volver=%2Fventas-saint",
    (rol) => {
      expect(decidir("/ventas-saint", rol, estadoDe("pendiente", true, rol))).toEqual({
        tipo: "redirige",
        destino: "/equipo?volver=%2Fventas-saint",
      });
      expect(decidir("/ventas-saint", rol, estadoDe("sin_equipo", true, rol))).toEqual({
        tipo: "redirige",
        destino: "/equipo?volver=%2Fventas-saint",
      });
    },
  );

  it.each(["agent", "supervisor"] as const)("%s con permitido: true pasa", (rol) => {
    expect(decidir("/ventas-saint", rol, estadoDe("ok", true, rol))).toEqual({ tipo: "pasa" });
  });
});

describe("sin bucles: ninguna combinación rota entre pantallas", () => {
  const RUTAS = ["/", "/login", "/equipo", "/seguridad", "/ventas-saint"];
  const MAX_SALTOS = 5;

  /** Sigue las redirecciones del proxy desde `ruta` hasta una página que pasa. */
  function recorrer(rutaInicial: string, rol: Rol, estado: EstadoDeAcceso | null): string[] {
    const visitadas: string[] = [];
    let ruta = rutaInicial;
    for (let salto = 0; salto <= MAX_SALTOS; salto++) {
      visitadas.push(ruta);
      const d = decidir(ruta, rol, estado);
      if (d.tipo === "pasa") return visitadas;
      if (d.tipo === "consultar") throw new Error("decidir() no puede devolver `consultar` con el estado ya leído");
      ruta = d.destino;
    }
    throw new Error(`Bucle desde ${rutaInicial} (${rol}): ${visitadas.join(" -> ")}`);
  }

  const estados: { nombre: string; estado: EstadoDeAcceso | null; rol: Rol }[] = [];
  for (const rol of ROLES) {
    estados.push({ nombre: `${rol}/estado ilegible`, estado: null, rol });
    for (const motivo of MOTIVOS_DE_ACCESO) {
      for (const exigir of [true, false]) {
        estados.push({ nombre: `${rol}/${motivo}/exigir=${exigir}`, estado: estadoDe(motivo, exigir, rol), rol });
      }
    }
  }

  it.each(estados.flatMap((e) => RUTAS.map((ruta) => [e.nombre, ruta, e] as const)))("%s desde %s termina", (_nombre, ruta, e) => {
    const recorrido = recorrer(ruta, e.rol, e.estado);
    // Ninguna ruta se visita dos veces (eso sería un bucle aunque terminara por casualidad).
    expect(new Set(recorrido).size).toBe(recorrido.length);
    // Y aterriza en una página donde el estado permite estar.
    const final = recorrido[recorrido.length - 1];
    expect(decidir(final, e.rol, e.estado)).toEqual({ tipo: "pasa" });
  });

  it("también con un `volver` de entrada (el que deja la guardia)", () => {
    for (const { estado, rol } of estados) {
      const recorrido = recorrer("/equipo?volver=%2Finbox%3Fx%3D1", rol, estado);
      expect(new Set(recorrido).size).toBe(recorrido.length);
    }
  });
});
