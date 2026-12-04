# Capa de base

> Anexo del plan «Ventas SAINT» (2/12/2026). Reporte de un subagente de solo lectura sobre main `5150838`: es insumo, no decisión. Si algo choca con el plan, manda el plan.

# Capa de BASE de «Ventas SAINT» (propuesta, solo lectura; nada se ejecutó)

Marcas: **[VPS]** = depende del reporte pendiente. **[OP]** = falta decisión del operador. Prefijo propuesto: `facturado_*` (ni `panel_*` ni `ventas_saint*`: esas miden lo ENVIADO; esto, lo FACTURADO).

## 1. Enfoques
**A. Varias RPC `security definer` sobre las vistas en vivo (RECOMENDADO).**
- A favor: una sola verdad (la del replicador), sin cron ni copia; «hoy» real; las devoluciones y reclasificaciones tardías se ven solas; es el patrón `panel_*` y cada bloque falla por separado (`Bloque` de `paneles-data.ts`).
- En contra: el costo lo pone la vista (quizá seq scan de `safact` en cada llamada) **[VPS]** y depende de grants sobre objetos ajenos.

**B. Tabla propia diaria refrescada por pg_cron (últimos N días).**
- A favor: rápida, índices propios, aislada del replicador.
- En contra: segunda verdad, retraso, hay que reprocesar devoluciones y `borrada_por_confirmar`, y «hoy a la misma hora» igual exige ir en vivo. Una vista materializada es peor: no se puede crear donde no existen las vistas.
- Es el plan de respaldo si A pasa de 1,5 s a 30 días o 3 s a 365 días. Las firmas no cambian: solo el cuerpo.

**C. Una RPC grande por pestaña (o una sola).** Menos viajes, pero un fallo o un timeout (8 s para `authenticated`) tumba todo, y Online mezcla permisos de gerencia y de asesor. Descartada.

## 2. RPC (enfoque A)
**Comunes a las 7:** `language plpgsql stable security definer`, `set search_path = public`, `set timezone = 'America/Caracas'` (también rige dentro de las vistas si usan `current_date`), `set plan_cache_mode = force_custom_plan`. `enable_nestloop` y `jit` se dejan de fábrica y se deciden midiendo **[VPS]**.
- Dueño `postgres`. Objetos siempre calificados (`public.`, `liminal.`).
- Fechas en `date` de Caracas, rango `[p_desde, p_hasta)`, `22023` si es nulo o invertido, tope de 400 días. «Hoy» sale de `(now() at time zone 'America/Caracas')::date`.
- Los dos revokes por firma + `grant execute … to authenticated, service_role` + `notify pgrst, 'reload schema'`.
- Devuelven `jsonb`. Siempre salen `base`, `iva`, `total` y `divisa`: moneda y meta con/sin IVA quedan en una constante de TypeScript. `costo_neto` no se nombra en ningún cuerpo.

**Auxiliares (security INVOKER, los dos revokes, sin grant a la API; no suben el conteo de definer):**

| Función | Qué hace |
|---|---|
| `facturado_alcance() → text` | `todo` si `is_supervisor_or_admin()`; `propio` si `is_agent()`; si no, 42501 (caja, seguridad, sin fila, sin equipo). Si el operador dice «el asesor no ve nada», se cambia SOLO esta función |
| `facturado_exigir_vistas(text[])` | por vista: `to_regclass` y `has_table_privilege(current_user, …, 'SELECT')`; además USAGE en `liminal` y EXECUTE en las dos funciones. Lanza SQLSTATE propio `SV001` con el objeto que falta |
| `facturado_modulo(origen, tipo) → text` | ÚNICA definición: `online` / `tienda` / `por_clasificar` (todo lo demás, nulos incluidos). `language sql immutable`, SIN `set search_path` (impide que se integre en la consulta); solo usa operadores de `pg_catalog` |
| `facturado_inicio_origen() → date` | `2026-12-03`; un test TS la compara con su constante, como `paneles_inicio()` |

