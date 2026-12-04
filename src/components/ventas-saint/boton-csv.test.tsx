/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { aCsv, nombreArchivoCsv } from "@/lib/ventas-saint/csv";
import { BotonCsv } from "./boton-csv";

/**
 * `BotonCsv` (V-T6, 2/12/2026): arma el CSV en el navegador y lo baja con un enlace temporal.
 * jsdom no descarga nada: se espía `URL.createObjectURL` y el `click` del enlace.
 */

const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

let blobs: Blob[];
let enlaces: { href: string; download: string }[];
const revocar = vi.fn();

beforeEach(() => {
  blobs = [];
  enlaces = [];
  revocar.mockClear();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return `blob:prueba-${blobs.length}`;
  });
  URL.revokeObjectURL = revocar;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    enlaces.push({ href: this.href, download: this.download });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Los bytes del blob: `Blob.text()` quita el BOM al decodificar, y lo que importa es lo que baja. */
function bytesDe(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(new Uint8Array(lector.result as ArrayBuffer));
    lector.onerror = () => rechazar(lector.error);
    lector.readAsArrayBuffer(blob);
  });
}

describe("BotonCsv", () => {
  it("al pulsarlo baja un archivo con el nombre pedido y el CSV tal cual, con BOM UTF-8", async () => {
    const csv = aCsv([{ titulo: "Día", valor: (f: { d: string; n: number }) => f.d }, { titulo: "Bs", valor: (f) => f.n }], [{ d: "viernes", n: 1234.5 }]);
    const archivo = nombreArchivoCsv("serie", "2026-12-01", "2026-12-04");
    render(<BotonCsv archivo={archivo} generar={() => csv} />);

    await usuario().click(screen.getByRole("button", { name: /CSV/ }));

    await waitFor(() => expect(enlaces).toHaveLength(1));
    expect(enlaces[0].download).toBe("ventas-saint-serie-2026-12-01_2026-12-04.csv");
    expect(enlaces[0].href).toBe("blob:prueba-1");
    expect(blobs[0].type).toBe("text/csv;charset=utf-8");
    const bytes = await bytesDe(blobs[0]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    // Los números salen como números (coma decimal), no como texto entrecomillado.
    expect(new TextDecoder().decode(bytes.slice(3))).toBe("Día;Bs\r\nviernes;1234,5\r\n");
  });

  it("acepta un generador asíncrono (pedir más datos antes de armar el archivo)", async () => {
    render(<BotonCsv archivo="a.csv" generar={async () => "x;y\r\n"} />);
    await usuario().click(screen.getByRole("button", { name: /CSV/ }));
    await waitFor(() => expect(enlaces).toHaveLength(1));
  });

  it("mientras arma el archivo el botón se deshabilita; al terminar vuelve", async () => {
    let liberar: (texto: string) => void = () => {};
    const espera = new Promise<string>((r) => (liberar = r));
    render(<BotonCsv archivo="a.csv" generar={() => espera} />);
    const boton = screen.getByRole("button", { name: /CSV/ });

    await usuario().click(boton);
    expect(boton).toBeDisabled();
    expect(enlaces).toHaveLength(0);

    await act(async () => liberar("x\r\n"));
    await waitFor(() => expect(boton).toBeEnabled());
    expect(enlaces).toHaveLength(1);
  });

  it("si el generador lanza, avisa y NO baja nada; reintentar limpia el aviso", async () => {
    let falla = true;
    render(
      <BotonCsv
        archivo="a.csv"
        generar={() => {
          if (falla) throw new Error("sin datos");
          return "x\r\n";
        }}
      />
    );
    const u = usuario();
    await u.click(screen.getByRole("button", { name: /CSV/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo armar el archivo");
    expect(enlaces).toHaveLength(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    falla = false;
    await u.click(screen.getByRole("button", { name: /CSV/ }));
    await waitFor(() => expect(enlaces).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("si el generador asíncrono rechaza, también avisa", async () => {
    render(<BotonCsv archivo="a.csv" generar={() => Promise.reject(new Error("red"))} />);
    await usuario().click(screen.getByRole("button", { name: /CSV/ }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /CSV/ })).toBeEnabled();
  });

  it("el enlace temporal se libera a los 10 s, no en el mismo instante", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BotonCsv archivo="a.csv" generar={() => "x\r\n"} />);
    await userEvent.setup({ delay: null, pointerEventsCheck: 0, advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole("button", { name: /CSV/ }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(enlaces).toHaveLength(1);
    expect(revocar).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(revocar).toHaveBeenCalledWith("blob:prueba-1");
  });

  it("la etiqueta se puede cambiar y el botón no es de tipo submit", () => {
    render(<BotonCsv archivo="a.csv" generar={() => ""} etiqueta="Bajar cajas" />);
    const boton = screen.getByRole("button", { name: /Bajar cajas/ });
    expect(boton).toHaveAttribute("type", "button");
  });
});
