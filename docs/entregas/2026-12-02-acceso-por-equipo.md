# Entrega «El CRM solo abre en las computadoras del negocio» (2/12/2026)

Rama `entrega/acceso-por-equipo`, sobre `main` = `5150838`. Plan:
`docs/planes/2026-12-02-acceso-por-equipo.md`. Trae **una migración** (`20261202010000_acceso_por_equipo.sql`)
y **ninguna variable de entorno nueva en la app**: el script de cuentas usa las tres que ya tiene el contenedor
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

Qué cambia para el negocio: el CRM solo abre desde las computadoras que los dueños aprueban (con la exigencia
encendida; nace apagada), y hay una cuenta `seguridad` que ve solo `/seguridad`. Los admins pierden la pestaña
«Equipo» de Control IA: las claves y los nombres de las cuentas se cambian solo desde `/seguridad`.

## 1. Antes de nada (VPS, no depende de esta entrega)

Desde el contenedor de auth (GoTrue). Leer las variables sin mostrar valores sensibles, con `docker inspect`:

```bash
docker inspect <contenedor-auth> --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^GOTRUE_(DISABLE_SIGNUP|MFA_TOTP_ENROLL_ENABLED|MFA_TOTP_VERIFY_ENABLED|SECURITY_REFRESH_TOKEN_ROTATION_ENABLED|JWT_EXP)='
# De estas, SOLO los nombres: sus valores son secretos (clave SMTP, llave de cifrado).
docker inspect <contenedor-auth> --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^GOTRUE_(SECURITY_DB_ENCRYPTION_|SMTP_)[A-Z_]*=.' | cut -d= -f1
docker inspect <contenedor-auth> --format '{{.Config.Image}}'
```

- `GOTRUE_DISABLE_SIGNUP` tiene que ser `true`. Si es `false`, el registro público está abierto: **avisar al operador
  y cerrarlo** (poner `true` y recrear el contenedor de auth). Con el registro abierto, cualquiera que conozca la URL
  se crea una cuenta, y toda cuenta nueva nace como asesor. Revisar entonces si hay cuentas que nadie reconozca.
- `GOTRUE_MFA_TOTP_ENROLL_ENABLED` y `GOTRUE_MFA_TOTP_VERIFY_ENABLED` tienen que ser `true`. Si TOTP está apagado, la
  cuenta `seguridad` no puede tener segundo factor: parar y avisar.
- `GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED` tiene que ser `true`.
- Versión de GoTrue: anotar la etiqueta de la imagen que devuelve el segundo comando.
- `GOTRUE_JWT_EXP`: anotar el valor. Si no aparece en el listado, es el valor por defecto de la versión: anotarlo
  así y no asumir otro.
- Con qué usuario de Postgres conecta GoTrue. En la base:

  ```sql
  select distinct usename from pg_stat_activity;
  ```

  Tiene que aparecer `supabase_auth_admin`. **Si GoTrue conecta como `postgres`, parar y avisar**: la guardia de
  contraseñas (`acceso_guardia_clave`) deja pasar a `postgres` y entonces no frena nada.
- `GOTRUE_SECURITY_DB_ENCRYPTION_*` (revisión de seguridad del 2/12/2026): anotar si el cifrado de columnas de GoTrue
  está configurado, sin copiar el valor de la llave.
- **¿Hay correo SMTP activo?** (`GOTRUE_SMTP_HOST` y compañía). Con SMTP, quien se fue puede recuperar su clave por
  correo: por eso la salida de una persona es **Bloquear cuenta**, nunca solo cambiar la clave (el permiso de clave es
  por cuenta, no por persona; con la sesión abierta, esa persona podría gastarlo antes que el servidor y poner otra
  clave). Anotar si hay SMTP y avisar al operador.
- **Triggers sobre `auth.users`** (los dos de esta migración, `acceso_guardia_clave` y
  `acceso_registrar_clave_cambiada`). **Antes de actualizar GoTrue**, comprobar que ningún cambio de su esquema los
  estorba, y **después de un restore de la base**, que siguen ahí:

  ```sql
  select tgname, tgenabled from pg_trigger
   where tgrelid = 'auth.users'::regclass and tgname in ('acceso_guardia_clave', 'acceso_registrar_clave_cambiada');
  ```

  Tienen que salir las dos filas con `tgenabled = 'O'`. Si falta alguna, volver a aplicar la migración (está escrita con `create … if not exists` / `create or replace`; probar antes en la copia del simulacro)
  antes de que alguien cambie una clave.