**Por qué `SV001`:** si el replicador recrea una vista se pierden los grants y Postgres da 42501. `paneles-data.ts` RELANZA todo 42501 como «no autorizado» y caería la página entera. `SV001` se mapea a `no_disponible`.

**Las siete (definer):**

| RPC | Rol | Fuente | Devuelve |
|---|---|---|---|
| `facturado_totales(p_desde date, p_hasta date, p_corte time default null)` | gerencia | `venta_diaria_detalle` + `venta_diaria`; `ventas_por_documento` para hora y corte | `modulos{online,tienda,por_clasificar}` con montos, facturas, devoluciones, contado, crédito, ticket; `total`; `serie` hora/día/mes apilada; `cuadre{diaria,detalle,diferencia}`; `por_clasificar_detalle` (codesta+codusua); `origen_comparable`; `ultimo_documento_en` |
| `facturado_online(p_desde, p_hasta)` | gerencia | `pedidos_crm_estado` + `agents`; detalle | `por_asesor` (CRM, `creado_por`), `crm_sin_asignar`, `directo_por_usuario` (nombre SAINT, OTRA lista), `crm` / `directo` |
| `facturado_tienda(p_desde, p_hasta)` | gerencia | detalle; documento | `por_caja`, `por_cajero`, `por_hora` (24) |
| `facturado_productos(p_desde, p_hasta, p_modulo text default null, p_limite int default 15)` | gerencia | `null` → `ventas_por_producto`; con módulo, ver abajo | top: cantidad neta y venta neta |
| `facturado_pedidos(p_desde, p_hasta, p_estados text[], p_creado_por uuid, p_con_diferencia boolean, p_limite int, p_cursor_en timestamptz, p_cursor_id uuid)` | alcance | `pedidos_crm_estado` + `liminal.saint_borradores` (cliente, error) | `filas`, `hay_mas`, `por_estado` |
| `facturado_pedido_productos(p_borrador_id uuid)` | alcance | `esperas_crm_productos` | pedido frente a facturado; `P0002` igual si no existe o es ajeno (no revela existencia) |
| `facturado_alertas()` | alcance | `pedidos_crm_estado` + borradores | los 4 tipos, con conteo y hasta 50 filas |

- **Orden fijo en cada cuerpo:** (1) rol, UNA vez; (2) parámetros; (3) `facturado_exigir_vistas`; (4) consulta. El rol va antes, para que un asesor no distinga si las vistas existen.
- **Alcance propio:** `v_alcance = 'todo' or creado_por = auth.uid()` dentro del primer CTE. `p_creado_por` solo estrecha (intersección), nunca ensancha.
- **Comparar:** cada RPC recibe UN rango; TypeScript la llama dos veces en paralelo. «Hoy contra la semana pasada» = el mismo día −7 con `p_corte`.
- **El corte debe ser `least(ahora, ultimo_documento_en)`:** con la réplica atrasada 40 min, hoy parecería peor sin serlo.
- **Trampa del 3/12:** antes de esa fecha un pedido CRM cobrado en caja cae en `directa` + `caja` = Tienda. No es comparable por origen NI POR MÓDULO; solo el total lo es. `origen_comparable = false` si el rango empieza antes.
- **Productos por módulo:** `ventas_por_producto` trae `canal`, no `origen` ni `tipo_facturacion`.
  - Preferido: pedirle al repo LiminalReplicant una vista `ventas_por_producto_modulo(dia, origen, tipo_facturacion, coditem, descripcion, cantidad_neta, venta_neta)`, sin costo.
  - Plan B: unir `saitemfac` con `ventas_por_documento` en la RPC; copia su fórmula (descuentos, signo de B) y puede descuadrar **[VPS]**.
