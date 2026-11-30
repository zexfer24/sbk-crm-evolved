# Entrega «Seba v2 entrena 48 h en la sombra con las ventas reales del CRM» (29-30/11/2026)

Rama `entrega/seba-v2-sombra-intensiva`, partida de `origin/entrega/seba-v2` = `41f9665` (la entrega anterior de Seba v2) y unida a `origin/main` = `699e506` (tasa BCV a las 16:00 y 17:00, sin migración). **Lleva dos migraciones** (`20261129010000_seba_v2_entrenamiento.sql` y `20261130010000_ventas_saint_para_reproduccion.sql`, la segunda es una enmienda del 30/11) y **ninguna variable de entorno nueva en la app**. Los dos comandos nuevos del VPS leen variables de su propio shell (`SOMBRA_*`, `ARNES_MAX_CASOS`), no del Environment de Dokploy.

El manual para operar las 48 h es `docs/PRODUCCION.md` §25. Este reporte dice qué trae cada commit y en qué orden aplicarlo.

## Qué cambia

- **Con el modo en `apagado` nada cambia para el cliente.** Lo único visible: la pestaña «Entrenamiento» de Control IA (solo supervisor y admin) y la insignia y el filtro nuevos de la pestaña «Sombra».
- **Seba v2 no puede decir que hay un repuesto sin haberlo encontrado** (`existencia_sin_busqueda`) **y todo monto que escribe sale solo del precio del inventario devuelto en ese turno** (`precio_fuera_de_inventario`). La ráfaga del cliente, las lecciones y los montos de configuración dejaron de ser fuente. Valen en todos los modos que escriben al cliente.
- **Si la ráfaga pide un producto, el primer paso del turno es `buscarRepuesto`** (salió de la corrida real del 29/11: en 6 de 12 mensajes preguntaba por la moto sin buscar).
- **Seba v2 no ofrece Cashea** (decisión del operador del 30/11): cobra solo de contado y le pasa a ventas a quien pregunta por Cashea. La línea de Cashea de la bienvenida configurada se quita desde el panel.
- **Una búsqueda que ofreció «lo más parecido» sale dudosa** (regla D5) y entra a la muestra humana.
- **Cada borrador de sombra guarda lo que encontró la búsqueda** (`contexto.catalogo`) **y su revisión automática** (`contexto.autorrevision`: limpio, dudoso o falla).
- **El tablero «Entrenamiento»** mide en vivo la «ventana limpia» (48 h, 24 h sin reinicio, ≥ 200 búsquedas con 0 fallas, ≥ 60 revisiones humanas con ≥ 95 %, reproducción con 0 fallas y ≥ 95 % de acierto contra ventas). Sus botones son «Iniciar entrenamiento» y «Registrar reinicio (deploy)».
- **Dos comandos nuevos para el VPS** (`npm run sombra:autorrevision` cada 6 h y `npm run sombra:casos` cada 12 h) y el arnés de turnos con las fuentes `venta` y `sin_atender`. Las ventas reales son los borradores SAINT `creado` (`orders` tiene 0 filas en producción desde siempre).
- **Decisiones del operador, 30/11/2026:** el tope de la sombra sube de 5 a 10 USD por día (v2 hace más pasos que v1); se arranca un día hábil por la mañana (un domingo no llega a 200 búsquedas); tope total de las reproducciones: 15 USD (con `ARNES_MAX_CASOS`).

## Estado de producción que se asume (reporte de solo lectura del VPS, 29/11/2026)

Producción en `15fe043`, desplegada el 25/11. Las cinco migraciones de Seba v2 (`20261116010000`, `20261116020000`, `20261116030000`, `20261117010000`, `20261117020000`) ya aplicadas el 26/11. `main` = `699e506`, sin desplegar. `ai_globally_enabled` apagada desde el 22/10 y se queda apagada; `seba_v2_modo = apagado`; `shadow_daily_cap_usd = 5` (hay que subirlo a 10), `shadow_sample_pct = 100`; `buscar_repuesto` encendida; `payment_methods` con 0 filas; `orders` con 0 filas. Volumen: 360-560 búsquedas por día hábil, ~190 un domingo, 89 % del tráfico entre las 08:00 y las 19:59 VET.

