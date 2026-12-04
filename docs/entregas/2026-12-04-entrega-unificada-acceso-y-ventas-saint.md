# Entrega unificada: acceso por equipo autorizado y «Ventas SAINT» (4/12/2026)

Rama `main`, consolidando en una sola salida las entregas `entrega/acceso-por-equipo` (`51fe048`) y `entrega/ventas-saint` (`3b76512`) sobre `5150838`, más las pruebas de cruce entre ambas. Trae **dos migraciones** (`20261202010000_acceso_por_equipo.sql` y `20261203010000_ventas_saint_facturado.sql`), **cero variables de entorno nuevas** en la aplicación y los scripts operativos para permisos, verificación, alta de cuentas `seguridad` y apagado/reversa de emergencia.

> **Regla de punto de partida:** antes de ejecutar cualquier comando, comprobar en qué commit real está producción y calcular las migraciones pendientes sobre `<produccion>..HEAD` (`git diff --name-only <produccion>..HEAD -- supabase/migrations`), nunca asumiendo `5150838` sin verificarlo. Si producción aún no tiene aplicadas `20261129010000_seba_v2_entrenamiento.sql` y `20261130010000_ventas_saint_para_reproduccion.sql` (entrega de sombra intensiva ya presente en `5150838`), deben aplicarse **antes** que las dos de esta guía, en ese orden.

---

## 1. Qué cambia por rol

- **Gerencia (`supervisor` y `admin`):**
  - Nueva entrada **«Ventas SAINT»** (`/ventas-saint`) después de «Asesores», con pestañas **Resumen**, **Online** y **En tienda** sobre lo **facturado realmente en SAINT** (bolívares como moneda principal y divisa sin IVA debajo, comparativa contra período anterior cortando el último día a la hora del último documento copiado, descarga CSV, seguimiento de pedidos enviados desde el CRM y alertas).
  - **El Dashboard (`/panel`) mide ahora solo lo facturado en SAINT** («Facturado hoy» con meta editable y ritmo por hora, «Facturado en SAINT» del período, ticket, facturas y quién facturó; de lo enviado queda únicamente «Pedidos sin facturar»).
  - **Analíticas y Asesores** pasan a rotular como **«enviado a SAINT»** lo que sale del CRM, y Analíticas recupera la vista **«En tienda»** con lo facturado en mostrador.
  - Desaparece la pestaña «Equipo» de Control IA: los nombres visibles y las contraseñas de las cuentas ya no los edita un `admin`, sino exclusivamente la cuenta `seguridad`.
  - Con la exigencia de equipo encendida, gerencia también necesita entrar desde una computadora aprobada en `/seguridad` (tanto en `/panel` como en `/ventas-saint`).
- **Asesores (`agent`):**
  - Ven **«Ventas SAINT»** (`/ventas-saint`) acotada exclusivamente a **«Mis pedidos»** y sus alertas propias (sin totales del negocio ni ventas de otros asesores, bloqueado en base con `42501` / `P0002`).
  - Con la exigencia de equipo encendida, sin computadora aprobada son redirigidos a `/equipo` (donde ven su código de 6 caracteres para que los dueños la aprueben) y la base les devuelve 0 filas / `42501`.
- **Caja (`caja`):**
  - Su menú sigue mostrando únicamente **Inventario** (`/inventario`); cualquier intento de abrir `/ventas-saint` redirige a `/inventario` y las siete funciones `facturado_*` responden `42501`. Cuando se encienda la exigencia, las PCs de caja también requieren aprobación en `/seguridad`.
- **Dueños (`seguridad`):**
  - Nuevo rol dedicado (dos cuentas personales, una por dueño, con segundo factor TOTP obligatorio renovado cada 12 h). Entran desde cualquier equipo o teléfono, pero **solo ven `/seguridad`** (panel «Accesos del CRM»): aprueban, renombran y revocan computadoras, encienden o apagan la exigencia de equipo autorizado, bloquean/desbloquean cuentas y cambian nombres o contraseñas. No aparecen en listas de agentes, métricas ni reparto, y reciben `42501` en `facturado_*`.

---

## 2. Pre-chequeos obligatorios (antes de tocar base o contenedores)

Sin estos dos frentes verificados **no se inicia el despliegue**:

