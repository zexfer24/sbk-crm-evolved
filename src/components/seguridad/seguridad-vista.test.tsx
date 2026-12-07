/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Plan "El CRM solo abre en las computadoras del negocio" (2/12/2026), T4. El
// panel que usan los dueños para aprobar y revocar computadoras. Lo que más
// importa fijar: sin `aal2` no se le pregunta nada a `acceso_panel`; un teléfono
// no se aprueba; las acciones que cortan el acceso piden confirmación; y el
// refresco de cada 15 s no le borra a nadie lo que está escribiendo.

const toastMock = vi.hoisted(() => ({ danger: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: Object.assign(vi.fn(), toastMock) };
});

const replaceMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn(), refresh: vi.fn() }),
}));

import { SeguridadVista } from "./seguridad-vista";

// ---- Datos -----------------------------------------------------------------

function equipo(extra: Record<string, unknown> = {}) {
  return {
    id: "e1",
    huella: "h1",
    codigo: "K7F3QM",
    tipo: "computadora",
    estado: "pendiente",
    nombre: null,
    navegador: "Chrome 131",
    sistema: "Windows 11",
    pedido_por: "a1",
    pedido_por_nombre: "Ana",
    creado_en: new Date(Date.now() - 2 * 60_000).toISOString(),
    visto_en: new Date(Date.now() - 60_000).toISOString(),
    ultima_ip: "190.1.2.3",
    ultimo_agente: "a1",
    ultimo_agente_nombre: "Ana",
    ...extra,
  };
}

function aprobado(extra: Record<string, unknown> = {}) {
  return equipo({
    id: "e2",
    huella: "h2",
    codigo: "9XA2TP",
    estado: "aprobado",
    nombre: "PC Mostrador 1",
    aprobado_por_nombre: "Dueño",
    aprobado_en: "2026-12-01T12:00:00Z",
    revocado_en: null,
    ...extra,
  });
}

function panelCrudo(extra: Record<string, unknown> = {}) {
  return {
    exigir: false,
    exigir_cambiado_en: "2026-12-02T10:00:00Z",
    inactividad_minutos: 30,
    sin_equipo_7d: [{ id: "a1", nombre: "Ana" }],
    pendientes: [equipo()],
    equipos: [aprobado()],
    cuentas: [
      { id: "a1", nombre: "Ana", rol: "agent", en_reparto: true, bloqueada: false, chats_abiertos: 3 },
      { id: "s1", nombre: "Dueño", rol: "seguridad", en_reparto: false, bloqueada: false, chats_abiertos: 0 },
    ],
    eventos: [
      {
        id: 7,
        en: "2026-12-02T15:00:00Z",
        actor: "s1",
        actor_nombre: "Dueño",
        accion: "aprobar_equipo",
        equipo_id: "e2",
        equipo_nombre: "PC Mostrador 1",
        agent_id: null,
        agent_nombre: null,
        detalle: {},
      },
      {
        id: 6,
        en: "2026-12-02T14:00:00Z",
        actor: "s1",
        actor_nombre: "Dueño",
        accion: "accion_del_futuro",
        equipo_id: null,
        equipo_nombre: null,
        agent_id: null,
        agent_nombre: null,
        detalle: {},
      },
    ],
    ...extra,
  };
}

type Respuesta = { data?: unknown; error?: { code?: string; message: string } | null };

function crearSupabase(inicial: Respuesta | (() => Promise<Respuesta>) = { data: panelCrudo() }) {
  let panel: Respuesta | (() => Promise<Respuesta>) = inicial;
  const rpc = vi.fn(async (nombre: string) => {
    if (nombre === "acceso_panel") {
      const r = typeof panel === "function" ? await panel() : panel;
      return { data: r.data ?? null, error: r.error ?? null };
    }
    return { data: {}, error: null };
  });
  const auth = {
    signOut: vi.fn(async () => ({ error: null })),
    mfa: {
      listFactors: vi.fn(async () => ({ data: { totp: [{ id: "f1", status: "verified" }] }, error: null })),
      challengeAndVerify: vi.fn(async () => ({ data: {}, error: null })),
    },
  };
  return {
    supabase: { rpc, auth } as never,
    rpc,
    auth,
    ponerPanel(r: Respuesta | (() => Promise<Respuesta>)) {
      panel = r;
    },
  };
}

