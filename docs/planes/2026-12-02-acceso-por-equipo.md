# Plan "El CRM solo abre en las computadoras del negocio" (2/12/2026)

Rama `entrega/acceso-por-equipo` sobre `main` = `5150838`, worktree `SBK CRM-acceso`.
Estado: **APROBADO por el operador el 2/12/2026**, con T0 por delante como hotfix y aceptando que
los dueños no verán el CRM en el teléfono (D2). Un segundo lector revisó el plan el 2/12/2026;
lo de las contraseñas (D14–D17, T7) se agregó después a pedido del operador y no pasó por él.

## 1. Qué piden y por qué

Los dueños desconfían de que un asesor que se vaya siga entrando al CRM y vea lo que
hacen. Quieren que la plataforma abra solo desde las computadoras del negocio, para
asesores y para admins, y una cuenta aparte, que sí abre desde cualquier equipo, con un
panel para decidir qué equipos entran.

**Logrado cuando:** una persona con correo y contraseña válidos, en un equipo no
aprobado, no obtiene ni un chat, ni un cliente, ni un precio: ni por la pantalla ni
hablándole directo a la base; y los dueños aprueban y revocan equipos sin ayuda técnica.

**Decidido por el operador (2/12/2026):** solo computadoras, los teléfonos no se
aprueban por ahora; enfoque A (llave por navegador con aprobación); la pestaña «Equipo» de
Control IA (nombre y contraseña de las cuentas) se retira de ahí y pasa a `/seguridad`: las
contraseñas las cambia SOLO la cuenta de seguridad, ni siquiera un admin.

**Fuera de esta entrega:** limitar por IP o por horario, red privada, certificados,
aprobar teléfonos, cambios a SAINT, a Seba, al webhook o a los cron.

**Sería un fracaso aunque "funcione":** dejar al negocio sin CRM en hora pico; volver
lenta la bandeja; un candado que solo exista en la pantalla.

## 2. Enfoques considerados

| | Cómo | A favor | En contra |
|---|---|---|---|
| **A (elegido)** | Llave criptográfica no exportable por navegador + aprobación en un panel + candado en la base | No instala nada, no depende del internet, revoca en el acto | Borrar los datos del navegador obliga a aprobar de nuevo; una laptop aprobada funciona fuera del local |
| B | A + IP del local | Cubre la laptop que sale | Exige IP fija; un corte de internet deja a todos fuera |
| C | Red privada (Tailscale) | La barrera más fuerte | Instalar y mantener en cada equipo; panel de terceros; WhatsApp va por fuera |

## 3. Lo que se midió (2/12/2026)

- El navegador le habla directo a Supabase (46 archivos usan el cliente de navegador):
  un candado en las páginas se salta con la contraseña y `curl`. **Va en la base.**
- **Las 114 políticas de RLS pasan por tres funciones** (`is_agent`,
  `is_supervisor_or_admin`, `can_read_inventory`). Las únicas dos sin ellas son
  `agents_select_self` y `agents_update_self`. No se toca ninguna otra política.
- Nueve rutas de `/api` usan service role después de leer la fila propia de `agents`:
  con `agents_select_self` cerrada, responden 401/403 solas.
- **Agujero que ya existe, hallado en la revisión** (leído en el código, sin ejecutar):
  `fetchCurrentAgent` (`data.ts:3257`) y `api/media` (`route.ts:65`) buscan la fila por
  `session.user.id`, que sale del JSON de la cookie y no del token firmado. Como
  `agents_select_all` deja leer todas las filas, un asesor que edite su cookie pasaría
  por admin ante las rutas con service role, incluida la que cambia contraseñas. **T0.**
- Costo de `is_agent()` por 100.000 filas: hoy 1,1–1,9 s; con el chequeo del equipo
  directo **5,9–10,6 s** (descartado); con el resultado **recordado por transacción**,
  1,9–2,4 s. Con la memoria, cambiar de sesión en la misma transacción (lo que hace
  Realtime por cada suscriptor) da 0 filas, como debe.
