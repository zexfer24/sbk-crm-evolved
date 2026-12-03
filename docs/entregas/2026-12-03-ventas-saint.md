# Entrega «Ventas SAINT»: lo que de verdad se facturó (3/12/2026)

Rama `entrega/ventas-saint`, sobre `main` = `5150838`. Trae **una migración** (solo funciones), tres scripts
de SQL revisados (permisos, verificación y una demostración solo local), una entrada nueva en el menú
(`/ventas-saint`) y un cambio de rótulos en los paneles. Ninguna variable de entorno nueva. La versión corta y
permanente de este procedimiento está en `docs/PRODUCCION.md` §26. Plan y contrato:
`docs/planes/2026-12-02-ventas-saint.md` y `docs/planes/2026-12-02-ventas-saint-anexo-vistas-replicador.md`.

**Esta entrega NO está pusheada.** El push a `main` no despliega (el deploy es manual en Dokploy), pero la
migración y el script de permisos van ANTES de avanzar `main`, en el orden de abajo.

## 1. Qué cambia para el usuario

- **Gerencia (supervisor y admin)** ve una entrada nueva, **«Ventas SAINT»**, justo después de «Asesores», con
  tres pestañas: **Resumen**, **Online** y **En tienda**. Mide lo **facturado en SAINT** (no lo enviado desde el
  CRM), en bolívares como moneda principal y la divisa debajo. Períodos: Hoy, 7 días, 30 días, Este mes, Este
  año y un rango libre, siempre contra el período anterior (Hoy contra el mismo día de la semana pasada, cortado
  a la hora del último documento copiado; **todo período que termina hoy se compara igual**: el último día del
  anterior se corta a esa misma hora y los demás entran enteros, para que el día 1 del mes no diga −90 %). Trae botón de CSV y un aviso fijo al pie: «Las facturas anuladas en
  SAINT todavía no se descuentan.»
  - El reparto es: **Online** = pedido del CRM o facturado en un equipo de asesor; **Tienda** = facturado
    directo en una caja; lo demás es **«Por clasificar»**, siempre a la vista. Online y Tienda no se comparan
    hacia atrás del 3/12/2026 (la pantalla lo escribe); el total sí.
  - **Online** suma la lista de pedidos enviados a SAINT (en espera, por confirmar, facturados, descartados, con error,
    con cambios), el detalle de cada uno frente a lo facturado y cuatro alertas.
- **Asesor** ve la misma entrada, pero solo **«Mis pedidos»** (los que él envió) con sus alertas: sin
  totales, sin pestañas y sin ventas ajenas, ni llamando a la API directamente.
- **Caja** no ve nada de esto (su menú sigue siendo solo Inventario).
- **El Dashboard (`/panel`) mide solo lo facturado en SAINT** (pedido del operador, 3/12/2026), con la misma
  estructura en Resumen, Online y En tienda: «Facturado hoy» (monto, meta y ritmo por hora con la línea de la meta,
  en una sola tarjeta), «Facturado en SAINT» del período con su desglose (Online / En tienda / Por clasificar; en
  Online, pedidos del CRM y directo; en En tienda, por caja), ticket promedio, facturas, quién facturó y, en Resumen
  y Online, lo que sigue en curso. De lo enviado solo queda «Pedidos sin facturar». Salen «Enviado a SAINT»,
  unidades, el tablero por mes, la proyección y la tarjeta «Venta sin IVA». El título es «Dashboard».
- **«En tienda» vuelve a Analíticas** con lo facturado en caja (la pantalla de la pestaña de «Ventas SAINT»).
  Analíticas sigue mostrando lo enviado en Resumen y Online.
- **Analíticas y Asesores** dicen ahora **«enviado a SAINT»**: lo que ya medían
  era el envío desde el CRM, y llamarlo «venta» era falso mientras la espera no se facture.
- **La meta diaria se mudó.** Salió de `/panel` y de Analíticas: vive en «Ventas SAINT» (meta de hoy y
  calendario de metas en Resumen, Online y En tienda; se edita desde Online y En tienda), la de hoy también se ve
  (y se edita) en «Facturado hoy» del Dashboard, y se mide contra lo
  **facturado, en divisa, sin IVA**. Los valores vigentes siguen siendo los de `metas_venta` ($2.600 Online y
  $1.800 Tienda); en Resumen es la suma.