**Antes de ENCENDER la exigencia** (no hace falta para desplegar), tres comprobaciones de solo lectura:

1. Tablas sin RLS que se lean con la llave pública. El candado vive en la RLS: una tabla creada por la réplica de SAINT
   fuera de las migraciones quedaría fuera de él.

   ```sql
   select n.nspname, c.relname, c.relkind
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'liminal', 'saint') and c.relkind in ('r', 'v', 'm', 'p', 'f')
      and (c.relkind in ('v', 'm') or not c.relrowsecurity)
      and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'));
   ```

   Cualquier fila se reporta al operador antes de encender, sin cambiarla. En las vistas, anotar además si tienen
   `security_invoker`. Comprobar también qué esquemas expone PostgREST (`PGRST_DB_SCHEMAS`): `saint` y `liminal` no
   deben estar.
2. `safeupdate` en el rol de PostgREST (segunda barrera contra un `UPDATE` o `DELETE` sin filtro):
   `select r.rolname, s.setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator';`
3. Traefik: que no confíe en el `X-Forwarded-For` que manda el cliente (`forwardedHeaders.insecure` apagado). Solo
   afecta a la IP que muestra el panel, no al acceso.

## 2. Producción y migraciones pendientes

Preguntar al operador en qué commit está producción. Último dato conocido (reporte del VPS del 29/11/2026):
`15fe043`. Después listar lo que falta:

```bash
git diff --name-only <produccion>..HEAD -- supabase/migrations
```

En `5150838` ya están `20261129010000_seba_v2_entrenamiento.sql` y `20261130010000_ventas_saint_para_reproduccion.sql`
(entrega de la sombra intensiva): si no están aplicadas, **van antes** que esta, en ese orden, con
`PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 -f supabase/migrations/<archivo>.sql`.
Aplicar también las que aparezcan en el listado y no estén aplicadas.

La de esta entrega es `20261202010000_acceso_por_equipo.sql`. Aplicarla **fuera de hora pico**, **antes del código**:

```bash
PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261202010000_acceso_por_equipo.sql
```

- **El archivo trae su propio `begin;` y `commit;`** y toma todos los bloqueos al inicio (`notes`, `ai_lessons`,
  `stickers`, `auth.users`, `agents`) para no interbloquearse con una consulta en curso. Con `-1` salen dos WARNING
  inofensivos («already a transaction in progress» y «no transaction in progress»): no son un fallo.
- **No la ensayes con `begin; \i …; rollback;` sobre la base real: su `commit;` la deja aplicada.** El ensayo va en
  una copia de la base.
- Toca `agents`, que todas las políticas leen: por eso el tope de espera y la hora.
- Termina con `notify pgrst, 'reload schema'`. Registrarla en `schema_migrations` como las anteriores.
- Si se aplica el código sin la migración: `/api/acceso/*` responde 503 (`acceso_sin_migracion`) y las páginas
  pasan (el proxy deja pasar cuando no puede leer el estado).
- Si se aplica la migración sin el código, no cambia nada visible para los asesores; lo único es que nadie puede
  cambiar `agents.display_name` con su propia sesión (lo hace la ruta de servidor, que el código nuevo reemplaza).

El arreglo de seguridad `ad74b1e` (T0) no tiene migración y puede salir antes que el resto, si el operador lo prefiere.

## 3. Comprobaciones tras migrar

Con los valores esperados:

```sql
select exigir from public.acceso_config;                       -- f
select has_function_privilege('anon', 'public.estado_de_acceso()', 'execute');  -- f
select has_function_privilege('anon', 'public.acceso_panel()', 'execute');      -- f
```

**Test SQL de la reversa, `supabase/tests/acceso_revertir.sql`:** usa `\i scripts/sql/acceso-revertir.sql`, así que se
corre desde la raíz de una copia del repo y solo contra la copia de la base, nunca contra producción.

**Test SQL `supabase/tests/acceso_por_equipo.sql`.** Es transaccional: empieza con `begin;` (línea 29) y termina con
`rollback;` (última línea), sin `commit` ni `\i`. Crea filas de prueba con ids fijos (`ac000000-…`, `ac5e0000-…`) en
`auth.users` y en las tablas `acceso_*`, y las deshace con el rollback. Por eso **sí puede correrse, pero primero
contra la copia de la base del simulacro**, no contra producción. Corrido así, la salida esperada termina con
`acceso_por_equipo.sql: todas las aserciones pasaron.`

