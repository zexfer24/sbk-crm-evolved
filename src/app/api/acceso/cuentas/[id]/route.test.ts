import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

/**
 * T7, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026,
 * D14–D17): `PATCH /api/acceso/cuentas/[id]` reemplaza a la ruta `PATCH` de agentes
 * (T6 de "Ronda del cliente", 30/9/2026). Cambia QUIÉN decide: antes la ruta
 * miraba `role === "admin"`; ahora decide la base con `acceso_autorizar_cuenta`
 * llamada con la sesión de quien pide (42501 si no es `seguridad` con `aal2`
 * vigente, o es la otra cuenta `seguridad`).
 *
 * Lo que este archivo fija:
 *  - el cliente admin (service_role) NO se crea hasta que la base autorizó;
 *  - el permiso de clave solo se pide cuando viaja una clave (y el del nombre
 *    solo cuando viaja un nombre);
 *  - la contraseña no aparece en logs, consola, respuestas ni errores.
 */

const CLAVE = "Clave-Secreta-8765";
const OBJETIVO = "11111111-1111-4111-8111-111111111111";
const QUIEN = "22222222-2222-4222-8222-222222222222";
const SESION = "33333333-3333-4333-8333-333333333333";

/** Cómo responde la base simulada a las dos RPC de la sesión. */
const base = {
  rol: "seguridad" as string | null,
  aal2: true,
  agentId: QUIEN as string | null,
  /** Error de `estado_de_acceso`, si lo hay (sin sesión = 42501 del rol anon). */
  errorDeEstado: null as { code?: string; message: string } | null,
  /** Error forzado de `acceso_autorizar_cuenta`, que gana sobre la lógica de rol. */
  errorDeAutorizar: null as { code?: string; message: string } | null,
  objetivoExiste: true,
};

const llamadas = vi.hoisted(() => [] as string[]);
const rpcAutorizar = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: async (nombre: string, args?: Record<string, unknown>) => {
      llamadas.push(`sesion:${nombre}`);
      if (nombre === "estado_de_acceso") {
        if (base.errorDeEstado) return { data: null, error: base.errorDeEstado };
        return {
          data: {
            agent_id: base.agentId,
            session_id: base.agentId ? SESION : null,
            rol: base.rol,
            exigir: false,
            permitido: true,
            motivo: "ok",
            codigo: null,
            valido_hasta: null,
          },
          error: null,
        };
      }
      if (nombre === "acceso_autorizar_cuenta") {
        rpcAutorizar(args);
        if (base.errorDeAutorizar) return { data: null, error: base.errorDeAutorizar };
        if (base.rol !== "seguridad" || !base.aal2) {
          return { data: null, error: { code: "42501", message: "Solo la cuenta de seguridad puede autorizar." } };
        }
        if (!base.objetivoExiste) return { data: null, error: { code: "P0002", message: "Esa cuenta no existe." } };
        return { data: { agent_id: args?.p_agent_id }, error: null };
      }
      throw new Error(`RPC inesperada en el test: ${nombre}`);
    },
  })),
}));

/** Estado del cliente admin falso: qué falla, qué se escribió, en qué orden. */
const admin = {
  nameRows: 1,
  nameError: null as { message: string } | null,
  metadataError: null as { message: string } | null,
  passwordError: null as { message: string; code?: string; status?: number } | null,
  nameUpdates: [] as { id: string; patch: Record<string, unknown> }[],
  authUpdates: [] as { id: string; attrs: Record<string, unknown> }[],
  /** T8: el permiso de clave que sobra cuando GoTrue rechaza la contraseña (se borra con el cliente admin). */
  permisoError: null as { message: string } | null,
  permisosBorrados: [] as string[],
};