## 2. ANTES de empezar

**Sin esto no se sigue.**

1. El reporte de solo lectura de `docs/planes/2026-12-02-ventas-saint-prompt-vps.md` tiene que estar hecho y
   entregado al operador (versiones, las vistas, permisos, conteos, columnas, tiempos, cuadres y las preguntas
   en palabras del final).
2. **La copia del histórico de SAINT debe haber terminado y cuadrado** (conteos de SAINT y de Postgres).
   Mientras siga copiándose, los totales de meses viejos no valen.
3. Las vistas de LiminalReplicant existen en `public`: `venta_diaria_detalle`, `venta_diaria`,
   `ventas_por_documento`, `ventas_por_producto`, `pedidos_crm_estado` y `esperas_crm_productos` (y el
   esquema `liminal` con `ventas_cfg` y `borrador_de_espera`). **Si falta alguna, avisar al operador: no se
   crea, no se inventa ni se sustituye.** Quien las publica es LiminalReplicant.
4. Preguntar en qué commit está producción y calcular las migraciones sobre `produccion..HEAD`, no sobre el
   HEAD local (convención del repo).

## 3. Orden de aplicación

Fuera de hora pico. Los tres primeros pasos van contra la base de producción; el cuarto y el quinto, no.

1. **Permisos** (revoca lecturas sobre vistas y tablas de SAINT; **el operador aprobó el SQL el 3/12/2026**). Lo
   corre `supabase_admin` (las vistas son de `liminal_replicator`; `postgres` no alcanza), con límite de espera de
   bloqueo para no frenar la réplica, que escribe todo el tiempo en esas tablas:

   ```bash
   PGOPTIONS="-c lock_timeout=5s" psql "<url como supabase_admin>" -1 -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-permisos.sql
   ```

   Si aborta por `lock_timeout`, repetirlo: es idempotente.

   Qué esperar: un `NOTICE` final «permisos: listo. N objetos revisados; anon y authenticated no leen
   ninguno, postgres sí.» (y, si todavía no existe `ventas_por_producto_modulo`, un aviso de que los productos
   por pestaña darán SV002). Es idempotente. También cierra `public.esperas_crm_seguimiento` a `anon` y
   `authenticated` si existe (no se exige que exista). Si falla, la excepción nombra lo que falta (esquema `liminal`,
   alguna de sus dos funciones o alguna vista): **parar y avisar al operador**; la transacción no deja nada a
   medias.
2. **La migración**, como `postgres`, dentro de una transacción y con el tope de espera de locks:

   ```bash
   PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261203010000_ventas_saint_facturado.sql
   ```

   Después registrarla en `supabase_migrations.schema_migrations` como en `docs/PRODUCCION.md` §7. Qué esperar:
   el `NOTICE` «20261203010000: autoverificación de las funciones facturado_* correcta.». Solo crea funciones
   (siete `security definer` y ocho auxiliares `security invoker`); no toca tablas ni objetos del replicador.
   **Aborta a propósito** si a una vista le falta alguna columna que usan las funciones (el mensaje las
   nombra), si `postgres` no puede leer una vista (falta el paso 1), si `anon` o `authenticated` leen una vista
   o una tabla base de SAINT (otro paso 1), si una función no quedó con sus revokes, o si se aplica sin `-1`
   (la guarda del `lock_timeout`). Si aborta: no avanzar; corregir la causa (volver a correr el script de
   permisos, o avisar si es una columna) y repetir. Sin `-1`, `set local lock_timeout` no hace nada y el DDL
   correría sin límite de espera.
