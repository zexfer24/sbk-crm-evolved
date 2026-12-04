<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# SBK Motors CRM — Contexto y Reglas para Agentes

## 1. Contexto de negocio
CRM multiagente de ventas por WhatsApp para **SBK Motors**, tienda de motos y repuestos en Barinas, Venezuela:
- **Zona horaria única del negocio:** `America/Caracas` (`src/lib/time-zone.ts`, corte diario con `crmDayKey`/`todayKey` en `sales-day.ts`, nunca zona local del navegador).
- **Canales e integraciones reales:** WhatsApp Cloud API de Meta o 360dialog (`src/lib/whatsapp/provider.ts`), tasa oficial **BCV** cuatro veces al día (`src/lib/ai/bcv.ts`), e integración bidireccional con el sistema administrativo **SAINT** mediante el agente externo **LiminalReplicant** (sincroniza inventario hacia `public.products`, procesa cola de borradores `liminal.saint_borradores` y publica vistas de facturación real).
- **Roles (`agents.role`):** `agent` (asesor de ventas), `supervisor` y `admin` (gerencia: paneles, configuración IA y metas), `caja` (solo lectura de `/inventario` y envío de presupuestos de mostrador) y `seguridad` (dueños con TOTP cada 12 h: entran desde cualquier lugar pero ven únicamente `/seguridad` para aprobar computadoras, exigir equipo autorizado, bloquear cuentas y cambiar claves/nombres).

## 2. Arquitectura en 4 capas
1. **Ingreso y colas asíncronas (`src/app/api/webhooks/whatsapp`, `src/lib/ai/queue.ts`, `redis-queue.ts`):**
   - El webhook valida HMAC (`meta`) o `x-sbk-webhook-token` (`360dialog`), persiste con `service_role` y **encola** en Redis (Lua, ventana de silencio 2 s / 6 s); nunca ejecuta IA en línea.
   - Crons por minuto con `CRON_SECRET`: `api/cron/process-queue` (reconcilia, drena y purga `agent_turn_calls` > 90 días), `api/cron/asesor-sin-responder` y `api/cron/bcv-refresh`.
2. **Agente vendedor IA — Seba v1 y Seba v2 (`src/lib/ai/`, `src/lib/seba2/`):**
   - Seba v1 ejecuta fase 0 (escenarios/playbooks) + fase 1 (intención) en paralelo y loop de herramientas; Seba v2 opera por modos (`apagado`, `sombra`, `copiloto`, `fuera_de_horario`, `siempre`) con lectura multimedia, autorrevisión y reproducción contra ventas reales.
   - **Frenos independientes:** lease lock por conversación, cupos globales y rate-limit (`AGENT_*` y `AI_*` se escalan siempre juntos), tope diario (`agent_can_run` / `shadow_can_run`), gracia humana (`humanClaimsChat`), `identity-guard.ts` y guardas de Seba v2 (solo precios del inventario de ese turno, sin afirmar stock sin búsqueda, y **cero oferta ni cálculo de Cashea**: pasa a asesor).
3. **Frontend y dominio puro (`src/app/`, `src/components/`, `src/lib/`, `src/proxy.ts`):**
   - Next.js 16 App Router (`node_modules/next/dist/docs/`). `src/proxy.ts` + `lib/supabase/middleware.ts` + `lib/acceso/navegacion.ts` resuelven sesión, rutas por rol y redirección a `/equipo` (`GuardiaDeEquipo` en `app/layout.tsx` expulsa en caliente si revocan el equipo o cambian clave).
   - Reglas de negocio en módulos TS puros (`inbox-filters`, `dashboard`, `sale-cart`, `paneles/*`, `ventas-saint/*`, `acceso/*`) separados de React para testear sin DOM ni red.
4. **Base de datos y réplica (`supabase/`, esquemas `public`, `saint`, `liminal`):**
   - Supabase self-hosted (`supabase-squad`): Postgres + GoTrue + Realtime + Storage (`whatsapp-media` privado vía `api/media/[...path]`; `product-photos` público).
   - RLS activo en todo `public`; operaciones privilegiadas encapsuladas en RPCs `security definer` que comprueban rol una sola vez al entrar para evitar `statement timeout` por evaluación RLS fila a fila.