const createAdminClientMock = vi.fn(() => {
  llamadas.push("admin:crear");
  return {
    from(table: string) {
      if (table === "acceso_permisos_clave") {
        return {
          delete() {
            return {
              eq: async (column: string, value: string) => {
                expect(column).toBe("agent_id");
                llamadas.push("admin:borrar_permiso");
                admin.permisosBorrados.push(value);
                return { error: admin.permisoError };
              },
            };
          },
        };
      }
      if (table !== "agents") throw new Error(`Tabla inesperada en el test: ${table}`);
      return {
        update(patch: Record<string, unknown>) {
          return {
            eq(column: string, value: string) {
              return {
                select: async (columns: string) => {
                  expect(column).toBe("id");
                  expect(columns).toBe("id");
                  llamadas.push("admin:nombre");
                  admin.nameUpdates.push({ id: value, patch });
                  if (admin.nameError) return { data: null, error: admin.nameError };
                  return { data: Array.from({ length: admin.nameRows }, () => ({ id: value })), error: null };
                },
              };
            },
          };
        },
      };
    },
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: Record<string, unknown>) => {
          llamadas.push("admin:auth");
          admin.authUpdates.push({ id, attrs });
          if ("password" in attrs && admin.passwordError) return { data: { user: null }, error: admin.passwordError };
          if ("user_metadata" in attrs && admin.metadataError) return { data: { user: null }, error: admin.metadataError };
          return { data: { user: { id } }, error: null };
        },
      },
    },
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClientMock(),
}));

const logCalls = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/log", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/log")>();
  const spy = (level: string) => (...args: unknown[]) => {
    logCalls.push([level, ...args]);
  };
  return { ...real, log: { info: spy("info"), warn: spy("warn"), error: spy("error") } };
});

import { PATCH } from "./route";

function fakeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://crm.example/api/acceso/cuentas/${OBJETIVO}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function ctx(id = OBJETIVO) {
  return { params: Promise.resolve({ id }) };
}

async function call(body: unknown, id = OBJETIVO, headers: Record<string, string> = {}) {
  const res = await PATCH(fakeRequest(body, headers), ctx(id));
  const text = await res.text();
  return { status: res.status, text, headers: res.headers, json: JSON.parse(text) as Record<string, unknown> };
}

const consola = {
  log: vi.spyOn(console, "log"),
  info: vi.spyOn(console, "info"),
  warn: vi.spyOn(console, "warn"),
  error: vi.spyOn(console, "error"),
  debug: vi.spyOn(console, "debug"),
};

beforeEach(() => {
  base.rol = "seguridad";
  base.aal2 = true;
  base.agentId = QUIEN;
  base.errorDeEstado = null;
  base.errorDeAutorizar = null;
  base.objetivoExiste = true;
  admin.nameRows = 1;
  admin.nameError = null;
  admin.metadataError = null;
  admin.passwordError = null;
  admin.nameUpdates.length = 0;
  admin.authUpdates.length = 0;
  admin.permisoError = null;
  admin.permisosBorrados.length = 0;
  createAdminClientMock.mockClear();
  rpcAutorizar.mockClear();
  logCalls.length = 0;
  llamadas.length = 0;
  for (const espia of Object.values(consola)) {
    espia.mockReset();
    espia.mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const espia of Object.values(consola)) espia.mockClear();
});

