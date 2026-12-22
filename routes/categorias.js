import { Router } from 'express';
import { getCategorias } from '../controllers/categorias.js';
import { validarJWT } from '../middlewares/validar-jwt.js';
import { validarRol } from '../middlewares/validar-rol.js';

const router = Router();

router.use(validarJWT, validarRol('admin'));

/**
 * @openapi
 * /api/categorias:
 *   get:
 *     tags: [Inventario]
 *     summary: Listar las categorias de insumos
 *     description: >
 *       Solo administradores. Lista fija (no es una tabla): son los 2 primeros digitos del
 *       codigo de un insumo (`0102` = categoria `01`, insumo `02`). Sirve para los filtros y
 *       para elegir la categoria al crear un insumo.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Categorias.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 msg:
 *                   type: string
 *                 categorias:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/CategoriaInsumo'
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
router.get('/', getCategorias);

export default router;