3. **Verificación contra los datos reales** (solo lectura, dentro de una transacción de solo lectura):

   ```bash
   psql "<url>" -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-verificacion.sql
   ```

   Cada bloque dice al final qué leer: **A** cuadre de los tres módulos contra `venta_diaria` (la columna
   `diferencia` en 0 todos los días); **B** documentos sumados por día contra `venta_diaria_detalle`;
   **C** permisos (nadie de la API lee las vistas); **D** la divisa lleva IVA (confirmado: debe dar 1200); **E** facturas
   ligadas a más de un borrador; **F** tiempos. No imprime nombres, cédulas ni teléfonos. Pegar la salida
   completa en el reporte al operador. **Un `diferencia` distinto de 0 o un bloque C con `true` frena la
   entrega.** **Se corre como `postgres`, nunca como superusuario** (un superusuario se salta los permisos y el
   bloque C diría «todo bien» aunque `postgres` no leyera una vista); el bloque 0 imprime con qué rol corre. El
   bloque **F** mide ahora las siete lecturas de gerencia y la alerta, y el bloque nuevo **G** cuenta los
   documentos de los últimos 30 días con `divisa` nula (debe ser 0). El bloque **H** compara `ventas_por_producto` con
   `venta_diaria` por día: da distinto de 0 hasta que LiminalReplicant corrija la vista (C2) y **no frena la entrega**.
4. **Avanzar `main`** a la rama (fast-forward) y comprobar el CI.
5. **Deploy manual** en Dokploy (rebuild completo). Con el código desplegado, la pantalla lee las funciones; si
   alguna falla por vistas o permisos, el bloque dice «No disponible».

## 4. Lo que confirmó el reporte del VPS (3/12/2026) y lo que sigue abierto

Las siete definiciones reales de las vistas, tal como las entregó el VPS, se montaron en la base local dentro de
una transacción revertida, con el script de permisos y la migración: la autoverificación pasa y las siete
funciones responden.

**Confirmado y ya resuelto en la entrega**

- `ventas_por_documento` usa `monto_neto`, `iva_neto`, `total_neto` y `divisa_neto`, ya netos. La migración se
  corrigió (la versión anterior se habría abortado sola).
- La divisa es `total / 1200`, la tasa interna de SAINT y **no la BCV**, con IVA. La base se lo quita con
  `facturado_divisa_sin_iva` (hay facturas sin IVA, así que no se divide entre 1,16). La meta se mide a esa tasa
  salvo que el operador decida otra.
- `ventas_por_producto` **suma las devoluciones en vez de restarlas**: `facturado_productos` lo detecta (`SV003`) y la
  tarjeta dice «No disponible». Vuelve sola cuando LiminalReplicant aplique su corrección C2; no hay que desplegar.
- Los pedidos `sin_espera` (263 creados) son anteriores a la copia y no se pueden seguir: quedan «Por confirmar», con
  una nota en la lista. `monto_espera` y `diferencia_monto` no se usan (quedan en 0 al facturar).
- Tiempos medidos de las vistas: 192 ms a 30 días y 1,2 s a un año; productos 0,7 s y 2,8 s. El ranking recorre su
  vista una sola vez. El bloque F mide las funciones ya aplicadas (objetivo: 1,5 s a 30 días y 3 s a un año).

**Abierto: lo decide el operador**

- **`authenticated` lee hoy las siete vistas.** El paso 1 lo cierra y se corre como `supabase_admin`. El instalador
  actual de LiminalReplicant **lo vuelve a abrir** si se reinstala: pedirle C1 y repetir el paso 1 después.
- **Dueño `liminal_replicator`** de las vistas y de las dos funciones: **el operador lo aceptó el 3/12/2026**. Quien
  tenga esa contraseña podría cambiarlas y ejecutar código como `postgres` cuando gerencia abre la pantalla: se
  recomienda limitar por IP el puerto 54329 y cambiar la contraseña, aparte de esta entrega.
- **Conteos contra SAINT (V1):** la copia terminó, pero nadie ha confirmado el cuadre con SQL Server.

**Límites conocidos (no se corrigen aquí)**

- La devolución de una factura del CRM sale `directa`: si se hace en una caja, resta de En tienda.
- «Pedidos del CRM por asesor» suma facturas brutas; las devoluciones caen en «Sin asignar» (que puede quedar
  negativo). La tarjeta lo dice; no sirve para comisiones.
- Entre el 9/7 y el 6/11 casi todo se facturó sin IVA: comparar por «Venta sin IVA», no por el total. El 24 % de la
  base de un año sale «Por clasificar» por estaciones antiguas que el operador todavía no clasifica.
- El reloj de CAJA4 parece ir unos 3,5 minutos atrasado: afecta el gráfico por hora.

## 5. Comprobación a mano después del deploy

