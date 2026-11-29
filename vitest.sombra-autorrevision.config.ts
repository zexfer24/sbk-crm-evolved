import fs from "node:fs";
import path from "path";
import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";

/**
 * Config de la AUTORREVISIÓN DE SOMBRA de Seba v2 (T7 de «Seba v2 entrena 48 h en la
 * sombra», 29/11/2026): `scripts/sombra-autorrevision.run.test.ts` lee los borradores del
 * entrenamiento, los revisa con las reglas actuales, escribe el reporte de triaje y deja una
 * fila de resumen. Necesita la base real (`SOMBRA_SUPABASE_URL`/`SOMBRA_SUPABASE_KEY`), así que
 * NO forma parte de la suite normal (`vitest.config.ts` lo excluye) y, sin esas variables,
 * FALLA con un mensaje claro en lugar de saltarse. Se corre con `npm run sombra:autorrevision`.
 *
 * Calcado de `vitest.arnes-turnos.config.ts` (sin `setupFiles`, un solo archivo, sin
 * paralelismo) más un reporter final: vitest imprime su pie DESPUÉS de los tests, y el Claude
 * del VPS lee la línea JSON del resumen como la ÚLTIMA línea de stdout. El test deja esa
 * línea en `privado/seba-v2/.sombra-autorrevision-ultimo.json` (mismo nombre en el `.run.test.ts`)
 * y este reporter la repite cuando todo terminó.
 */
const ARCHIVO_DEL_RESULTADO = path.resolve(process.cwd(), "privado", "seba-v2", ".sombra-autorrevision-ultimo.json");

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
    include: ["scripts/sombra-autorrevision.run.test.ts"],
    fileParallelism: false,
    globals: true,
    // Miles de borradores leídos de a 500 y revisados uno a uno: sobra con 10 minutos.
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
