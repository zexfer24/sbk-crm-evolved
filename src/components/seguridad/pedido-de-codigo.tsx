"use client";

import { useState } from "react";
import { Button, Input, Label } from "@heroui/react";
import { ShieldCheck } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// El segundo paso de la cuenta de seguridad (T4, D3/D12, plan "El CRM solo abre
// en las computadoras del negocio", 2/12/2026). Pide el código de 6 dígitos de
// la aplicación de autenticación, lo verifica con GoTrue y avisa al panel para
// que lo cargue. El alta del factor NO existe en la web (D12): se hace en el
// script del VPS, así la cuenta nunca existe solo con contraseña.
//
// Los mensajes de error son a propósito vagos: "código incorrecto o vencido"
// no dice si el factor existe, si está bloqueado ni qué devolvió GoTrue.
// ---------------------------------------------------------------------------

export type ClienteDeMfa = Pick<SupabaseClient, "auth">;

interface PedidoDeCodigoProps {
  supabase: ClienteDeMfa;
  /** Verdadero si es la segunda vez en la sesión (pasaron las 12 h). */
  vencido?: boolean;
  onVerificado: () => void;
}

const MENSAJE_SIN_FACTOR =
  "Esta cuenta se creó mal: no tiene segundo factor. Pídele al administrador del servidor que la cree de nuevo con el script de cuentas de seguridad.";
const MENSAJE_CODIGO_MALO =
  "El código no es correcto o ya venció. Escribe el que muestra ahora tu aplicación de autenticación.";
const MENSAJE_FALLO = "No se pudo verificar el código. Revisa la conexión y vuelve a intentar.";

export function PedidoDeCodigo({ supabase, vencido = false, onVerificado }: PedidoDeCodigoProps) {
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);

  const completo = /^\d{6}$/.test(codigo);

  async function verificar(e: React.FormEvent) {
    e.preventDefault();
    if (!completo || verificando) return;
    setVerificando(true);
    setError(null);
    try {
      const factores = await supabase.auth.mfa.listFactors();
      if (factores.error) {
        setError(MENSAJE_FALLO);
        return;
      }
      // `totp` trae solo los factores ya verificados.
      const factor = factores.data?.totp?.[0];
      if (!factor) {
        setError(MENSAJE_SIN_FACTOR);
        return;
      }
      const { error: errorDeVerificacion } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: codigo,
      });
      if (errorDeVerificacion) {
        setError(MENSAJE_CODIGO_MALO);
        setCodigo("");
        return;
      }
      onVerificado();
    } catch {
      setError(MENSAJE_FALLO);
    } finally {
      setVerificando(false);
    }
  }

  return (
    <form className="seg-card seg-codigo" onSubmit={verificar} noValidate>
      <span className="seg-codigo-icono" aria-hidden="true">
        <ShieldCheck size={22} />
      </span>
      <h2 className="seg-h2">{vencido ? "Vuelve a escribir tu código" : "Escribe tu código de seguridad"}</h2>
      <p className="seg-nota">
        {vencido
          ? "Pasaron 12 horas desde la última vez. "
          : "Esta cuenta pide un segundo paso para abrir el panel. "}
        Abre tu aplicación de autenticación y escribe el código de 6 dígitos que muestra.
      </p>

      <div className="seg-campo">
        <Label htmlFor="seg-codigo-campo">Código de 6 dígitos</Label>
        <Input
          id="seg-codigo-campo"
          className="seg-codigo-input"
          value={codigo}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          fullWidth
          onChange={(e) => {
            setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6));
            setError(null);
          }}
        />
      </div>

      {error && (
        <p role="alert" className="lm-field-error seg-error">
          {error}
        </p>
      )}

      <Button type="submit" className="seg-btn" isDisabled={!completo || verificando}>
        {verificando ? "Verificando…" : "Verificar"}
      </Button>
    </form>
  );
}