Los criterios 1 a 4 del plan, con datos reales y la sesión de las personas indicadas:

1. **Online + Tienda + Por clasificar = el total del mismo día.** En Resumen, con «Hoy» y con «7 días», la suma
   visible de los tres módulos es el total, y la nota de cuadre no marca diferencia. Es lo mismo que el bloque A
   de la verificación.
2. **El total coincide con el reporte de SAINT del día**, salvo facturas anuladas (el aviso del pie las
   nombra). Comparar un día cerrado, en bolívares, sin IVA y con IVA por separado.
3. **Un pedido de prueba pasa de «en espera» a «facturado».** Enviar uno desde el CRM, abrirlo en Online →
   Pedidos (aparece «en espera» o «por confirmar»), facturarlo en SAINT y esperar al refresco (60 s): pasa a
   «facturado», con el número de factura, **quién lo envió** y **quién lo facturó**, y el detalle muestra lo
   pedido frente a lo facturado. Una factura distinta a lo pedido levanta la alerta «con productos distintos».
4. **Un asesor no lee lo ajeno, ni llamando a la API.** Con la sesión de un asesor: la pantalla solo muestra
   «Mis pedidos»; `facturado_totales`, `facturado_online`, `facturado_tienda` y `facturado_productos` por
   `rpc` dan 42501; `facturado_pedidos` solo devuelve lo suyo; `facturado_pedido_productos` de un pedido ajeno
   da `P0002`; un `select` directo a `venta_diaria_detalle` o a `safact` da error de permiso. Con la sesión de
   caja, ni la pantalla ni las funciones.

Además: en `/panel`, las tres vistas muestran el mismo «Facturado en SAINT», ticket y facturas que Ventas SAINT con el
mismo período, y «Facturado hoy» coincide con la meta de hoy de Ventas SAINT. Los
productos más vendidos dicen «No disponible» en las tres pestañas hasta que LiminalReplicant corrija su vista (ver 6).

## 6. Vista opcional que se le pide a LiminalReplicant

Para los **productos más vendidos por pestaña** hace falta una vista que traiga también el reparto:

```
public.ventas_por_producto_modulo(dia, origen, tipo_facturacion, coditem, descripcion, cantidad_neta, venta_neta)
```

Mientras no exista, `facturado_productos` con módulo responde `SV002` y la pantalla dice «No disponible» en
Online y En tienda. El Resumen los lee de `ventas_por_producto` y aparecerán cuando se corrija (`SV003`). En cuanto
exista, hay que volver a correr el script de permisos para que `postgres` la lea y `authenticated` no.

**Pedirle a LiminalReplicant dos cosas para su instalador (`setup/08_ventas_canal_supabase.sql`):** que
incluya los permisos a `postgres` (SELECT de las vistas, USAGE de `liminal` y EXECUTE de `ventas_cfg` y
`borrador_de_espera`) y que **NO devuelva `SELECT` a `authenticated`**. Si recrea sus vistas o corre otra vez
`vps_2` o el script 08, hay que volver a correr `scripts/sql/2026-12-ventas-saint-permisos.sql`; mientras no
se corra, la sección dice «No disponible» (la función lanza `SV001`).

## 7. Vuelta atrás

Volver al contenedor anterior en Dokploy. **La migración es aditiva (solo funciones) y puede quedarse**: sin
el código nuevo nadie la llama. Los permisos del paso 1 también pueden quedarse (solo cierran lecturas que la
API no debería tener). Si se vuelve el código atrás, la entrada «Ventas SAINT» desaparece, el Dashboard vuelve a
mostrar lo enviado y la meta diaria vuelve a estar en el Dashboard y en Analíticas.

**El código no sale antes que la migración:** el Dashboard nuevo lee SOLO las funciones `facturado_*`; sin ellas
pinta «No disponible» en casi todas sus tarjetas (antes de este cambio al menos mostraba lo enviado). Por eso esta
rama se pushea a `entrega/ventas-saint` y `main` se adelanta recién cuando el VPS confirme los pasos 1 a 3.

## 8. Commits

