import { Router } from 'express';
import { body, param, query } from 'express-validator';
import {
  getProductos,
  getProducto,
  crearProducto,
  actualizarProducto
} from '../controllers/productos.js';
import { getKardexProducto } from '../controllers/kardex.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { validarJWT } from '../middlewares/validar-jwt.js';
import { validarPaginacion } from '../middlewares/validar-paginacion.js';
import { validarRol } from '../middlewares/validar-rol.js';

const router = Router();

router.use(validarJWT, validarRol('admin'));

const validarId = param('id')
  .isUUID()
  .withMessage('El id del producto debe ser un UUID valido');

// Campos que se envian al crear y al editar. El codigo y el insumo se validan aparte
// porque en el alta son opcional y obligatorio, y en la edicion al reves.
const validarDatosProducto = [
  body('nombre')
    .trim()
    .notEmpty()
    .withMessage('El nombre es obligatorio')
    .isLength({ max: 150 })
    .withMessage('El nombre no puede superar 150 caracteres'),
  body('tipo_envase')
    .trim()
    .notEmpty()
    .withMessage('El tipo de envase es obligatorio')
    .isLength({ max: 30 })
    .withMessage('El tipo de envase no puede superar 30 caracteres'),
  body('unidad_medida')
    .trim()
    .notEmpty()
    .withMessage('La unidad de medida es obligatoria')
    .isLength({ max: 20 })
    .withMessage('La unidad de medida no puede superar 20 caracteres'),
  body('contenido_neto_referencia')
    .isFloat({ gt: 0, max: 99999999.99 })
    .withMessage('El contenido neto debe ser un numero mayor a 0')
    .toFloat(),
  body('precio_referencia_usd')
    .optional({ nullable: true })
    .isFloat({ gt: 0, max: 99999999 })
    .withMessage('El precio de referencia (USD) debe ser un numero mayor a 0')
    .toFloat(),
  body('precio_referencia_bs')
    .optional({ nullable: true })
    .isFloat({ gt: 0, max: 99999999 })
    .withMessage('El precio de referencia (Bs) debe ser un numero mayor a 0')
    .toFloat(),
  body()
    .custom((cuerpo) => {
      const tieneUsd = cuerpo.precio_referencia_usd !== undefined && cuerpo.precio_referencia_usd !== null;
      const tieneBs = cuerpo.precio_referencia_bs !== undefined && cuerpo.precio_referencia_bs !== null;

      if (!tieneUsd && !tieneBs) {
        throw new Error('Indica el precio de referencia en Bs (precio_referencia_bs) o en USD (precio_referencia_usd)');
      }

      return true;
    }),
  body('marca')
    .optional({ nullable: true })
    .isString()
    .withMessage('La marca debe ser texto')
    .trim()
    .isLength({ max: 100 })
    .withMessage('La marca no puede superar 100 caracteres')
];

// Alta: el insumo es obligatorio y el codigo opcional (si falta, se arma solo).
const validarAltaProducto = [
  body('insumo_id')
    .isUUID()
    .withMessage('El insumo es obligatorio y debe ser un UUID valido'),
  body('codigo')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 10 })
    .withMessage('El codigo no puede superar 10 caracteres'),
  ...validarDatosProducto
];

// Edicion: el codigo es obligatorio; el insumo no cambia (si llega, debe ser el mismo).
const validarEdicionProducto = [
  body('insumo_id')
    .optional({ nullable: true })
    .isUUID()
    .withMessage('El insumo debe ser un UUID valido'),
  body('codigo')
    .trim()
    .notEmpty()
    .withMessage('El codigo es obligatorio')
    .isLength({ max: 10 })
    .withMessage('El codigo no puede superar 10 caracteres'),
  ...validarDatosProducto
];