## 3. Invariantes críticas (innegociables)
- **Flujo obligatorio `liminalwork`:** ningún cambio de código, diseño o SQL se implementa directo. Orden estricto: contexto → plan detallado aprobado por el operador → delegación por tarea vía `invoke_subagent` con brief cerrado → reporte ejecutivo sin volcados crudos → tests en verde y actualización de `docs/GLOSARIO.md` en el **mismo commit**.
- **Idioma y commits:** todo en español (código nuevo, comentarios con el *porqué* e incidentes fechados, logs con `errorText` de `lib/log.ts`, UI). Commits narrativos de una frase describiendo el efecto observable (prohibido `feat:` / `chore:`); usar `git commit -F <archivo>` para mensajes complejos.
- **Migraciones inmutables y separadas:** prohibido editar migraciones ya publicadas en `supabase/migrations/*.sql`. Toda migración nueva lleva `[migración]` en el título, va en su propio commit **antes** del código que la consume, usa `set local lock_timeout = '5s'` con guarda de transacción (`psql -1 -v ON_ERROR_STOP=1`) y verifica el catálogo al final. Antes de desplegar en el VPS, calcular siempre `<produccion>..HEAD`.
- **Doble `revoke` en toda `security definer` de `public`:** toda función `security definer` nace en su misma migración con **ambos** revokes explícitos —`revoke execute on function ... from public;` y `revoke execute on function ... from anon, authenticated;`— seguidos del `grant execute` mínimo necesario. Resguardado estáticamente por `src/lib/permisos-funciones.test.ts` y en vivo por `supabase/tests/permisos_funciones.sql`. Única lista blanca en SQL (invocadas por políticas RLS `TO public`): `is_agent`, `is_supervisor_or_admin`, `acceso_ok`, `acceso_rol`.
- **Identidad firmada y puerta única `acceso_rol()`:**
  - En servidor, leer identidad solo desde claims verificadas del JWT (`src/lib/supabase/claims-del-token.ts`: `sub`, `session_id`, `iat`), **jamás** de `session.user` de la cookie editable. Recordar: `createClient()` (`@/lib/supabase/server`) corre como `authenticated`; solo `createAdminClient()` (`@/lib/supabase/admin`) es `service_role`.
  - En Postgres, `is_agent()`, `is_supervisor_or_admin()` y `can_read_inventory()` delegan en `acceso_rol()` / `acceso_ok()` (con corte inmediato de tokens pre-cambio de clave vía `acceso_token_cerrado()`). Ninguna RPC `security definer` que entregue datos puede esquivar esa puerta. Contraseñas protegidas por el trigger `acceso_guardia_clave` sobre `auth.users`.
- **Invariante «ningún lead invisible»:** ningún camino en `lib/ai/` o webhooks abandona una conversación con `awaiting_reply = true` sin registrar su fila en `conversation_handoffs`. `awaiting_reply` solo se apaga con respuesta real (`last_reply_at`), nunca con notas, eventos ni `is_auto_reply`.
- **Propiedad de tablas y layout:**
  - `public.products` es de **solo lectura** para el CRM salvo `weight_kg`; su único dueño es SAINT vía `saint.sync_products()`.
  - `last_customer_message_at` y `last_message_preview` los escriben únicamente los triggers SQL; toda tabla nueva que escuche el cliente debe verificarse en la publicación `supabase_realtime`.
  - `AppRail` debe renderizar **un único hijo DOM directo** (`app-rail.test.tsx`) para no romper el grid de dos columnas de `.crm` y `.dash-frame`.
- **Separación estricta de ventas (`enviado` vs `facturado`):**
  - `panel_*` y la tabla `ventas_saint` miden lo **enviado a SAINT** desde el CRM (esperas aún sin cobrar; piso `2026-11-16` en `paneles_inicio()`).
  - Las 7 RPCs `facturado_*` (`/ventas-saint` y todo el dinero del Dashboard `/panel`) miden lo **facturado realmente en SAINT**, leyendo en vivo las vistas de `LiminalReplicant` con montos nativos de SAINT (divisa interna de SAINT llevada a sin IVA vía `divisa * base / total`; comparación Online/Tienda desde `2026-12-03`). Prohibido abrir `SELECT` de esas vistas o de `safact`/`saitemfac`/`ssusrs` a `anon` o `authenticated`; ante ausencia o descuadre responden `SV001`/`SV002`/`SV003` («No disponible») sin exponer márgenes/costos.
- **Resguardo al mutar archivos:** para pruebas de mutación sobre archivos con trabajo sin commitear, respaldar con `cp` y restaurar desde la copia; prohibido usar `git checkout -- <archivo>`. No tocar ni versionar `mockups/`, `.env.local*`, `CREDENCIALES.txt` ni `privado/`.

## 4. Comandos de verificación (Linux)
```bash
export PATH="/home/liminalflow/.local/node-v22/bin:/home/liminalflow/.local/bin:$PATH"
npx next typegen && npx tsc --noEmit          # Tipos de Next 16 + TypeScript
npm run lint                                  # ESLint (0 errores)
npx vitest run <ruta/al/archivo.test.ts>      # Test puntual (entorno node por defecto; jsdom por docblock)
npm run test -- --no-file-parallelism         # Suite completa sin contención de workers
npm run build                                 # Build real (¡NUNCA usar `rtk next build`: finge éxito sin compilar!)
```
Contratos SQL locales (reconstruye migraciones y corre suites transaccionales):
```bash
supabase db start
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/permisos_funciones.sql
supabase stop --no-backup
```
*(Arneses fuera de la suite normal: `npm run test:arnes`, `npm run test:arnes-turnos`, `npm run sombra:casos`, `npm run sombra:autorrevision`).*

## 5. Documentación bajo demanda (leer antes de explorar a ciegas)
- `docs/GLOSARIO.md` — Mapa módulo por módulo de cada archivo, ruta, componente, script y migración.
- `docs/PRODUCCION.md` — Runbook completo del VPS y Dokploy (incluye §24–§25 Seba v2, §26 Acceso por equipo y §27 Ventas SAINT).
- `docs/entregas/` — Hojas de ruta ejecutables por entrega para el agente del VPS (`2026-12-04-entrega-unificada-acceso-y-ventas-saint.md` unifica la salida actual).
- `CLAUDE.md` — Bitácora extensa de decisiones históricas y trampas detalladas con casos reales de producción.