```bash
docker exec -i <contenedor-de-la-copia> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/tests/acceso_por_equipo.sql
```

Si una aserción falla, `psql` se detiene (`ON_ERROR_STOP`) y la transacción no llega a confirmarse: no queda nada en la base.

## 4. Deploy y cuentas `seguridad`

1. **Deploy del código** (manual en Dokploy, con rebuild completo: hay interfaz nueva). El orden de commits está en la
   sección 7.
2. **Enseguida**, las dos cuentas `seguridad`, en manos de dos personas distintas, con el script:

   ```bash
   node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts --email <correo> --nombre "<nombre>"
   ```

   El script pide la clave y su confirmación por consola (sin eco), muestra el secreto del TOTP **una vez** y pide un
   código de la aplicación para confirmarlo. Si algo falla después de crear la cuenta, la borra.

**Consecuencia entre el deploy y ese paso:** los admins ya no tienen «Equipo», y nadie puede cambiar claves desde el
CRM. Hacer el paso 2 en el mismo rato.

**Desde dónde correrlo.** `scripts/` no viaja en la imagen: `.dockerignore` excluye `scripts/` y `docs/`, y el runner
solo copia `.next/standalone`. Correrlo desde una **copia del repo en el VPS** (por ejemplo
`git worktree add <ruta> <commit-desplegado>`), con `npm ci` para tener `@supabase/supabase-js`. Requiere Node 22.18 o
posterior sin banderas (o `--experimental-strip-types` en una versión anterior): comprobar con `node -v`. Las variables
van en un archivo de entorno con permisos restringidos, fuera del repo; no en la línea de comandos ni en el historial.

Dos cuentas, porque la segunda es el respaldo de la primera (decisión D4): nadie del CRM, ni un admin, puede tocar
una cuenta `seguridad` ni otorgar ese rol.

## 5. Qué mirar en los logs

Los eventos reales, con `grep` sobre el contenedor de la app:

```bash
docker logs <contenedor-app> --since 1h 2>&1 | grep -E 'acceso_|proxy_acceso_|asesor_'
```

- **Vincular y estado** (`/api/acceso/*`, `lib/acceso/estado-de-sesion.ts`): `acceso_vinculo_rechazado` (`motivo`:
  `reto`, `firma` o `sesion_ajena`), `acceso_vinculo_fallido`, `acceso_vinculo_ilegible`, `acceso_reto_no_creado`,
  `acceso_reto_no_verificable`, `acceso_estado_no_consultable`, `acceso_estado_ilegible` y `acceso_sin_migracion`
  (`rpc` dice cuál; significa que falta la migración).
- **Proxy** (`lib/supabase/middleware.ts`, navegación): `proxy_acceso_limite` (la consulta pasó de 1,5 s),
  `proxy_acceso_no_consultable` y `proxy_acceso_ilegible`. Un pico aquí no saca a nadie: el proxy deja pasar (D10), pero
  indica un problema de base o de red.
- **Cuentas del panel** (`/api/acceso/cuentas/[id]`): `asesor_editado` (info, con los nombres de los campos, nunca los
  valores), `asesor_edicion_rechazada` (`motivo: sin_permiso`), `asesor_edicion_autorizacion_fallida`,
  `asesor_edicion_sin_cliente_admin`, `asesor_nombre_no_cambiado`, `asesor_clave_no_cambiada` y
  `asesor_metadata_nombre_no_sincronizado`.

Y en la base, la bitácora de decisiones (`public.acceso_eventos`, con `en`, `accion`, `detalle`):
`equipo_nuevo`, `equipo_movil_detectado`, `aprobar_equipo`, `renombrar_equipo`, `revocar_equipo`, `exigir_encender`,
`exigir_apagar`, `bloquear_cuenta`, `desbloquear_cuenta`, `autorizar_cuenta` y `sesion_de_otro_equipo` (una sesión
quiso seguir en un equipo distinto al que la vinculó; el acceso se niega y queda el rastro).

Un `deadlock detected` o un `lock timeout` **al aplicar la migración**: no quedó nada a medias (es una sola
transacción); reintentar, mejor fuera de hora pico.

Un `PATCH /api/agents/[id]` que responde 404 es esperado: la ruta se borró (T7) y solo lo haría un navegador con el
JavaScript viejo.