- `api/agents/[id]` deja a un admin cambiar la contraseña de **cualquier** cuenta.
- **Claves, medido contra GoTrue local v2.196.0 (2/12/2026, experimento desechable):**
  quitar la pestaña no alcanza. Cualquier persona con sesión cambia su propia clave con
  `PUT /auth/v1/user` (200). Un trigger sobre `auth.users` que exige un permiso lo frena
  (500 y la clave anterior sigue valiendo), frena también a `service_role` sin permiso, deja
  pasar el cambio con permiso (200, permiso consumido) y no estorba al login.
- Cambiar la clave por la API de admin **sí** cierra las sesiones de esa persona (0 filas en
  `auth.sessions`, refresh rechazado): el comentario de `api/agents/[id]` que dice lo contrario
  es falso con esta versión. El token ya emitido sigue valiendo hasta vencer (1 h en local).
- Auth local: registro público abierto y TOTP apagado. Producción: sin verificar.

## 4. Decisiones del orquestador (corregibles)

- **D1** — El candado vive en `acceso_ok()`, que llaman las tres funciones y las dos
  políticas de la fila propia. Nace **apagado** (modo observación).
- **D2** — Rol nuevo `seguridad`: entra desde cualquier equipo y ve SOLO `/seguridad`.
  Ni chats, ni clientes, ni ventas, ni inventario: si los viera, sería el hueco.
- **D3** — La cuenta `seguridad` exige verificación en dos pasos (TOTP, `aal2`), en la
  base y no solo en la pantalla. Es la única cuenta que abre desde cualquier sitio.
- **D4** — Nadie del CRM (ni admin) puede tocar una cuenta `seguridad` ni otorgar ese
  rol: solo `service_role`, por script en el VPS. Se recomiendan dos cuentas, la segunda
  de respaldo.
- **D5** — La regla incluye también a supervisores y a la **caja**.
- **D6** — *Agregado propuesto, no lo pidieron:* «Bloquear cuenta» en el mismo panel,
  para cuando alguien se va. Cambiarle la contraseña cierra su sesión, pero el token que ya
  tiene vale hasta vencer (1 h en local); bloquear corta en el acto.
  Rige aunque la exigencia de equipo esté apagada. Al bloquear, `is_active` pasa a
  `false` (Seba deja de asignarle casos) y sus chats abiertos se desasignan y caen en
  «Sin dueño»; el panel dice cuántos son antes de confirmar. Desbloquear no los devuelve.
- **D7** — La pantalla bloqueada muestra un código de 6 caracteres. Los dueños aprueban
  el pedido cuyo código alguien ve en esa computadora. Es lo que evita aprobar por error
  la PC de la casa de alguien.
- **D8** — La prueba del equipo vale 12 h y se renueva sola cada hora. Una sesión queda
  atada al **primer** equipo que la vinculó y nunca cambia de equipo: otra huella recibe
  `sesion_de_otro_equipo`, cierra su sesión local y vuelve al login.
- **D9** — Teléfono o tableta: se registra como `movil`, se ve en el panel y la base
  rechaza aprobarlo. La detección es por lo que declara el navegador: se puede burlar, y
  por eso D7 es el filtro de verdad.
- **D10** — Si la consulta de acceso del proxy falla, la página pasa: el proxy es
  navegación, la base es la que niega. Un corte no puede sacar a todos.
- **D11** — No se puede encender la exigencia sin al menos un equipo aprobado, y el
  panel lista antes quién entró en los últimos 7 días sin un equipo aprobado.
- **D12** — El segundo factor se activa **dentro del script** que crea la cuenta: la
  cuenta nunca existe solo con contraseña. Una sesión de seguridad vale 12 h desde que se
  puso el código; después lo vuelve a pedir.
- **D13** — La identidad en el servidor sale del `sub` del token, nunca del `user` de la
  cookie. `fetchCurrentAgent` devuelve `null` para `seguridad`, así ninguna ruta actual o
  futura del CRM la acepta; el panel usa sus RPC y las rutas de `/api/acceso`.
- **D14** — «Equipo» sale de Control IA y sus dos funciones (nombre visible y contraseña)
  pasan juntas a «Cuentas» de `/seguridad`. `api/agents/[id]` se **borra**: no queda una
  segunda puerta. Áreas y reparto siguen en Control IA: no son credenciales.
