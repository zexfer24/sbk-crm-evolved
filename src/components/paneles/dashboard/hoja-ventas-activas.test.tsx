/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { HojaVentasActivas } from "@/components/paneles/dashboard/hojas";
import { AHORA_ACTIVAS, activasConDesglose } from "@/components/paneles/dashboard/dashboard-fixtures";
import type { PanelVentasActivas } from "@/lib/paneles/parse";

/**
 * La cuenta regresiva de «Ventana» en la hoja de Ventas activas (29/11/2026,
 * plan "Ventas activas: tarjeta resumida y cuenta regresiva", T3). Solo las
 * filas `por_cerrar` bajan segundo a segundo; las demás no se mueven.
 *
 * Timers falsos COMPLETOS: aquí no hay `waitFor` (cuelga con timers falsos);
 * se avanza el reloj a mano y se cede la cola de microtareas con `act`.
 */

vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

type Item = PanelVentasActivas["items"][number];

const avanzar = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

const porCerrarEn = (segundos: number, id: string, cliente: string): Item => ({
  tipo: "carrito",
  id,
  canal: "online",
  responsable: "Asesor 1",
  cliente,
  monto: 50,
  unidades: 1,
  desde: new Date(AHORA_ACTIVAS.getTime() - 20 * 3600_000).toISOString(),
  origen: "carrito_chat",
  equipo: "online",
  ventana: "por_cerrar",
  ventana_hasta: new Date(AHORA_ACTIVAS.getTime() + segundos * 1000).toISOString(),
  conversation_id: `conv-${id}`,
});

const montar = (opciones: { datos?: PanelVentasActivas; abierta?: boolean } = {}) =>
  render(
    <HojaVentasActivas
      abierta={opciones.abierta ?? true}
      onCerrar={() => {}}
      datos={opciones.datos ?? activasConDesglose()}
      vista="resumen"
      ahora={AHORA_ACTIVAS}
    />
  );

const filaDe = (cliente: string) => screen.getByText(cliente).closest("tr") as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA_ACTIVAS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("HojaVentasActivas: la cuenta regresiva de «Ventana»", () => {
  it("la fila por cerrar muestra H:MM:SS, es un timer con nombre accesible y baja cada segundo", () => {
    montar();
    const fila = filaDe("Ana Gómez");
    const reloj = within(fila).getByRole("timer", { name: "Cierra en 2 h 30 min" });
    expect(reloj).toHaveTextContent("2:30:00");
    expect(reloj.className).toMatch(/pn-chip--alerta/);
    expect(reloj.className).toMatch(/lm-num/);
    expect(within(fila).getByRole("link", { name: "Abrir chat" })).toHaveAttribute(
      "href",
      "/inbox?conversation=conv-c-por-cerrar"
    );

    avanzar(1000);
    expect(within(filaDe("Ana Gómez")).getByRole("timer")).toHaveTextContent("2:29:59");
  });

  it("al llegar a cero dice «Cerrada», sin alerta, sin timer y sin «Abrir chat»", () => {
    const base = activasConDesglose();
    montar({ datos: { ...base, items: [...base.items, porCerrarEn(3, "corta", "Cliente Corto")] } });
    const reloj = within(filaDe("Cliente Corto")).getByRole("timer");
    expect(reloj).toHaveTextContent("0:00:03");

    avanzar(3000);
    const fila = filaDe("Cliente Corto");
    expect(within(fila).queryByRole("timer")).toBeNull();
    const chip = within(fila).getByText("Cerrada");
    expect(chip.className).not.toMatch(/pn-chip--alerta/);
    expect(within(fila).queryByRole("link", { name: "Abrir chat" })).toBeNull();
    // La otra fila por cerrar sigue viva.
    expect(within(filaDe("Ana Gómez")).getByRole("timer")).toBeInTheDocument();
  });

  it("la fila abierta sigue con «quedan 10 h» y su enlace, antes y después de avanzar", () => {
    montar();
    const comprobar = () => {
      const fila = filaDe("Marta Silva");
      expect(fila).toHaveTextContent("quedan 10 h");
      expect(within(fila).queryByRole("timer")).toBeNull();
      expect(within(fila).getByRole("link", { name: "Abrir chat" })).toHaveAttribute(
        "href",
        "/inbox?conversation=conv-p-chat"
      );
    };
    comprobar();
    avanzar(5000);
    comprobar();
  });

  it("sin ítems por cerrar no hay intervalo de 1 s; con la hoja cerrada tampoco aunque haya uno", () => {
    // `vi.getTimerCount()` no sirve de vara (PanelHoja y SlidingPills dejan sus propios
    // timers pendientes): se mira directamente si alguien pidió un `setInterval` de 1 s.
    const intervalo = vi.spyOn(globalThis, "setInterval");
    const pideRelojDeUnSegundo = () => intervalo.mock.calls.some(([, ms]) => ms === 1000);
    const base = activasConDesglose();
    const sinPorCerrar = { ...base, items: base.items.filter((i) => i.ventana !== "por_cerrar") };

    const { unmount } = montar({ datos: sinPorCerrar });
    expect(pideRelojDeUnSegundo()).toBe(false);
    unmount();

    montar({ abierta: false });
    expect(pideRelojDeUnSegundo()).toBe(false);
  });

  it("con por cerrar y la hoja abierta sí hay un solo intervalo de 1 s", () => {
    const intervalo = vi.spyOn(globalThis, "setInterval");
    montar();
    expect(intervalo.mock.calls.filter(([, ms]) => ms === 1000)).toHaveLength(1);
  });

  it("con el filtro «Por cerrar» la fila sigue mostrando la regresiva", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Por cerrar" }));
    const fila = filaDe("Ana Gómez");
    expect(within(fila).getByRole("timer")).toHaveTextContent("2:30:00");
    avanzar(1000);
    expect(within(filaDe("Ana Gómez")).getByRole("timer")).toHaveTextContent("2:29:59");
  });
});
