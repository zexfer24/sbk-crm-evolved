import path from "path";
import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    // 29/8/2026: el include de fábrica del plugin es /\.[tj]sx?$/ — pasaba por
    // Babel todo .ts del grafo, incluidos los ~62 archivos de test de entorno
    // node y el grueso de src/lib, que no pueden contener JSX. Ese costo se
    // paga en el cuello de transformación que comparte toda la suite. esbuild
    // sigue compilando el TypeScript plano; Babel queda solo donde puede haber
    // JSX. Este config no afecta a `next dev/build`.
    react({ include: /\.[tj]sx$/ }),
  ],
  test: {
    // 30/9/2026 (A2 T7): el arnés del catálogo necesita la base y Redis reales y
    // toca `products` (carga y borra un fixture): no es una prueba de la suite.
    // Se corre aparte, con `npm run test:arnes` (vitest.arnes.config.ts).
    //
    // 17/11/2026: el arnés de TURNOS de Seba v2 llama al modelo de verdad (cuesta
    // dinero y necesita una base real): también se corre aparte, con
    // `npm run test:arnes-turnos`. Sus chequeos, sus casos y su espía son puros y
    // SÍ corren en la suite normal (`scripts/arnes-turnos-v2.*.test.ts`).
    exclude: [...configDefaults.exclude, "scripts/arnes-catalogo-a2.test.ts", "scripts/arnes-turnos-v2.test.ts", "scripts/sombra-autorrevision.run.test.ts", "scripts/sombra-casos-desde-crm.run.test.ts"],
    // 28/8/2026: de los ~79 archivos de test solo ~19 tocan el DOM; los demás
    // construían un jsdom que nunca usaban, pagando su costo de CPU en cada
    // proceso del pool de forks. El default pasa a "node" y las pruebas que
    // sí necesitan DOM lo declaran explícitamente con
    // `/** @vitest-environment jsdom */` como primera línea del archivo.
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    // 10/9/2026: Node 25+ trae Web Storage nativo y, sin --localstorage-file,
    // deja `localStorage` en undefined dentro de jsdom; Node 22 (el del CI y
    // el del Dockerfile) no lo trae y jsdom pone uno real. Con esa diferencia
    // la suite local daba verde mientras el CI estaba rojo (desde el 6/9:
    // estado de inbox-sidebar heredado de un test al siguiente). Apagar el
    // nativo deja a jsdom igual en las dos versiones. Aceptada por Node
    // 22.23.2 y 26.3.0 (probado el 10/9/2026).
    execArgv: ["--no-experimental-webstorage"],
    globals: true,
    css: false,
    // 28/8/2026: con pool "forks" + isolate true (los defaults), cada archivo
    // corre en un proceso aislado con su propio jsdom, y en Windows de 8
    // núcleos hasta 7 corren a la vez compitiendo por CPU. Los 5000ms por
    // defecto alcanzan cuando la máquina está libre, pero expiran en los
    // archivos caros en cuanto hay carga real (no es una regresión del test,
    // es contención). Subimos el presupuesto como red de seguridad sin tocar
    // el paralelismo, y bajamos el umbral de "lento" a 1s para que el
    // reporter haga visible la degradación en vez de que el margen la esconda.
    testTimeout: 15000,
    hookTimeout: 15000,
    slowTestThreshold: 1000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "server-only": path.resolve(__dirname, "./vitest.server-only-stub.ts"),
    },
  },
});
