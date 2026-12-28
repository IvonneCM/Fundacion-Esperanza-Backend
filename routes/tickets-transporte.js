import { Router } from 'express';
import { body, param } from 'express-validator';
import {
  getFilas,
  crearFila,
  actualizarFila,
  eliminarFila,
  cambiarEstadoFila
} from '../controllers/tickets-transporte.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { validarPaginacion } from '../middlewares/validar-paginacion.js';
import { ESTADOS_VALIDACION } from '../models/Documento.js';
import { validarRolEscritura } from '../middlewares/validar-rol.js';

const router = Router({ mergeParams: true });

router.use(validarRolEscritura('admin', 'archivista'));

const validarDocumento = param('id').isUUID().withMessage('El id del documento debe ser un UUID valido');
const validarFila = param('filaId').isUUID().withMessage('El id de la fila debe ser un UUID valido');

/**
 * @openapi
 * /api/documentos/{id}/tickets:
 *   get:
 *     tags: [Documentos]
 *     summary: Listar filas de tickets de transporte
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
 *         description: Filas de tickets.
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
 *                 filas:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/TicketTransporteRegistro'
 *       400:
 *         description: El documento no es de tipo TICKETS.
 *       404:
 *         description: Documento no encontrado.
 *   post:
 *     tags: [Documentos]
 *     summary: Agregar una fila de ticket de transporte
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
 *             $ref: '#/components/schemas/TicketTransporteRegistroCrear'
 *     responses:
 *       201:
 *         description: Fila creada.
 *       400:
 *         description: Datos invalidos o tipo de documento incorrecto.
 *       404:
 *         description: Documento no encontrado.
 */
router.get('/', validarDocumento, ...validarPaginacion, validarCampos, getFilas);

router.post(
  '/',
  validarDocumento,
  body('nombre_solicitante').notEmpty().withMessage('El nombre del solicitante es obligatorio'),
  body('fecha_ticket').optional().isISO8601().withMessage('La fecha del ticket no es valida'),
  body('tipo_viaje').optional().isIn(['ida', 'vuelta', 'ida_vuelta']).withMessage('El tipo de viaje no es valido'),
  body('fila_numero').optional().isInt({ min: 1 }).withMessage('El numero de fila debe ser un entero positivo'),
  body('grupo_familiar_id').optional({ values: 'null' }).isUUID().withMessage('La persona del grupo familiar debe ser un UUID valido'),
  validarCampos,
  crearFila
);

/**
 * @openapi
 * /api/documentos/{id}/tickets/{filaId}:
 *   patch:
 *     tags: [Documentos]
 *     summary: Editar una fila de ticket de transporte
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: filaId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/TicketTransporteRegistroCrear'
 *     responses:
 *       200:
 *         description: Fila actualizada.
 *       400:
 *         description: Datos invalidos o tipo de documento incorrecto.
 *       404:
 *         description: Documento o fila no encontrados.
 *   delete:
 *     tags: [Documentos]
 *     summary: Eliminar una fila de ticket de transporte
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: filaId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Fila eliminada.
 *       400:
 *         description: El documento no es de tipo TICKETS.
 *       404:
 *         description: Documento o fila no encontrados.
 */
router.patch(
  '/:filaId',
  validarDocumento,
  validarFila,
  body('nombre_solicitante').optional().notEmpty().withMessage('El nombre del solicitante no puede quedar vacio'),
  body('grupo_familiar_id').optional({ values: 'null' }).isUUID().withMessage('La persona del grupo familiar debe ser un UUID valido'),
  body('fecha_ticket').optional().isISO8601().withMessage('La fecha del ticket no es valida'),
  body('tipo_viaje').optional().isIn(['ida', 'vuelta', 'ida_vuelta']).withMessage('El tipo de viaje no es valido'),
  validarCampos,
  actualizarFila
);

router.delete(
  '/:filaId',
  validarDocumento,
  validarFila,
  validarCampos,
  eliminarFila
);

/**
 * @openapi
 * /api/documentos/{id}/tickets/{filaId}/validacion:
 *   patch:
 *     tags: [Documentos]
 *     summary: Cambiar el estado de validacion de una fila
 *     description: >
 *       RF-08. Aprueba, rechaza o devuelve a pendiente una fila y recalcula el estado del
 *       documento: con al menos una fila validada queda validado; si todas estan rechazadas,
 *       rechazado; en cualquier otro caso, pendiente. Solo admin y archivista.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: filaId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [estado]
 *             properties:
 *               estado:
 *                 type: string
 *                 enum: [pendiente, validado, rechazado]
 *     responses:
 *       200:
 *         description: Fila y estado actualizado del documento.
 *       400:
 *         description: Estado invalido o el documento no es de tipo TICKETS.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: Documento o fila no encontrados.
 */
router.patch(
  '/:filaId/validacion',
  validarDocumento,
  validarFila,
  body('estado').isIn(ESTADOS_VALIDACION).withMessage(`El estado debe ser uno de: ${ESTADOS_VALIDACION.join(', ')}`),
  validarCampos,
  cambiarEstadoFila
);

export default router;
