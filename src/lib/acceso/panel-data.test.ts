import { describe, expect, it, vi } from "vitest";
import {
  aprobarEquipo,
  bloquearCuenta,
  cambiarExigencia,
  cambiarInactividad,
  eventoEnPalabras,
  formatearCodigo,
  haceCuanto,
  leerPanelDeAcceso,
  parsePanelDeAcceso,
  renombrarEquipo,
  revocarEquipo,
  type RpcCliente,
} from "./panel-data";

// Plan "El CRM solo abre en las computadoras del negocio" (2/12/2026), T4. El
// contrato de `acceso_panel()` está en la cabecera de la migración
// 20261202010000: este archivo fija que un parser a la defensiva NUNCA fabrica
// un cero ni una lista vacía cuando la base no manda una clave.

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
    creado_en: "2026-12-02T15:00:00Z",
    visto_en: "2026-12-02T15:01:00Z",
    ultima_ip: "190.1.2.3",
    ultimo_agente: "a1",
    ultimo_agente_nombre: "Ana",
    ...extra,
  };
}

function panelCrudo(extra: Record<string, unknown> = {}) {
  return {
    exigir: false,
    exigir_cambiado_en: "2026-12-02T10:00:00Z",
    inactividad_minutos: 30,
    sin_equipo_7d: [{ id: "a1", nombre: "Ana" }],
    pendientes: [equipo()],
    equipos: [
      equipo({
        id: "e2",
        codigo: "9XA2TP",
        estado: "aprobado",
        nombre: "PC Mostrador 1",
        aprobado_por: "s1",
        aprobado_por_nombre: "Dueño",
        aprobado_en: "2026-12-01T12:00:00Z",
        revocado_en: null,
      }),
    ],
    cuentas: [{ id: "a1", nombre: "Ana", rol: "agent", en_reparto: true, bloqueada: false, chats_abiertos: 3 }],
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
    ],
    ...extra,
  };
}

