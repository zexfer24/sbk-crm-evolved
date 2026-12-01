# Entrega «Ventas activas: la tarjeta resumida y la cuenta regresiva» (29/11/2026)

Rama `entrega/ventas-activas-tarjeta` sobre `699e506` (main el 29/11/2026, con la tasa BCV de 16 y 17 h). **Sin migración**, sin
variables de entorno y sin cambios de RPC: solo interfaz de los paneles, visible para supervisor y admin.

## Qué pasó

El operador pidió que la tarjeta «Ventas activas» del Dashboard diga solo lo que necesita para decidir: el
monto total, la barra apilada, de dónde sale (carritos del chat y presupuestos de Inventario) y dos alertas, una
con las ventas que cierran en menos de 4 h y otra con las que están por vencer. «N sin enviar», «Quién lo armó»,
«Se puede escribir» y el pie de las 48 h salieron de la tarjeta; todo eso sigue en la hoja de detalle.

En la hoja, en el filtro «Por cerrar», la columna «Ventana» ya no dice «queda menos de 1 h»: muestra una cuenta
regresiva que baja cada segundo hasta 0:00:00, y en 0 dice «Cerrada». Las abiertas siguen con «quedan N h».

## Antes de nada

1. **Confirmar con el operador en qué commit está producción** (`699e506` es main hoy; el deploy es manual, así que producción puede estar en `15fe043`) y revisar el
   rango propio: `git diff --name-only <produccion>..entrega/ventas-activas-tarjeta -- supabase/migrations`.
   Esta entrega no agrega ninguna migración.
2. Si producción no está en `699e506`, el rango puede traer migraciones de entregas anteriores; esas se aplican
   antes del código, como siempre (ver `docs/PRODUCCION.md`). Esta entrega no las necesita por sí misma.
3. La rama ya está rebasada sobre `699e506` (la tasa BCV de 16 y 17 h): entra a `main` por fast-forward.

## CI

Pendiente: se completa al pushear.

## Commits

| # | Hash y título | ¿Migración? | ¿Variable de entorno? | ¿UI o servidor? | ¿Cambió la firma de las RPC? |
|---|---|---|---|---|---|
| 1 | `f2b6c07` La tarjeta de ventas activas muestra solo el monto, la barra, de dónde y las dos alertas, y la hoja cuenta hacia atrás lo que está por cerrar | No | No | UI (solo supervisor/admin) | No |
| 2 | (este commit) El glosario y el reporte para el VPS cuentan la tarjeta resumida de ventas activas y la cuenta regresiva | No | No | Nada en ejecución | No |

Verificado en local antes de entregar: suite completa en verde (6951 tests), `tsc` y lint sin errores, build en
frío sin `.next`, y una revisión visual con Playwright sobre `next dev` con los datos de prueba (tarjeta a 1440 y
390 px sin scroll horizontal; la cuenta regresiva baja en el navegador y en 0 dice «Cerrada» sin «Abrir chat»).

Qué cambia en el código:

- `calculos.ts` gana tres funciones puras, con test: `filasDeDondeTarjeta` (las dos filas de «De dónde» por vista;
  en Online solo la del chat), `cuentaRegresiva` («H:MM:SS», nunca baja de 0:00:00) y `estadoVentanaEnVivo`
  (texto, alerta, si se puede escribir, si es regresiva y su nombre accesible «Cierra en 2 h 30 min»).
- `kpis.tsx` pinta la tarjeta resumida. Sin desglose (base vieja) conserva su barra presupuestos/carritos. Se
  retiran las clases CSS `.pd-apilada__c` y `.pd-sw-presupuesto-chat`.
- `hojas.tsx` muestra la cuenta regresiva en las filas «por cerrar» con `role="timer"`, usando el reloj único
  `useReloj` de Asesores. El reloj corre solo con la hoja abierta y mientras haya alguna fila por cerrar.
- `ventas-activas-comun.tsx`: `VentanaDeItem` gana la prop `regresiva`, apagada por defecto. Analíticas no cambia.
- Test nuevo: `src/components/paneles/dashboard/hoja-ventas-activas.test.tsx`.

Una fila que llega a 0 sigue en el filtro «Por cerrar» hasta el refresco del minuto: lo decide la base, no la
pantalla.

## Cómo verificar en producción

1. Abrir `/panel` como supervisor. La tarjeta «Ventas activas» tiene solo el monto, la barra apilada, «De dónde»
   con dos filas y las alertas «N cierran en menos de 4 h» y «N por vencer». No aparecen «N sin enviar» ni
   «Quién lo armó».
2. Abrir la hoja de detalle de ventas activas y elegir el filtro «Por cerrar». La columna «Ventana» cuenta hacia
   atrás segundo a segundo. En 0 dice «Cerrada» y desaparece «Abrir chat».
3. Abrir Analíticas: la columna de ventana sigue diciendo «quedan N h», sin cuenta regresiva.

## Si algo sale mal

Revertir el deploy al commit anterior al de esta entrega (el que está hoy en producción). No hay datos que
deshacer: esta entrega no escribe nada nuevo en la base ni cambia ninguna RPC.