### 2.1 GoTrue y contenedor de Auth (acceso por equipo)

Inspeccionar el contenedor de GoTrue sin volcar secretos en consola:

```bash
docker inspect <contenedor-auth> --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^GOTRUE_(DISABLE_SIGNUP|MFA_TOTP_ENROLL_ENABLED|MFA_TOTP_VERIFY_ENABLED|SECURITY_REFRESH_TOKEN_ROTATION_ENABLED|JWT_EXP)='
docker inspect <contenedor-auth> --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^GOTRUE_(SECURITY_DB_ENCRYPTION_|SMTP_)[A-Z_]*=.' | cut -d= -f1
docker inspect <contenedor-auth> --format '{{.Config.Image}}'
```

- `GOTRUE_DISABLE_SIGNUP=true` obligatorio (si es `false`, parar, avisar al operador, cerrarlo y auditar cuentas desconocidas).
- `GOTRUE_MFA_TOTP_ENROLL_ENABLED=true` y `GOTRUE_MFA_TOTP_VERIFY_ENABLED=true` obligatorios (sin TOTP no pueden crearse cuentas `seguridad`).
- `GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED=true`.
- Anotar etiqueta de imagen de GoTrue, valor de `GOTRUE_JWT_EXP` (o indicar que usa el default) y presencia de `GOTRUE_SECURITY_DB_ENCRYPTION_*` y `GOTRUE_SMTP_*` (si hay SMTP activo, recordar al operador que dar de baja a alguien exige **Bloquear cuenta**, nunca solo cambiar clave).
- Verificar en Postgres que GoTrue conecta como `supabase_auth_admin` y **no** como `postgres`:
  ```sql
  select distinct usename from pg_stat_activity;
  ```
  Si GoTrue conectara como `postgres`, **parar y avisar**: el trigger `acceso_guardia_clave` exime a `postgres` y no protegería las contraseñas.

### 2.2 LiminalReplicant y vistas de SAINT («Ventas SAINT»)

1. Confirmar que el relevamiento de solo lectura (`docs/planes/2026-12-02-ventas-saint-prompt-vps.md`) fue entregado y que **la copia histórica de SAINT terminó y cuadró** contra SQL Server.
2. Confirmar que existen en `public` las seis vistas publicadas por LiminalReplicant: `venta_diaria_detalle`, `venta_diaria`, `ventas_por_documento`, `ventas_por_producto`, `pedidos_crm_estado` y `esperas_crm_productos`, además del esquema `liminal` con `liminal.ventas_cfg` y `liminal.borrador_de_espera`. **Si falta cualquiera, parar y avisar al operador (nunca crearlas ni sustituirlas a mano).**

---

## 3. Secuencia estricta de despliegue (fuera de hora pico)

> **Advertencia crítica de orden:** la base de datos se actualiza **ANTES** de desplegar el nuevo contenedor. El nuevo Dashboard (`/panel`) lee únicamente las funciones `facturado_*`; sacar el contenedor antes de aplicar los permisos y las migraciones dejaría `/panel` en «No disponible» y `/api/acceso/*` en `503`.

### Paso 0 — Punto de restauración y copia de trabajo en el VPS

1. Anotar en Dokploy el identificador exacto de la imagen y contenedor actualmente en ejecución, además del commit `<produccion>` desplegado, para poder volver atrás en un paso.
2. Actualizar una copia limpia del repositorio en el VPS en el commit objetivo de `main` y ejecutar `npm ci` (los directorios `scripts/` y `docs/` están excluidos por `.dockerignore` y no existen dentro del contenedor standalone; además `scripts/crear-usuario-seguridad.ts` requiere Node ≥ 22.18).
3. Revisar `git diff --name-only <produccion>..HEAD -- supabase/migrations` y aplicar primero cualquier migración previa pendiente.

### Paso 1 — Cerrar y otorgar permisos sobre las vistas de SAINT

Ejecutar como `supabase_admin` (las vistas pertenecen a `liminal_replicator`):

```bash
PGOPTIONS="-c lock_timeout=5s" psql "<url-como-supabase_admin>" -1 -v ON_ERROR_STOP=1 \
  -f scripts/sql/2026-12-ventas-saint-permisos.sql
```

