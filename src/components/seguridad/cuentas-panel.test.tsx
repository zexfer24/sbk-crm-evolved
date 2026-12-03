/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "@heroui/react";
import { EditarCuenta } from "./cuentas-panel";
import type { CuentaDelPanel } from "@/lib/acceso/panel-data";

/**
 * T7, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026):
 * «Editar nombre o clave» vive en «Cuentas» de `/seguridad` y reemplaza a la
 * pestaña «Equipo» de Control IA (T6, "Ronda del cliente", 30/9/2026). El modal
 * valida campo por campo con `validateAgentAccountDraft` y manda a
 * `PATCH /api/acceso/cuentas/[id]` SOLO lo que cambió: una clave vacía no viaja.
 */

vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: { ...real.toast, danger: vi.fn(), success: vi.fn(), warning: vi.fn() } };
});

const CLAVE = "clave-larga-1";

function cuenta(extra: Partial<CuentaDelPanel> = {}): CuentaDelPanel {
  return { id: "a-1", nombre: "María", rol: "agent", enReparto: true, bloqueada: false, chatsAbiertos: 0, ...extra };
}

const fetchMock = vi.fn();
const onRequiereCodigo = vi.fn();
const onGuardado = vi.fn();
const onClavePropiaCambiada = vi.fn();

function responder(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
}

function montar(c: CuentaDelPanel = cuenta(), agenteActualId = "s-1") {
  const r = render(
    <EditarCuenta cuenta={c} agenteActualId={agenteActualId} onRequiereCodigo={onRequiereCodigo} onGuardado={onGuardado} onClavePropiaCambiada={onClavePropiaCambiada} />,
  );
  return {
    ...r,
    user: userEvent.setup({ delay: null, pointerEventsCheck: 0 }),
    repintar: (nueva: CuentaDelPanel) =>
      r.rerender(
        <EditarCuenta cuenta={nueva} agenteActualId={agenteActualId} onRequiereCodigo={onRequiereCodigo} onGuardado={onGuardado} onClavePropiaCambiada={onClavePropiaCambiada} />,
      ),
  };
}

async function abrir(user: ReturnType<typeof userEvent.setup>, nombre = "María") {
  await user.click(screen.getByRole("button", { name: `Editar nombre o clave de ${nombre}` }));
  return screen.findByRole("dialog");
}

function guardar(dialogo: HTMLElement) {
  return within(dialogo).getByRole("button", { name: "Guardar" });
}

function cuerpoEnviado(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(String(init.body));
}

async function escribirClave(user: ReturnType<typeof userEvent.setup>, dialogo: HTMLElement, clave = CLAVE) {
  await user.type(within(dialogo).getByLabelText("Contraseña nueva"), clave);
  await user.type(within(dialogo).getByLabelText("Confirmar contraseña"), clave);
}

