/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { OpcionesDelControlador, VistaDeEquipo } from "@/lib/acceso/controlador-equipo";
import type { EstadoDeAcceso } from "@/lib/acceso/tipos";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): lo
 * que ve quien no puede entrar. El motor (`controlador-equipo.ts`) se prueba
 * aparte; acá se le inyecta una vista y se comprueba el texto, el código y los
 * botones de cada motivo.
 */

const signOutMock = vi.fn<(opciones?: unknown) => Promise<{ error: unknown }>>(async () => ({ error: null }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: signOutMock }, rpc: vi.fn() }),
}));
vi.mock("next/image", () => ({ default: () => null }));

const irMock = vi.fn();
vi.mock("@/lib/acceso/navegar", () => ({ irA: (url: string) => irMock(url) }));

const comprobarMock = vi.fn();
const detenerMock = vi.fn();
let emitir: (v: VistaDeEquipo) => void = () => {};
let opcionesRecibidas: OpcionesDelControlador | null = null;
vi.mock("@/lib/acceso/controlador-equipo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/acceso/controlador-equipo")>()),
  crearControladorDeEquipo: (op: OpcionesDelControlador) => {
    opcionesRecibidas = op;
    emitir = op.alCambiar;
    return { comprobar: comprobarMock, detener: detenerMock };
  },
}));

const { PantallaDeEquipo } = await import("@/components/acceso/pantalla-de-equipo");

function estado(extra: Partial<EstadoDeAcceso> = {}): EstadoDeAcceso {
  return {
    agent_id: "11111111-1111-4111-8111-111111111111",
    session_id: "22222222-2222-4222-8222-222222222222",
    rol: "agent",
    exigir: true,
    permitido: false,
    motivo: "pendiente",
    codigo: "K7F3QM",
    valido_hasta: null,
    ...extra,
  };
}

function mostrar(vista: VistaDeEquipo, props: { volver?: string; cuenta?: string | null } = {}) {
  const resultado = render(<PantallaDeEquipo volver={props.volver ?? "/inbox"} cuenta={props.cuenta === undefined ? "ana@sbk.test" : props.cuenta} />);
  act(() => emitir(vista));
  return resultado;
}

beforeEach(() => {
  signOutMock.mockClear();
  irMock.mockClear();
  comprobarMock.mockClear();
  detenerMock.mockClear();
  opcionesRecibidas = null;
});

describe("PantallaDeEquipo — el motor", () => {
  it("arranca el motor con la ruta de regreso y lo detiene al desmontar", () => {
    const { unmount } = render(<PantallaDeEquipo volver="/clientes?p=2" cuenta={null} />);

    expect(opcionesRecibidas?.volver).toBe("/clientes?p=2");
    unmount();
    expect(detenerMock).toHaveBeenCalledTimes(1);
  });
});

describe("PantallaDeEquipo — T8: demasiadas autorizaciones y sesión cerrada", () => {
  it("demasiados_pendientes: el texto de la tienda, sin código, con comprobar y salir", () => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo: "demasiados_pendientes", codigo: null }) });

    expect(
      screen.getByText("Se pidieron demasiadas autorizaciones hoy con esta cuenta. Avisa a quien administra los accesos."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Dile este código/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a comprobar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salir" })).toBeInTheDocument();
  });

  it("sesion_cerrada: dice que la contraseña cambió y que hay que iniciar sesión de nuevo", () => {
    mostrar({ tipo: "sesion_cerrada" });

    expect(screen.getByRole("heading", { level: 1, name: /Tu sesión se cerró/ })).toBeInTheDocument();
    expect(screen.getByText(/contraseña de esta cuenta cambió/i)).toBeInTheDocument();
  });
});