- **Alerta «error al crear»:** `estado_borrador = 'error'` SIN un borrador posterior `creado`/en curso del mismo `origen_id`; si no, alerta por un envío ya corregido.
- **`por_asesor`:** deduplicar por `factura_numero` (una factura puede salir en dos borradores **[VPS]**). `crm_sin_asignar` = total CRM del detalle − suma de la lista: se muestra, nunca se esconde.
- **Meta:** reutilizar `metas_venta` (USD, por canal, RLS de gerencia), sin migración. Riesgo: `/panel` mide esa misma meta contra lo ENVIADO; habrá dos avances distintos **[OP]**. La meta sin IVA exige saber si `venta_divisa` lo incluye **[VPS]**.
- **CSV:** sale del mismo `jsonb`, sin RPC nueva. Si se exportan pedidos, se recorren por cursor.

## 3. Donde las vistas NO existen
- **Sin SQL dinámico.** plpgsql no resuelve tablas al crear la función, solo al ejecutar la sentencia. `from public.venta_diaria_detalle` estático compila en local y en el CI, y la guarda corta antes. Condiciones: nada de `language sql` ni `%rowtype` sobre las vistas, y `create function` literal con `$$` (el guardián TS lee texto).
- **Error claro, no `null` ni ceros:** `SV001` → «Las ventas de SAINT no están disponibles en esta base». Un cero parecería verdad.
- **La migración NO otorga grants sobre lo ajeno.** Si la aplica `postgres` (no superusuario en Supabase), no puede concederse SELECT. Dos piezas:
  1. `scripts/sql/2026-12-ventas-saint-permisos.sql`, lo corre el VPS como dueño o `supabase_admin` ANTES: SELECT a `postgres` sobre las vistas usadas, USAGE en `liminal`, EXECUTE en `ventas_cfg` y `borrador_de_espera`.
  2. `20261203010000_ventas_saint_facturado.sql`: lock_timeout 5 s + guarda de `psql -1`, funciones, autoverificación.
- **Autoverificación:** sin vistas → `notice` y sigue. Con vistas → `exception` si falta una columna esperada (`pg_attribute`), si `postgres` no lee, o si `anon`/`authenticated` leen vistas o tablas base. Más: las 7 son definer, anon/PUBLIC sin EXECUTE, ningún `prosrc` contiene `costo`.
- **Los grants deben vivir también en el DDL del replicador**, o un `drop/create view` suyo apaga el módulo. Si la vista la recrea `supabase_admin`, los default privileges podrían ABRIRLA a `authenticated` (pasó con `saprod`): el script de verificación posdeploy lo comprueba cada vez.
- **Fixture (`supabase/tests/ventas_saint_facturado.sql`, en el CI):** transacción con rollback, aborta si las vistas o `liminal_replicator` ya existen (patrón de `precio_divisa_usd.sql`).
  - Una tabla de documentos y otra de renglones; las vistas usadas se DERIVAN de ellas (mismos nombres en `public`), con `liminal.ventas_cfg()` y `borrador_de_espera` de mentira. Si fueran tablas sueltas, «la suma cuadra» sería circular.
  - Dueño: un rol temporal, para probar los grants de verdad. Postgres 17: `grant fx to postgres with inherit false, set true` (heredando, `postgres` leería siempre). Falta comprobar que el CI lo permite.
  - Va dentro del propio test: localmente se pasa por stdin y `\ir` no resuelve.
- **Pantalla en local:** `scripts/sql/ventas-saint-demo-local.sql` a mano, con guarda `liminal_replicator` ausente. Nunca en `seed.sql`.
- `ventas_saint_facturado_rendimiento.sql` a mano: 8 llamadas por RPC como `authenticated` (la sexta destapa el plan genérico). La medida que vale es la del VPS.