- **D15** — La regla vive en la base: un trigger sobre `auth.users` rechaza todo cambio de
  clave sin un permiso de 1 minuto y un solo uso, que solo da una sesión de seguridad con
  `aal2` (o el script del VPS). Alcanza al admin, a la persona misma y a la recuperación por
  correo. No depende del interruptor de equipos. Rige desde que existe la primera cuenta
  `seguridad`, para no dejar al negocio sin quién cambie claves entre la migración y el alta.
- **D16** — La cuenta de seguridad puede cambiar su propia clave; nunca la de la otra cuenta
  de seguridad (D4). Si se pierde, el script.
- **D17** — El nombre visible tampoco lo cambia nadie más: `enforce_agents_role_guard`
  rechaza `display_name` a `authenticated`. Crear cuentas y cambiar correo o rol siguen
  fuera del CRM, como hoy.
- **D18** (2/12/2026, al revisar T1) — La memoria por transacción guarda el ROL junto con el
  permiso (`acceso_rol()`), no solo el permiso. Guardar solo el permiso subía la bandeja
  25–37 % (tope: 30 %); con el rol baja unas 7 veces respecto de antes de la migración
  (300.000 mensajes: 9,6 s → 1,0 s el recorrido completo). Reemplaza la memoria de 6.1.
- **D19** (ídem) — Una cuenta bloqueada no puede volver al reparto (`is_active`) hasta que la
  desbloqueen: sin eso un supervisor la reencendía y Seba le daba chats que nadie vería.

### Límites que los dueños deben conocer

- Cada navegador es un equipo: Chrome y Edge en la misma PC son dos aprobaciones. Una
  ventana de incógnito nunca queda aprobada de forma estable.
- Una laptop aprobada sigue entrando fuera del local hasta que la revoquen.
- Control remoto (AnyDesk, escritorio remoto) hacia una PC aprobada entra como esa PC.
  Conviene revisar qué programas de ese tipo hay instalados.
- Alguien con conocimientos técnicos, sentado en una PC aprobada, podría copiar el perfil
  del navegador o prestar la prueba a otra sesión. Revocar el equipo o bloquear la cuenta
  lo corta. No hay forma de cerrarlo del todo sin instalar algo en las PC.
- Un asesor puede generar, mientras tiene acceso, un enlace largo a una foto o audio del
  chat que siga abriendo después. Ya es así hoy; cerrarlo es otra entrega.
- Un navegador configurado para borrar datos al cerrar pedirá aprobación cada día: hay
  que quitarle esa opción durante la observación.
- No impide fotografiar la pantalla ni recuerda lo que alguien ya vio.
- Quien administra el VPS o Supabase Studio está por encima de este candado, también para
  las contraseñas.
- Si alguien olvida su clave, solo la cuenta de seguridad se la puede cambiar: ningún admin
  del local podrá resolverlo.
- Las fotos de repuestos son públicas por diseño (las necesita Meta) y siguen igual.

## 5. Cómo se verá

```
Computadora sin aprobar                    /seguridad
┌───────────────────────────────┐  ┌──────────────────────────────────────────────┐
│ Esta computadora no está      │  │ Exigir equipo autorizado   [ APAGADO ]       │
│ autorizada                    │  │ 3 personas entraron esta semana sin equipo   │
│                               │  │ aprobado: Ana, Luis, Caja 1                  │
│ Código:  K7F-3QM              │  ├──────────────────────────────────────────────┤
│ Dile este código a quien      │  │ Por aprobar (2)                              │
│ administra los accesos.       │  │ K7F-3QM  Chrome · Windows  Ana   hace 2 min  │
│ Cuenta: ana@…                 │  │          [Nombre: PC Mostrador 1] [Aprobar]  │
│ [Volver a comprobar] [Salir]  │  │ 9XA-T2P  Teléfono Android  Luis  No se puede │
└───────────────────────────────┘  ├──────────────────────────────────────────────┤
                                   │ Equipos aprobados (6)  · Cuentas · Historial │
                                   │ PC Mostrador 1  Ana  hace 1 min   [Revocar]  │
                                   ├──────────────────────────────────────────────┤
                                   │ Cuentas (9)                                  │
                                   │ Ana   Asesor   [Editar nombre o clave]       │
                                   │                [Bloquear]                    │
                                   └──────────────────────────────────────────────┘
```

## 6. Especificación

### 6.1 Base — `supabase/migrations/20261202010000_acceso_por_equipo.sql`