## 6. Vuelta atrás

- **El interruptor**: en `/seguridad`, «Apagado». La exigencia se apaga y el acceso vuelve a lo de antes. Las cuentas
  bloqueadas siguen bloqueadas (D6). No borra equipos, sesiones ni historial.
- **Sin panel** (la cuenta `seguridad` no responde): `scripts/sql/acceso-apagar.sql`, desde la copia del repo en el VPS:

  ```bash
  docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -f - < scripts/sql/acceso-apagar.sql
  ```

  Lo deja en una transacción, registra `exigir_apagar` con `via = 'script_servidor'` e imprime el estado.
- **Volver atrás el código.** La migración se queda (con la exigencia apagada no cambia el acceso), pero el código
  anterior a esta rama **no tiene `/equipo`, `/seguridad` ni `/api/acceso/vincular`**: con la exigencia encendida, un
  rollback deja a todos con 0 filas y sin pantalla que les muestre su código.

  0. **Paso 0, OBLIGATORIO, antes de tocar el código:** apagar la exigencia con `scripts/sql/acceso-apagar.sql` (el
     comando de arriba) y comprobar:

     ```sql
     select exigir from public.acceso_config;   -- f
     ```

     Solo con `f` se vuelve atrás el código. Con `t`, parar.
  1. Recién entonces, volver atrás el código (redeploy del commit anterior).
  2. **Con cuentas `seguridad` ya creadas**, las claves de **todas** las cuentas quedan **congeladas** mientras corra el
     código viejo: el trigger exige un permiso que solo pide el código nuevo. Se pueden descongelar volviendo al código nuevo o, si falla el propio
     mecanismo, corriendo `scripts/sql/acceso-revertir.sql`, que devuelve las reglas anteriores. Ese script es para una
     falla del mecanismo; **no cubre el uso normal** (no es la forma de «apagar»: para eso, el paso 0).
  3. No crear ni usar cuentas `seguridad` mientras el código viejo esté desplegado: no tendrían pantalla.

## 7. Commits (de más viejo a más nuevo, uno por tarea)

| Hash | Qué hace | Migración |
|---|---|---|
| `ad74b1e` | Un asesor ya no puede pasar por admin editando su cookie (T0: identidad desde el `sub` del token verificado, en `src/lib/supabase/claims-del-token.ts`, usada por `fetchCurrentAgent`, `api/media`, el proxy (`lib/supabase/middleware.ts`) y las rutas de cerrar y reabrir, que ahora dan 404 si no existe el chat). Arreglo de seguridad independiente | No |
| `b366e4f` | El plan del acceso por equipo queda en el repo, con lo que se decidió al revisar la base | No (documentación) |
| `30fa59e` | [migración] La base puede exigir una computadora aprobada (T1: tablas `acceso_*`, `acceso_ok()`/`acceso_rol()`, cuenta `seguridad`, RPC del panel, trigger de contraseñas, test SQL, `scripts/sql/acceso-apagar.sql`, tipos y guardián de funciones) | Sí, `20261202010000` |
| `9377006` | Un navegador demuestra qué computadora es firmando un reto con una llave que no se puede copiar (T2: `src/lib/acceso/{llave,reto,firma,tipo-equipo}.ts` y `api/acceso/{reto,vincular}`) | No |
| `96e524c` | La cuenta de los dueños no existe para el resto del CRM, y su script la crea ya con segundo factor (T5: `scripts/crear-usuario-seguridad.ts`, fuera de `fetchAgents`/`fetchAllAgents`/`fetchCurrentAgent`) | No |
| `984b9c9` | Los dueños aprueban computadoras, encienden la exigencia y bloquean cuentas desde `/seguridad`, también en el teléfono (T4) | No |
| `8da20bf` | Quien no puede entrar ve su código, y quien pierde el acceso sale de la pantalla en menos de un minuto (T3: `/equipo`, `GuardiaDeEquipo`, proxy y `layout.tsx`) | No |
| `4c627c0` | Las claves y los nombres de las cuentas solo se cambian desde `/seguridad`, y la pestaña «Equipo» desaparece de Control IA (T7: `api/acceso/cuentas/[id]`; se borra `api/agents/[id]`) | No |
| `d7dc94e` | Restablecer el segundo factor de los dueños ya no deja la cuenta abierta a quien solo sepa la clave | No |
| `3716b72` | [migración] Cambiar una clave corta también la sesión que ya estaba abierta, aunque la exigencia esté apagada (**edita `20261202010000_acceso_por_equipo.sql` en su sitio**) | Sí, la misma `20261202010000` |
| `46f13c3` | Quien pierde la sesión porque le cambiaron la clave va al login y no a una pantalla que se queda esperando | No |
| `41a87d9` | [migración] Bloqueos al inicio de la migración, `scripts/sql/acceso-revertir.sql` con su test y su paso de CI (**edita `20261202010000_acceso_por_equipo.sql` en su sitio: es la versión que vale**) | Sí, la misma `20261202010000` |
| `4c91e9f` | Alta de `seguridad` a prueba de cortes y avisos del panel (bloquear primero, última computadora aprobada) | No |
| el último de la rama | Documentos | No |