## 4. Convivencia con `seguridad`
- El alcance usa SOLO `is_supervisor_or_admin()` e `is_agent()`; nunca leer `agents.role` directo, porque saltaría `acceso_rol()` (equipo aprobado, cuenta bloqueada, token cerrado). Así `seguridad` recibe 42501 sin nombrarlo, y la exigencia de equipos rige sola.
- No hay dependencia de esquema entre las dos migraciones. `20261202010000` es de acceso; esta toma `20261203010000`.
- **Orden recomendado:** mergear acceso primero, rebasar esta rama, luego aplicar. Chocan `permisos-funciones.test.ts` (43 en main → 58 en acceso → **65** con estas 7), `permisos_funciones.sql`, `ci.yml` y CLAUDE.md. Si esta saliera antes: 43 → 50, y el rebase lo hace acceso.
- El caso `seguridad` del test va condicionado a que `agents_role_check` lo admita, solo si no se rebasa. Cambiar de rol dentro de la misma transacción con los mismos claims exige limpiar `sbk.acceso_clave` y `sbk.acceso_valor`.
- Despliegue: grants VPS → migración → verificación → código. El menú no muestra el módulo a `caja` ni a `seguridad`, pero la puerta es la base.

## 5. Pruebas SQL y mutaciones
Todo como `authenticated` con `sub` real: supervisor, asesores A y B, caja, sin fila, (seguridad); más `anon`.

| # | Criterio | Mutación que debe ponerse ROJA |
|---|---|---|
| 1 | online + tienda + por_clasificar = `venta_diaria` por día en base, IVA, total, divisa y facturas; filas `otro`, `sin_clasificar` y nulos | `por_clasificar` deja fuera los nulos o `otro` |
| 2 | `crm`+`caja` → Online; `directa`+`asesor` → Online; `directa`+`caja` → Tienda | quitar `origen='crm' or`; usar `canal` |
| 3 | `cuadre.diferencia` ≠ 0 si la vista diaria trae 1 Bs de más | calcular el cuadre contra el propio detalle |
| 4 | A no lee ventas ajenas: 42501 en las 4 de gerencia; `facturado_pedidos` sin filtro solo da lo suyo; con `p_creado_por = B` → 0 filas | cambiar `creado_por = auth.uid()` por `= coalesce(p_creado_por, auth.uid())` |
| 5 | `facturado_pedido_productos` de B pedido por A → `P0002` | quitar el alcance en esa RPC |
| 6 | `por_estado` y `facturado_alertas` de A no cuentan nada de B | contar antes de filtrar |
| 7 | caja, sin fila y seguridad → 42501 en las 7; anon sin EXECUTE | `can_read_inventory()` en vez de `is_agent()`; borrar un revoke |
| 8 | `select` directo a cada vista y tabla base como `authenticated` → error de permiso, no 0 filas | `grant select … to authenticated` |
| 9 | documento de las 23:30 de Caracas (03:30 UTC) cae en su día y hora | `current_date`; quitar `set timezone` |
| 10 | suma por hora = total del día; `p_corte` excluye lo posterior | `<=` por `<` en el corte; ignorar `p_corte` |
| 11 | suma de `por_asesor` + `crm_sin_asignar` = CRM del detalle; factura en dos borradores cuenta una vez | quitar la deduplicación |
| 12 | lo directo nunca entra en la lista de asesores aunque el nombre SAINT coincida | unir por nombre |
| 13 | un producto de una factura CRM cobrada en caja sale en Online | filtrar por `canal` |
| 14 | centinela `costo_neto = 987654321`: ni el número ni `costo` salen en ninguna RPC | devolver `to_jsonb(v)` |
| 15 | alertas: 23 h 59 no, 24 h 01 sí; `facturada` con 0 diferencias no; error reintentado con éxito no | `>=` / quitar el `not exists` |
| 16 | sin vistas → `SV001`; sin SELECT de `postgres` → `SV001`, nunca 42501; un asesor recibe 42501 en ambos casos | quitar la guarda; ponerla antes del rol |
| 17 | rango nulo/invertido/>400 días → 22023; `origen_comparable` falso si empieza el 2/12 y cierto el 3/12 | mover la fecha un día |