**Esta rama y producción difieren en más que Seba v2:** al desplegarla también se despliega `699e506` (la tasa BCV relee a las 16:00 y 17:00; solo un comentario de `docker-compose.dokploy.yml` y código de servidor y del chip de la bandeja).

## Los commits, cinco puntos cada uno

Sobre `41f9665`, en este orden (las dos migraciones van cada una en su commit aparte):

### 1. `8ed7ee2` — [migración] El tablero de entrenamiento sabe cuándo empezó la sombra y cuenta sus borradores por revisión automática

1. Hash y título: arriba.
2. **Migración: sí**, `supabase/migrations/20261129010000_seba_v2_entrenamiento.sql`. Se aplica ANTES del código, con `PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1`. Agrega `agent_settings.entrenamiento_inicio` y `entrenamiento_reinicios`, la tabla `seba_entrenamiento_corridas` (RLS sin políticas; solo `service_role`) y la RPC `sombra_entrenamiento(p_desde)` (`security definer`, `is_supervisor_or_admin()` una vez, 42501 al resto, los dos revokes y grant a `authenticated` y `service_role`, autoverificada). Sin ella, la pestaña «Entrenamiento» dice «No disponible: falta aplicar la migración 20261129010000».
3. Variable de entorno: ninguna.
4. UI o servidor: solo base, tipos a mano (`database.types.ts`), el guardián de permisos y un paso nuevo del CI. No toca pantallas.
5. Verificado (según su mensaje): test SQL `supabase/tests/seba_v2_entrenamiento.sql` (permisos, 42501 para un asesor, agregados exactos con filas raras, corte de 7 días), cableado en el CI; el guardián `permisos-funciones.test.ts` cuenta las funciones `security definer` nuevas. El resultado de la corrida va en «Verificación global».

### 2. `9ecfb02` — Seba v2 ya no puede decir que hay un repuesto sin haberlo encontrado, y todo monto que escribe sale solo del inventario del turno

1. Hash y título: arriba.
2. Migración: **no**.
3. Variable de entorno: ninguna.
4. UI o servidor: solo servidor (`src/lib/seba2/`). Tampoco toca pantallas.
5. Verificado (según su mensaje): `existencia.test.ts` nuevo (una pregunta no afirma ni niega, lo negado no afirma, «tenemos envío», «hay que…» y «te confirmo si lo tenemos» quedan fuera), `guardas.test.ts` para `existencia_sin_busqueda` y `precio_fuera_de_inventario`, y un test de `prepararPago` que cobra el precio de hoy (cotizado a 10 $ y hoy a 12 $ se cobra a 12 $).

### 3. `d32e863` — Un revisor automático dice si cada búsqueda de Seba v2 salió limpia, dudosa o con falla, y cuándo terminó el entrenamiento

1. Hash y título: arriba.
2. Migración: **no**.
3. Variable de entorno: ninguna.
4. UI o servidor: módulo puro (`src/lib/seba2/autorrevision.ts`), sin efecto por sí solo; lo importan el borrador, el tablero (navegador), el arnés y los scripts.
5. Verificado (según su mensaje): `autorrevision.test.ts` (642 líneas): las cuatro fallas F1-F4, los tres dudosos, `contrastarConVenta`, `enMuestraHumana` (25 %, FNV-1a) y `evaluarEntrenamiento` con sus umbrales.

### 4. `25a2025` — Cada borrador de sombra guarda lo que encontró la búsqueda y su revisión automática, y un pago armado cuenta como existencia verificada

1. Hash y título: arriba.
2. Migración: **no** (`contexto` ya era `jsonb`).
3. Variable de entorno: ninguna.
4. UI o servidor: solo servidor. Escribe `contexto.catalogo` y `contexto.autorrevision`; log `sombra_autorrevision` (y `sombra_autorrevision_fallo` si el revisor lanza: el borrador se escribe igual).
5. Verificado (según su mensaje): `effects-sombra.test.ts`, `autorrevision-entrada.test.ts`, `tool-preparar-pago.test.ts` y `turno.test.ts` con los casos de lo guardado y de «un pago armado cuenta como existencia verificada».

### 5. `304adf8` — El VPS puede releer cada 6 horas todos los borradores del entrenamiento y sacar un reporte de triaje con las ventas al lado