describe("PATCH /api/acceso/cuentas/[id] — quién puede (decide la base)", () => {
  it("sin sesión responde 401 y no pide permiso ni crea el cliente admin", async () => {
    base.errorDeEstado = { code: "42501", message: "permission denied" };
    const res = await call({ displayName: "Nuevo" });
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ error: "Sin sesión." });
    expect(rpcAutorizar).not.toHaveBeenCalled();
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it.each(["admin", "supervisor", "agent", "caja"])(
    "un %s recibe 403 y el cliente admin nunca se crea",
    async (rol) => {
      base.rol = rol;
      const res = await call({ displayName: "Nuevo", password: CLAVE });
      expect(res.status).toBe(403);
      expect(typeof res.json.error).toBe("string");
      expect(rpcAutorizar).toHaveBeenCalledTimes(1);
      expect(createAdminClientMock).not.toHaveBeenCalled();
      expect(admin.nameUpdates).toHaveLength(0);
      expect(admin.authUpdates).toHaveLength(0);
    },
  );

  it("la cuenta de seguridad SIN aal2 (código vencido) recibe 403 y no se crea el cliente admin", async () => {
    base.rol = "seguridad";
    base.aal2 = false;
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(403);
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(admin.authUpdates).toHaveLength(0);
  });

  it("la otra cuenta de seguridad (la base responde 42501) recibe 403", async () => {
    base.errorDeAutorizar = { code: "42501", message: "Una cuenta de seguridad no se cambia desde el CRM." };
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(403);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("la autorización va ANTES de crear el cliente admin", async () => {
    await call({ displayName: "Pedro", password: CLAVE });
    const iAutorizar = llamadas.indexOf("sesion:acceso_autorizar_cuenta");
    const iAdmin = llamadas.indexOf("admin:crear");
    expect(iAutorizar).toBeGreaterThanOrEqual(0);
    expect(iAdmin).toBeGreaterThan(iAutorizar);
  });

  it("una cuenta que no existe (P0002) es 404 y no crea el cliente admin", async () => {
    base.objetivoExiste = false;
    const res = await call({ displayName: "Nuevo" });
    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: "No existe ese asesor." });
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("un id que no es UUID es 404 sin preguntarle nada a la base", async () => {
    const res = await call({ displayName: "Nuevo" }, "no-es-uuid");
    expect(res.status).toBe(404);
    expect(llamadas).toEqual([]);
  });

  it.each(["PGRST202", "42883"])("con la migración ausente (%s) responde 503", async (code) => {
    base.errorDeAutorizar = { code, message: "function does not exist" };
    const res = await call({ displayName: "Nuevo" });
    expect(res.status).toBe(503);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("un fallo de la propia sesión (estado) se informa sin crear el cliente admin", async () => {
    base.errorDeEstado = { code: "XX000", message: "boom" };
    const res = await call({ displayName: "Nuevo" });
    expect(res.status).toBe(500);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("cualquier otro error de la RPC es 500, con log.error y sin crear el cliente admin", async () => {
    base.errorDeAutorizar = { code: "XX000", message: "se cayó la base" };
    const res = await call({ displayName: "Nuevo" });
    expect(res.status).toBe(500);
    expect(logCalls.some((c) => c[0] === "error")).toBe(true);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/acceso/cuentas/[id] — cuerpo", () => {
  it("un cuerpo vacío es 400 «Nada que cambiar.» sin tocar la base", async () => {
    const res = await call({});
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: "Nada que cambiar." });
    expect(llamadas).toEqual([]);
  });

  it("una contraseña de 7 caracteres es 400 y no se repite en la respuesta", async () => {
    const res = await call({ password: "abc1234" });
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: "La contraseña debe tener al menos 8 caracteres." });
    expect(res.text).not.toContain("abc1234");
    expect(llamadas).toEqual([]);
  });

  it("un nombre de solo espacios es 400", async () => {
    const res = await call({ displayName: "   " });
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: "El nombre visible no puede quedar vacío." });
  });

  it("un campo de más (rol) es 400", async () => {
    const res = await call({ displayName: "Pedro", role: "admin" });
    expect(res.status).toBe(400);
    expect(llamadas).toEqual([]);
  });

  it("un cuerpo que no es JSON es 400", async () => {
    const res = await call("{no es json");
    expect(res.status).toBe(400);
    expect(llamadas).toEqual([]);
  });

  it("un cuerpo de más de 8 KB es 413 (por content-length y por tamaño real)", async () => {
    const grande = JSON.stringify({ displayName: "x".repeat(9 * 1024) });
    const declarado = await call(grande, OBJETIVO, { "content-length": String(Buffer.byteLength(grande)) });
    expect(declarado.status).toBe(413);
    // Sin content-length creíble: lo corta el tamaño real del texto.
    const real = await call(grande, OBJETIVO, { "content-length": "10" });
    expect(real.status).toBe(413);
    expect(llamadas).toEqual([]);
  });

  it("las respuestas llevan Cache-Control: no-store", async () => {
    const mala = await call({});
    expect(mala.headers.get("cache-control")).toBe("no-store");
    const buena = await call({ displayName: "Pedro" });
    expect(buena.headers.get("cache-control")).toBe("no-store");
  });
});

describe("PATCH /api/acceso/cuentas/[id] — la clave propia de seguridad exige 12", () => {
  // Igual que el script del servidor (`LARGO_MINIMO_PASSWORD`): el 12 se fija
  // aquí con su literal, no con la constante que prueba.
  const DE_11 = "Clave-1-chr";
  const DE_12 = "Clave-12-chr";

  it("una clave de 11 caracteres para la propia cuenta de seguridad es 400 antes de pedir el permiso", async () => {
    expect(DE_11).toHaveLength(11);
    const res = await call({ password: DE_11 }, QUIEN);
    expect(res.status).toBe(400);
    expect(String(res.json.error)).toMatch(/12 caracteres/);
    expect(res.text).not.toContain(DE_11);
    expect(rpcAutorizar).not.toHaveBeenCalled();
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it("con el id en mayúsculas también", async () => {
    const res = await call({ password: DE_11 }, QUIEN.toUpperCase());
    expect(res.status).toBe(400);
    expect(rpcAutorizar).not.toHaveBeenCalled();
  });

  it("12 caracteres pasa", async () => {
    expect(DE_12).toHaveLength(12);
    const res = await call({ password: DE_12 }, QUIEN);
    expect(res.status).toBe(200);
  });

  it("la clave de OTRA cuenta sigue con mínimo 8", async () => {
    const res = await call({ password: "clave-8x" }, OBJETIVO);
    expect(res.status).toBe(200);
  });

  it("quien no es seguridad recibe 403 (no 400) aunque use su propio id", async () => {
    base.rol = "admin";
    const res = await call({ password: "clave-8x" }, QUIEN);
    expect(res.status).toBe(403);
  });

  it("el nombre solo de la propia cuenta no se ve afectado", async () => {
    const res = await call({ displayName: "Dueño" }, QUIEN);
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/acceso/cuentas/[id] — qué permiso se pide", () => {
  it("solo el nombre: p_nombre true y p_clave false", async () => {
    await call({ displayName: "Pedro" });
    expect(rpcAutorizar).toHaveBeenCalledWith({ p_agent_id: OBJETIVO, p_nombre: true, p_clave: false });
  });

  it("solo la clave: p_nombre false y p_clave true", async () => {
    await call({ password: CLAVE });
    expect(rpcAutorizar).toHaveBeenCalledWith({ p_agent_id: OBJETIVO, p_nombre: false, p_clave: true });
  });

  it("los dos: p_nombre y p_clave true", async () => {
    await call({ displayName: "Pedro", password: CLAVE });
    expect(rpcAutorizar).toHaveBeenCalledWith({ p_agent_id: OBJETIVO, p_nombre: true, p_clave: true });
  });
});

describe("PATCH /api/acceso/cuentas/[id] — cambios", () => {
  it("solo el nombre: escribe agents.display_name y el metadata de auth, sin contraseña", async () => {
    const res = await call({ displayName: "  María José  " });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, nameUpdated: true, passwordUpdated: false });
    expect(admin.nameUpdates).toEqual([{ id: OBJETIVO, patch: { display_name: "María José" } }]);
    expect(admin.authUpdates).toEqual([{ id: OBJETIVO, attrs: { user_metadata: { display_name: "María José" } } }]);
    expect(logCalls).toContainEqual(["info", "asesor_editado", { targetId: OBJETIVO, byId: QUIEN, campos: "nombre" }]);
  });

  it("solo la contraseña: la cambia en auth y no toca agents", async () => {
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, nameUpdated: false, passwordUpdated: true });
    expect(admin.nameUpdates).toHaveLength(0);
    expect(admin.authUpdates).toEqual([{ id: OBJETIVO, attrs: { password: CLAVE } }]);
    expect(logCalls).toContainEqual([
      "info",
      "asesor_editado",
      { targetId: OBJETIVO, byId: QUIEN, campos: "contraseña" },
    ]);
  });

  it("los dos a la vez: el updateUserById del metadata no lleva la contraseña y la clave va aparte", async () => {
    const res = await call({ displayName: "Pedro", password: CLAVE });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, nameUpdated: true, passwordUpdated: true });
    const conClave = admin.authUpdates.filter((u) => "password" in u.attrs);
    const conMetadata = admin.authUpdates.filter((u) => "user_metadata" in u.attrs);
    expect(conClave).toEqual([{ id: OBJETIVO, attrs: { password: CLAVE } }]);
    expect(conMetadata).toHaveLength(1);
    expect("password" in conMetadata[0].attrs).toBe(false);
    expect(logCalls).toContainEqual([
      "info",
      "asesor_editado",
      { targetId: OBJETIVO, byId: QUIEN, campos: "nombre,contraseña" },
    ]);
  });

  it("la cuenta de seguridad puede cambiar su propia clave", async () => {
    const res = await call({ password: CLAVE }, QUIEN);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, passwordUpdated: true });
  });

  it("si falla el metadata de auth el nombre sigue valiendo: solo queda un aviso", async () => {
    admin.metadataError = { message: "gotrue caído" };
    const res = await call({ displayName: "Pedro" });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, nameUpdated: true, passwordUpdated: false });
    expect(logCalls.some((c) => c[0] === "warn")).toBe(true);
  });

  it("un UPDATE que no afecta filas no se da por guardado", async () => {
    admin.nameRows = 0;
    const res = await call({ displayName: "Pedro" });
    expect(res.status).toBe(500);
    expect(res.json).toMatchObject({ ok: false, nameUpdated: false, passwordUpdated: false });
    expect(typeof res.json.error).toBe("string");
  });

  it("parcial: el nombre queda y la contraseña falla → 207 que dice qué quedó", async () => {
    admin.passwordError = { message: "Password should be at least 10 characters.", code: "weak_password", status: 422 };
    const res = await call({ displayName: "Pedro", password: CLAVE });
    expect(res.status).toBe(207);
    expect(res.json).toMatchObject({ ok: false, nameUpdated: true, passwordUpdated: false });
    expect(String(res.json.error)).toMatch(/^No se pudo cambiar la contraseña: /);
    expect(res.text).not.toContain(CLAVE);
  });

  it("si todo lo pedido falla es 500", async () => {
    admin.passwordError = { message: "boom" };
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(500);
    expect(res.json).toMatchObject({ ok: false, nameUpdated: false, passwordUpdated: false });
  });

  it("si la base rechaza el cambio de clave por falta de permiso (el permiso venció) lo dice sin copiar el texto del proveedor", async () => {
    admin.passwordError = { message: "La contraseña de una cuenta solo la cambia la cuenta de seguridad", status: 500 };
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(500);
    expect(String(res.json.error)).toMatch(/^No se pudo cambiar la contraseña: /);
    expect(String(res.json.error)).not.toContain("solo la cambia");
  });
});

