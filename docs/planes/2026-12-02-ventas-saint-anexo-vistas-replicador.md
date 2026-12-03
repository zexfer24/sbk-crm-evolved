Aquí tienes el contexto: 

<pasted_content id="cdc9">
# Contexto para el SBK CRM: ventas por canal y estado de los pedidos

Documento de traspaso desde el proyecto **LiminalReplicant** hacia el proyecto **SBK CRM**.
Describe las vistas de solo lectura que el CRM puede consultar para saber **qué pasó con
cada pedido enviado a SAINT** y **cuánto se vendió, por quién y desde qué tipo de estación**.
Todo lo crea el script `setup/08_ventas_canal_supabase.sql` en el mismo Postgres/Supabase
que ya usa el CRM. **No se pide ningún cambio de esquema al CRM**: solo consultar.

Depende del módulo de borradores ("Enviar a SAINT", ver
`contexto-crm-borradores-saint.md`): `pedidos_crm_estado` y `esperas_crm_productos` solo
existen si existe `liminal.saint_borradores`.

---

## 1. Qué resuelve

- **¿Qué pasó con el presupuesto/carrito que envié?** ¿Sigue en espera, lo facturaron
  (quién, en qué caja o equipo, por cuánto), o lo descartaron? ¿Cambiaron los productos?
- **¿Cuánto se vendió hoy / este mes?** Separado en lo que vino del CRM y lo facturado
  directamente en SAINT, y en caja física frente a asesor.
- **¿Cuánto vendió cada asesor o caja?** Con el nombre del usuario de SAINT.

Un pedido del CRM sigue este camino:

```
CRM envía el borrador → SAINT crea la espera (TipoFac 'G', usuario CRM)
   → el cajero/asesor la factura: SAINT borra la 'G' y crea la factura 'A'
   → el agente replica ambas cosas y el script 08 las empareja
```

La espera y la factura **no tienen vínculo en SAINT**: el emparejamiento es una inferencia
(mismo cliente, factura posterior, borrado y factura dentro de una ventana de 10 minutos,
monto más cercano). Es muy fiable, pero no es un vínculo exacto; por eso existe el estado
`descartada` y la comparación de productos.

---

## 2. Vistas disponibles (todas en el esquema `public`)

| Vista | Para qué sirve | Una fila por |
|---|---|---|
| `pedidos_crm_estado` | Estado de cada pedido del CRM (el punto de entrada) | borrador (`liminal.saint_borradores`) |
| `esperas_crm_productos` | Pedido frente a lo facturado, por producto | espera facturada y producto |
| `esperas_crm_seguimiento` | Seguimiento bruto de las esperas del CRM | espera |
| `venta_diaria_detalle` | Venta por día, origen, tipo de estación y usuario | día, origen, tipo, estación y usuario |
| `venta_diaria` | Venta por día y canal (online/tienda) | día y canal |
| `ventas_por_producto` | Venta por día, canal y producto | día, canal y producto |

`ventas_por_documento` (una fila por factura A o devolución B) también está disponible y
es la base de las anteriores; el CRM normalmente no la necesita.

El script las concede en lectura a `authenticated`, pero el 2/12/2026 se pidió cerrar ese acceso en producción (ver
"Seguridad", sección 4). Los montos son netos: las devoluciones (`B`) restan.

### 2.1 `pedidos_crm_estado`

| Columna | Significado |
|---|---|
| `borrador_id` | `id` en `liminal.saint_borradores` |
| `origen` | `presupuesto` o `carrito` (el del borrador) |
| `origen_id` | uuid del presupuesto/carrito en el CRM: **la llave para ligar con el CRM** |
| `creado_por` | uuid del asesor que lo envió |
| `creado_en` | cuándo se pidió el envío |
| `estado_borrador` | `pendiente`, `procesando`, `creado` o `error` (el del contrato de borradores) |
| `numero_espera` | número de la espera en SAINT (o `numero_saint` del borrador si aún no se ve la espera) |
| `estado_espera` | ver abajo |
| `factura_numero` | número de la factura A en que terminó; NULL si no está facturada |
| `facturada_en` | fecha de la factura |
| `facturada_por` | código de usuario SAINT que facturó |
| `nombre_facturador` | nombre de ese usuario (NULL si no se conoce) |
| `codesta_factura` | estación (equipo) donde se facturó, p. ej. `CAJA2` o `LUISPC` |
| `tipo_facturacion` | `caja`, `asesor`, `otro` o `sin_clasificar`; NULL mientras no esté facturada |
| `monto_espera` | monto (base) de la espera |
| `factura_monto` | monto (base) de la factura |
| `factura_mtototal` | total de la factura (con IVA) |
| `productos_con_diferencia` | cuántos productos de la factura no coinciden con el pedido (0 si no está facturada) |