| # | Hash y título | ¿Migración? |
|---|---|---|
| 1 | `35f7671` El plan de «Ventas SAINT» queda aprobado, con sus anexos y el reporte que se le pide al VPS | No |
| 2 | `1e206c2` Un día con más devoluciones que ventas se pinta bajo la línea, y «Ventas SAINT» ya tiene sus períodos, su moneda y su CSV | No |
| 3 | `2333b23` Los paneles dicen «enviado a SAINT» y ya no llaman venta a lo que todavía no se facturó | No |
| 4 | `15727af` «Ventas SAINT» ya sabe pedir sus datos a la base, y dice «No disponible» mientras no existan las funciones | No |
| 5 | `5162c3b` El menú tiene «Ventas SAINT»: gerencia ve tres pestañas y el asesor solo sus pedidos | No |
| 6 | `cc5c1c9` La lista de pedidos, las alertas y el botón de CSV tienen su propio archivo | No |
| 7 | `b49c8a7` El asesor sigue cada pedido que envió a SAINT: en espera, facturado, con cambios o con error | No |
| 8 | `6088a45` Resumen, Online y Tienda muestran lo facturado en bolívares, y «Por clasificar» siempre está a la vista | No |
| 9 | `bfe88cd` La meta diaria sale de los paneles: se va a medir contra lo facturado, no contra lo enviado | No |
| 10 | `d064d79` La meta de hoy y su calendario se miden contra lo facturado, y Online muestra sus productos más vendidos | No |
| 11 | `9a7e2f0` Los montos de «Ventas SAINT» no se parten, y el detalle abierto se relee si el pedido se factura | No |
| 12 | `d05504f` [migración] La base responde lo facturado en SAINT, y cada asesor solo lee sus pedidos (las funciones, el test SQL, los guardianes y el CI) | **Sí**, `20261203010000_ventas_saint_facturado.sql` |
| 13 | `9c327b3` Los productos por pestaña dicen qué vista falta, y el VPS tiene sus scripts de permisos y verificación (scripts, SV002 y paridad) | No |
| 14 | `6453c72` [migración] La lista de pedidos trae 20 a la vez, y en el teléfono los gráficos de Online quedan más cerca | **Sí**, edita `20261203010000_ventas_saint_facturado.sql` (20 pedidos por página) |
| 15 | `9020a21` [migración] las correcciones de la revisión de seguridad y cifras (corte solo del último día, cuadre sin filas, facturado nulo, espera de 10 min, cierre de `esperas_crm_seguimiento`), editadas en la misma `20261203010000_ventas_saint_facturado.sql` (aún sin publicar) | **Sí**, la misma migración |
| 16 | `ee0dbf0` el código de esas correcciones (página, parse, hoja del pedido, tarjeta por asesor) y sus tests | No |
| 17 | el commit siguiente a `ee0dbf0`: la documentación de la entrega (GLOSARIO, CLAUDE.md, PRODUCCION, anexo de vistas y este reporte) | No |
| 18 | `8f37208` «En tienda» se ve en el Dashboard y en Analíticas con lo facturado en caja, y el Resumen abre con lo facturado en SAINT | No |
| 19 | `1a7d090` [migración] «Ventas SAINT» lee las vistas con sus nombres reales, el dólar va sin IVA y el ranking de productos calla mientras la vista de SAINT no cuadre | **Sí**, la misma migración |
| 20 | `a3463ee` la documentación de estos dos cambios | No |
| 21 | `7201f0b` El Dashboard mide solo lo facturado en SAINT: la meta y el ritmo de hoy son una tarjeta y lo enviado queda en «Pedidos sin facturar» | No |
| 22 | el commit siguiente a `7201f0b`: la documentación del Dashboard nuevo y de las decisiones del operador | No |

**Costo:** la migración solo crea funciones y tarda segundos; no toma locks sobre tablas. El código es un
rebuild completo.

## 9. Lo que queda a medias o sin verificar

- Las funciones no han corrido con los datos de producción: los tiempos finales y el cuadre los da la verificación
  (paso 3). Las definiciones de las vistas sí son las reales.
- El plan (§8) recomienda que `entrega/acceso-por-equipo` salga antes, porque las dos entregas tocan la lista
  de permisos del menú y de las funciones; esta rama se actualiza después sobre ese `main`.
- Las facturas anuladas todavía no se descuentan (pendiente de LiminalReplicant); el aviso fijo lo dice.