describe("PATCH /api/acceso/cuentas/[id] — T8: la contraseña va antes que el nombre y el permiso no sobra", () => {
  it("con nombre y clave, GoTrue recibe la contraseña ANTES de que se escriba el nombre", async () => {
    // El permiso de la base vence al minuto: lo único que corre entre la
    // autorización y la contraseña tiene que ser lo que no puede tardar.
    const res = await call({ displayName: "Pedro", password: CLAVE });
    expect(res.status).toBe(200);
    const iClave = llamadas.indexOf("admin:auth");
    const iNombre = llamadas.indexOf("admin:nombre");
    expect(iClave).toBeGreaterThan(-1);
    expect(iNombre).toBeGreaterThan(-1);
    expect(iClave).toBeLessThan(iNombre);
    // Y el único updateUserById anterior al nombre es el de la contraseña.
    expect(admin.authUpdates[0].attrs).toEqual({ password: CLAVE });
  });

  it("si GoTrue rechaza la contraseña, el permiso de un minuto que quedó se borra (con el cliente admin)", async () => {
    admin.passwordError = { message: "Password should be at least 10 characters.", code: "weak_password", status: 422 };
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(500);
    expect(admin.permisosBorrados).toEqual([OBJETIVO]);
    // El error que ve quien pide es el ORIGINAL (la contraseña débil), no el del borrado.
    expect(String(res.json.error)).toMatch(/demasiado débil/);
  });

  it("con nombre y clave: la clave falla, el nombre queda (207) y el permiso se borra igual", async () => {
    admin.passwordError = { message: "fetch failed" };
    const res = await call({ displayName: "Pedro", password: CLAVE });
    expect(res.status).toBe(207);
    expect(admin.permisosBorrados).toEqual([OBJETIVO]);
  });

  it("si el borrado del permiso falla: aviso en el log, y el error original no se tapa", async () => {
    admin.passwordError = { message: "boom", code: "weak_password", status: 422 };
    admin.permisoError = { message: "no se pudo borrar" };
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(500);
    expect(String(res.json.error)).toMatch(/^No se pudo cambiar la contraseña: .*demasiado débil/);
    expect(logCalls.some((c) => c[0] === "warn" && c[1] === "asesor_permiso_clave_no_borrado")).toBe(true);
    expect(res.text).not.toContain(CLAVE);
  });

  it("si la contraseña SÍ cambió, no se borra nada (el trigger ya consumió el permiso)", async () => {
    const res = await call({ password: CLAVE });
    expect(res.status).toBe(200);
    expect(admin.permisosBorrados).toEqual([]);
  });

  it("sin contraseña en el cuerpo tampoco se toca el permiso", async () => {
    await call({ displayName: "Pedro" });
    expect(admin.permisosBorrados).toEqual([]);
  });
});

