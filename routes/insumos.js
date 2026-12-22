import { Router } from 'express';
import { body, param, query } from 'express-validator';
import {
  getInsumos,
  getInsumosPorAgotarse,
  getInsumo,
  crearInsumo,
  actualizarInsumo
} from '../controllers/insumos.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { validarJWT } from '../middlewares/validar-jwt.js';
import { validarPaginacion } from '../middlewares/validar-paginacion.js';
import { validarRol } from '../middlewares/validar-rol.js';
import { CODIGOS_CATEGORIA } from '../utils/categorias.js';

const router = Router();

router.use(validarJWT, validarRol('admin'));

const validarId = param('id')
  .isUUID()
  .withMessage('El id del insumo debe ser un UUID valido');

// Campos que se envian al crear y al editar. La categoria solo se elige al crear.
const validarDatosInsumo = [
  body('nombre')
    .trim()
    .notEmpty()
    .withMessage('El nombre es obligatorio')
    .isLength({ max: 150 })
    .withMessage('El nombre no puede superar 150 caracteres'),
  body('unidad_medida')
    .trim()
    .notEmpty()
    .withMessage('La unidad de medida es obligatoria')
    .isLength({ max: 20 })
    .withMessage('La unidad de medida no puede superar 20 caracteres'),
  body('stock_minimo_base')
    .optional({ nullable: true })
    .isFloat({ min: 0, max: 9999999999 })
    .withMessage('El stock minimo debe ser un numero mayor o igual a 0')
    .toFloat(),
  body('medida_casera_nombre')
    .optional({ nullable: true })
    .isString()
    .withMessage('El nombre de la medida casera debe ser texto')
    .trim()
    .isLength({ max: 30 })
    .withMessage('El nombre de la medida casera no puede superar 30 caracteres'),
  body('medida_casera_cantidad')
    .optional({ nullable: true })
    .isFloat({ gt: 0, max: 999999 })
    .withMessage('La cantidad de la medida casera debe ser un numero mayor a 0')
    .toFloat(),
  body()
    .custom((cuerpo) => {
      const tieneNombre = Boolean(String(cuerpo.medida_casera_nombre ?? '').trim());
      const tieneCantidad = cuerpo.medida_casera_cantidad !== undefined && cuerpo.medida_casera_cantidad !== null;

      if (tieneNombre !== tieneCantidad) {
        throw new Error('La medida casera lleva nombre y cantidad juntos, o ninguno');
      }

      return true;
    })
];

const validarCategoria = body('categoria')
  .isIn(CODIGOS_CATEGORIA)
  .withMessage(`La categoria debe ser una de: ${CODIGOS_CATEGORIA.join(', ')}`);

const validarFiltros = [
  query('buscar')
    .optional()
    .isString()
    .withMessage('buscar debe ser texto'),
  query('categoria')
    .optional()
    .isIn(CODIGOS_CATEGORIA)
    .withMessage(`La categoria debe ser una de: ${CODIGOS_CATEGORIA.join(', ')}`),
  query('con_stock')
    .optional()
    .isBoolean()
    .withMessage('con_stock debe ser true o false')
    .toBoolean(),
  query('solo_bajo_minimo')
    .optional()
    .isBoolean()
    .withMessage('solo_bajo_minimo debe ser true o false')
    .toBoolean(),
  ...validarPaginacion
];

