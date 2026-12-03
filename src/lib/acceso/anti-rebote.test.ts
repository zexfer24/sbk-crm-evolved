/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import { olvidarSalidasAutomaticas, registrarSalidaAutomatica } from "./anti-rebote";

/**
 * T3: `/equipo` sale sola hacia `volver` cuando el acceso queda aprobado. Si la
 * base y el proxy no se pusieran de acuerdo (una carrera, una migración a
 * medias), esa salida podría repetirse en un ciclo infinito. Este contador, en
 * `sessionStorage` (sobrevive a la recarga completa, muere con la pestaña),
 * deja salir como mucho `maximo` veces por ventana de tiempo.
 */

beforeEach(() => {
  sessionStorage.clear();
  olvidarSalidasAutomaticas();
});

describe("registrarSalidaAutomatica", () => {
  it("deja salir hasta el máximo y corta la siguiente", () => {
    expect(registrarSalidaAutomatica("permitido", 2, 60_000, 1_000)).toBe(true);
    expect(registrarSalidaAutomatica("permitido", 2, 60_000, 2_000)).toBe(true);
    expect(registrarSalidaAutomatica("permitido", 2, 60_000, 3_000)).toBe(false);
  });

  it("fuera de la ventana, vuelve a dejar", () => {
    registrarSalidaAutomatica("permitido", 1, 60_000, 1_000);
    expect(registrarSalidaAutomatica("permitido", 1, 60_000, 30_000)).toBe(false);
    expect(registrarSalidaAutomatica("permitido", 1, 60_000, 62_000)).toBe(true);
  });

  it("cada clave cuenta aparte", () => {
    registrarSalidaAutomatica("sin_migracion", 1, 60_000, 1_000);
    expect(registrarSalidaAutomatica("permitido", 1, 60_000, 1_500)).toBe(true);
  });

  it("sobrevive a un remontaje: lo cuenta el almacenamiento, no la memoria del módulo", () => {
    registrarSalidaAutomatica("permitido", 1, 60_000, 1_000);
    // La navegación completa recarga el módulo; el almacenamiento queda.
    olvidarSalidasAutomaticas({ soloMemoria: true });
    expect(registrarSalidaAutomatica("permitido", 1, 60_000, 2_000)).toBe(false);
  });

  it("si el almacenamiento falla, igual cuenta en memoria (no hay bucle sin storage)", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("bloqueado");
    };
    try {
      expect(registrarSalidaAutomatica("permitido", 1, 60_000, 1_000)).toBe(true);
      expect(registrarSalidaAutomatica("permitido", 1, 60_000, 2_000)).toBe(false);
    } finally {
      Storage.prototype.getItem = original;
    }
  });

  it("un valor corrupto en el almacenamiento se ignora", () => {
    sessionStorage.setItem("sbk-equipo-salidas:permitido", "no es json");
    expect(registrarSalidaAutomatica("permitido", 1, 60_000, 1_000)).toBe(true);
  });
});