describe("PATCH /api/acceso/cuentas/[id] — la contraseña no sale nunca", () => {
  it("ni en los logs, ni en la consola, ni en la respuesta, aunque GoTrue la repita en su error", async () => {
    admin.passwordError = { message: `La clave ${CLAVE} está filtrada`, code: "weak_password", status: 422 };
    // Un error sin código ni status: el motivo propio tampoco debe repetirla.
    const ok = await call({ displayName: "Pedro", password: CLAVE });
    admin.passwordError = { message: `Falló con ${CLAVE}` };
    const otro = await call({ password: CLAVE });
    const corta = await call({ password: CLAVE.slice(0, 5) });

    for (const res of [ok, otro, corta]) expect(res.text).not.toContain(CLAVE.slice(0, 5));
    expect(logCalls.length).toBeGreaterThan(0);
    const logged = JSON.stringify(logCalls);
    expect(logged).not.toContain(CLAVE);
    expect(logged).not.toContain(CLAVE.slice(0, 5));
    for (const espia of Object.values(consola)) expect(JSON.stringify(espia.mock.calls)).not.toContain(CLAVE);
  });

  it("en el camino feliz tampoco", async () => {
    await call({ displayName: "Pedro", password: CLAVE });
    expect(JSON.stringify(logCalls)).not.toContain(CLAVE);
    for (const espia of Object.values(consola)) expect(JSON.stringify(espia.mock.calls)).not.toContain(CLAVE);
  });

  it("un rechazo 403 tampoco la repite", async () => {
    base.rol = "admin";
    const res = await call({ password: CLAVE });
    expect(res.text).not.toContain(CLAVE);
    expect(JSON.stringify(logCalls)).not.toContain(CLAVE);
  });
});