describe("PantallaDeEquipo — pendiente y revocado", () => {
  it("pendiente: el código grande, la instrucción, los botones y la cuenta", () => {
    mostrar({ tipo: "no_autorizada", estado: estado() });

    expect(screen.getByRole("heading", { level: 1, name: /Esta computadora no está autorizada/ })).toBeInTheDocument();
    expect(screen.getByText("K7F-3QM")).toBeInTheDocument();
    expect(screen.getByText(/Dile este código a quien administra los accesos/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a comprobar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salir" })).toBeInTheDocument();
    expect(screen.getByText(/ana@sbk\.test/)).toBeInTheDocument();
  });

  it("el código se anuncia carácter por carácter para el lector de pantalla", () => {
    mostrar({ tipo: "no_autorizada", estado: estado() });

    expect(screen.getByLabelText("Código de esta computadora: K, 7, F, 3, Q, M")).toBeInTheDocument();
  });

  it("revocado: dice que perdió el acceso, con su código", () => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo: "revocado" }) });

    expect(screen.getByText(/perdió el acceso/i)).toBeInTheDocument();
    expect(screen.getByText("K7F-3QM")).toBeInTheDocument();
  });

  it("«Volver a comprobar» le pide al motor que vincule otra vez", () => {
    mostrar({ tipo: "no_autorizada", estado: estado() });

    fireEvent.click(screen.getByRole("button", { name: "Volver a comprobar" }));

    expect(comprobarMock).toHaveBeenCalledTimes(1);
  });

  it("«Salir» cierra solo la sesión local y lleva al login", async () => {
    mostrar({ tipo: "no_autorizada", estado: estado() });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salir" }));
    });

    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
    expect(irMock).toHaveBeenCalledWith("/login");
  });

  it("«Copiar código» copia el código con su guion", async () => {
    const escribir = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: escribir }, configurable: true });
    mostrar({ tipo: "no_autorizada", estado: estado() });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copiar código" }));
    });

    expect(escribir).toHaveBeenCalledWith("K7F-3QM");
    expect(screen.getByRole("button", { name: "Copiado" })).toBeInTheDocument();
  });

  it("sin la cuenta (la página no pudo leerla) no inventa una", () => {
    mostrar({ tipo: "no_autorizada", estado: estado() }, { cuenta: null });

    expect(screen.queryByText(/Cuenta:/)).not.toBeInTheDocument();
  });

  it("si la última comprobación no pudo preguntar, avisa sin quitar el código", () => {
    mostrar({ tipo: "no_autorizada", estado: estado(), sinConexion: true });

    expect(screen.getByRole("alert")).toHaveTextContent(/No se pudo comprobar/);
    expect(screen.getByText("K7F-3QM")).toBeInTheDocument();
  });
});

describe("PantallaDeEquipo — móvil, bloqueada y sin perfil", () => {
  it("móvil: «El CRM solo abre en computadoras», con su código", () => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo: "movil" }) });

    expect(screen.getByRole("heading", { level: 1, name: "El CRM solo abre en computadoras" })).toBeInTheDocument();
    expect(screen.getByText("K7F-3QM")).toBeInTheDocument();
  });

  it("cuenta bloqueada: un mensaje, sin código", () => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo: "cuenta_bloqueada", codigo: null }) });

    expect(screen.getByRole("heading", { level: 1, name: /Tu cuenta está bloqueada/ })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Código de esta computadora/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salir" })).toBeInTheDocument();
  });

  it("sin perfil de asesor (rol null): no ofrece código ni reintento", () => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo: "sin_equipo", rol: null, codigo: null }) });

    expect(screen.getByRole("heading", { level: 1, name: /no tiene un perfil/ })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Código de esta computadora/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Volver a comprobar" })).not.toBeInTheDocument();
  });

  it.each(["vencido", "sin_equipo"] as const)("%s (con perfil): se muestra como una comprobación en curso", (motivo) => {
    mostrar({ tipo: "no_autorizada", estado: estado({ motivo, codigo: null }) });

    expect(screen.getByRole("status")).toHaveTextContent(/Comprobando esta computadora/);
  });
});

describe("PantallaDeEquipo — errores y casos especiales", () => {
  it("comprobando: un estado de carga", () => {
    mostrar({ tipo: "comprobando" });

    expect(screen.getByRole("status")).toHaveTextContent(/Comprobando esta computadora/);
  });

  it("sin conexión: aviso y reintento", () => {
    mostrar({ tipo: "red" });

    expect(screen.getByText(/No hay conexión con el servidor/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(comprobarMock).toHaveBeenCalledTimes(1);
  });

  it("error del servidor: aviso y reintento", () => {
    mostrar({ tipo: "servidor" });

    expect(screen.getByText(/No pudimos comprobar esta computadora/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });

  it("sin soporte: el texto exacto del plan", () => {
    mostrar({ tipo: "sin_soporte" });

    expect(
      screen.getByText("Este navegador no puede guardar la llave: usa Chrome o Edge actualizado, sin ventana de incógnito")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Volver a comprobar" })).not.toBeInTheDocument();
  });

  it("no disponible (503): dice que el control no está y deja continuar a mano", () => {
    mostrar({ tipo: "no_disponible" }, { volver: "/clientes" });

    expect(screen.getByText(/todavía no está disponible/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(irMock).toHaveBeenCalledWith("/clientes");
  });

  it("aprobada pero sin salida automática: «Continuar» lleva a `volver`", () => {
    mostrar({ tipo: "aprobada_sin_salida" }, { volver: "/ventas" });

    expect(screen.getByText(/ya está autorizada/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(irMock).toHaveBeenCalledWith("/ventas");
  });

  it("sesión de otro equipo: explica y no ofrece nada que hacer", () => {
    mostrar({ tipo: "otro_equipo" });

    expect(screen.getByText(/pertenece a otra computadora/)).toBeInTheDocument();
  });
});