beforeEach(() => {
  fetchMock.mockReset();
  onRequiereCodigo.mockReset();
  onGuardado.mockReset();
  onClavePropiaCambiada.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.danger).mockReset();
  vi.mocked(toast.warning).mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EditarCuenta — quién tiene botón", () => {
  it("una cuenta común tiene «Editar nombre o clave»", () => {
    montar();
    expect(screen.getByRole("button", { name: "Editar nombre o clave de María" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar nombre o clave de María" })).toHaveTextContent("Editar nombre o clave");
  });

  it("la otra cuenta de seguridad no tiene botón: solo la nota del script", () => {
    montar(cuenta({ id: "s-2", nombre: "Respaldo", rol: "seguridad" }), "s-1");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Solo con el script del servidor")).toBeInTheDocument();
  });

  it("la cuenta de seguridad propia SÍ tiene botón", () => {
    montar(cuenta({ id: "s-1", nombre: "Dueño", rol: "seguridad" }), "s-1");
    expect(screen.getByRole("button", { name: "Editar nombre o clave de Dueño" })).toBeInTheDocument();
    expect(screen.queryByText("Solo con el script del servidor")).toBeNull();
  });
});

describe("EditarCuenta — modal", () => {
  it("abre con el nombre precargado y, sin cambios, Guardar está deshabilitado", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    expect(within(dialogo).getByLabelText("Nombre visible")).toHaveValue("María");
    expect(guardar(dialogo)).toBeDisabled();
  });

  it("F3: avisa desde que abre que cambiar la clave no saca a nadie: primero se bloquea la cuenta", async () => {
    // Revisión de seguridad del 2/12/2026: el permiso de clave es por cuenta y, con
    // la sesión abierta o un correo SMTP activo, quien se fue puede ponerse otra
    // clave. La salida es «Bloquear cuenta»; el aviso va visible sin escribir nada.
    const { user } = montar();
    const dialogo = await abrir(user);
    expect(
      within(dialogo).getByText("Si esta persona ya no trabaja aquí, primero bloquea la cuenta: cambiar la clave no basta."),
    ).toBeInTheDocument();
  });

  it("F3: en la cuenta propia no hay nadie a quien bloquear, así que el aviso no sale", async () => {
    const { user } = montar(cuenta({ id: "s-1", nombre: "Dueño", rol: "seguridad" }), "s-1");
    const dialogo = await abrir(user, "Dueño");
    expect(within(dialogo).queryByText(/primero bloquea la cuenta/)).toBeNull();
  });

  it("los campos de clave son autoComplete new-password y de tipo password", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    for (const etiqueta of ["Contraseña nueva", "Confirmar contraseña"]) {
      const campo = within(dialogo).getByLabelText(etiqueta);
      expect(campo).toHaveAttribute("autocomplete", "new-password");
      expect(campo).toHaveAttribute("type", "password");
    }
  });

  it("una confirmación distinta muestra el error y no llama a la ruta", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    await user.type(within(dialogo).getByLabelText("Contraseña nueva"), "clave-larga-1");
    await user.type(within(dialogo).getByLabelText("Confirmar contraseña"), "clave-larga-2");
    await user.click(guardar(dialogo));

    expect(await within(dialogo).findByText("Las contraseñas no coinciden.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("una clave de 7 caracteres muestra su error", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    await escribirClave(user, dialogo, "1234567");
    await user.click(guardar(dialogo));

    expect(await within(dialogo).findByText("La contraseña debe tener al menos 8 caracteres.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("un nombre vacío muestra su error", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    await user.clear(within(dialogo).getByLabelText("Nombre visible"));
    await user.click(guardar(dialogo));

    expect(await within(dialogo).findByText("El nombre visible no puede quedar vacío.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("solo el nombre: manda el PATCH a la ruta nueva SIN clave y refresca el panel", async () => {
    responder(200, { ok: true, nameUpdated: true, passwordUpdated: false });
    const { user } = montar();
    const dialogo = await abrir(user);
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "María José");
    await user.click(guardar(dialogo));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/acceso/cuentas/a-1");
    expect(init.method).toBe("PATCH");
    expect(cuerpoEnviado()).toEqual({ displayName: "María José" });
    expect("password" in cuerpoEnviado()).toBe(false);
    await waitFor(() => expect(onGuardado).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("solo la clave: no manda el nombre", async () => {
    responder(200, { ok: true, nameUpdated: false, passwordUpdated: true });
    const { user } = montar();
    const dialogo = await abrir(user);
    await escribirClave(user, dialogo);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(cuerpoEnviado()).toEqual({ password: CLAVE });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("nombre y clave: manda los dos", async () => {
    responder(200, { ok: true, nameUpdated: true, passwordUpdated: true });
    const { user } = montar();
    const dialogo = await abrir(user);
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "Mari");
    await escribirClave(user, dialogo);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(cuerpoEnviado()).toEqual({ displayName: "Mari", password: CLAVE });
  });

  it("avisa que se cerrará la sesión de la cuenta solo cuando hay una clave nueva", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    expect(within(dialogo).queryByText(/Se cerrará/)).toBeNull();
    await user.type(within(dialogo).getByLabelText("Contraseña nueva"), "x");
    expect(
      within(dialogo).getByText("Se cerrará su sesión y tendrá que entrar con la clave nueva."),
    ).toBeInTheDocument();
  });

  it("la cuenta de seguridad propia lee «Se cerrará tu sesión»", async () => {
    const { user } = montar(cuenta({ id: "s-1", nombre: "Dueño", rol: "seguridad" }), "s-1");
    const dialogo = await abrir(user, "Dueño");
    await user.type(within(dialogo).getByLabelText("Contraseña nueva"), "x");
    expect(within(dialogo).getByText(/Se cerrará tu sesión/)).toBeInTheDocument();
    expect(within(dialogo).queryByText(/Se cerrará su sesión/)).toBeNull();
  });

  it("un 207 dice qué quedó y qué no, sin cerrar el modal; el segundo intento solo reenvía lo que falló", async () => {
    responder(207, {
      ok: false,
      nameUpdated: true,
      passwordUpdated: false,
      error: "No se pudo cambiar la contraseña: el servicio de acceso la considera demasiado débil.",
    });
    const { user } = montar();
    const dialogo = await abrir(user);
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "Mari");
    await escribirClave(user, dialogo);
    await user.click(guardar(dialogo));

    const aviso = await within(dialogo).findByText(/El nombre visible se guardó/);
    expect(aviso).toHaveTextContent("demasiado débil");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onGuardado).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();

    // Segundo intento: el nombre ya quedó, solo viaja la clave.
    responder(200, { ok: true, nameUpdated: false, passwordUpdated: true });
    await user.click(guardar(dialogo));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ password: CLAVE });
  });

  it("un 403 cierra el modal, borra las claves y vuelve a pedir el código", async () => {
    responder(403, { error: "Solo la cuenta de seguridad, con su código vigente, puede cambiar cuentas." });
    const { user } = montar();
    const dialogo = await abrir(user);
    await escribirClave(user, dialogo);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(onRequiereCodigo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onGuardado).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();

    // Al reabrir, nada quedó escrito.
    const otra = await abrir(user);
    expect(within(otra).getByLabelText("Contraseña nueva")).toHaveValue("");
    expect(within(otra).getByLabelText("Confirmar contraseña")).toHaveValue("");
  });

  it("otro error de la ruta se muestra y no refresca ni cierra", async () => {
    responder(500, { error: "No se pudo verificar el permiso." });
    const { user } = montar();
    const dialogo = await abrir(user);
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "Mari");
    await user.click(guardar(dialogo));

    await waitFor(() => expect(toast.danger).toHaveBeenCalledWith("No se pudo verificar el permiso."));
    expect(onGuardado).not.toHaveBeenCalled();
    expect(onRequiereCodigo).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("el botón de mostrar cambia el tipo de los dos campos de clave", async () => {
    const { user } = montar();
    const dialogo = await abrir(user);
    const nueva = within(dialogo).getByLabelText("Contraseña nueva");
    const confirmar = within(dialogo).getByLabelText("Confirmar contraseña");
    await user.click(within(dialogo).getByRole("button", { name: "Mostrar contraseñas" }));
    expect(nueva).toHaveAttribute("type", "text");
    expect(confirmar).toHaveAttribute("type", "text");
  });

  it("al cerrar el modal se borran las claves escritas", async () => {
    const { user } = montar();
    let dialogo = await abrir(user);
    await escribirClave(user, dialogo);
    await user.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    dialogo = await abrir(user);
    expect(within(dialogo).getByLabelText("Contraseña nueva")).toHaveValue("");
    expect(within(dialogo).getByLabelText("Confirmar contraseña")).toHaveValue("");
  });

  it("un refresco del panel (la cuenta llega como otro objeto) no borra lo que se está escribiendo", async () => {
    const { user, repintar } = montar();
    const dialogo = await abrir(user);
    await user.type(within(dialogo).getByLabelText("Contraseña nueva"), "clave-a-medias");

    repintar(cuenta({ chatsAbiertos: 5 }));
    repintar(cuenta({ chatsAbiertos: 6 }));

    expect(within(screen.getByRole("dialog")).getByLabelText("Contraseña nueva")).toHaveValue("clave-a-medias");
  });
});

describe("EditarCuenta — la clave propia de la cuenta de seguridad", () => {
  const propia = () => cuenta({ id: "s-1", nombre: "Dueño", rol: "seguridad" });
  const DE_11 = "clave-larga";
  const DE_12 = "clave-larga-1";

  it("exige 12 caracteres: una de 11 muestra el error y no llama a la ruta", async () => {
    const { user } = montar(propia(), "s-1");
    const dialogo = await abrir(user, "Dueño");
    expect(DE_11).toHaveLength(11);
    await escribirClave(user, dialogo, DE_11);
    await user.click(guardar(dialogo));
    expect(await within(dialogo).findByText(/al menos 12 caracteres/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dice «Mínimo 12 caracteres» y las demás cuentas siguen con 8", async () => {
    const { user, unmount } = montar(propia(), "s-1");
    let dialogo = await abrir(user, "Dueño");
    expect(within(dialogo).getByText(/Mínimo 12 caracteres/)).toBeInTheDocument();
    unmount();
    const otro = montar(cuenta(), "s-1");
    dialogo = await abrir(otro.user);
    expect(within(dialogo).getByText(/Mínimo 8 caracteres/)).toBeInTheDocument();
  });

  it("con el id en otra caja (mayúsculas) sigue siendo la propia", async () => {
    const { user } = montar(cuenta({ id: "S-1", nombre: "Dueño", rol: "seguridad" }), "s-1");
    const dialogo = await abrir(user, "Dueño");
    expect(within(dialogo).getByText(/Mínimo 12 caracteres/)).toBeInTheDocument();
  });

  it("clave propia cambiada (200): avisa, cierra la sesión y NO refresca el panel", async () => {
    responder(200, { ok: true, nameUpdated: false, passwordUpdated: true });
    const { user } = montar(propia(), "s-1");
    const dialogo = await abrir(user, "Dueño");
    await escribirClave(user, dialogo, DE_12);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(onClavePropiaCambiada).toHaveBeenCalledTimes(1));
    expect(onGuardado).not.toHaveBeenCalled();
    expect(onRequiereCodigo).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Tu clave cambió. Entra de nuevo con la clave nueva.");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("207 con la clave cambiada y el nombre sin guardar: lo dice en el mismo aviso y cierra la sesión", async () => {
    responder(207, { ok: false, nameUpdated: false, passwordUpdated: true, error: "No se pudo cambiar el nombre visible." });
    const { user } = montar(propia(), "s-1");
    const dialogo = await abrir(user, "Dueño");
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "Dueña");
    await escribirClave(user, dialogo, DE_12);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(onClavePropiaCambiada).toHaveBeenCalledTimes(1));
    expect(onGuardado).not.toHaveBeenCalled();
    const [mensaje] = vi.mocked(toast.warning).mock.calls[0] as [string];
    expect(mensaje).toContain("Tu clave cambió. Entra de nuevo con la clave nueva.");
    expect(mensaje).toContain("No se pudo cambiar el nombre visible.");
  });

  it("solo el nombre de la cuenta propia refresca el panel como siempre", async () => {
    responder(200, { ok: true, nameUpdated: true, passwordUpdated: false });
    const { user } = montar(propia(), "s-1");
    const dialogo = await abrir(user, "Dueño");
    const nombre = within(dialogo).getByLabelText("Nombre visible");
    await user.clear(nombre);
    await user.type(nombre, "Dueña");
    await user.click(guardar(dialogo));

    await waitFor(() => expect(onGuardado).toHaveBeenCalledTimes(1));
    expect(onClavePropiaCambiada).not.toHaveBeenCalled();
  });

  it("la clave de OTRA cuenta cambiada refresca el panel y no cierra la sesión", async () => {
    responder(200, { ok: true, nameUpdated: false, passwordUpdated: true });
    const { user } = montar(cuenta(), "s-1");
    const dialogo = await abrir(user);
    await escribirClave(user, dialogo);
    await user.click(guardar(dialogo));

    await waitFor(() => expect(onGuardado).toHaveBeenCalledTimes(1));
    expect(onClavePropiaCambiada).not.toHaveBeenCalled();
  });
});
