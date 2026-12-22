# Plan de pantallas, CRUD y modales: inventario (2026-12-21)

Complementa `design.md` §13. Objetivo: que cada pantalla se parezca a lo que ya conocen las encargadas (hojas por insumo, formularios CIA y CSA, kardex) y que además les ahorre pasos. Lo que ya existe en el backend va marcado **existe**; lo que falta, **falta** (con su sección de `design.md`).

## Reglas para todas las pantallas

1. **La cantidad se escribe y se muestra en el envase**: "6 quintales", "4 bolsas". El equivalente en kg o g va en letra pequeña y nunca se pide. El gramo solo existe dentro del sistema.
2. **Una unidad por línea.** Nunca "quintal" y "unidad de medida" en la misma fila como si fueran datos distintos: el envase es el dato, el contenido neto es la referencia.
3. **Sin fecha de vencimiento** es una casilla visible ("SFV"), no un campo vacío. Es el caso más común.
4. **Un formulario largo (ingreso, salida) es una página**, no un modal. Los modales son para acciones cortas (3 a 6 campos).
5. **Nada se borra.** Un error se corrige con "Anular" (pide motivo) o con "Ajuste por conteo". El texto del botón dice lo que pasa: "Anular ingreso", no "Eliminar".
6. **Los números de formulario (CIA, CSA) son opcionales** y se llenan solo si existe el papel. El sistema ya guarda fecha, usuario y detalle.
7. **Lo escrito antes se sugiere**: proveedores, receptores y códigos salen de lo ya registrado.
8. **Los botones peligrosos (anular, salida de vencido) piden confirmación con el efecto en el stock**: "Esto devuelve 2 quintales al lote del 15/10".

## 1. Productos (lista agrupada por insumo, B19)

Pantalla: tabla con dos niveles de encabezado, igual que el Excel. Primero la **categoría** (gris), luego el **insumo** (código, nombre, total en almacén, mínimo) y debajo una fila por **presentación** (envase, contenido neto, cantidad, vencimiento, precio). Buscador y filtros: categoría, "solo bajo mínimo", "con stock".

Los tres niveles son: categoría (lista fija de 4), insumo (tabla `insumo`) y presentación (producto). Ver `design.md` §13.2.

| Acción | Tipo | Campos | Endpoint |
|---|---|---|---|
| Lista agrupada | pantalla | `buscar`, `categoria`, `con_stock`, `solo_bajo_minimo` | **falta** `GET /api/insumos` (§13.4) |
| Categorías para filtros y para crear | lista | | **falta** `GET /api/categorias` (§13.2) |
| Nuevo insumo | modal | categoría, nombre, unidad base (kg, l, unidad, presa), medida casera (nombre y cantidad, opcional), stock mínimo (opcional). El código se arma solo | **falta** `POST /api/insumos` (§13.4) |
| Editar insumo | modal | nombre, mínimo, medida casera; la unidad base solo si no tiene presentaciones | **falta** `PUT /api/insumos/:id` (§13.4) |
| Fijar mínimo | edición en el encabezado del insumo | cantidad mínima en la unidad base, con el equivalente en envases | **falta** (`PUT /api/insumos/:id`) |
| Nueva presentación (botón dentro del insumo) | modal | envase, contenido neto, marca (opcional), precio en Bs. El código se arma solo | existe `POST /api/productos`; **cambia**: ahora lleva `insumo_id` (§13.6) |
| Editar presentación | modal | los mismos; envase y contenido neto se bloquean si ya tiene lotes | existe `PUT /api/productos/:id` |
| Ver kardex | enlace en cada fila de presentación | | ver 2 |

Notas:
- El código de la presentación se propone solo: código del insumo (4 dígitos) + el siguiente C3 libre (formato `0102005`). Se puede editar, siempre que empiece con el código del insumo.
- La presentación hereda la unidad base del insumo; no se vuelve a elegir.
- Un insumo se crea sin presentaciones. Si todavía no tiene ninguna, la lista lo muestra con el botón "Agregar presentación".
- La medida casera (jarra) y el mínimo son del insumo, no de la presentación.

## 2. Kardex por producto (B20)

Pantalla de detalle, como la hoja del Excel: tres tarjetas arriba (stock actual, utilizable, próximo vencimiento) y la tabla de movimientos con columnas Fecha, Movimiento, Entradas, Salidas y Saldo.

| Acción | Tipo | Endpoint |
|---|---|---|
| Ver movimientos | pantalla | **falta** `GET /api/productos/:id/kardex?desde=&hasta=` (§13.6) |
| Abrir el documento de una fila | enlace al detalle de ingreso o salida | existe `GET /api/ingresos/:id`, `GET /api/salidas/:id` |
| Registrar ingreso de este producto | botón, abre el formulario de ingreso con el producto ya elegido | existe |
| Ajuste por conteo | modal (ver 6) | existe |

Un movimiento anulado se ve tachado con su motivo y no cambia el saldo.

## 3. Ingreso a almacén (equivale al CIA)

Pantalla de formulario, en este orden, igual que el papel:

1. **Tipo de ingreso**: donación, compra, traspaso. (El conteo inicial tiene su propia pantalla, ver 5.)
2. **Fecha** (hoy por defecto, se puede poner una pasada).
3. **Proveedor o donante**: buscador con sugerencias; "Nuevo proveedor" abre el modal de proveedores. Obligatorio solo en compra.
4. **Factura o acta**, **N.º CIA** y **observaciones**, todos opcionales.
5. **Ítems**: producto (buscador por nombre o código), cantidad en envases, precio en Bs por envase, vencimiento o casilla SFV. Fila nueva con Enter. Total en Bs al pie.