- Esperar el `NOTICE`: `permisos: listo. … anon y authenticated no leen ninguno, postgres sí.` (si falla por `lock_timeout`, reintentar: es transaccional e idempotente).
- **Pedido operativo para LiminalReplicant (`setup/08_ventas_canal_supabase.sql`):** solicitar que su instalador mantenga los grants a `postgres` (`USAGE` en `liminal`, `SELECT` en las vistas y `EXECUTE` en `ventas_cfg` y `borrador_de_espera`) y **no vuelva a conceder `SELECT` a `authenticated`**. Cada vez que LiminalReplicant recree vistas, hay que re-ejecutar este script.

### Paso 2 — Aplicar las dos migraciones en orden

Ambas se corren como `postgres` con `-1 -v ON_ERROR_STOP=1` y `lock_timeout=5s`, registrando cada una en `supabase_migrations.schema_migrations` (según `docs/PRODUCCION.md` §7):

```bash
# 2a. Acceso por equipo autorizado (`exigir` nace en false; trae su propio begin/commit: NO ensayar con rollback en prod)
PGOPTIONS="-c lock_timeout=5s" psql "<url-como-postgres>" -1 -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261202010000_acceso_por_equipo.sql

# 2b. Funciones facturado_* de Ventas SAINT (solo funciones; aborta si faltan columnas, grants o revokes)
PGOPTIONS="-c lock_timeout=5s" psql "<url-como-postgres>" -1 -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261203010000_ventas_saint_facturado.sql
```

- En `20261202010000` son normales dos `WARNING` de psql por el `-1` combinado con el `begin;`/`commit;` interno (`already a transaction in progress` / `no transaction in progress`). Si aborta por `lock_timeout` o `deadlock`, no queda nada a medias: reintentar.
- En `20261203010000` esperar el `NOTICE`: `20261203010000: autoverificación de las funciones facturado_* correcta.`.

### Paso 3 — Verificar la base antes de tocar el contenedor

1. **Verificación del candado de acceso y triggers en `auth.users`:**
   ```sql
   select exigir from public.acceso_config;                                        -- debe dar: f
   select has_function_privilege('anon', 'public.estado_de_acceso()', 'execute');  -- debe dar: f
   select has_function_privilege('anon', 'public.acceso_panel()', 'execute');      -- debe dar: f
   select tgname, tgenabled from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname in ('acceso_guardia_clave', 'acceso_registrar_clave_cambiada');   -- 2 filas con tgenabled = 'O'
   ```
2. **Verificación de cifras, permisos y tiempos de Ventas SAINT** (correr como `postgres`, **nunca** como superusuario):
   ```bash
   psql "<url-como-postgres>" -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-verificacion.sql
   ```
   Confirmar: bloque **0** rol `postgres`; bloques **A** y **B** con `diferencia = 0` en todos los días; bloque **C** en `false` (nadie de la API lee vistas ni tablas base); bloque **D** = `1200`; bloque **G** = `0` documentos con divisa nula en 30 días; bloque **F** dentro de presupuesto (< 1,5 s a 30 días, < 3 s a un año). El bloque **H** (`ventas_por_producto` vs `venta_diaria`) dará distinto de 0 hasta que LiminalReplicant corrija la suma de devoluciones (`SV003` oculta ese ranking con «No disponible» y **no frena** la salida). **Si A, B o C fallan, frenar aquí y no desplegar el contenedor.**

### Paso 4 — Desplegar el nuevo contenedor en Dokploy

1. Desplegar `main` en Dokploy con **rebuild completo** (hay rutas, hojas de estilo y componentes nuevos). No se agrega ni modifica ninguna variable de entorno.
2. Verificar salud (`/api/health` → `200`), logs limpios de arranque (`docker logs <contenedor-app> --since 10m`) y comprobación visual rápida en `/panel` y `/ventas-saint` (`docs/entregas/2026-12-03-ventas-saint.md` §5).

### Paso 5 — Alta de las dos cuentas `seguridad`, aprobación de PCs y encendido gradual

