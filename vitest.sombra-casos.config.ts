import fs from "node:fs";
import path from "path";
import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";

/**
 * Config del GENERADOR DE CASOS desde el CRM (T6 de «Seba v2 entrena 48 h en la sombra»,
 * 29/11/2026): `scripts/sombra-casos-desde-crm.run.test.ts` lee las ventas confirmadas y los chats sin
 * atender y escribe `privado/seba-v2/crm-<fecha>.jsonl` para el arnés de turnos. Necesita la base real
 * (`SOMBRA_SUPABASE_URL`/`SOMBRA_SUPABASE_KEY`), así que NO forma parte de la suite normal
 * (`vitest.config.ts` lo excluye) y, sin esas variables, FALLA con un mensaje claro en lugar de saltarse.
 * Se corre con `npm run sombra:casos`.
 *
 * Calcado de `vitest.sombra-autorrevision.config.ts` (sin `setupFiles`, un solo archivo, sin paralelismo)
 * más un reporter final: vitest imprime su pie DESPUÉS de los tests, y el Claude del VPS lee la línea JSON
 * `{ archivo, venta, sinAtender, ventasSinCorte, ventasSinChat }` como la ÚLTIMA línea de stdout. El test deja esa línea en
 * `privado/seba-v2/.sombra-casos-ultimo.json` (mismo nombre en el `.run.test.ts`) y este reporter la repite
 * cuando todo terminó.
 */
const ARCHIVO_DEL_RESULTADO = path.resolve(process.cwd(), "privado", "seba-v2", ".sombra-casos-ultimo.json");

const repetirLineaDelResumen = {
  onTestRunEnd() {
    try {
      const linea = fs.readFileSync(ARCHIVO_DEL_RESULTADO, "utf8").trim();
      if (linea !== "") process.stdout.write(`${linea}\n`);
    } catch {
      // Sin archivo: el test falló antes de resumir (el mensaje del fallo ya salió).
    }
  },
};

export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: ["scripts/sombra-casos-desde-crm.run.test.ts"],
    fileParallelism: false,
    globals: true,
    // Cientos de órdenes y una lectura de mensajes por conversación candidata: sobra con 10 minutos.
    testTimeout: 600_000,
    hookTimeout: 120_000,
    reporters: ["default", repetirLineaDelResumen],
    // `.env.local` para la corrida en local; en el VPS las variables ya vienen del entorno.
    env: loadEnv(mode, process.cwd(), ""),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "server-only": path.resolve(__dirname, "./vitest.server-only-stub.ts"),
    },
  },
}));