Con `set local lock_timeout`, guarda contra el no-op, autoverificación y `notify pgrst`,
igual que `20261013010000_rol_caja.sql`. Las seis tablas: RLS activa, **sin políticas**,
`revoke all` a `public, anon, authenticated`; `grant` solo a `service_role`.

- `acceso_config(id int pk check (id = 1), exigir boolean not null default false, cambiado_en, cambiado_por)`
- `acceso_equipos(id uuid pk, huella text unique, llave_publica jsonb, codigo text unique, estado text check in ('pendiente','aprobado','revocado') default 'pendiente', tipo text check in ('computadora','movil'), nombre, navegador, sistema, pedido_por uuid → agents on delete set null, aprobado_por, aprobado_en, revocado_en, creado_en, visto_en, ultima_ip, ultimo_agente)`
- `acceso_sesiones(session_id uuid pk, equipo_id → acceso_equipos on delete cascade (inmutable tras el insert), agent_id → agents on delete cascade, valido_hasta timestamptz)`
- `acceso_cuentas_bloqueadas(agent_id uuid pk → agents on delete cascade, bloqueada_en, bloqueada_por)`
- `acceso_permisos_clave(agent_id uuid pk → agents on delete cascade, vence_en timestamptz)`
- `acceso_eventos(id bigint identity, en, actor uuid, accion text, equipo_id, agent_id, detalle jsonb)`

Funciones (`security definer`, `set search_path = public`, los dos revokes y grant
explícito; se suman a `permisos-funciones.test.ts`):

- `acceso_ok() → boolean`, plpgsql stable. Orden: cuenta bloqueada → `false`; `exigir`
  apagado → `true`; si no, existe una sesión con el `session_id` y el `sub` del JWT,
  `valido_hasta > now()` y equipo `aprobado`. Recuerda el resultado en dos ajustes
  locales a la transacción (`sbk.acceso_clave` = los claims completos,
  `sbk.acceso_valor`). Claims vacíos: sin memoria; `session_id` ausente o mal formado:
  `false` con `exigir`, nunca excepción. Grant a `anon, authenticated, service_role`
  (las políticas `TO public` la alcanzan por `is_agent()`).
- `is_agent()`: `role not in ('caja','seguridad') and acceso_ok()`.
  `is_supervisor_or_admin()`: rol + `acceso_ok()`. `can_read_inventory()`:
  `role <> 'seguridad' and acceso_ok()`. **No se les revoca nada.** Siguen siendo
  `parallel unsafe` (la memoria usa `set_config`).
- `agents_select_self`: `id = auth.uid() and (role = 'seguridad' or acceso_ok())`.
  `agents_update_self`: suma `role <> 'seguridad' and acceso_ok()` en `using` y `with check`.
- `es_seguridad() → boolean`: rol `seguridad`, `auth.jwt()->>'aal' = 'aal2'` y una
  entrada `totp` en `amr` con menos de 12 h (D12).
- `estado_de_acceso() → jsonb`: `{agent_id, session_id, rol, exigir, permitido, motivo, codigo, valido_hasta}`
  con `motivo` en `ok | sin_equipo | pendiente | revocado | movil | vencido | cuenta_bloqueada | sesion_de_otro_equipo | demasiados_pendientes`.
  Para `authenticated`. Es también la fuente del `session_id` ya verificado por PostgREST.
- `vincular_equipo(p_session_id, p_agent_id, p_huella, p_llave, p_tipo, p_navegador, p_sistema, p_ip) → jsonb`:
  solo `service_role`. Crea el equipo si la huella es nueva; con 5 pendientes de
  esa persona **elimina el más viejo** (nunca devuelve ni vincula un equipo de otra
  huella: aprobar el código de una PC aprobaría otra). Refresca `visto_en` e IP, e inserta
  la sesión o le extiende `valido_hasta = now() + 12 h` solo si el equipo es el mismo. Un equipo que se presenta como
  `movil` queda `movil` y deja de estar aprobado. Purga sesiones vencidas hace más de 7
  días y pendientes de más de 30.
- Panel, todas con `if not es_seguridad() then raise … 42501`: `acceso_panel()`,
  `acceso_aprobar_equipo(id, nombre)` (rechaza `movil` y nombre vacío; un `revocado` se
  puede volver a aprobar), `acceso_renombrar_equipo(id, nombre)`,
  `acceso_revocar_equipo(id)`, `acceso_exigir(boolean)` (D11),
  `acceso_bloquear_cuenta(agent_id, boolean)` (rechaza cuentas `seguridad`). Cada una
  deja su fila en `acceso_eventos`.
