// ---------------------------------------------------------------------------
// El código de 6 caracteres de una computadora sin aprobar (T3, D7). La base lo
// guarda sin guion (`K7F3QM`); la pantalla lo muestra como `K7F-3QM` y lo
// anuncia carácter por carácter, porque quien lo lee en voz alta por teléfono
// o un lector de pantalla no debe confundir una `O` con un `0`.
// ---------------------------------------------------------------------------

/** `K7F3QM` -> `K7F-3QM`. Lo que no tiene seis caracteres se devuelve en mayúsculas, sin inventar un guion. */
export function formatearCodigo(codigo: string): string {
  const limpio = codigo.replace(/-/g, "").toUpperCase();
  if (limpio.length !== 6) return limpio;
  return `${limpio.slice(0, 3)}-${limpio.slice(3)}`;
}

/** `K7F3QM` -> `K, 7, F, 3, Q, M` (para `aria-label`). */
export function codigoParaLector(codigo: string): string {
  return codigo.replace(/-/g, "").toUpperCase().split("").join(", ");
}
