/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SeguridadError from "./error";

// T4 (2/12/2026): el boundary de `/seguridad` usa `retry` (Next 16.3), no `reset`.
describe("SeguridadError", () => {
  it("explica en español y reintenta con retry", async () => {
    const retry = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<SeguridadError error={new Error("boom")} retry={retry} />);
    expect(screen.getByRole("alert").textContent).toMatch(/No se pudo abrir el panel de accesos/);
    await userEvent.setup({ delay: null, pointerEventsCheck: 0 }).click(screen.getByRole("button", { name: /Reintentar/ }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
