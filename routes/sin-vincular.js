import { Router } from 'express';
import { query } from 'express-validator';
import { getSinVincular } from '../controllers/sin-vincular.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { validarPaginacion } from '../middlewares/validar-paginacion.js';

// Se monta en /api/documentos/sin-vincular (solo lectura, todos los roles).
const router = Router();

/**
 * @openapi
 * /api/documentos/sin-vincular:
 *   get:
 *     tags: [Documentos]
 *     summary: Nombres escritos que todavia no estan vinculados a una ficha o persona
 *     description: >
 *       Disponible para todos los roles. Agrupa las filas sin vincular por nombre normalizado
 *       (sin acentos ni mayusculas). Los grupos `paciente` se vinculan a una ficha; los grupos
 *       `persona`, a un integrante del grupo familiar. Cada grupo trae `variantes`, `total_filas`,
 *       `por_recurso`, `filas` (`recurso` y `fila_id`, listas para `POST /fichas/{fichaId}/vincular`)
 *       y `sugerencias`. Orden: mas filas primero. No une variantes de orden ni errores de
 *       ortografia: esas quedan como grupos separados.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: tipo
 *         schema:
 *           type: string
 *           enum: [paciente, persona]
 *       - in: query
 *         name: recurso
 *         schema:
 *           type: string
 *           enum: [almuerzos, salidas-entradas, tickets, referencia-social]
 *       - in: query
 *         name: buscar
 *         schema:
 *           type: string
 *       - in: query
 *         name: pagina
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *       - in: query
 *         name: limite
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *     responses:
 *       200:
 *         description: "`{ ok, msg, total, pagina, limite, grupos }`."
 *       400:
 *         description: Query invalida.
 */
router.get(
  '/',
  query('tipo')
    .optional()
    .isIn(['paciente', 'persona'])
    .withMessage('El tipo debe ser paciente o persona'),
  query('recurso')
    .optional()
    .isIn(['almuerzos', 'salidas-entradas', 'tickets', 'referencia-social'])
    .withMessage('El recurso debe ser almuerzos, salidas-entradas, tickets o referencia-social'),
  query('buscar')
    .optional()
    .isString()
    .withMessage('La busqueda debe ser texto')
    .isLength({ max: 150 })
    .withMessage('La busqueda no puede superar 150 caracteres'),
  ...validarPaginacion,
  validarCampos,
  getSinVincular
);

export default router;