describe("parsePanelDeAcceso", () => {
  it("lee un panel completo", () => {
    const r = parsePanelDeAcceso(panelCrudo());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.panel.exigir).toBe(false);
    expect(r.panel.inactividadMinutos).toBe(30);
    expect(r.panel.sinEquipo7d).toEqual([{ id: "a1", nombre: "Ana" }]);
    expect(r.panel.pendientes[0]).toMatchObject({ id: "e1", codigo: "K7F3QM", tipo: "computadora", pedidoPorNombre: "Ana" });
    expect(r.panel.equipos[0]).toMatchObject({ id: "e2", estado: "aprobado", nombre: "PC Mostrador 1" });
    expect(r.panel.cuentas[0]).toMatchObject({ chatsAbiertos: 3, enReparto: true, bloqueada: false });
    expect(r.panel.eventos[0]).toMatchObject({ id: 7, accion: "aprobar_equipo", equipoNombre: "PC Mostrador 1" });
  });

  it("una clave ausente de primer nivel es un error visible, nunca una lista vacía", () => {
    for (const clave of ["exigir", "sin_equipo_7d", "pendientes", "equipos", "cuentas", "eventos"]) {
      const crudo: Record<string, unknown> = panelCrudo();
      delete crudo[clave];
      const r = parsePanelDeAcceso(crudo);
      expect(r.ok, clave).toBe(false);
      if (!r.ok) expect(r.error).toContain(clave);
    }
  });

  it("conserva el panel anterior a la política y distingue un plazo presente pero inválido", () => {
    const crudo: Record<string, unknown> = panelCrudo();
    delete crudo.inactividad_minutos;
    expect(parsePanelDeAcceso(crudo)).toMatchObject({ ok: true, panel: { inactividadMinutos: null } });
    for (const minutos of [0, 721, 3.5, "30", null]) {
      expect(parsePanelDeAcceso(panelCrudo({ inactividad_minutos: minutos }))).toMatchObject({
        ok: false,
        error: expect.stringContaining("inactividad_minutos"),
      });
    }
  });

  it("una clave ausente dentro de un equipo o una cuenta es un error, no un cero", () => {
    const sinCodigo = equipo();
    delete (sinCodigo as Record<string, unknown>).codigo;
    expect(parsePanelDeAcceso(panelCrudo({ pendientes: [sinCodigo] })).ok).toBe(false);

    const cuenta = { id: "a1", nombre: "Ana", rol: "agent", en_reparto: true, bloqueada: false };
    const r = parsePanelDeAcceso(panelCrudo({ cuentas: [cuenta] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("chats_abiertos");
  });

  it("rechaza tipos equivocados y valores que no son objeto", () => {
    expect(parsePanelDeAcceso(null).ok).toBe(false);
    expect(parsePanelDeAcceso("hola").ok).toBe(false);
    expect(parsePanelDeAcceso([]).ok).toBe(false);
    expect(parsePanelDeAcceso(panelCrudo({ exigir: "si" })).ok).toBe(false);
    expect(parsePanelDeAcceso(panelCrudo({ pendientes: [equipo({ tipo: "tablet" })] })).ok).toBe(false);
  });

  it("acepta nulos donde la base los manda (nombre, visto_en, detalle)", () => {
    const r = parsePanelDeAcceso(panelCrudo({ pendientes: [equipo({ visto_en: null, nombre: null, ultima_ip: null })] }));
    expect(r.ok).toBe(true);
  });
});

describe("formatearCodigo", () => {
  it("pone el guion en el medio", () => {
    expect(formatearCodigo("K7F3QM")).toBe("K7F-3QM");
  });
  it("no rompe con un código raro", () => {
    expect(formatearCodigo("AB")).toBe("AB");
  });
});

describe("haceCuanto", () => {
  const ahora = Date.parse("2026-12-02T15:00:00Z");
  it("expresa minutos, horas y días en español llano", () => {
    expect(haceCuanto("2026-12-02T14:59:40Z", ahora)).toBe("hace un momento");
    expect(haceCuanto("2026-12-02T14:58:00Z", ahora)).toBe("hace 2 min");
    expect(haceCuanto("2026-12-02T12:00:00Z", ahora)).toBe("hace 3 h");
    expect(haceCuanto("2026-11-30T15:00:00Z", ahora)).toBe("hace 2 días");
    expect(haceCuanto("2026-12-01T14:00:00Z", ahora)).toBe("hace 1 día");
  });
  it("sin fecha dice que nunca", () => {
    expect(haceCuanto(null, ahora)).toBe("nunca");
  });
});

describe("eventoEnPalabras", () => {
  const base = {
    id: 1,
    en: "2026-12-02T15:00:00Z",
    actor: "s1",
    actorNombre: "Dueño",
    equipoId: "e2",
    equipoNombre: "PC Mostrador 1",
    agentId: "a1",
    agentNombre: "Ana",
    detalle: {},
  };
  it("traduce las acciones conocidas", () => {
    expect(eventoEnPalabras({ ...base, accion: "aprobar_equipo" })).toBe("Dueño aprobó el equipo «PC Mostrador 1».");
    expect(eventoEnPalabras({ ...base, accion: "revocar_equipo" })).toBe("Dueño revocó el equipo «PC Mostrador 1».");
    expect(eventoEnPalabras({ ...base, accion: "renombrar_equipo" })).toBe("Dueño renombró el equipo «PC Mostrador 1».");
    expect(eventoEnPalabras({ ...base, accion: "bloquear_cuenta" })).toBe("Dueño bloqueó la cuenta de Ana.");
    expect(eventoEnPalabras({ ...base, accion: "desbloquear_cuenta" })).toBe("Dueño desbloqueó la cuenta de Ana.");
    expect(eventoEnPalabras({ ...base, accion: "exigir_encender" })).toBe("Dueño encendió la exigencia de equipo autorizado.");
    expect(eventoEnPalabras({ ...base, accion: "exigir_apagar" })).toBe("Dueño apagó la exigencia de equipo autorizado.");
    expect(eventoEnPalabras({ ...base, accion: "inactividad_cambiar", detalle: { antes: 30, minutos: 45 } })).toBe(
      "Dueño fijó el cierre por inactividad en 45 min.",
    );
    expect(eventoEnPalabras({ ...base, accion: "sesion_de_otro_equipo" })).toContain("Ana");
  });
  it("una acción desconocida se muestra cruda y no rompe", () => {
    expect(eventoEnPalabras({ ...base, accion: "algo_nuevo" })).toBe("algo_nuevo");
  });
  it("sin nombre del equipo no inventa uno", () => {
    expect(eventoEnPalabras({ ...base, accion: "revocar_equipo", equipoNombre: null })).toBe("Dueño revocó un equipo.");
  });
});

function rpcFalso(respuesta: { data?: unknown; error?: { code?: string; message: string } | null }) {
  const rpc = vi.fn(async () => ({ data: respuesta.data ?? null, error: respuesta.error ?? null }));
  return { cliente: { rpc } as unknown as RpcCliente, rpc };
}

describe("leerPanelDeAcceso", () => {
  it("llama a acceso_panel y parsea", async () => {
    const { cliente, rpc } = rpcFalso({ data: panelCrudo() });
    const r = await leerPanelDeAcceso(cliente);
    expect(rpc).toHaveBeenCalledWith("acceso_panel");
    expect(r.ok).toBe(true);
  });
  it("42501 pide el código", async () => {
    const { cliente } = rpcFalso({ error: { code: "42501", message: "no" } });
    expect(await leerPanelDeAcceso(cliente)).toEqual({ ok: false, requiereCodigo: true, mensaje: expect.any(String) });
  });
  it("otro error conserva el mensaje y no pide código", async () => {
    const { cliente } = rpcFalso({ error: { code: "08006", message: "se cayó" } });
    expect(await leerPanelDeAcceso(cliente)).toEqual({ ok: false, requiereCodigo: false, mensaje: "se cayó" });
  });
  it("una respuesta con la forma rota es un error, no un panel vacío", async () => {
    const { cliente } = rpcFalso({ data: { exigir: true } });
    const r = await leerPanelDeAcceso(cliente);
    expect(r.ok).toBe(false);
  });
});

describe("acciones", () => {
  it("aprobar manda el id y el nombre recortado", async () => {
    const { cliente, rpc } = rpcFalso({ data: {} });
    const r = await aprobarEquipo(cliente, "e1", "  PC Mostrador 1  ");
    expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("acceso_aprobar_equipo", { p_equipo_id: "e1", p_nombre: "PC Mostrador 1" });
  });
  it("renombrar, revocar, exigir y bloquear llaman a su RPC", async () => {
    const { cliente, rpc } = rpcFalso({ data: {} });
    await renombrarEquipo(cliente, "e1", " Caja ");
    await revocarEquipo(cliente, "e1");
    await cambiarExigencia(cliente, true);
    await bloquearCuenta(cliente, "a1", true);
    expect(rpc).toHaveBeenNthCalledWith(1, "acceso_renombrar_equipo", { p_equipo_id: "e1", p_nombre: "Caja" });
    expect(rpc).toHaveBeenNthCalledWith(2, "acceso_revocar_equipo", { p_equipo_id: "e1" });
    expect(rpc).toHaveBeenNthCalledWith(3, "acceso_exigir", { p_exigir: true });
    expect(rpc).toHaveBeenNthCalledWith(4, "acceso_bloquear_cuenta", { p_agent_id: "a1", p_bloquear: true });
  });
  it("guarda el plazo en su RPC y rechaza valores fuera del rango", async () => {
    const { cliente, rpc } = rpcFalso({ data: { minutos: 45 } });
    for (const plazo of [0, 721, 1.5, NaN]) {
      expect(await cambiarInactividad(cliente, plazo)).toMatchObject({ ok: false, requiereCodigo: false });
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(await cambiarInactividad(cliente, 45)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("acceso_cambiar_inactividad", { p_minutos: 45 });
  });
  it("un nombre vacío no llega a la base", async () => {
    const { cliente, rpc } = rpcFalso({ data: {} });
    const r = await aprobarEquipo(cliente, "e1", "   ");
    expect(r.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("el mensaje de la base sale tal cual, incluido P0001", async () => {
    const { cliente } = rpcFalso({ error: { code: "P0001", message: "No hay equipos aprobados." } });
    expect(await cambiarExigencia(cliente, true)).toEqual({
      ok: false,
      mensaje: "No hay equipos aprobados.",
      requiereCodigo: false,
    });
  });
  it("42501 en una acción pide el código", async () => {
    const { cliente } = rpcFalso({ error: { code: "42501", message: "vencido" } });
    const r = await revocarEquipo(cliente, "e1");
    expect(r).toMatchObject({ ok: false, requiereCodigo: true });
  });
  it("un fallo de red que lanza no revienta: sale como error", async () => {
    const cliente = { rpc: vi.fn(async () => { throw new Error("fetch failed"); }) } as unknown as RpcCliente;
    expect(await revocarEquipo(cliente, "e1")).toMatchObject({ ok: false, requiereCodigo: false });
  });
});