1. Hash y título: arriba.
2. Migración: **no**.
3. Variable de entorno: ninguna en la app. Del shell del VPS: `SOMBRA_SUPABASE_URL` y `SOMBRA_SUPABASE_KEY` (obligatorias: sin ellas el comando FALLA, nunca se salta) y `SOMBRA_DESDE` (opcional, ISO).
4. UI o servidor: ni una ni otra: es un script (`scripts/sombra-autorrevision.ts`, `npm run sombra:autorrevision`) fuera de `npm test` y del CI.
5. Verificado (según su mensaje): `scripts/sombra-autorrevision.test.ts` con un cliente falso; el punto de entrada real (`.run.test.ts`) necesita la base real y no corre en la suite. Solo lee (espía de solo lectura) y escribe UNA fila `autorrevision` sin textos de clientes.

### 6. `2637273` — Control IA tiene una pestaña «Entrenamiento» que muestra en vivo si Seba v2 ya busca sin errores, y la sombra marca qué revisar

1. Hash y título: arriba.
2. Migración: **no** (pero lee la RPC de `8ed7ee2`: va después de ella).
3. Variable de entorno: ninguna.
4. **UI.** Pestaña nueva, botones «Iniciar entrenamiento» y «Registrar reinicio (deploy)» (con `assertRowsAffected`), insignia y filtro en «Sombra». Exige rebuild completo en Dokploy (~5 min), no recrear solo el contenedor.
5. Verificado (según su mensaje): `training-panel.test.tsx`, `shadow-panel.test.tsx`, `agent-control-view.test.tsx`, `training.test.ts`, `shadow.test.ts`, `shadow-data.test.ts` y `mutations-config-write.test.ts`. Pendiente por la regla del proyecto (jsdom no calcula layout): la verificación visual con Playwright a 390 px y en escritorio; ver «Verificación global».

### 7. `207f767` — Seba v2 busca el repuesto antes de preguntar por la moto: si el cliente nombra un producto, el primer paso del turno es buscarRepuesto

1. Hash y título: arriba. No estaba en el plan: salió de la corrida real del 29/11/2026.
2. Migración: **no**.
3. Variable de entorno: ninguna.
4. UI o servidor: solo servidor (`turno.ts`, `autorrevision.ts`, `prompt.ts` y el guion `docs/seba-v2/system-prompt-seba-v2.md`). Rige solo el paso 0 y solo si la herramienta existe; «¿tienen envío a Caracas?» ya no cuenta como pedido de producto.
5. Verificado (según su mensaje): tests nuevos en `turno.test.ts`, `autorrevision.test.ts` y `prompt.test.ts`.

### 8. `a41d817` — [migración] La reproducción del entrenamiento de Seba v2 lee las ventas reales: los borradores SAINT creados, con su conversación y sus renglones

1. Hash y título: arriba. Enmienda del 30/11.
2. **Migración: sí**, `supabase/migrations/20261130010000_ventas_saint_para_reproduccion.sql`, ANTES del código (aunque la app no la llama: la necesita `npm run sombra:casos`). `ventas_saint_para_reproduccion(p_desde)` devuelve los borradores `creado` (factura EN ESPERA en SAINT, no cobrada) con conversación, contacto y renglones `{codprod, cantidad}`, acotado a 90 días y 5.000 filas; el precio nunca viaja. `security definer`, los dos revokes y grant SOLO a `service_role`, autoverificada. Mismo comando `psql -1 -v ON_ERROR_STOP=1`.
3. Variable de entorno: ninguna.
4. UI o servidor: solo base.
5. Verificado: test SQL `supabase/tests/ventas_saint_para_reproduccion.sql` en verde contra la base local, con la migración aplicada dos veces (idempotente); quitando un revoke el test se pone rojo. Su paso en `.github/workflows/ci.yml` llega en el commit de documentación de esta misma entrega.

### 9. `503fa57` — El VPS reproduce con Seba v2 los chats reales que terminaron en una venta SAINT y los que siguen sin atender, y el arnés mide si cotizó lo que se vendió

