import { Router } from 'express';
import { param, query } from 'express-validator';
import { exportarConsolidado, exportarDocumento } from '../controllers/exportar-documentos.js';
import { validarCampos } from '../middlewares/validar-campos.js';

// Se monta en /api/documentos, antes de las rutas /:id (solo lectura, todos los roles).
const router = Router();

const TIPOS_EXPORTABLES = ['TICKETS', 'ALMUERZOS', 'SALIDAS', 'REFERENCIA', 'FICHA'];

/**
 * @openapi
 * /api/documentos/exportar:
 *   get:
 *     tags: [Documentos]
 *     summary: Exportar a Excel el consolidado de un tipo de documento
 *     description: >
 *       Disponible para todos los roles (el visitante exporta lo que ya puede ver). Devuelve un
 *       archivo `.xlsx` sin guardarlo en el servidor. Cada fila trae el codigo del documento, el texto
 *       leido, la ficha y la persona vinculadas ("Sin vincular" cuando no hay vinculo) y si la ficha
 *       es reconstruida. Las fichas llevan una hoja aparte con su grupo familiar. Tope de 20000
 *       filas: si se supera, 400 pidiendo acotar la consulta.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: tipo
 *         required: true
 *         schema:
 *           type: string
 *           enum: [TICKETS, ALMUERZOS, SALIDAS, REFERENCIA, FICHA]
 *       - in: query
 *         name: estado_validacion
 *         schema:
 *           type: string
 *           enum: [pendiente, validado]
 *       - in: query
 *         name: estado_ocr
 *         schema:
 *           type: string
 *           enum: [pendiente, procesado, error]
 *       - in: query
 *         name: fecha_desde
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: fecha_hasta
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Archivo .xlsx.
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema:
 *               type: string
 *               format: binary
 *       400:
 *         description: Tipo faltante o no exportable, filtros invalidos o demasiadas filas.
 */
router.get(
  '/exportar',
  query('tipo')
    .notEmpty()
    .withMessage('El tipo es obligatorio')
    .bail()
    .customSanitizer((valor) => String(valor).toUpperCase())
    .isIn(TIPOS_EXPORTABLES)
    .withMessage(`El tipo debe ser uno de: ${TIPOS_EXPORTABLES.join(', ')}`),
  query('estado_validacion')
    .optional()
    .isIn(['pendiente', 'validado'])
    .withMessage('El estado de validacion debe ser pendiente o validado'),
  query('estado_ocr')
    .optional()
    .isIn(['pendiente', 'procesado', 'error'])
    .withMessage('El estado OCR debe ser pendiente, procesado o error'),
  query('fecha_desde')
    .optional()
    .isISO8601()
    .withMessage('fecha_desde no es una fecha valida'),
  query('fecha_hasta')
    .optional()
    .isISO8601()
    .withMessage('fecha_hasta no es una fecha valida'),
  validarCampos,
  exportarConsolidado
);

/**
 * @openapi
 * /api/documentos/{id}/exportar:
 *   get:
 *     tags: [Documentos]
 *     summary: Exportar a Excel un documento
 *     description: >
 *       Disponible para todos los roles. Las hojas tabulares (tickets, almuerzos, salidas) exportan
 *       sus filas; la ficha social exporta sus datos y su grupo familiar en dos hojas; la referencia
 *       social, su registro. 400 si el tipo no tiene datos para exportar (por ejemplo cartas o actas).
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
 *         description: Archivo .xlsx.
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema:
 *               type: string
 *               format: binary
 *       400:
 *         description: Id invalido o tipo no exportable.
 *       404:
 *         description: Documento no encontrado.
 */
router.get(
  '/:id/exportar',
  param('id').isUUID().withMessage('El id del documento debe ser un UUID valido'),
  validarCampos,
  exportarDocumento
);

export default router;