- `acceso_autorizar_cuenta(p_agent_id, p_nombre boolean, p_clave boolean)`: admite
  `es_seguridad()` o `service_role`; 42501 a los demás. Destino inexistente: `P0002`. Destino
  `seguridad` distinto de uno mismo: 42501 salvo `service_role`. Con `p_clave`, deja el permiso
  en `acceso_permisos_clave` (`now() + 1 min`, upsert). Registra el evento con los NOMBRES de
  los campos, nunca valores.
- `acceso_guardia_clave()`, trigger `before update of encrypted_password on auth.users` con
  `when (old.encrypted_password is distinct from new.encrypted_password)`: pasa si
  `session_user` es `postgres` o `supabase_admin`, o si no existe ninguna cuenta `seguridad`;
  si no, borra un permiso vigente de `new.id` y, si no había, lanza 42501. Sin grant a nadie.
  `acceso_panel()` devuelve las cuentas con id, nombre, rol, en reparto y bloqueada.

Además: `agents_role_check` admite `seguridad`; `handle_new_agent()` lo reconoce y nace
con `is_active = false`; `enforce_agents_role_guard()` rechaza a `authenticated` cualquier
cambio desde o hacia `seguridad`. El trigger pasa a `before update` de **toda** la fila
(hoy solo `role, id`): `agents_update_by_supervisor` dejaría cambiarle el nombre o
`is_active`; ningún `authenticated` edita una fila `seguridad` ni el `display_name` de nadie (D17). El alta de las cuentas
por el disparador de `auth.users` no cambia.

### 6.2 Prueba del equipo

- Navegador (`src/lib/acceso/llave.ts`): par ECDSA P-256 con `extractable: false`,
  guardado en IndexedDB `sbk-acceso`; `navigator.storage.persist()`. La huella es el
  thumbprint RFC 7638 (SHA-256, base64url) de la llave pública.
- `POST /api/acceso/reto` → `{ reto }`: `expira.hmac`, HMAC-SHA256 de
  `session_id|expira` con una llave derivada por HKDF de `SUPABASE_SERVICE_ROLE_KEY`
  (etiqueta `sbk-acceso-reto-v1`), vigente 2 min. Sin estado y sin variable nueva.
- `POST /api/acceso/vincular` `{ reto, llavePublica, firma, navegador, sistema, movil }`:
  el `session_id` sale de `estado_de_acceso()`, nunca del cuerpo ni de la cookie sin
  verificar. Firma sobre `sbk-acceso:v1:<session_id>:<reto>`. `movil` si lo dice el
  cuerpo **o** el `User-Agent` del servidor. Respuesta: la misma de `estado_de_acceso()`.
  400 cuerpo inválido, 401 sin sesión, 403 reto o firma inválidos, 503 sin migración.
- No depende del reloj de la PC. La firma no sirve para otra sesión ni pasados 2 min.

### 6.3 Navegación

- `middleware.ts`: con sesión y página (no `/api`, no prefetch): rol `seguridad` → solo
  `/seguridad`; los demás no entran a `/seguridad`, y si `estado_de_acceso()` (límite
  1,5 s) dice `permitido: false` van a `/equipo?volver=<ruta interna>`. Error o límite →
  pasa (D10). `/login` con sesión: si la consulta falla se muestra el login, no se
  redirige (evita el bucle `/` ↔ `/login`). `/api/acceso/*` queda abierto a todo rol;
  el resto de `/api` es 403 para `seguridad`, como ya lo es para `caja`.
- `/equipo`: vincula sola al abrir; si queda permitida vuelve a `volver`; si no, muestra
  el código y comprueba cada 10 s. `volver` solo admite rutas internas.
- `GuardiaDeEquipo` (cliente, en `layout.tsx`, devuelve `null`): con sesión, vincula al
  montar y cada hora, y consulta el estado cada 60 s y al volver a la pestaña. Con la
  exigencia apagada registra en silencio. Con `permitido: false` recarga en `/equipo`,
  para que lo ya pintado desaparezca. Un error de red no expulsa.