/**
 * @openapi
 * /api/productos:
 *   get:
 *     tags: [Inventario]
 *     summary: Listar productos del almacen
 *     description: >
 *       Solo administradores. Cada producto es una presentacion de un insumo (arroz a granel,
 *       arroz por quintal y arroz en caja son tres productos del insumo Arroz; la respuesta
 *       trae `insumo`). Para la lista agrupada por insumo usa `GET /api/insumos`. Incluye el
 *       stock, calculado como la suma
 *       de `cantidad_actual` de sus lotes: `stock_base` en la unidad base del producto y
 *       `stock_presentaciones` dividido por el contenido neto. Orden por nombre.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: buscar
 *         schema:
 *           type: string
 *         description: Coincidencia parcial en nombre, codigo o marca.
 *       - in: query
 *         name: tipo_envase
 *         schema:
 *           type: string
 *         description: Tipo de envase exacto (sin distinguir mayusculas).
 *       - in: query
 *         name: insumo_id
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Solo las presentaciones de ese insumo.
 *       - in: query
 *         name: pagina
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limite
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 100
 *     responses:
 *       200:
 *         description: Lista de productos con su stock.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 msg:
 *                   type: string
 *                 total:
 *                   type: integer
 *                 pagina:
 *                   type: integer
 *                 limite:
 *                   type: integer
 *                 productos:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/ProductoInventario'
 *       400:
 *         description: Filtros o paginacion invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorValidacion'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El rol del usuario no es admin.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *   post:
 *     tags: [Inventario]
 *     summary: Registrar un producto del almacen
 *     description: >
 *       Solo administradores. Crea una presentacion de un insumo (`insumo_id`, obligatorio;
 *       primero se crea el insumo con `POST /api/insumos`). La `unidad_medida` debe ser la de su
 *       insumo (409). El `codigo` es opcional: si no se envia, se arma solo (codigo del insumo
 *       de 4 digitos + siguiente numero libre de 3, por ejemplo `0102003`). Si se envia, debe
 *       tener 7 digitos y empezar con el codigo del insumo (400); es unico (409). Las cantidades
 *       del inventario se guardan en `unidad_medida` (unidad base); `contenido_neto_referencia`
 *       es cuantas unidades base trae una presentacion; el precio es por presentacion.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductoInventarioCrear'
 *     responses:
 *       201:
 *         description: Producto creado, con stock en 0.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 msg:
 *                   type: string
 *                 producto:
 *                   $ref: '#/components/schemas/ProductoInventario'
 *       400:
 *         description: Datos invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorValidacion'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El rol del usuario no es admin.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       409:
 *         description: Ya existe un producto con ese codigo.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get(
  '/',
  [
    query('buscar')
      .optional()
      .trim()
      .isLength({ max: 100 })
      .withMessage('El termino de busqueda no puede superar los 100 caracteres'),
    query('tipo_envase')
      .optional()
      .trim()
      .isLength({ max: 30 })
      .withMessage('El tipo de envase no puede superar 30 caracteres'),
    query('insumo_id')
      .optional()
      .isUUID()
      .withMessage('insumo_id debe ser un UUID valido'),
    ...validarPaginacion
  ],
  validarCampos,
  getProductos
);

router.post('/', validarAltaProducto, validarCampos, crearProducto);

/**
 * @openapi
 * /api/productos/{id}:
 *   get:
 *     tags: [Inventario]
 *     summary: Obtener un producto con su stock y sus lotes
 *     description: >
 *       Solo administradores. Trae el producto (con su `insumo`) y los lotes con existencias,
 *       ordenados por fecha de vencimiento (FEFO; los SFV al final). Para ver todas las
 *       presentaciones de un insumo y sus totales usa `GET /api/insumos/{id}`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Producto con stock y lotes con existencias.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 msg:
 *                   type: string
 *                 producto:
 *                   $ref: '#/components/schemas/ProductoInventario'
 *                 lotes:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/LoteInventario'
 *       400:
 *         description: Id invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorValidacion'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El rol del usuario no es admin.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         description: Producto no encontrado.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *   put:
 *     tags: [Inventario]
 *     summary: Editar un producto
 *     description: >
 *       Solo administradores. Reemplaza todos los campos. El insumo no cambia (si se envia,
 *       debe ser el mismo). La `unidad_medida` debe ser la de su insumo. Si el `codigo` cambia,
 *       debe tener 7 digitos y empezar con el codigo del insumo. Si el producto ya tiene lotes, no se
 *       puede cambiar `unidad_medida` ni `contenido_neto_referencia` (responde 409): las
 *       cantidades y los precios ya registrados dependen de ellos.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductoInventarioCrear'
 *     responses:
 *       200:
 *         description: Producto actualizado.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 msg:
 *                   type: string
 *                 producto:
 *                   $ref: '#/components/schemas/ProductoInventario'
 *       400:
 *         description: Datos invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorValidacion'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El rol del usuario no es admin.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         description: Producto no encontrado.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       409:
 *         description: Codigo repetido, o cambio de unidad/contenido neto con lotes existentes.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
/**
 * @openapi
 * /api/productos/{id}/kardex:
 *   get:
 *     tags: [Inventario]
 *     summary: Kardex de un producto
 *     description: >
 *       Solo administradores. Reemplaza las hojas de kardex del Excel: todos los movimientos del
 *       producto (ingresos, salidas y ajustes) con el saldo corrido, sin tabla propia (se calcula
 *       juntando los detalles de ingreso y de salida de sus lotes).
 *
 *       Orden por dia (calendario de La Paz) y, dentro del dia, las entradas antes que las salidas.
 *       Cada fila es un detalle, es decir un lote: un documento con varios lotes del producto da
 *       varias filas. Los movimientos `anulado` salen en la lista con su motivo pero no suman ni
 *       restan al saldo. El inventario inicial es un ingreso de tipo `ajuste` y aparece como la
 *       primera fila. `desde` y `hasta` (YYYY-MM-DD, inclusivos) recortan la lista; el saldo
 *       corrido de las filas siempre arrastra los movimientos anteriores, y `saldo_inicial_base`
 *       es el saldo antes de `desde`.
 *
 *       `control` compara el saldo de todos los movimientos activos con las existencias de los
 *       lotes: `descuadre_base` debe ser 0.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: desde
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: hasta
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Kardex del producto.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 producto:
 *                   type: object
 *                   description: La presentacion con su stock, vencimientos y su insumo (las tres tarjetas de la pantalla).
 *                 desde:
 *                   type: string
 *                   format: date
 *                   nullable: true
 *                 hasta:
 *                   type: string
 *                   format: date
 *                   nullable: true
 *                 saldo_inicial_base:
 *                   type: number
 *                 saldo_inicial_presentaciones:
 *                   type: number
 *                   nullable: true
 *                 total:
 *                   type: integer
 *                 movimientos:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/KardexMovimiento'
 *                 control:
 *                   type: object
 *                   properties:
 *                     saldo_final_base:
 *                       type: number
 *                     stock_base:
 *                       type: number
 *                     descuadre_base:
 *                       type: number
 *       400:
 *         description: Id o fechas invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorValidacion'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El rol del usuario no es admin.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         description: Producto no encontrado.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get(
  '/:id/kardex',
  [
    validarId,
    query('desde')
      .optional()
      .isDate({ format: 'YYYY-MM-DD', strictMode: true })
      .withMessage('desde debe ser una fecha YYYY-MM-DD'),
    query('hasta')
      .optional()
      .isDate({ format: 'YYYY-MM-DD', strictMode: true })
      .withMessage('hasta debe ser una fecha YYYY-MM-DD'),
    query()
      .custom((consulta) => {
        if (consulta.desde && consulta.hasta && consulta.desde > consulta.hasta) {
          throw new Error('desde no puede ser posterior a hasta');
        }

        return true;
      })
  ],
  validarCampos,
  getKardexProducto
);

router.get('/:id', validarId, validarCampos, getProducto);

router.put('/:id', validarId, validarEdicionProducto, validarCampos, actualizarProducto);

export default router;