1. Hash y título: arriba.
2. Migración: **no** (usa las dos anteriores).
3. Variable de entorno: ninguna en la app. Del shell del VPS: `SOMBRA_SUPABASE_URL` y `SOMBRA_SUPABASE_KEY` (obligatorias) y `SOMBRA_DIAS` (30), `SOMBRA_MAX_CASOS` (150) y `SOMBRA_MAX_SIN_ATENDER` (50) opcionales para `npm run sombra:casos`; `ARNES_MAX_CASOS` (opcional, entero positivo; un valor mal escrito lanza) para `npm run test:arnes-turnos`, que además necesita `ARNES_SUPABASE_URL`, `ARNES_SUPABASE_KEY` (aquí `service_role`, porque escribe la fila `reproduccion`) y la llave del modelo, como en `docs/PRODUCCION.md` §24.4.
4. UI o servidor: ni una ni otra: scripts (`scripts/sombra-casos-desde-crm.ts`, `scripts/arnes-turnos-v2.*`) fuera de `npm test` y del CI. Toca `database.types.ts` (tipo de la RPC) y `vitest.config.ts` (excluye el `.run.test.ts` nuevo).
5. Verificado (según su mensaje): `sombra-casos-desde-crm.test.ts` (el corte de ráfaga, el parseo, un caso por conversación), `arnes-turnos-v2.chequeos.test.ts`, `arnes-turnos-v2.caso.test.ts` y `arnes-turnos-v2.test.ts`. Los chequeos de montos pasan a llamarse `precio_del_inventario` y las puertas viejas no cambian. Corridas reales: solo en el VPS (necesitan base y modelo).

### 10. `b88fe36` — Seba v2 se pone al día con main: trae la tasa BCV releída a las 16:00 y 17:00

1. Hash y título: arriba. Es el merge de `origin/main` = `699e506`; único conflicto, `docs/GLOSARIO.md`.
2. Migración: **no**.
3. Variable de entorno: ninguna.
4. UI y servidor, pero ya vienen de `main` (`699e506`): `bcv-schedule.ts`, `bcv-alerta.ts`, el chip de la tasa, la ruta `api/cron/bcv-refresh` y un comentario de `docker-compose.dokploy.yml`. Por eso `main` avanza por fast-forward.
5. Verificado (según su mensaje): sin migraciones del lado de `main`; el conflicto del glosario se resolvió con las líneas de Seba v2 y la de `bcv-schedule.ts`.

### 11. `c29c3c0` — Una búsqueda que ofreció «lo más parecido» sale dudosa en la revisión automática y entra a la muestra humana

1. Hash y título: arriba. Decisión del operador del 30/11/2026, tras la corrida real: «filtro de aire» relajó «aire» y cotizó un «Filtro de aceite», y el revisor lo dejó limpio.
2. Migración: **no**.
3. Variable de entorno: ninguna.
4. Servidor y UI mínima: la regla D5 `busqueda_relajada` (dudosa, no reinicia la ventana) y su etiqueta en «Sombra». `AUTORREVISION_VERSION` pasa a 2.
5. Verificado: tests de la regla en positivo y negativo, y una mutación (`> 0` → `>= 0`) que la pone en rojo. En la corrida real, «filtro de aire» salió dudoso por D5.

### 12. `e43866b` — El borrador de sombra y el resumen del triaje esperan la versión 2 del revisor automático

1. Hash y título: arriba. Dos tests seguían esperando la versión 1.
2. Migración: **no**. 3. Variable de entorno: ninguna. 4. Solo tests.
5. Verificado: los dos archivos en verde.

### 13. `6a2e6f4` — Seba v2 ya no ofrece Cashea: cobra solo de contado y le pasa a ventas a quien pregunta por Cashea

1. Hash y título: arriba. Decisión del operador (29-30/11/2026): hoy no se trabaja con Cashea. En la primera corrida real, 9 de 12 respuestas cerraban con «Puedes pagar con Cashea o de contado».
2. Migración: **no**.
3. Variable de entorno: ninguna. El interruptor es de código: `SEBA2_OFRECE_CASHEA = false` (`src/lib/seba2/cashea.ts`).
4. Solo servidor: el guion, el cierre de cotización, TURNO ACTUAL, `prepararPago` (solo formas de contado activas; sin ninguna, no se ofrece) y la guarda nueva `cashea_ofrecida`. Reconocer una orden o un comprobante de Cashea sigue igual. **La bienvenida configurada (`welcome_text`) NO la cambia el código:** la línea de Cashea se quita desde el panel (§25.2).
5. Verificado: tests de cada pieza, y la mutación `SEBA2_OFRECE_CASHEA = true` pone 12 tests en rojo.

### 14. `03dee8e` — Al reescribir por Cashea, Seba v2 reescribe en vez de contestarle a la instrucción, y esa guarda ya no llena la muestra humana