Valores de `estado_espera`:

| Valor | Significa |
|---|---|
| `sin_espera` | No hay espera para este borrador: aún no la crea el agente, o falló (`estado_borrador = 'error'`) |
| `en_espera` | La espera existe en SAINT y sigue viva (pendiente de pago/facturación) |
| `borrada_por_confirmar` | SAINT borró la espera hace menos de 10 minutos y aún no se encontró su factura; puede cambiar a `facturada` |
| `facturada` | Se borró la espera y se emparejó con una factura A |
| `descartada` | Se borró la espera, pasaron más de 10 minutos y no apareció factura: el pedido se anuló o se facturó de forma que no se puede emparejar |

### 2.2 `esperas_crm_productos`

Solo para esperas ya facturadas. Compara lo que pidió el CRM con lo que se facturó
(solo líneas principales; los componentes de productos compuestos no cuentan).

| Columna | Significado |
|---|---|
| `codsucu`, `numero_espera`, `factura_numero`, `facturada_por`, `facturada_en` | Identifican la espera y su factura |
| `coditem`, `descripcion` | Producto (código SAINT y descripción de la factura) |
| `cantidad_pedida` | Cantidad del borrador (suma si el producto se repite); NULL si no estaba en el pedido |
| `cantidad_facturada`, `precio_facturado`, `total_facturado` | Lo facturado; NULL si el producto no se facturó |
| `resultado` | ver abajo |

Valores de `resultado`:

| Valor | Significa |
|---|---|
| `igual` | Mismo producto y misma cantidad |
| `cantidad_distinta` | Está en ambos, con cantidad diferente |
| `quitado` | Estaba en el pedido y no se facturó |
| `agregado` | Se facturó y no estaba en el pedido |
| `sin_pedido` | La espera no tiene borrador (se creó a mano con el usuario CRM): no hay con qué comparar |

### 2.3 `venta_diaria_detalle`

Columnas: `dia, origen, tipo_facturacion, codesta, codusua, nombre_usuario, facturas,
devoluciones, venta_base, iva, venta_total, venta_divisa, contado, credito`.

- `origen`: `crm` si la factura salió de una espera del CRM (o la hizo el usuario CRM);
  `directa` si se facturó directamente en SAINT.
- `tipo_facturacion`: tipo de la **estación** donde se facturó: `caja` (caja física),
  `asesor` (equipo de un asesor), `otro`, o `sin_clasificar` si la estación no está
  clasificada.
- `facturas` / `devoluciones`: cantidad de documentos A y B. Los montos ya vienen netos
  (devoluciones restadas): `venta_base` (sin IVA), `iva`, `venta_total`, `venta_divisa`,
  `contado` y `credito`.

`venta_diaria` conserva su forma anterior: `dia, canal` (`online` o `tienda`) y los mismos
agregados.

Se clasifica por **estación y no por usuario** porque los usuarios cambian de equipo
(una misma persona factura en cajas y en equipos de asesor). `codusua` y `nombre_usuario`
dicen quién; `tipo_facturacion` dice desde dónde.

---

## 3. Consultas de ejemplo

Reemplace los `$1` por parámetros de su cliente.

**Estado de un pedido, por el id del presupuesto/carrito del CRM** (puede haber varias
filas si se reenvió; la más reciente primero):

```sql
SELECT estado_espera, numero_espera, factura_numero, facturada_en,
       nombre_facturador, tipo_facturacion, productos_con_diferencia
FROM public.pedidos_crm_estado
WHERE origen_id = $1
ORDER BY creado_en DESC;
```

**Venta de hoy por origen y tipo de facturación:**

```sql
SELECT origen, tipo_facturacion,
       sum(facturas) AS facturas, sum(venta_total) AS venta_total
FROM public.venta_diaria_detalle
WHERE dia = (now() AT TIME ZONE 'America/Caracas')::date
GROUP BY origen, tipo_facturacion
ORDER BY origen, tipo_facturacion;
```