### 6.4 Panel `/seguridad`

Página propia sin `AppRail`. Sin `aal2`, o con el código vencido: pedido de código, con
`supabase.auth.mfa`; el alta del factor no existe en la web (D12). Con `aal2`: interruptor con confirmación y la lista de D11, por
aprobar, equipos, cuentas e historial. Refresco cada 15 s. Usable en teléfono (390 px).

`PATCH /api/acceso/cuentas/[id]` reemplaza a `PATCH /api/agents/[id]`, con el mismo cuerpo
(`agentAccountPatchSchema`) y las mismas respuestas 200/207/500, y la contraseña fuera de
logs y errores. Orden: validar cuerpo e id → `acceso_autorizar_cuenta` con la sesión de quien
pide (42501 → 403, `P0002` → 404, sin sesión → 401) → recién ahí crear el cliente admin. El
modal avisa: «Se cerrará su sesión y tendrá que entrar con la clave nueva».

## 7. Tareas

Regla común: test rojo primero; sin commits del subagente; mutaciones respaldadas con
`cp`; español en todo; no tocar archivos fuera de la lista; reporte compacto (qué, qué
archivos, tests, desvíos). El brief de cada subagente = su fila + las secciones 4 y 6.

| # | Objetivo | Archivos | Tests que la cierran | Modelo |
|---|---|---|---|---|
| **T0** | Nadie se hace pasar por otro editando su cookie. **Commit propio, sin migración: puede salir antes que el resto** | *Crear* `src/lib/supabase/sub-del-token.ts`. *Modificar* `data.ts` (`fetchCurrentAgent`), `middleware.ts` (`esCaja` lee el `app_metadata` del token: hallado al empezar T0, misma clase de agujero), `api/media`, `close` y `reopen` (404 si el UPDATE afecta 0 filas, antes de `recordHandoff`) | Cookie con `user.id` de un admin y token de un asesor = asesor; token ilegible = `null`; chat inexistente = 404 sin traspaso | Sonnet, alto |
| **T1** | La base niega todo sin equipo aprobado | *Crear* migración 6.1, `supabase/tests/acceso_por_equipo.sql`, `scripts/sql/acceso-apagar.sql`. *Modificar* `permisos-funciones.test.ts`, `database.types.ts`, `config.toml` (TOTP). *Leer* `rol_caja.sql` y su test | SQL como `authenticated`: apagado = nada cambia; encendido sin equipo = 0 filas en `messages`, `contacts`, `products`, `agents`; aprobado = filas; revocado, vencido, sesión ajena, cuenta bloqueada y otro `sub` = 0; `seguridad` sin `aal2` o con código de hace más de 12 h = 42501; admin y supervisor no editan ninguna columna de `seguridad`; sexto pendiente no hereda otro equipo; una sesión no cambia de equipo; bloquear desasigna y apaga `is_active`; `movil` no se aprueba; cambio de clave sin permiso = 42501, con permiso pasa una sola vez, vencido = 42501, sin cuentas `seguridad` pasa; admin no autoriza; nadie `authenticated` cambia un `display_name`. Los tests SQL existentes siguen verdes | Sonnet, alto |
| **T2** | Un navegador demuestra qué equipo es | *Crear* `src/lib/acceso/{llave,reto,firma,tipo-equipo}.ts`, `src/app/api/acceso/{reto,vincular}/route.ts` y sus tests | Reto vencido, de otra sesión o alterado = 403; firma de otra llave = 403; Android, iPhone, iPad como Mac = `movil`; Windows, Mac = `computadora` | Sonnet, alto |
| **T3** | Quien no puede entrar ve la pantalla de código | *Crear* `src/app/equipo/*`, `src/components/acceso/guardia-de-equipo.tsx`. *Modificar* `middleware.ts`, `layout.tsx`, `login/page.tsx` | Sin bucles de redirección; `volver` externo se ignora; fallo de la RPC deja pasar; webhook, cron y health sin costo nuevo | Sonnet, alto |
| **T4** | Los dueños administran los accesos | *Crear* `src/app/seguridad/*`, `src/components/seguridad/*`, `src/lib/acceso/panel-data.ts` | Sin `aal2` no se pide el panel; un `movil` no tiene botón Aprobar; encender exige confirmar | Sonnet, medio |
| **T5** | El rol `seguridad` no se cuela en el resto del CRM | *Modificar* `types.ts`, `data.ts` (`fetchAgents`, `fetchAllAgents`), `claim-agent.ts`, `seba2/contexto.ts`, `agent-roster-panel.tsx`, `agent-control-view.tsx`, `api/media`. *Crear* `scripts/crear-usuario-seguridad.ts` (alta con TOTP incluido: muestra el secreto y pide un código para confirmarlo; si falla, borra la cuenta) con `--restablecer-2fa` y `--restablecer-clave` (pide antes el permiso de D15) | Un admin no puede cambiarle nombre; no aparece en listas ni en el reparto | Sonnet, medio |
| **T7** | Las contraseñas solo se cambian en `/seguridad` | *Crear* `src/app/api/acceso/cuentas/[id]/route.ts`. *Mover* `agent-control/team-panel.tsx` y su test a `components/seguridad/cuentas-panel.tsx`, y los tests de `api/agents/[id]` a la ruta nueva. *Borrar* `api/agents/[id]`. *Modificar* `agent-control-view.tsx` y su test (sin pestaña «Equipo» para ningún rol), `agent-account.ts` (comentarios), el panel de T4 | Admin, supervisor, asesor y caja = 403 sin crear el cliente admin; `seguridad` sin `aal2` = 403; la clave no sale en log ni respuesta; un admin no ve «Equipo»; no queda ninguna referencia a `api/agents/` en `src` | Sonnet, alto |
| **T6** | Documentación y reporte para el VPS | `GLOSARIO.md`, `PRODUCCION.md`, `CLAUDE.md` (una viñeta), `docs/entregas/2026-12-02-acceso-por-equipo.md`, guía de una página para los dueños | — | Haiku, bajo |

