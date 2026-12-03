"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { eventoEnPalabras, fechaCaracas, type EventoDelPanel } from "@/lib/acceso/panel-data";

// ---------------------------------------------------------------------------
// Historial de acciones sobre equipos y cuentas. La base manda los últimos 100 que
// no son «equipo nuevo» más los últimos 20 que sí (T8, 2/12/2026);
// se muestran 15 y «Ver más» abre el resto, para que en el teléfono la página
// no se vuelva interminable. Las horas son de Caracas, no del navegador.
// ---------------------------------------------------------------------------

const VISIBLES_AL_INICIO = 15;

export function HistorialSeccion({ eventos }: { eventos: EventoDelPanel[] }) {
  const [todos, setTodos] = useState(false);
  const mostrados = todos ? eventos : eventos.slice(0, VISIBLES_AL_INICIO);

  return (
    <section className="seg-card" aria-labelledby="seg-t-historial">
      <h2 id="seg-t-historial" className="seg-h2">
        Historial
      </h2>

      {eventos.length === 0 ? (
        <p className="seg-vacio">Todavía no hay nada que contar.</p>
      ) : (
        <ol className="seg-historial">
          {mostrados.map((e) => (
            <li key={e.id} className="seg-evento">
              <time className="seg-evento-hora lm-num" dateTime={e.en}>
                {fechaCaracas(e.en)}
              </time>
              <p className="seg-evento-texto">{eventoEnPalabras(e)}</p>
            </li>
          ))}
        </ol>
      )}

      {!todos && eventos.length > VISIBLES_AL_INICIO && (
        <Button variant="ghost" className="seg-btn" onPress={() => setTodos(true)}>
          Ver los {eventos.length - VISIBLES_AL_INICIO} anteriores
        </Button>
      )}
    </section>
  );
}