1. Hash y título: arriba. Lo destapó la segunda corrida real: con la instrucción vieja, el modelo contestó «Entendido. Ofreceré únicamente Pago móvil…», un texto que en vivo le habría llegado al cliente.
2. Migración: **no**. 3. Variable de entorno: ninguna. 4. Solo servidor.
5. Verificado: un test exige que TODAS las instrucciones de reescritura empiecen con «Reescribe tu respuesta» (dio rojo antes del arreglo). D4 deja de contar `cashea_ofrecida`, con dos tests. En la tercera corrida real, las cinco reescrituras salieron limpias.

### 15. `f03cfda` — documentación (manual §25, glosario, `CLAUDE.md` y este reporte)

Sin migración, sin variables, sin código.

### 16. Este commit — El cálculo de Cashea lo hace siempre un asesor: Seba v2 no da ni el precio con Cashea, y la búsqueda deja de sugerirle ofrecerla

1. Hash y título: arriba. Decisión del operador (30/11/2026): la inicial, las cuotas y los precios de Cashea los calcula una persona. Al revisarlo apareció la causa real de que el modelo nombrara Cashea en 3 de cada 5 cotizaciones: la instrucción que `buscarRepuesto` le devolvía con existencia terminaba en «cómo prefiere pagar, con Cashea o de contado». No era el guion.
2. Migración: **no**. 3. Variable de entorno: ninguna. 4. Solo servidor: `tool-buscar-repuesto.ts` (la instrucción sin Cashea mientras `SEBA2_OFRECE_CASHEA` sea false), una línea más en el guion («Tampoco calcules ni digas la inicial, las cuotas ni el precio con Cashea: los calcula un asesor.»), y la guarda `cashea_calculada` frena además cualquier monto en una oración que nombre Cashea, aunque el cliente la haya nombrado y aunque la cifra salga del inventario.
5. Verificado: los tests nuevos dieron rojo antes del cambio; quitar el chequeo nuevo de la guarda pone rojos dos tests. `src/lib/seba2` y el revisor automático: 940 tests en verde; `tsc` sin errores. Qué mirar en la sombra: `cashea_ofrecida` debería dispararse mucho menos que en la corrida local.

**No está en esta rama:** `entrega/ventas-activas-tarjeta` (`36cf178`, la tarjeta resumida y la cuenta regresiva de «ventas activas») es una entrega APARTE ya pusheada. Esta rama no la trae. Si por eso `main` ya no es `699e506`, el fast-forward de abajo no es posible: ver el paso 4.

## Verificación global

Sobre la punta de la rama (`b88fe36` más este commit de documentación), el 30/11/2026:

- `npx tsc --noEmit`: sin errores.
- Suite completa (`npx vitest run`): 373 archivos y 8.897 tests en verde (1 saltado, 3 `todo`).
- `npx eslint .`: sin errores.
- Build en frío (`.next` borrada, `npm run build`): verde, con `.next/BUILD_ID` nuevo.
- Tests SQL nuevos contra la base local: `seba_v2_entrenamiento.sql` y `ventas_saint_para_reproduccion.sql` en verde; la migración `20261130010000` se aplicó dos veces sin fallar.
- **Corrida real local, con el modelo de verdad y la IA global APAGADA** (`ai_globally_enabled = false`, `seba_v2_modo = sombra`, canal `pending`: nada salió a WhatsApp). Se mandaron 12 mensajes al webhook local, desde 12 números ficticios distintos: con moto, sin moto, un repuesto que no existe, una lista de tres, «¿tienen envío a Caracas?», un precio dado por el cliente, un saludo solo y otros.
  - Salieron los 12 borradores por el camino real (webhook → cola → costura → sombra), sin ningún error en el log. Esto confirma de punta a punta que la sombra corre con la IA global apagada.
  - Los 9 que buscaban un repuesto llamaron a `buscarRepuesto` y guardaron `contexto.catalogo` y `contexto.autorrevision`. Resultado de la revisión: 7 limpios y 2 dudosos (`consulta_sin_resultado`: el catálogo de demostración no los tiene). Ninguna falla y ninguna guarda disparada. Todo monto escrito salió del inventario.
  - «¿tienen envío a Caracas?» y «me lo dejan en 20$» no buscaron y pasaron al área que corresponde. El saludo solo recibió la bienvenida y la pregunta fija.
  - Todos guardaron `model = openai/openai/gpt-5.6-luna`, y `shadow_spend_today()` sumó el gasto con esa clave. Con la tarifa de producción (0,20 / 1,20 USD por millón), un borrador costó en promedio 0,0023 USD (máximo 0,0026), con unos 10.800 tokens de entrada (5.000 en caché), 118 de salida y 1,9 llamadas. A 1.470 bloques por día son unos 3,4 USD: el tope de 10 tiene margen.