En TypeScript: lista de definer; constante del 3/12 = la de SQL; `SV001` → bloque no disponible; 42501 se relanza. Se suman las 7 firmas al grupo `authenticated` de `permisos_funciones.sql` y un paso a `ci.yml`.

## 6. Riesgos y dependencias del VPS
- **Rendimiento:** si `dia` es una expresión sin índice en `safact`, cada llamada la recorre entera. `set statement_timeout` dentro de la función NO cambia el de la consulta en curso: o es rápida o se pasa a B.
- **Permisos dentro de vistas:** las tablas se leen como el dueño de la vista, pero las funciones que la vista llama se ejecutan como quien consulta (`postgres`). Si `ventas_cfg` es invoker y lee una tabla, `postgres` también necesita SELECT ahí.
- **Fuente de las horas:** tarjetas del detalle y horas de documentos pueden discrepar. Si `ventas_por_documento` trae todas las columnas y rinde, conviene leer TODO de ahí y dejar `venta_diaria` solo para el cuadre.
- **Semántica sin confirmar:** si `devoluciones` es conteo o monto, si `venta_base` es neta (define el ticket), `factura_monto` frente a `factura_mtototal`, si una devolución B de una factura CRM hereda `origen = 'crm'`.
- **Decisiones [OP]:** la caja sobre sus propios presupuestos enviados (propuesta: 42501) y si «en espera >24 h» corre desde `creado_en`.
- **Deriva del contrato:** el replicador puede cambiar columnas sin avisar; documentar las usadas en CLAUDE.md, como `saint_borradores`.

**Agregar a `docs/planes/2026-12-02-ventas-saint-prompt-vps.md`:**
1. `pg_get_functiondef` y `provolatile` de `ventas_cfg` y `borrador_de_espera`, y si `postgres` puede leer las tablas que usan.
2. `has_table_privilege('postgres', …)` para las 7 vistas, `safact`, `saitemfac` y `ssusrs` (hoy se pide solo una), y con qué rol se aplican las migraciones (`select current_user`).
3. Cómo despliega el replicador sus vistas (`create or replace` o `drop/create`) y con qué rol; si puede incluir los grants y la vista de productos por módulo.
4. Índices y tamaño de `safact`/`saitemfac`; `explain (analyze, buffers)` a 365 días de `venta_diaria_detalle` y de `ventas_por_documento` para un día con `fechae`; `rolconfig` de `authenticated`.
5. Corregir la sección 6: el `join … using (dia)` esconde un día que falte en un lado → `full join`, y comparar también base, IVA, divisa y facturas.
6. Por día: suma de `ventas_por_documento` contra `venta_diaria`; cuántos documentos con hora 00:00:00 exacta (sin hora) o `fechae` futura.
7. Suma de `venta_neta` por día contra `venta_base` (descuentos, IVA), y el prototipo del plan B por módulo con su `explain`.
8. Suma de `factura_monto` y `factura_mtototal` por día de `facturada_en` contra `origen = 'crm'`; devoluciones B por origen; si `devoluciones` es conteo o monto.
9. Columnas de `liminal.agent_status` y latencia real de la réplica (último `fechae` contra ahora).

### Critical Files for Implementation
- C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\supabase\migrations\20261121020000_paneles_inicio.sql (patrón de RPC, piso y autoverificación)
- C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\supabase\tests\precio_divisa_usd.sql (fixture de objetos del replicador; hoy NO corre en `ci.yml`)
- C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\src\lib\permisos-funciones.test.ts (y `supabase\tests\permisos_funciones.sql`)
- C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\src\lib\paneles-data.ts (`Bloque`, 42501 relanzado, mapeo de `SV001`)
- C:\Users\WinterOS\Documents\SBK CRM-acceso\supabase\migrations\20261202010000_acceso_por_equipo.sql (`acceso_rol()`, líneas 439-528)