Endpoint: existe `POST /api/ingresos` (§9.7, Bs según §12.3).

| Acción | Tipo | Endpoint |
|---|---|---|
| Lista de ingresos | pantalla, filtros por tipo, proveedor, fechas y estado | existe `GET /api/ingresos` |
| Detalle | pantalla o panel lateral | existe `GET /api/ingresos/:id` |
| Corregir proveedor, factura, CIA u observaciones | modal | existe `PATCH /api/ingresos/:id` |
| Anular ingreso | modal con motivo; si ya se consumió, muestra qué salidas hay que anular antes | existe `POST /api/ingresos/:id/anular` |

## 4. Salida de almacén (equivale al CSA)

Pantalla de formulario:

1. **Fecha**, **área o solicitante** (por defecto "Cocina") y **N.º CSA** opcional.
2. **Quién recibe** (nombre y CI): sugerencias de las últimas salidas. Es la encargada rotativa de la cocina.
3. **Ítems**: producto, cantidad en envases (o en kg si es a granel). Debajo de cada ítem el sistema muestra de qué lotes saldría (FEFO) y el origen, donación o compra. Si no alcanza, lo avisa antes de guardar.
4. **Observaciones**.

Endpoint: existe `POST /api/salidas`.

| Acción | Tipo | Endpoint |
|---|---|---|
| Lista de salidas | pantalla, filtros por fechas, estado y "pendientes de recepción" | existe `GET /api/salidas` |
| Confirmar recepción | modal: conforme, fecha, foto del comprobante opcional | existe `PATCH /api/salidas/:id/recepcion` |
| Corregir datos que no mueven stock | modal | existe `PATCH /api/salidas/:id` |
| Anular salida | modal con motivo; avisa que devuelve las cantidades a sus lotes | existe `POST /api/salidas/:id/anular` |
| Salida de producto vencido | confirmación extra, solo `admin`, con motivo | existe (`confirmar_vencido`, `motivo_vencido`) |

## 5. Conteo inicial

Pantalla de uso único, como la hoja "Inventario al 11.9.2026": una fila por presentación, con cantidad en envases y vencimiento o SFV. Se guarda como un ingreso de tipo `ajuste` con la fecha del conteo y sin proveedor.

- Endpoint: existe `POST /api/ingresos` con `tipo_ingreso = ajuste`.
- Pregunta de uso: el mismo formulario de ingreso con el tipo "Conteo inicial" sirve; no hace falta una pantalla aparte si se oculta proveedor y precio opcional.

## 6. Lotes y ajustes

- **Lista de lotes** por producto, con vencimiento, cantidad y estado (existe `GET /api/lotes`).
- **Editar vencimiento o notas del lote**: modal (existe `PATCH /api/lotes/:id`).
- **Ajuste por conteo**: modal con "cantidad contada" en envases, motivo obligatorio. Muestra la diferencia antes de guardar: "Sistema 6, contado 5: salida de 1 quintal" (existe `POST /api/lotes/:id/ajuste`).
- **Dar de baja un vencido**: es un ajuste con el motivo "vencido" (§9.8).

## 7. Alertas

Una sola pantalla con tres pestañas, para no tener alertas repartidas:

| Pestaña | Contenido | Endpoint |
|---|---|---|
| Por vencer | lotes que vencen en N días (30 por defecto), con los vencidos al principio | existe `GET /api/lotes/por-vencer` |
| Vencidos | lotes vencidos que aún tienen existencias, con acción "Dar de baja" | existe (misma consulta, filtrando `vencido`) |
| Bajo mínimo | insumos con stock disponible menor o igual a su mínimo | **falta** `GET /api/insumos/por-agotarse` (§13.5) |

Los productos sin mínimo definido no aparecen. Cada alerta enlaza al kardex del producto.

## 8. Proveedores

Tabla simple con buscador y filtro activo o inactivo.

| Acción | Tipo | Endpoint |
|---|---|---|
| Nuevo proveedor | modal: razón social, CI o NIT, teléfono | existe `POST /api/proveedores` |
| Editar | modal | existe `PUT /api/proveedores/:id` |
| Desactivar o activar | confirmación | existe `PATCH /api/proveedores/:id/estado` |

También se puede crear desde el formulario de ingreso sin salir de él.

## Lo que se elimina respecto al Excel

- Actualizar totales a mano una vez al mes: el saldo se calcula en cada movimiento.
- Escribir el código de cada producto: se propone solo.
- Convertir a gramos o repetir la unidad de medida en cada fila.
- Una hoja por insumo: es una sola lista agrupada con búsqueda.
- Anotar los vencimientos en texto libre ("5 - SFV, 1 - 7/2029"): cada lote tiene su fecha o SFV.

## Lo que falta en el backend para esto

Orden en `design.md` §13.10.

1. Aplicar `migracion_insumo_2026-12-21.sql` (tabla `insumo`; lo hace la persona a cargo).
2. `GET /api/categorias`, `GET/POST/PUT /api/insumos` y `GET /api/insumos/:id` (B19).
3. `GET /api/insumos/por-agotarse` con el mínimo por insumo.
4. `GET /api/productos/:id/kardex` (B20).
5. Productos con `insumo_id` y código automático; recetas apuntando a `insumo`.

Todo lo demás de este plan ya existe.