1. **En el mismo rato tras desplegar** (recordar que `admin` ya no tiene la pestaña «Equipo» para cambiar claves), dar de alta las dos cuentas `seguridad` —una para cada dueño— desde la copia del repo en el VPS usando un archivo de entorno con permisos restringidos fuera del repo (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`):
   ```bash
   node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts \
     --email <correo-dueno-1> --nombre "<Nombre Dueño 1>"
   node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts \
     --email <correo-dueno-2> --nombre "<Nombre Dueño 2>"
   ```
   Cada corrida pide la contraseña dos veces sin eco, muestra el secreto TOTP una sola vez y exige validar un código de 6 dígitos antes de dejar activa la clave (si se corta a mitad, borra o cierra la cuenta). Ver restablecimiento de 2FA/clave en `docs/PRODUCCION.md` §26.5.
2. **Antes de encender `exigir`**, ejecutar las tres comprobaciones de solo lectura de `docs/entregas/2026-12-02-acceso-por-equipo.md` §1 (tablas/vistas sin RLS legibles por `anon`/`authenticated` y `PGRST_DB_SCHEMAS` sin `saint` ni `liminal`; `safeupdate` en `authenticator`; `forwardedHeaders.insecure` apagado en Traefik).
3. **Aprobación de equipos y encendido gradual:** con `exigir = false`, hacer que cada PC del local (asesores, gerencia y caja) entre al CRM para quedar registrada o leer su código, aprobar y nombrar cada computadora desde `/seguridad` (compartir `docs/guias/accesos-para-los-duenos.md`), revisar `Por aprobar` y `sin_equipo_7d`, y recién entonces encender el interruptor de exigencia fuera de hora pico con personal presente en la tienda.

---

## 4. Plan de vuelta atrás conjunto

1. **Paso 0 obligatorio si `exigir` llegó a encenderse:** el contenedor anterior no conoce `/equipo`, `/seguridad` ni `/api/acceso/vincular`; volver atrás el contenedor con `exigir = true` dejaría a todo el negocio viendo 0 filas y `42501`. Antes de tocar Dokploy, apagar la exigencia desde `/seguridad` o por consola:
   ```bash
   docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 \
     -f - < scripts/sql/acceso-apagar.sql
   ```
   Confirmar `select exigir from public.acceso_config;` = `f`. Solo con `f` se continúa.
2. **Revertir el contenedor en Dokploy** a la imagen anotada en el Paso 0: `/ventas-saint` y `/seguridad` desaparecen, `/panel` vuelve a mostrar lo enviado y la meta diaria regresa al Dashboard y Analíticas anteriores.
3. **Las dos migraciones y los permisos de SAINT se quedan puestos:**
   - `20261203010000_ventas_saint_facturado.sql` solo define funciones que el contenedor viejo no invoca, y `2026-12-ventas-saint-permisos.sql` solo cierra lecturas directas que `anon`/`authenticated` nunca debieron tener.
   - `20261202010000_acceso_por_equipo.sql` con `exigir = false` no altera la lectura ni escritura normal del CRM (salvo que las cuentas bloqueadas siguen bloqueadas y, si ya se crearon cuentas `seguridad`, el cambio de contraseñas queda congelado mientras corra el código viejo porque este no pide el permiso de 1 minuto).
4. **Reversa SQL de emergencia (`scripts/sql/acceso-revertir.sql`):** ejecutarla **únicamente** si fallara el propio mecanismo de `acceso_rol()` / triggers en la base y apagar `exigir` no bastara (`docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -f - < scripts/sql/acceso-revertir.sql`). Restaura `is_agent()`, `is_supervisor_or_admin()`, `can_read_inventory()` y las políticas de `agents` conservando cerradas las cuentas bloqueadas y `seguridad`, y retira los dos triggers de `auth.users`.

---

## 5. Referencias cruzadas

- Reporte detallado y tabla de commits de acceso por equipo: `docs/entregas/2026-12-02-acceso-por-equipo.md`
- Guía operativa para los dueños del negocio: `docs/guias/accesos-para-los-duenos.md`
- Reporte detallado, supuestos del VPS y tabla de commits de Ventas SAINT: `docs/entregas/2026-12-03-ventas-saint.md`
- Manual permanente de producción: `docs/PRODUCCION.md` §26 (Acceso por equipo) y §27 (Ventas SAINT: lo facturado)
