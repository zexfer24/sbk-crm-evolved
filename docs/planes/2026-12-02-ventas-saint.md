# Plan «Ventas SAINT»: lo que de verdad se facturó (2/12/2026)

Rama `entrega/ventas-saint` sobre `main` = `5150838`, worktree `SBK CRM-ventas-saint`.
Estado: **APROBADO por el operador el 2/12/2026.** Anexos en esta carpeta:
`…-anexo-base.md`, `…-anexo-interfaz.md`, `…-anexo-textos.md` y `…-prompt-vps.md`.

## 1. Qué se pide y por qué

Hoy «venta» en los paneles es una espera creada en SAINT, sin cobrar. El operador quiere las
ventas reales, leídas de las vistas que LiminalReplicant copia a la base del CRM.

**Logrado cuando:**
1. Online + Tienda + Por clasificar = `venta_diaria` del mismo día.
2. Ese total coincide con el reporte de SAINT del día (salvo anuladas).
3. Un pedido de prueba pasa de «en espera» a «facturado» y muestra quién lo envió y quién lo facturó.
4. Un asesor no lee las ventas de otros, ni llamando a la API directamente.

**Fuera de esta entrega:** escribir en SAINT o en sus tablas, cambiar «Enviar a SAINT», costos y
ganancia, equivalencias de usuarios CRM ↔ SAINT, la sección «Ventas» (`/ventas`), notificaciones.

## 2. Decidido por el operador

| Tema | Decisión |
|---|---|
| Paneles de hoy | Se quedan, con el nombre «Enviado a SAINT», sin la palabra venta |
| Lugar | Una entrada, «Ventas SAINT», con pestañas Resumen · Online · Tienda |
| Reparto | Online = `origen='crm'` o `tipo_facturacion='asesor'`; Tienda = `directa` y `caja`; lo demás, «Por clasificar», visible |
| Tarjetas | Venta sin IVA (IVA y total debajo); facturas con devoluciones aparte; ticket promedio; y la cuarta: reparto / pedidos en espera / caja que más vendió |
| Meta diaria | Se muda aquí. Divisa **sin IVA**, $2.600 Online y $1.800 Tienda |
| Pedidos | Dentro de Online, con filtros y lo pedido frente a lo facturado |
| Alertas | En espera >24 h, descartado sin factura, facturado con productos distintos, error al crear la espera |
| Períodos | Hoy, 7 días, 30 días, Este mes, Este año y rango libre; contra el período anterior; Hoy contra el mismo día de la semana pasada a la misma hora |
| Permisos | Supervisor y admin: todo. Asesor: solo sus pedidos. Caja: nada. Nadie ve costos |
| Moneda | Bolívares principal, divisa debajo en pequeño |
| Uso | Computadora y teléfono; CSV, y PDF con la impresión del navegador |
| Estilo | El de los paneles actuales, con sus componentes |
| Equivalencias | Ahora no: pedidos del CRM y facturado directo van en dos listas |

Los gráficos y desgloses se tomaron de la propuesta: el operador no respondió esa pregunta.

## 3. Enfoques considerados para la base

| | Cómo | A favor | En contra |
|---|---|---|---|
| **A (recomendado)** | Siete funciones `security definer` que leen las vistas en vivo | Una sola verdad, sin copia ni cron; si un bloque falla, los demás siguen | Tan rápidas como sean las vistas (lo dirá el VPS) |
| B | Tabla diaria propia refrescada por `pg_cron` | Rápida siempre | Otra copia que puede discrepar; hay que reprocesar devoluciones |
| C | Una sola función por pestaña | Menos llamadas | Un fallo tumba toda la pestaña; mezcla permisos de gerencia y asesor |

B queda de respaldo si A pasa de 1,5 s a 30 días o de 3 s a un año. Las firmas no cambiarían.

## 4. Decisiones del orquestador (corregibles)

- **V1** — Prefijo `facturado_*`. `panel_*` y `ventas_saint*` ya existen y miden lo ENVIADO.
- **V2** — Ruta `/ventas-saint`, fuera de `/panel`: un asesor entra, y `/panel` es solo de gerencia. El
  asesor ve una sola pantalla, «Mis pedidos», sin pestañas ni totales. La página comprueba el rol antes
  de leer, y la base lo vuelve a comprobar.
- **V3** — Un solo sitio decide el módulo (`facturado_modulo(origen, tipo)`) y uno el alcance
  (`facturado_alcance()`). Nunca se lee `agents.role` directo: usando `is_supervisor_or_admin()` e
  `is_agent()`, el candado de equipos y el rol `seguridad` rigen solos.
- **V4** — Si falta una vista o un permiso, la función lanza `SV001` y la pantalla dice «No disponible».
  Nunca un cero que parezca verdad, y nunca 42501, que tumbaría la página entera.
- **V5** — La migración no toca objetos del replicador. Los permisos para `postgres` van en
  `scripts/sql/2026-12-ventas-saint-permisos.sql`, que corre el VPS antes. `authenticated` no recibe nada.