Orden: T0 → T1 → T2 y T5 en paralelo → T3 y T4 en paralelo → T7 → T6. La migración va en su propio
commit con `[migración]`.

**Verificación del orquestador, antes de dar por terminado:**
1. Con `curl` y una contraseña válida, sin equipo: PostgREST, RPC, Storage y Realtime no
   entregan nada.
2. Playwright con dos perfiles de navegador: registrar, aprobar, entrar, revocar y ver
   la expulsión en 60 s o menos; más la vista a 390 px.
3. Con GoTrue real: asesor y admin intentan cambiar una clave (la suya y la ajena) con `curl`
   y por recuperación de correo, y no pueden; seguridad la cambia y la sesión vieja se cierra;
   `crear-usuario-caja.ts` sigue creando cuentas.
4. Rendimiento como `authenticated` con 300.000 mensajes, antes y después: bandeja,
   búsqueda y `panel_*`. Se rechaza si alguna sube más de 30 % o pasa de 2 s.
5. Mutaciones: quitar `valido_hasta`, `estado = 'aprobado'`, el permiso de clave o la clave de la memoria
   tiene que poner un test en rojo.
6. Suite completa, tipos, lint, build y `/security-review` de la rama.

Skills propuestas: `frontend-design` para T4, `security-review` al cierre.

## 8. Puesta en marcha

0. **VPS, hoy, sin esperar esta entrega:** comprobar si el registro público está abierto
   (`GOTRUE_DISABLE_SIGNUP`); si lo está, cerrarlo: toda cuenta nueva nace como asesor.
   Comprobar además que TOTP no esté desactivado (`GOTRUE_MFA_TOTP_*_ENABLED`) y que la
   rotación de refresh tokens esté activa (`GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED`), la
   versión de GoTrue y la vida del token (`GOTRUE_JWT_EXP`).
1. Migración y luego despliegue. El acceso no cambia para nadie: la exigencia está apagada.
   **Sí cambia** que los admins pierden «Equipo» y nadie puede cambiar claves desde el CRM
   hasta el paso 2: hacerlo enseguida.
2. Crear con el script las dos cuentas de seguridad, en manos de dos personas distintas:
   una tiene que estar localizable a la hora de abrir la tienda.
3. Dos o tres días de observación: cada computadora aparece sola y los dueños la aprueban.
4. Encender fuera de hora pico, con alguien del local presente.
5. Vuelta atrás: el interruptor, o `scripts/sql/acceso-apagar.sql` en el VPS si la cuenta
   de seguridad no responde.
