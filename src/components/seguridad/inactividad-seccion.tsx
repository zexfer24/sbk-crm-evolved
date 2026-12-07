"use client";

import { useState, type FormEvent } from "react";
import { Button, Input, Label } from "@heroui/react";
import {
  esPlazoDeInactividad,
  MAXIMO_DE_INACTIVIDAD,
  MINIMO_DE_INACTIVIDAD,
  type ResultadoDeAccion,
} from "@/lib/acceso/panel-data";

interface InactividadSeccionProps {
  minutos: number;
  guardar: (minutos: number) => Promise<ResultadoDeAccion>;
}

export function InactividadSeccion({ minutos, guardar }: InactividadSeccionProps) {
  // Mientras hay una edición, el refresco del panel no pisa el valor escrito.
  const [borrador, setBorrador] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const valor = borrador ?? String(minutos);
  const plazo = Number(valor);
  const valido = /^\d+$/.test(valor) && esPlazoDeInactividad(plazo);
  const puedeGuardar = valido && plazo !== minutos && !guardando;

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!puedeGuardar) return;
    setGuardando(true);
    try {
      const resultado = await guardar(plazo);
      if (resultado.ok) setBorrador(null);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form className="seg-card" aria-labelledby="seg-t-inactividad" onSubmit={enviar}>
      <h2 id="seg-t-inactividad" className="seg-h2">Cerrar sesión por inactividad</h2>
      <p className="seg-nota">
        El plazo corre desde la última interacción con el CRM y se aplica a todas las cuentas.
      </p>
      <div className="seg-campo">
        <Label htmlFor="seg-inactividad-minutos">Minutos de inactividad</Label>
        <Input
          id="seg-inactividad-minutos"
          className="seg-input-minutos"
          value={valor}
          inputMode="numeric"
          autoComplete="off"
          disabled={guardando}
          aria-invalid={!valido}
          aria-describedby="seg-inactividad-rango"
          onChange={(evento) => setBorrador(evento.target.value)}
        />
        <p id="seg-inactividad-rango" className={valido ? "seg-nota" : "lm-field-error seg-error"}>
          Escribe un número entero entre {MINIMO_DE_INACTIVIDAD} y {MAXIMO_DE_INACTIVIDAD}.
        </p>
      </div>
      <Button type="submit" className="seg-btn" isDisabled={!puedeGuardar}>
        {guardando ? "Guardando…" : "Guardar plazo"}
      </Button>
    </form>
  );
}