/**
 * @openapi
 * /api/insumos:
 *   get:
 *     tags: [Inventario]
 *     summary: Listar insumos con sus presentaciones y totales
 *     description: >
 *       Solo administradores. Un insumo agrupa sus presentaciones (productos): azucar en
 *       quintal, en bolsa y a granel. Cada insumo trae el stock total y el disponible (sin
 *       lotes vencidos; los SFV cuentan) en su unidad base, su minimo, `bajo_minimo` y la lista
 *       de presentaciones con su stock y vencimientos. Es la lista agrupada de la pantalla de
 *       productos. Paginado por insumo, ordenado por codigo.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: buscar
 *         schema:
 *           type: string
 *         description: Coincidencia parcial en nombre o codigo.
 *       - in: query
 *         name: categoria
 *         schema:
 *           type: string
 *           enum: ['01', '02', '03', '04']
 *       - in: query
 *         name: con_stock
 *         schema:
 *           type: boolean
 *         description: Solo insumos con existencias.
 *       - in: query
 *         name: solo_bajo_minimo
 *         schema:
 *           type: boolean
 *         description: Solo insumos con minimo definido cuyo stock disponible llego a ese minimo.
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
 *         description: Insumos.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 total:
 *                   type: integer
 *                 pagina:
 *                   type: integer
 *                 limite:
 *                   type: integer
 *                 insumos:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Insumo'
 *       400:
 *         description: Filtros invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El usuario no es administrador.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get('/', validarFiltros, validarCampos, getInsumos);

/**
 * @openapi
 * /api/insumos/por-agotarse:
 *   get:
 *     tags: [Inventario]
 *     summary: Alerta de insumos por agotarse
 *     description: >
 *       Solo administradores. Insumos con `stock_minimo_base` definido cuyo stock disponible
 *       (suma de todas sus presentaciones, sin lotes vencidos; los SFV cuentan) es menor o
 *       igual a ese minimo. Un insumo sin minimo nunca alerta. Ordenados del que menos tiene
 *       al que mas.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: buscar
 *         schema:
 *           type: string
 *       - in: query
 *         name: categoria
 *         schema:
 *           type: string
 *           enum: ['01', '02', '03', '04']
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
 *         description: Insumos bajo su minimo.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 total:
 *                   type: integer
 *                 pagina:
 *                   type: integer
 *                 limite:
 *                   type: integer
 *                 insumos:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Insumo'
 *       400:
 *         description: Filtros invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Sin token o token invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: El usuario no es administrador.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get('/por-agotarse', validarFiltros, validarCampos, getInsumosPorAgotarse);

/**
 * @openapi
 * /api/insumos/{id}:
 *   get:
 *     tags: [Inventario]
 *     summary: Detalle de un insumo
 *     description: >
 *       Solo administradores. El insumo con sus presentaciones y, en cada una, los lotes con
 *       existencias (los que vencen antes primero; los SFV al final).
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
 *         description: Insumo.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 insumo:
 *                   $ref: '#/components/schemas/Insumo'
 *       400:
 *         description: Id invalido.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         description: No existe el insumo.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *   put:
 *     tags: [Inventario]
 *     summary: Editar un insumo
 *     description: >
 *       Solo administradores. Reemplaza nombre, unidad base, minimo y medida casera: lo que no
 *       se envie queda en null (menos nombre y unidad, que son obligatorios). El codigo y la
 *       categoria no cambian. La unidad base no se puede cambiar si ya tiene presentaciones.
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
 *             $ref: '#/components/schemas/InsumoEditar'
 *     responses:
 *       200:
 *         description: Insumo actualizado.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 insumo:
 *                   $ref: '#/components/schemas/Insumo'
 *       400:
 *         description: Datos invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         description: No existe el insumo.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       409:
 *         description: Nombre repetido en la categoria, o cambio de unidad con presentaciones.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get('/:id', validarId, validarCampos, getInsumo);

router.put('/:id', validarId, validarDatosInsumo, validarCampos, actualizarInsumo);

/**
 * @openapi
 * /api/insumos:
 *   post:
 *     tags: [Inventario]
 *     summary: Crear un insumo
 *     description: >
 *       Solo administradores. Se elige la categoria y el codigo se arma solo: categoria
 *       (2 digitos) mas el siguiente numero libre de esa categoria (2 digitos), por ejemplo
 *       `0102`. Un insumo nace sin presentaciones; despues se le agregan con `POST /api/productos`.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/InsumoCrear'
 *     responses:
 *       201:
 *         description: Insumo creado.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 insumo:
 *                   $ref: '#/components/schemas/Insumo'
 *       400:
 *         description: Datos invalidos.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       409:
 *         description: Ya existe un insumo con ese nombre en la categoria, o la categoria esta llena (99).
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.post('/', validarCategoria, validarDatosInsumo, validarCampos, crearInsumo);

export default router;