function llamadasAPanel(rpc: ReturnType<typeof vi.fn>) {
  return rpc.mock.calls.filter((c) => c[0] === "acceso_panel").length;
}

async function vaciar() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

function usuario() {
  return userEvent.setup({ delay: null, pointerEventsCheck: 0 });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("plazo de inactividad", () => {
  it("muestra el plazo vigente y guarda un número entero permitido", async () => {
    const { supabase, rpc, ponerPanel } = crearSupabase();
    const u = usuario();
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={supabase} />);
    await vaciar();

    const campo = screen.getByLabelText<HTMLInputElement>("Minutos de inactividad");
    const guardar = screen.getByRole<HTMLButtonElement>("button", { name: "Guardar plazo" });
    expect(campo.value).toBe("30");
    expect(guardar.disabled).toBe(true);

    await u.clear(campo);
    await u.type(campo, "721");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(guardar.disabled).toBe(true);
    expect(rpc).not.toHaveBeenCalledWith("acceso_cambiar_inactividad", expect.anything());

    await u.clear(campo);
    await u.type(campo, "45");
    ponerPanel({ data: panelCrudo({ inactividad_minutos: 45 }) });
    await u.click(guardar);
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_cambiar_inactividad", { p_minutos: 45 });
    expect(toastMock.success).toHaveBeenCalledWith("Plazo de inactividad actualizado.");
    expect(campo.value).toBe("45");
    expect(guardar.disabled).toBe(true);
  });

  it("conserva la edición en un refresco y cuando falla el guardado", async () => {
    vi.useFakeTimers();
    const { supabase, rpc } = crearSupabase();
    rpc.mockImplementation(async (nombre: string) => {
      if (nombre === "acceso_panel") return { data: panelCrudo({ inactividad_minutos: 30 }), error: null };
      return { data: null, error: { code: "22023", message: "No se pudo guardar el plazo." } };
    });
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={supabase} />);
    await vaciar();
    const campo = screen.getByLabelText<HTMLInputElement>("Minutos de inactividad");
    fireEvent.change(campo, { target: { value: "45" } });

    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(campo.value).toBe("45");

    fireEvent.click(screen.getByRole("button", { name: "Guardar plazo" }));
    await vaciar();
    expect(toastMock.danger).toHaveBeenCalledWith("No se pudo guardar el plazo.");
    expect(campo.value).toBe("45");
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
});

// ---- Puerta del segundo factor ---------------------------------------------

describe("segundo factor", () => {
  it("sin aal2 no se llama a acceso_panel y se pide el código", async () => {
    const { supabase, rpc } = crearSupabase();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    await vaciar();
    expect(screen.getByLabelText(/código de 6 dígitos/i)).toBeTruthy();
    expect(llamadasAPanel(rpc)).toBe(0);
    expect(screen.queryByText("Por aprobar")).toBeNull();
  });

  it("el campo del código es numérico y de un solo uso", () => {
    const { supabase } = crearSupabase();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    const campo = screen.getByLabelText(/código de 6 dígitos/i);
    expect(campo.getAttribute("inputmode")).toBe("numeric");
    expect(campo.getAttribute("autocomplete")).toBe("one-time-code");
  });

  it("verifica el código con el factor de la cuenta y recién después carga el panel", async () => {
    const { supabase, rpc, auth } = crearSupabase();
    const u = usuario();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    await u.type(screen.getByLabelText(/código de 6 dígitos/i), "123456");
    await u.click(screen.getByRole("button", { name: "Verificar" }));
    await vaciar();
    expect(auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
    expect(llamadasAPanel(rpc)).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Por aprobar")).toBeTruthy();
  });

  it("un código malo da un error legible, sin revelar nada, y no carga el panel", async () => {
    const { supabase, rpc, auth } = crearSupabase();
    auth.mfa.challengeAndVerify.mockResolvedValueOnce({ data: null, error: { message: "Invalid TOTP code entered" } } as never);
    const u = usuario();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    await u.type(screen.getByLabelText(/código de 6 dígitos/i), "000000");
    await u.click(screen.getByRole("button", { name: "Verificar" }));
    await vaciar();
    const alerta = screen.getByRole("alert");
    expect(alerta.textContent).toMatch(/código/i);
    expect(alerta.textContent).not.toMatch(/Invalid TOTP/);
    expect(llamadasAPanel(rpc)).toBe(0);
  });

  it("una cuenta sin segundo factor verificado dice que se creó mal", async () => {
    const { supabase, auth } = crearSupabase();
    auth.mfa.listFactors.mockResolvedValueOnce({ data: { totp: [] }, error: null } as never);
    const u = usuario();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    await u.type(screen.getByLabelText(/código de 6 dígitos/i), "123456");
    await u.click(screen.getByRole("button", { name: "Verificar" }));
    await vaciar();
    expect(screen.getByRole("alert").textContent).toMatch(/se creó mal/i);
    expect(screen.getByRole("alert").textContent).toMatch(/administrador del servidor/i);
    expect(auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("con aal2 pero 12 horas vencidas (42501) vuelve a pedir el código", async () => {
    const { supabase } = crearSupabase({ error: { code: "42501", message: "vencido" } });
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={supabase} />);
    await vaciar();
    expect(screen.getByLabelText(/código de 6 dígitos/i)).toBeTruthy();
  });

  it("T8: si el 42501 es porque la contraseña cambió (sesion_cerrada), cierra la sesión local y va a /login en vez de pedir el código", async () => {
    // Otra pestaña de la cuenta de seguridad: su contraseña se cambió desde la
    // primera, el token de esta quedó cerrado y ni el código lo reabre.
    const { supabase, rpc, auth } = crearSupabase({ error: { code: "42501", message: "cerrada" } });
    rpc.mockImplementation(async (nombre: string) => {
      if (nombre === "acceso_panel") return { data: null, error: { code: "42501", message: "cerrada" } };
      if (nombre === "estado_de_acceso") {
        return {
          data: {
            agent_id: "s1",
            session_id: "11111111-1111-4111-8111-111111111111",
            rol: "seguridad",
            exigir: false,
            permitido: false,
            motivo: "sesion_cerrada",
            codigo: null,
            valido_hasta: null,
          },
          error: null,
        };
      }
      return { data: {}, error: null };
    });
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={supabase} />);
    await vaciar();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(replaceMock).toHaveBeenCalledWith("/login");
    expect(screen.queryByLabelText(/código de 6 dígitos/i)).toBeNull();
  });

  it("Salir cierra solo esta sesión y vuelve al login", async () => {
    const { supabase, auth } = crearSupabase();
    const u = usuario();
    render(<SeguridadVista nivelInicial="aal1" agenteActualId="s1" supabase={supabase} />);
    await u.click(screen.getByRole("button", { name: "Salir" }));
    await vaciar();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(replaceMock).toHaveBeenCalledWith("/login");
  });
});

// ---- Panel -------------------------------------------------------------------

describe("panel con aal2", () => {
  async function abrir(respuesta?: Respuesta) {
    const s = crearSupabase(respuesta);
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={s.supabase} />);
    await vaciar();
    return s;
  }

  it("pinta las seis secciones en orden", async () => {
    await abrir();
    const titulos = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.replace(/\s*\(.*\)$/, ""));
    expect(titulos).toEqual([
      "Cerrar sesión por inactividad",
      "Exigir equipo autorizado",
      "Por aprobar",
      "Equipos",
      "Cuentas",
      "Historial",
    ]);
  });

  it("muestra el código con guion y el recordatorio de aprobar solo con el código leído", async () => {
    await abrir();
    expect(screen.getByText("K7F-3QM")).toBeTruthy();
    expect(screen.getByText(/Aprueba solo si alguien te lee este código desde esa computadora/)).toBeTruthy();
  });

  it("un teléfono o tableta no tiene botón Aprobar", async () => {
    await abrir({ data: panelCrudo({ pendientes: [equipo({ tipo: "movil", codigo: "9XA2TP", id: "m1", sistema: "Android 14" })] }) });
    const fila = screen.getByRole("listitem", { name: /9XA-2TP/ });
    expect(within(fila).getByText(/Teléfono o tableta: no se puede aprobar/)).toBeTruthy();
    expect(within(fila).queryByRole("button", { name: "Aprobar" })).toBeNull();
  });

  it("aprobar manda el id y el nombre recortado, y está deshabilitado sin nombre", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    const fila = screen.getByRole("listitem", { name: /K7F-3QM/ });
    const aprobar = within(fila).getByRole("button", { name: "Aprobar" });
    expect((aprobar as HTMLButtonElement).disabled).toBe(true);
    await u.type(within(fila).getByLabelText(/Nombre para la computadora K7F-3QM/), "  PC Caja 2  ");
    expect((within(fila).getByRole("button", { name: "Aprobar" }) as HTMLButtonElement).disabled).toBe(false);
    await u.click(within(fila).getByRole("button", { name: "Aprobar" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_aprobar_equipo", { p_equipo_id: "e1", p_nombre: "PC Caja 2" });
    expect(toastMock.success).toHaveBeenCalled();
  });

  it("si la base rechaza la acción, muestra su mensaje tal cual", async () => {
    const s = await abrir();
    s.rpc.mockImplementation(async (nombre: string) =>
      nombre === "acceso_panel"
        ? { data: panelCrudo(), error: null }
        : { data: null, error: { code: "P0001", message: "Ese equipo ya no existe." } },
    );
    const u = usuario();
    const fila = screen.getByRole("listitem", { name: /K7F-3QM/ });
    await u.type(within(fila).getByLabelText(/Nombre para la computadora/), "PC");
    await u.click(within(fila).getByRole("button", { name: "Aprobar" }));
    await vaciar();
    expect(toastMock.danger).toHaveBeenCalledWith("Ese equipo ya no existe.");
  });

  it("encender sin equipos aprobados está deshabilitado y explica por qué", async () => {
    await abrir({ data: panelCrudo({ equipos: [] }) });
    const boton = screen.getByRole("button", { name: "Encender la exigencia" }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(screen.getByText(/Aprueba al menos una computadora/)).toBeTruthy();
  });

  it("encender pide confirmación, muestra antes a quién deja afuera y recién al confirmar llama a la base", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Encender la exigencia" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText(/entraron esta semana sin equipo aprobado y no podrán entrar/i)).toBeTruthy();
    expect(within(dialogo).getByText("Ana")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("acceso_exigir", expect.anything());
    await u.click(within(dialogo).getByRole("button", { name: "Encender" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_exigir", { p_exigir: true });
  });

  it("cancelar la confirmación de encender no toca la base", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Encender la exigencia" }));
    await u.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    await vaciar();
    expect(rpc).not.toHaveBeenCalledWith("acceso_exigir", expect.anything());
  });

  it("apagar también confirma", async () => {
    const { rpc } = await abrir({ data: panelCrudo({ exigir: true }) });
    const u = usuario();
    expect(screen.getByText("Encendido")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Apagar la exigencia" }));
    expect(rpc).not.toHaveBeenCalledWith("acceso_exigir", expect.anything());
    await u.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Apagar" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_exigir", { p_exigir: false });
  });

  it("T8: una computadora aprobada muestra también la última IP desde la que se vio", async () => {
    await abrir({ data: panelCrudo({ equipos: [aprobado({ ultima_ip: "190.1.2.3" })] }) });
    const fila = screen.getByRole("listitem", { name: "Equipo PC Mostrador 1" });
    expect(within(fila).getByText(/Última persona: Ana/).textContent).toContain("IP 190.1.2.3");
  });

  it("T8: sin IP conocida no se escribe «IP» vacío", async () => {
    await abrir({ data: panelCrudo({ equipos: [aprobado({ ultima_ip: null })] }) });
    const fila = screen.getByRole("listitem", { name: "Equipo PC Mostrador 1" });
    expect(within(fila).getByText(/Última persona: Ana/).textContent).not.toMatch(/IP/);
  });

  it("revocar confirma con el aviso de que saldrán en un minuto", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText(/saldrá en un minuto/i)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("acceso_revocar_equipo", expect.anything());
    await u.click(within(dialogo).getByRole("button", { name: "Revocar" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_revocar_equipo", { p_equipo_id: "e2" });
  });

  it("F3: revocar el ÚNICO equipo aprobado con la exigencia encendida avisa que nadie podrá entrar y pide «Revocar de todas formas»", async () => {
    const { rpc } = await abrir({ data: panelCrudo({ exigir: true }) });
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    const dialogo = screen.getByRole("dialog");
    expect(
      within(dialogo).getByText(
        "Es la única computadora aprobada y la exigencia está encendida: nadie podrá entrar al CRM hasta que apruebes otra.",
      ),
    ).toBeTruthy();
    expect(within(dialogo).queryByRole("button", { name: "Revocar" })).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith("acceso_revocar_equipo", expect.anything());
    await u.click(within(dialogo).getByRole("button", { name: "Revocar de todas formas" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_revocar_equipo", { p_equipo_id: "e2" });
  });

  it("F3: con la exigencia encendida pero DOS equipos aprobados, la confirmación es la de siempre", async () => {
    await abrir({
      data: panelCrudo({ exigir: true, equipos: [aprobado(), aprobado({ id: "e3", huella: "h3", nombre: "PC Caja 2" })] }),
    });
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText(/saldrá en un minuto/i)).toBeTruthy();
    expect(within(dialogo).queryByText(/única computadora aprobada/)).toBeNull();
    expect(within(dialogo).getByRole("button", { name: "Revocar" })).toBeTruthy();
    expect(within(dialogo).queryByRole("button", { name: "Revocar de todas formas" })).toBeNull();
  });

  it("F3: el único equipo aprobado con la exigencia APAGADA también confirma como siempre", async () => {
    await abrir({ data: panelCrudo({ exigir: false }) });
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).queryByText(/única computadora aprobada/)).toBeNull();
    expect(within(dialogo).getByRole("button", { name: "Revocar" })).toBeTruthy();
  });

  it("un equipo revocado ofrece Volver a aprobar", async () => {
    const { rpc } = await abrir({ data: panelCrudo({ equipos: [aprobado({ estado: "revocado", revocado_en: "2026-12-02T09:00:00Z" })] }) });
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Volver a aprobar PC Mostrador 1" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_aprobar_equipo", { p_equipo_id: "e2", p_nombre: "PC Mostrador 1" });
  });

  it("renombrar manda el nombre nuevo", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Renombrar PC Mostrador 1" }));
    const campo = screen.getByLabelText("Nuevo nombre de PC Mostrador 1");
    await u.clear(campo);
    await u.type(campo, "Caja 1");
    await u.click(screen.getByRole("button", { name: "Guardar nombre" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_renombrar_equipo", { p_equipo_id: "e2", p_nombre: "Caja 1" });
  });

  it("bloquear confirma diciendo cuántos chats se quedan sin dueño", async () => {
    const { rpc } = await abrir();
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Bloquear a Ana" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText(/3 chats abiertos/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("acceso_bloquear_cuenta", expect.anything());
    await u.click(within(dialogo).getByRole("button", { name: "Bloquear" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_bloquear_cuenta", { p_agent_id: "a1", p_bloquear: true });
  });

  it("desbloquear avisa que no devuelve los chats ni el reparto", async () => {
    const { rpc } = await abrir({
      data: panelCrudo({
        cuentas: [{ id: "a1", nombre: "Ana", rol: "agent", en_reparto: false, bloqueada: true, chats_abiertos: 0 }],
      }),
    });
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Desbloquear a Ana" }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText(/no le devuelve sus chats ni la pone de nuevo en el reparto/i)).toBeTruthy();
    await u.click(within(dialogo).getByRole("button", { name: "Desbloquear" }));
    await vaciar();
    expect(rpc).toHaveBeenCalledWith("acceso_bloquear_cuenta", { p_agent_id: "a1", p_bloquear: false });
  });

  it("las cuentas de seguridad se marcan y no se pueden bloquear", async () => {
    await abrir();
    expect(screen.queryByRole("button", { name: "Bloquear a Dueño" })).toBeNull();
    expect(screen.getByText("Seguridad")).toBeTruthy();
  });

  it("el historial habla en español y una acción desconocida sale cruda sin romper", async () => {
    await abrir();
    expect(screen.getByText("Dueño aprobó el equipo «PC Mostrador 1».")).toBeTruthy();
    expect(screen.getByText("accion_del_futuro")).toBeTruthy();
  });

  it("una respuesta con la forma rota se ve como error, no como panel vacío", async () => {
    await abrir({ data: { exigir: true } });
    expect(screen.getByRole("alert").textContent).toMatch(/llegó incompleto/);
    expect(screen.queryByText("Por aprobar")).toBeNull();
  });
});

// ---- Refresco ------------------------------------------------------------------

describe("refresco cada 15 s", () => {
  async function avanzar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function abrirConReloj(respuesta?: Respuesta | (() => Promise<Respuesta>)) {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const s = crearSupabase(respuesta);
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={s.supabase} />);
    await avanzar(0);
    return s;
  }

  it("vuelve a pedir el panel cada 15 s", async () => {
    const { rpc } = await abrirConReloj();
    expect(llamadasAPanel(rpc)).toBe(1);
    await avanzar(15_000);
    expect(llamadasAPanel(rpc)).toBe(2);
    await avanzar(15_000);
    expect(llamadasAPanel(rpc)).toBe(3);
  });

  it("no refresca con la pestaña oculta y refresca al volver", async () => {
    const { rpc } = await abrirConReloj();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await avanzar(30_000);
    expect(llamadasAPanel(rpc)).toBe(1);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await avanzar(0);
    expect(llamadasAPanel(rpc)).toBe(2);
  });

  it("no solapa: si el refresco anterior sigue en vuelo, el siguiente tick espera", async () => {
    let soltar: (r: Respuesta) => void = () => {};
    const { rpc, ponerPanel } = await abrirConReloj();
    ponerPanel(() => new Promise<Respuesta>((r) => { soltar = r; }));
    await avanzar(15_000);
    expect(llamadasAPanel(rpc)).toBe(2);
    await avanzar(15_000);
    expect(llamadasAPanel(rpc)).toBe(2);
    soltar({ data: panelCrudo() });
    await avanzar(0);
    await avanzar(15_000);
    expect(llamadasAPanel(rpc)).toBe(3);
  });

  it("un refresco no borra el nombre que alguien está escribiendo", async () => {
    await abrirConReloj();
    const campo = screen.getByLabelText(/Nombre para la computadora K7F-3QM/) as HTMLInputElement;
    fireEvent.change(campo, { target: { value: "PC Mostr" } });
    expect(campo.value).toBe("PC Mostr");
    await avanzar(15_000);
    expect((screen.getByLabelText(/Nombre para la computadora K7F-3QM/) as HTMLInputElement).value).toBe("PC Mostr");
  });

  it("un refresco no cierra una confirmación abierta", async () => {
    await abrirConReloj();
    fireEvent.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await avanzar(15_000);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("si el refresco falla conserva lo que había y avisa desde hace cuánto", async () => {
    const { ponerPanel } = await abrirConReloj();
    ponerPanel({ error: { code: "08006", message: "sin conexión" } });
    await avanzar(15_000);
    expect(screen.getByText("K7F-3QM")).toBeTruthy();
    expect(screen.getByText(/Sin actualizar desde hace/)).toBeTruthy();
    // Y vuelve a la normalidad cuando responde.
    ponerPanel({ data: panelCrudo() });
    await avanzar(15_000);
    expect(screen.queryByText(/Sin actualizar desde hace/)).toBeNull();
  });

  it("si el refresco da 42501 pide el código", async () => {
    const { ponerPanel } = await abrirConReloj();
    ponerPanel({ error: { code: "42501", message: "vencido" } });
    await avanzar(15_000);
    expect(screen.getByLabelText(/código de 6 dígitos/i)).toBeTruthy();
    expect(screen.queryByText("Por aprobar")).toBeNull();
  });

  it("descarta una respuesta que salió antes de una acción propia", async () => {
    let soltar: (r: Respuesta) => void = () => {};
    const { ponerPanel } = await abrirConReloj();
    // Un refresco queda en vuelo con el panel VIEJO...
    ponerPanel(() => new Promise<Respuesta>((r) => { soltar = r; }));
    await avanzar(15_000);
    // ...la persona revoca el equipo (la base ya lo tiene revocado)...
    ponerPanel({ data: panelCrudo({ equipos: [aprobado({ estado: "revocado" })] }) });
    fireEvent.click(screen.getByRole("button", { name: "Revocar PC Mostrador 1" }));
    await avanzar(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revocar" }));
    await avanzar(0);
    await avanzar(0);
    expect(screen.getByRole("button", { name: "Volver a aprobar PC Mostrador 1" })).toBeTruthy();
    // ...y recién entonces llega la respuesta vieja: no puede pisar lo nuevo.
    await act(async () => {
      soltar({ data: panelCrudo() });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("button", { name: "Volver a aprobar PC Mostrador 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revocar PC Mostrador 1" })).toBeNull();
  });
});

// ---- Editar nombre o clave (T7) -------------------------------------------------

describe("editar nombre o clave de una cuenta", () => {
  const cuentas = [
    { id: "a1", nombre: "Ana", rol: "agent", en_reparto: true, bloqueada: false, chats_abiertos: 0 },
    { id: "s1", nombre: "Dueño", rol: "seguridad", en_reparto: false, bloqueada: false, chats_abiertos: 0 },
    { id: "s2", nombre: "Respaldo", rol: "seguridad", en_reparto: false, bloqueada: false, chats_abiertos: 0 },
  ];
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function abrirConCuentas() {
    const s = crearSupabase({ data: panelCrudo({ cuentas }) });
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={s.supabase} />);
    await vaciar();
    return s;
  }

  it("cada cuenta común y la propia de seguridad tienen el botón; la otra de seguridad solo la nota del script", async () => {
    await abrirConCuentas();
    expect(screen.getByRole("button", { name: "Editar nombre o clave de Ana" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Editar nombre o clave de Dueño" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Editar nombre o clave de Respaldo" })).toBeNull();
    expect(screen.getAllByText("Solo con el script del servidor")).toHaveLength(1);
  });

  it("un 403 de la ruta devuelve al pedido de código", async () => {
    await abrirConCuentas();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Solo la cuenta de seguridad, con su código vigente, puede cambiar cuentas." }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    );
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Editar nombre o clave de Ana" }));
    const dialogo = await screen.findByRole("dialog");
    const campo = within(dialogo).getByLabelText("Nombre visible");
    await u.clear(campo);
    await u.type(campo, "Ana María");
    await u.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await vaciar();
    expect(fetchMock).toHaveBeenCalledWith("/api/acceso/cuentas/a1", expect.objectContaining({ method: "PATCH" }));
    expect(screen.getByLabelText(/código de 6 dígitos/i)).toBeTruthy();
    expect(screen.queryByText("Por aprobar")).toBeNull();
  });

  it("guardar con éxito vuelve a pedir el panel", async () => {
    const { rpc } = await abrirConCuentas();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, nameUpdated: true, passwordUpdated: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const antes = llamadasAPanel(rpc);
    const u = usuario();
    await u.click(screen.getByRole("button", { name: "Editar nombre o clave de Ana" }));
    const dialogo = await screen.findByRole("dialog");
    const campo = within(dialogo).getByLabelText("Nombre visible");
    await u.clear(campo);
    await u.type(campo, "Ana María");
    await u.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await vaciar();
    expect(llamadasAPanel(rpc)).toBeGreaterThan(antes);
  });

  describe("clave propia cambiada", () => {
    async function cambiarClavePropia(signOutFalla: "no" | "error" | "rechaza") {
      const s = await abrirConCuentas();
      if (signOutFalla === "error") s.auth.signOut.mockResolvedValueOnce({ error: { message: "sesión ya muerta" } } as never);
      if (signOutFalla === "rechaza") s.auth.signOut.mockRejectedValueOnce(new Error("sesión ya muerta"));
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, nameUpdated: false, passwordUpdated: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      const antes = llamadasAPanel(s.rpc);
      const u = usuario();
      await u.click(screen.getByRole("button", { name: "Editar nombre o clave de Dueño" }));
      const dialogo = await screen.findByRole("dialog");
      await u.type(within(dialogo).getByLabelText("Contraseña nueva"), "clave-propia-12");
      await u.type(within(dialogo).getByLabelText("Confirmar contraseña"), "clave-propia-12");
      await u.click(within(dialogo).getByRole("button", { name: "Guardar" }));
      await vaciar();
      return { ...s, antes };
    }

    it("cierra la sesión local y va a /login sin volver a pedir el panel ni el código", async () => {
      const { auth, rpc, antes } = await cambiarClavePropia("no");
      expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(replaceMock).toHaveBeenCalledWith("/login");
      expect(llamadasAPanel(rpc)).toBe(antes);
      expect(screen.queryByLabelText(/código de 6 dígitos/i)).toBeNull();
    });

    it.each(["error", "rechaza"] as const)("llega a /login aunque signOut falle (%s)", async (falla) => {
      const { auth } = await cambiarClavePropia(falla);
      expect(auth.signOut).toHaveBeenCalled();
      expect(replaceMock).toHaveBeenCalledWith("/login");
    });
  });

  it("el refresco de 15 s no borra lo que se está escribiendo en el modal", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const s = crearSupabase({ data: panelCrudo({ cuentas }) });
    render(<SeguridadVista nivelInicial="aal2" agenteActualId="s1" supabase={s.supabase} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole("button", { name: "Editar nombre o clave de Ana" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const clave = within(screen.getByRole("dialog")).getByLabelText("Contraseña nueva");
    fireEvent.change(clave, { target: { value: "clave-a-medias" } });

    const antes = llamadasAPanel(s.rpc);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(llamadasAPanel(s.rpc)).toBeGreaterThan(antes);
    expect(within(screen.getByRole("dialog")).getByLabelText("Contraseña nueva")).toHaveProperty("value", "clave-a-medias");
  });
});