- **V6** — Antes del 3/12/2026 no se comparan Online y Tienda: un pedido del CRM cobrado en caja contaría
  como Tienda. El total sí se muestra. La pantalla escribe la fecha.
- **V7** — «Hoy contra la semana pasada» corta en la hora del último documento copiado, no en la hora
  actual: si la copia se atrasa 40 minutos, hoy parecería peor sin serlo.
- **V8** — La meta del Resumen es la suma, $4.400, contra el total facturado, «Por clasificar» incluido.
  Cada pestaña usa la suya. Se edita desde las pestañas Online y Tienda.
- **V9** — Al quitar la meta del Dashboard se conservan «enviado hoy», la proyección y el ritmo por hora.
  El calendario de metas de Analíticas se muda.
- **V10** — La misma factura en dos pedidos cuenta una vez. Lo facturado de pedidos del CRM sin asesor se
  muestra como «Sin asignar», no se esconde.
- **V11** — Productos por pestaña: se le pide a LiminalReplicant una vista con `origen` y
  `tipo_facturacion`. Si no llega a tiempo, la función une renglones y documentos, siempre que el VPS
  confirme que cuadra. Si no cuadra, la tarjeta sale solo en Resumen.
- **V12** — Aviso fijo al pie: «Las facturas anuladas en SAINT todavía no se descuentan».
- **V13** — Refresco cada 60 s; las vistas no emiten Realtime.
- **V14** — El menú pasa a 11 entradas (gerencia) y 8 (asesor). Ícono propio, distinto del de «Ventas».

### Preguntas para el operador

Al aprobar el plan no las respondió una por una: se aplica la **propuesta** de cada una y se le avisó. Corregibles.

- **P1.** Los paneles dicen «en espera de facturar», y en períodos pasados es falso (ya pueden estar
  facturadas). Propuesta: «documentos en espera creados».
- **P2.** Los paneles dicen «Compraron» a quien solo tiene un envío. Propuesta: «Con envío a SAINT».
- **P3.** Dos sitios seguirán llamando venta a otra cosa: «Ventas hoy / Vendido hoy» en el inicio del
  asesor (cierres del CRM) y el botón «Facturar en SAINT», que crea una espera. Propuesta: dejarlos y
  decidirlo después de usar el módulo unos días.

## 5. Cómo se verá

```
Ventas SAINT   [Resumen][Online][Tienda]    [Hoy][7 días][30 días][Mes][Año][Del–al]  [CSV]
┌──────────────────┬──────────────────┬──────────────────┬──────────────────┐
│ Venta sin IVA    │ Facturas         │ Ticket promedio  │ Online / Tienda  │
│ Bs 1.234.567,00  │ 84               │ Bs 14.697,00     │ ███████░░░░ 62 % │
│ $ 4.980          │ 3 devoluciones   │ $ 59             │ Por clasificar   │
│ IVA … · Total …  │ +6 vs. mié. pas. │                  │ Bs 12.300        │
└──────────────────┴──────────────────┴──────────────────┴──────────────────┘
 Meta de hoy: $ 4.980 de $ 4.400 · cumplida
 [ Venta por hora o por día, Online y Tienda apiladas ]   [ Productos más vendidos ]

Online → Alertas: 4 en espera >24 h · 1 descartado · 2 con productos distintos · 0 con error
         Pedidos [Todos][En espera][Por confirmar][Facturados][Descartados][Con cambios]
         N.º espera · Cliente · Lo envió · Estado · Factura · Lo facturó → abre pedido / facturado
Asesor → solo «Mis pedidos», con los mismos filtros y sus propias alertas.
```
(Cifras de ejemplo.)

## 6. Especificación

**Base** (detalle: anexo base, secciones 2, 3 y 5). `20261203010000_ventas_saint_facturado.sql`,
`[migración]`, `lock_timeout` + guarda de `psql -1`, autoverificación y `notify pgrst`. Comunes:
`plpgsql stable security definer`, `search_path = public`, `timezone = 'America/Caracas'`,
`plan_cache_mode = force_custom_plan`, los dos revokes y grant a `authenticated, service_role`,
resultado `jsonb`, orden rol → parámetros → vistas → consulta, tope de 400 días.

| Función | Quién | Devuelve |
|---|---|---|
| `facturado_totales(desde, hasta, corte time)` | gerencia | módulos, total, serie, cuadre, por clasificar, último documento |
| `facturado_online(desde, hasta)` | gerencia | por asesor (CRM), sin asignar, directo por usuario de SAINT |
| `facturado_tienda(desde, hasta)` | gerencia | por caja, cajero y hora |
| `facturado_productos(desde, hasta, modulo, limite)` | gerencia | más vendidos, sin costo |
| `facturado_pedidos(desde, hasta, estados[], creado_por, con_diferencia, limite, cursor…)` | alcance | filas, hay_mas, por_estado |
| `facturado_pedido_productos(borrador_id)` | alcance | pedido frente a facturado; ajeno = `P0002` |
| `facturado_alertas()` | alcance | los cuatro tipos |