**La migración que vale es la del ÚLTIMO commit que toca `20261202010000_acceso_por_equipo.sql`** (la edición de
`41a87d9`): aplicar el archivo tal como está en el commit que se despliega, no el
de `30fa59e`. Si ya se aplicó una versión anterior, volver a aplicar el archivo vigente (está escrito para poder reaplicarse; confirmarlo
antes en la copia del simulacro).

Esta entrega de documentación (T6: este reporte, `docs/guias/accesos-para-los-duenos.md`, la sección 26 de
`docs/PRODUCCION.md`, el glosario y la viñeta de `CLAUDE.md`) va en su propio commit, sin migración.

## 8. Qué se probó en local

En esta tarea de documentación no se corrieron tests, builds ni nada contra la base. Lo que cada commit declara
(tests de su tarea, test SQL de la migración, guardián de funciones) está en su mensaje y en el plan.

No se comprobó contra el VPS ni contra producción: las variables de GoTrue de la sección 1 (nombres y valores), la
versión de la imagen de auth, el usuario de conexión de GoTrue y el commit que tiene producción. Los nombres de
funciones, columnas, eventos, comandos, rutas y archivos de este reporte sí se comprobaron contra el repo.

**Verificación final:** PENDIENTE: lo completa el orquestador.

## 9. Límites conocidos

Los que los dueños deben conocer (lista completa en la sección «Límites que los dueños deben conocer» del plan):

- Cada navegador es una computadora: Chrome y Edge en la misma PC son dos aprobaciones. Una ventana de incógnito nunca
  queda aprobada de forma estable.
- Una laptop aprobada sigue entrando fuera del local hasta que la revoquen.
- El control remoto (AnyDesk, escritorio remoto) hacia una PC aprobada entra como esa PC.
- Quien esté sentado en una PC aprobada, con conocimientos técnicos, podría copiar el perfil del navegador o prestar
  la prueba. Revocar o bloquear lo corta; no hay forma de cerrarlo del todo sin instalar algo en las PC.
- Un asesor puede generar, mientras tiene acceso, un enlace largo a una foto o audio del chat que sigue abriendo
  después. Ya es así hoy.
- Un navegador que borra datos al cerrar pedirá aprobación cada día.
- Durante la observación: si alguien borra los datos del navegador, el CRM lo manda al login **una vez** y entra de
  nuevo; es esperado, no un fallo.
- No impide fotografiar la pantalla ni recuerda lo que alguien ya vio.
- Quien administra el VPS o Supabase Studio está por encima de este candado, también para las contraseñas.
- Si alguien olvida su clave, solo la cuenta `seguridad` se la puede cambiar.
- Las fotos de repuestos son públicas por diseño y siguen igual.

Propios de la implementación:

- `agent_spend_today`, `shadow_spend_today` y `agent_can_run` siguen respondiendo sin equipo (comprobado en local).
  Devuelven el gasto diario de la IA y si la IA puede correr: ningún dato de clientes ni de ventas.
- Realtime no aplica la RLS a los borrados: quien tenga una sesión válida sin equipo podría ver el identificador y la
  hora de filas borradas, nunca su contenido. Es así en Supabase.
- Una llave preparada ANTES de aprobar: alguien con conocimientos técnicos podría sembrar en una PC del local una llave
  que guardó en otra parte, y entrar desde fuera como esa PC hasta que la revoquen. Por eso se borran los datos del sitio
  en cada PC justo antes de leer el código, y el panel muestra la última IP de los equipos aprobados.
- Bloquear una cuenta no enciende la IA de los chats que ya la tenían apagada: esos quedan en «Sin dueño».