- CI sobre `8522abb` (rama `ci/seba-v2-sombra-intensiva`, run 46430170575): verde en los dos jobs.
- **Segunda y tercera corrida real** (después de los commits 11 a 14), 11 mensajes más por el mismo camino:
  - Ningún texto que habría salido nombra Cashea, y todos cierran con las formas de contado activas. «¿aceptan cashea? quiero la batería» buscó la batería y pasó a ventas.
  - El modelo intenta nombrar Cashea en 3 de cada 5 cotizaciones, incluso con la bienvenida sin Cashea. La causa era la instrucción de `buscarRepuesto` (corregida en el commit 16), no el guion. La guarda lo atrapa y la reescritura sale limpia. Cada vez suma una llamada al modelo; el costo sigue lejos del tope.
  - «filtro de aire» salió dudoso por D5.
- Tras los commits 11 a 16: `tsc`, `eslint`, la suite completa y el build en frío, otra vez; el CI, en el mensaje de entrega.

## Pasos del VPS, para copiar y pegar

**1. Confirmar producción.** Preguntar al operador en qué commit está y comprobar las cinco migraciones de Seba v2 (deberían estar aplicadas desde el 26/11):

```bash
git fetch origin
git diff --name-only <produccion>..origin/entrega/seba-v2-sombra-intensiva -- supabase/migrations
```

Con producción en `15fe043` salen exactamente siete archivos: las cinco de Seba v2 (`20261116010000`, `20261116020000`, `20261116030000`, `20261117010000`, `20261117020000`; ya aplicadas, no se repiten) y las dos de esta entrega. Si aparece otra, producción NO está donde se supone: parar y avisar.

**2. Respaldo y simulacro** como en cada entrega con migración (`docs/PRODUCCION.md` §7), y registrar cada migración en `supabase_migrations.schema_migrations`.

**3. Aplicar las dos migraciones, en orden, fuera de hora pico:**

```bash
git worktree add ../seba-v2-sombra origin/entrega/seba-v2-sombra-intensiva && cd ../seba-v2-sombra
for m in 20261129010000_seba_v2_entrenamiento 20261130010000_ventas_saint_para_reproduccion; do
  PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 \
    -f "supabase/migrations/$m.sql" || break
done
```

Si cortan por `lock_timeout` (5 s) se reintentan: son idempotentes. Comprobar a mano lo de `docs/PRODUCCION.md` §25.3.

**4. Los dos tests SQL, contra la COPIA del simulacro y no contra producción.** Los dos corren dentro de una transacción que termina en `rollback`, pero antes BORRAN datos reales dentro de ella para contar exacto (borradores de sombra y corridas el primero; `liminal.saint_borradores` y `presupuestos` el segundo) y el segundo puede frenar al agente de réplica mientras dura. Ninguno usa `\i`:

```bash
docker exec -i <contenedor-de-la-copia> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f - < supabase/tests/seba_v2_entrenamiento.sql
docker exec -i <contenedor-de-la-copia> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f - < supabase/tests/ventas_saint_para_reproduccion.sql
```

Sin error = verde. Reportar la salida de los dos.

**5. Fast-forward de `main` (lo pide el operador, no el VPS por su cuenta).** La rama ya contiene `699e506`:

```bash
git fetch origin
git merge-base --is-ancestor origin/main origin/entrega/seba-v2-sombra-intensiva && echo "ff posible" || echo "NO es ff: avisar"
git checkout main
git merge --ff-only origin/entrega/seba-v2-sombra-intensiva
git push origin main
```

Si da «NO es ff», `main` avanzó (por ejemplo con `entrega/ventas-activas-tarjeta`): NO forzar. Avisar al operador: hay que unir `main` a esta rama y repetir la verificación global antes del push.