**Datos** `src/lib/ventas-saint/`: `datos.ts` (reutiliza `Bloque` y `aBloque` de `paneles-data.ts`, que se
exportan; `SV001` → `no_disponible`), `parse.ts`, `periodos.ts` (rango libre `?desde=&hasta=`, sin el
piso del 16/11), `moneda.ts` (Bs nativos; principal y secundaria en una constante), `csv.ts` (separador
`;`, BOM UTF-8, coma decimal, celdas que empiezan con `= + - @` neutralizadas).

**Pantalla** `src/app/ventas-saint/{page,loading,error}.tsx` y `src/components/ventas-saint/*`, con
`PanelMarco`, `PanelBloque`, `SlidingPills`, `PanelHoja`, `BarrasVerticales`, `Anillo`. Un día con más
devoluciones que ventas es negativo: `BarrasVerticales` hoy lo trunca a 0; se corrige con un test.

## 7. Tareas

Regla común: test rojo primero; sin commits del subagente; mutaciones con `cp`; español en todo; nada
fuera de la lista; reporte compacto. Brief = la fila + secciones 2, 4 y 6 + el anexo citado.

| # | Objetivo | Archivos | Tests que la cierran | Espera al VPS | Modelo |
|---|---|---|---|---|---|
| **V-T1** | Los paneles dicen «enviado» | Los de `anexo-textos` §1 y sus tests §2 | Ningún texto visible de `/panel` dice venta, ingreso o facturado, salvo «Ventas activas» (test que recorre las tres vistas); los falsos verdes de §2 se corrigen | No | Sonnet, medio |
| **V-T2** | Período con rango libre, moneda en Bs y CSV | *Crear* `src/lib/ventas-saint/{periodos,moneda,csv}.ts` + tests; *modificar* `panel-graficos.tsx` (negativos) | Rango invertido o de más de 400 días; medianoche de Caracas; CSV con `;`, comillas, acentos e inyección de fórmula | No | Sonnet, medio |
| **V-T3** | La base responde y nadie lee lo ajeno | *Crear* migración, script de permisos, `supabase/tests/ventas_saint_facturado.sql`, demo local; *modificar* `permisos-funciones.test.ts`, `permisos_funciones.sql`, `ci.yml`, `database.types.ts` | Los 17 casos del anexo base §5 y sus mutaciones | **Sí** | Sonnet, alto |
| **V-T4** | Capa de datos | *Crear* `datos.ts`, `parse.ts` + tests; *modificar* `paneles-data.ts` (exportar) | `SV001` → no disponible; 42501 se relanza; un `null` nunca es 0 | Forma final, sí | Sonnet, medio |
| **V-T5** | Entrada, página y permisos en pantalla | *Crear* `src/app/ventas-saint/*`; *modificar* `app-rail.tsx`, `panel-marco.tsx`, `panel-activo.ts` y tests (`anexo-interfaz` §3) | Asesor: solo «Mis pedidos», sin pedir totales; caja: fuera; sin sesión: login | No | Sonnet, alto |
| **V-T6** | Resumen y Tienda | *Crear* componentes + tests | Suma visible = total; aviso del 3/12; «Por clasificar» siempre a la vista | No (con fixtures) | Sonnet, alto |
| **V-T7** | Online: pedidos, detalle y alertas | *Crear* componentes + tests | Filtros, paginación, pedido/facturado, las cuatro alertas | No (con fixtures) | Sonnet, alto |
| **V-T8** | La meta se muda | *Modificar* lo del `anexo-textos` §5 | No queda meta en `/panel`; ritmo y proyección siguen; editar Tienda funciona | No | Sonnet, medio |
| **V-T9** | Documentos y reporte para el VPS | GLOSARIO, CLAUDE.md, PRODUCCION, contrato, `docs/entregas/` | — | Sí | Haiku, bajo |

Orden: V-T1 y V-T2 en paralelo → V-T5 → V-T6 y V-T7 en paralelo → V-T8. V-T3 y V-T4 arrancan con el
reporte del VPS. V-T1 y V-T8 salen en la misma entrega que el módulo: si no, la meta desaparece un tiempo.

**Verificación del orquestador:** suite, tipos, lint y build en frío; test SQL como `authenticated`;
PostgREST con la sesión de un asesor contra las siete funciones y las vistas; mutaciones; Playwright a 1440
y 390 px en los dos temas, con datos de demostración; en el VPS, los criterios 1 a 3 con datos reales.

Skills propuestas: `dataviz` (V-T6), `frontend-design` (V-T6 y V-T7), `security-review` al cierre.

## 8. Entrega y riesgos

1. Conviene que salga antes `entrega/acceso-por-equipo`: las dos tocan las listas de permisos y el menú.
   Esta rama se actualiza después sobre ese `main`.
2. VPS: permisos → migración → verificación → avanzar `main` → deploy.
3. Si LiminalReplicant borra y recrea sus vistas, se pierden los permisos y la sección dice «No
   disponible». Esos permisos deben entrar en su instalador (`setup/08_ventas_canal_supabase.sql`).
4. La meta en divisa sin IVA depende de que el VPS confirme si `venta_divisa` lo incluye.
5. El histórico puede seguir copiándose: hasta confirmarlo, los totales de meses viejos no valen.