**Venta del mes por asesor o caja** (usuario y tipo de estación):

```sql
SELECT coalesce(nombre_usuario, codusua) AS usuario, tipo_facturacion,
       sum(facturas) AS facturas, sum(venta_base) AS venta_base, sum(venta_total) AS venta_total
FROM public.venta_diaria_detalle
WHERE dia >= date_trunc('month', (now() AT TIME ZONE 'America/Caracas')::date)::date
GROUP BY coalesce(nombre_usuario, codusua), tipo_facturacion
ORDER BY venta_total DESC;
```

**Pedidos facturados con diferencias de productos** (y cuáles productos):

```sql
SELECT p.origen_id, p.numero_espera, p.factura_numero, p.nombre_facturador,
       d.coditem, d.descripcion, d.resultado, d.cantidad_pedida, d.cantidad_facturada
FROM public.pedidos_crm_estado p
JOIN public.esperas_crm_productos d ON d.numero_espera = p.numero_espera
WHERE p.estado_espera = 'facturada'
  AND p.productos_con_diferencia > 0
  AND d.resultado <> 'igual'
ORDER BY p.facturada_en DESC, p.numero_espera, d.coditem;
```

**Pedidos descartados de la semana:**

```sql
SELECT origen_id, numero_espera, creado_en, creado_por
FROM public.pedidos_crm_estado
WHERE estado_espera = 'descartada'
  AND creado_en >= now() - interval '7 days'
ORDER BY creado_en DESC;
```

---

## 4. Notas importantes

- **Retraso.** Los datos llegan con el retraso del agente (segundos) desde que SAINT
  guarda el cambio. Un pedido recién enviado muestra `sin_espera` hasta que la espera
  llega; no es un error.
- **`borrada_por_confirmar` dura hasta 10 minutos.** Es la ventana en que se busca la
  factura. Después pasa a `facturada` o a `descartada`. No mostrar `descartada` como
  definitivo antes de ese tiempo.
- **Productos `quitado` transitorios.** Las líneas de la factura llegan unos instantes
  después de la cabecera; si se consulta `esperas_crm_productos` en ese lapso, productos
  facturados pueden verse como `quitado`. Se corrige solo al llegar las líneas.
- **No hay eventos Realtime.** Son vistas: Supabase Realtime no emite eventos sobre ellas.
  Consulte bajo demanda (al abrir la pantalla) o con un refresco cada X tiempo (p. ej. cada
  30-60 s). Si se necesita reaccionar a `liminal.saint_borradores`, eso sigue como antes.
- **Hora.** `dia`, `fechae` y `facturada_en` están en hora de Venezuela. No usar `current_date`: si el
  servidor está en UTC, cambia de día a las 8 p. m.
- **Seguridad.** `anon` no tiene acceso, y las tablas `safact`, `saitemfac` y `ssusrs` no se leen
  directamente. Las vistas no aplican los permisos del CRM: quien pueda leerlas ve **todas** las
  ventas y los costos. Por eso se pidió quitar `SELECT` a `authenticated` en producción; el CRM
  debe leerlas mediante funciones RPC (`SECURITY DEFINER`) que validen el rol y filtren, por
  ejemplo, por `creado_por`. Volver a ejecutar `vps_2` o el script 08 devuelve ese permiso: si se
  hace, hay que quitarlo otra vez.
- **Clasificación de estaciones.** La tabla `liminal.estaciones_saint` dice qué estación es
  `caja`, `asesor` u `otro`. Una estación que no esté ahí aparece como `sin_clasificar`.
  Se cambia con `UPDATE liminal.estaciones_saint SET tipo = '...' WHERE codesta = '...'`
  (o un `INSERT` para una estación nueva); lo hace el operador del VPS, no el CRM. Volver
  a ejecutar el script 08 **no** pisa esos cambios. El CRM no escribe en esa tabla.
- **`nombre_usuario` / `nombre_facturador`** vienen de la tabla de usuarios de SAINT
  (solo código, nombre, perfil y vendedor; no hay contraseñas ni datos de contacto). Si un
  usuario no existe allí, el nombre es NULL.
- **Alcance.** Estas vistas reflejan facturas A y devoluciones B. Las anuladas todavía no
  se excluyen (pendiente de verificación con el operador).
</pasted_content id="cdc9">