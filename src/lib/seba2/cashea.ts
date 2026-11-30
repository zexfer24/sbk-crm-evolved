/**
 * Interruptor de código: ¿Seba v2 ofrece Cashea por iniciativa propia?
 *
 * Apagado el 30/11/2026 por decisión del operador («hoy no se trabaja con
 * Cashea»). En la corrida real de ese día Seba cerró 9 de 12 respuestas con
 * «¿Lo quieres llevar? Puedes pagar con Cashea o de contado.» y ofreció una
 * forma de pago que la tienda no atiende.
 *
 * Con el interruptor en `false`:
 *   - la línea de cierre de la cotización no nombra Cashea;
 *   - el guion no ofrece Cashea y manda al modelo a pasar a ventas si el
 *     cliente la pide;
 *   - TURNO ACTUAL no imprime los montos de Cashea;
 *   - `prepararPago` no acepta `cashea` como forma de pago;
 *   - la guarda `cashea_ofrecida` frena un texto del modelo que la nombre sin
 *     que el cliente la haya nombrado antes.
 *
 * Aparte, y aunque el interruptor se encienda: el CÁLCULO de Cashea (inicial,
 * cuotas, precios con Cashea, lo que falta para la compra mínima o las seis
 * cuotas) lo hace un asesor, por decisión del operador del 30/11/2026 («el
 * cálculo de Cashea lo hará un operador humano»). La guarda `cashea_calculada`
 * frena cualquier monto en una oración que nombre Cashea. Si algún día se
 * enciende `SEBA2_OFRECE_CASHEA`, hay que retirar antes `sugerenciaDeComplemento`
 * de `tool-preparar-pago.ts`, que le dice al modelo cuánto falta para esos
 * mínimos.
 *
 * NO se apaga reconocer una orden o un comprobante de Cashea de un cliente que
 * ya compró en la app (`apertura.ts`, `recibirComprobante`, guion 3.6): eso es
 * leer, no ofrecer.
 *
 * Volver a `true` NO basta: el guion (`prompt.ts` y
 * `docs/seba-v2/system-prompt-seba-v2.md`) quedó sin la oferta de Cashea y hay
 * que restaurarlo en los dos sitios a la vez (`prompt.test.ts` los compara).
 */
export const SEBA2_OFRECE_CASHEA = false;