**6. Deploy manual en Dokploy, con rebuild completo** (esta entrega toca la interfaz: ~5 min, no basta recrear el contenedor). Sin variables de entorno nuevas.

**7. Verificar después del deploy, con el modo todavía en `apagado`:**

- La bandeja, el chat y Control IA abren como siempre.
- Control IA → con un supervisor aparece la pestaña «Entrenamiento» y dice «Sin iniciar»; con un asesor no aparece.
- El log NO muestra `turno_modo_v2_no_legible` ni `webhook_sombra_no_consultable`. Si aparecen, falta una migración o PostgREST no recargó el esquema (`notify pgrst, 'reload schema';`).
- El CI de GitHub sobre `main` en verde.

**8. Operar las 48 h con `docs/PRODUCCION.md` §25:** preparación (modo, IA global apagada, `buscar_repuesto`, muestreo 100, tope a 10, etiqueta del modelo contra `model_pricing`, formas de pago), arranque desde «Iniciar entrenamiento», autorrevisión cada 6 h, reproducción cada 12 h, cortes y fin.

### Mensaje para el Claude del VPS

```text
Entrega «Seba v2 entrena 48 h en la sombra»: rama origin/entrega/seba-v2-sombra-intensiva (ya contiene main = 699e506). Lee docs/entregas/2026-11-29-sombra-intensiva.md en esa rama y sigue «Pasos del VPS». En este orden: (1) confirma en qué commit está producción (debería ser 15fe043) y que las cinco migraciones de Seba v2 (20261116010000 a 20261117020000) siguen aplicadas desde el 26/11; (2) aplica 20261129010000 y luego 20261130010000 con PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 y regístralas en schema_migrations; (3) corre supabase/tests/seba_v2_entrenamiento.sql y supabase/tests/ventas_saint_para_reproduccion.sql contra la COPIA del simulacro, no contra producción (borran datos reales dentro de su transacción y terminan en rollback), y repórtame la salida; (4) avísame antes del fast-forward de main a esa rama: lo pido yo, y si main ya no es 699e506 (la entrega entrega/ventas-activas-tarjeta, 36cf178, es aparte y no está en esta rama) NO fuerces nada; (5) deploy manual en Dokploy con rebuild completo (hay interfaz nueva), sin variables de entorno nuevas; (6) verifica con el modo todavía en «apagado» y sigue docs/PRODUCCION.md §25. NO cambies seba_v2_modo ni la IA global por tu cuenta: el entrenamiento arranca cuando un supervisor pulse «Iniciar entrenamiento», un día hábil por la mañana, con shadow_daily_cap_usd en 10 y shadow_sample_pct en 100; pasar a copiloto lo decide el operador. Antes de arrancar comprueba que la etiqueta del modelo (agent_shadow_drafts.model) tenga su fila en model_pricing, o el tope de gasto no corta, y que la bienvenida (agent_settings.welcome_text) ya no anuncie Cashea: Seba v2 no la ofrece desde esta entrega, pero esa línea la quita un supervisor desde el panel (§25.2). El cálculo de Cashea (inicial, cuotas y precios) lo hace siempre un asesor. Topes: 10 USD por día para la sombra y 15 USD en total para las reproducciones (usa ARNES_MAX_CASOS). Todo lo que exija código me vuelve como entrega nueva. Repórtame qué viste en cada verificación.
```

## Lo que no se pudo verificar antes de producción

- **El modelo real sobre chats reales.** En local se corrió con el modelo real, pero contra el catálogo de demostración del seed (16 productos con existencia): varios «lo más parecido» salen por eso. Solo el VPS corre el turno real sobre el catálogo y los chats reales.
- **No hay verificador de solo lectura en `scripts/sql/`** para las dos migraciones nuevas: se apoyan en su autoverificación y en las consultas de `docs/PRODUCCION.md` §25.3.
- **Formas de pago:** `payment_methods` está vacía en producción. No frena el entrenamiento de búsqueda, pero sin cargarla no se mide el eje de pago.
- **Costo real de una reproducción por caso:** no se midió; por eso el manual pide una primera corrida chica con `ARNES_MAX_CASOS`.
- **Ruido fuera de alcance:** el webhook escribe ~1.500 `agente_no_puede_correr` por día porque la IA global está apagada (no es el reconciliador), y la demora (`demora_activa`) no envía por la misma razón; se puede apagar para bajar el ruido.
