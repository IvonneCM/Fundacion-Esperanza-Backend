import { Router } from 'express';
import { body } from 'express-validator';
import { analizarArchivo, confirmarDocumento } from '../controllers/analisis-documentos.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { procesarArchivo } from '../middlewares/procesar-archivo.js';
import { validarRol } from '../middlewares/validar-rol.js';

// Se monta en /api/documentos (rutas /analizar y /confirmar), antes de las rutas con :id.
const router = Router();

/**
 * @openapi
 * /api/documentos/analizar:
 *   post:
 *     tags: [Documentos]
 *     summary: Leer un documento con OCR antes de crearlo
 *     description: >
 *       Solo admin y archivista. Primer paso del flujo "leer y luego crear" (hoy solo `TICKETS`,
 *       imagen jpg o png). Sube el archivo a una clave temporal, lo lee con Textract y devuelve una
 *       propuesta; **no escribe nada en la base**. La propuesta trae el codigo sugerido por rango de
 *       fechas (`TICKETS-20261114-20261116`), las filas con sus advertencias, sugerencias de a que
 *       persona del grupo familiar se parecen (no se vincula nada solo) y `coincidencias`: documentos
 *       del mismo tipo con el mismo rango de fechas, para avisar a la persona antes de confirmar.
 *       El archivo se sube una sola vez: `confirmar` lo mueve a su clave final.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [archivo, tipos_documentos_id]
 *             properties:
 *               archivo:
 *                 type: string
 *                 format: binary
 *                 description: Imagen jpg, jpeg o png. Maximo 25 MB.
 *               tipos_documentos_id:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       200:
 *         description: "`{ ok, msg, analisis: { clave_temporal, tipo, codigo_sugerido, coincidencias, advertencias, filas, texto_ocr } }`."
 *       400:
 *         description: Falta el archivo, no es jpg o png, o el tipo todavia no tiene OCR.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: El tipo de documento no existe.
 *       422:
 *         description: No se reconocio la tabla del documento.
 *       502:
 *         description: Textract no respondio.
 */
router.post(
  '/analizar',
  validarRol('admin', 'archivista'),
  procesarArchivo,
  body('tipos_documentos_id').isUUID().withMessage('El tipo de documento debe ser un UUID valido'),
  validarCampos,
  analizarArchivo
);

/**
 * @openapi
 * /api/documentos/confirmar:
 *   post:
 *     tags: [Documentos]
 *     summary: Crear el documento con lo leido y revisado
 *     description: >
 *       Solo admin y archivista. Segundo paso del flujo "leer y luego crear". En una transaccion
 *       crea el documento (`estado_ocr=procesado`) y sus filas, y mueve el archivo de la clave
 *       temporal a `documentos/{codigoTipo}/{codigo}.{ext}`. Las filas quedan `pendiente` hasta que se
 *       validen, aunque se hayan corregido en la vista previa. `codigo` es opcional (por defecto el rango
 *       de fechas de las filas). Si ya hay documentos del mismo tipo con ese codigo o rango, responde
 *       409 con `coincidencias`; con `aceptar_duplicado=true` se crea con sufijo `-2`, `-3`, etc.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [tipos_documentos_id, clave_temporal, filas]
 *             properties:
 *               tipos_documentos_id:
 *                 type: string
 *                 format: uuid
 *               clave_temporal:
 *                 type: string
 *                 description: El `clave_temporal` devuelto por `analizar` (del mismo usuario).
 *               codigo:
 *                 type: string
 *                 maxLength: 30
 *               aceptar_duplicado:
 *                 type: boolean
 *               texto_ocr:
 *                 type: string
 *               filas:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 200
 *                 items:
 *                   $ref: '#/components/schemas/TicketTransporteRegistroCrear'
 *     responses:
 *       201:
 *         description: "`{ ok, msg, documento, filas_creadas }`."
 *       400:
 *         description: Datos invalidos o clave temporal que no es valida.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: Tipo inexistente, o el archivo temporal ya no existe.
 *       409:
 *         description: Ya hay documentos con ese codigo o rango (con `coincidencias`), o ya existe el archivo.
 */
router.post(
  '/confirmar',
  validarRol('admin', 'archivista'),
  body('tipos_documentos_id').isUUID().withMessage('El tipo de documento debe ser un UUID valido'),
  body('clave_temporal')
    .isString()
    .withMessage('La clave temporal es obligatoria')
    .isLength({ min: 1, max: 300 })
    .withMessage('La clave temporal no es valida'),
  body('codigo')
    .optional({ values: 'falsy' })
    .isLength({ max: 30 })
    .withMessage('El codigo no puede superar 30 caracteres'),
  body('aceptar_duplicado')
    .optional()
    .isBoolean()
    .withMessage('aceptar_duplicado debe ser verdadero o falso'),
  body('texto_ocr')
    .optional({ values: 'null' })
    .isString()
    .withMessage('El texto del OCR debe ser texto')
    .isLength({ max: 300000 })
    .withMessage('El texto del OCR es demasiado largo'),
  body('filas').isArray({ min: 1, max: 200 }).withMessage('filas debe ser un arreglo de 1 a 200 elementos'),
  // Campos de las filas de TICKETS, el unico tipo con OCR hoy. Un tipo nuevo agrega aqui los suyos.
  body('filas.*.fila_numero')
    .optional({ values: 'null' })
    .isInt({ min: 1 })
    .withMessage('El numero de fila debe ser un entero positivo'),
  body('filas.*.fecha_ticket')
    .optional({ values: 'null' })
    .isISO8601()
    .withMessage('La fecha del ticket no es valida'),
  body('filas.*.nombre_solicitante')
    .optional({ values: 'null' })
    .isLength({ max: 150 })
    .withMessage('El nombre del solicitante no puede superar 150 caracteres'),
  body('filas.*.nro_ticket')
    .optional({ values: 'null' })
    .isLength({ max: 100 })
    .withMessage('El numero de ticket no puede superar 100 caracteres'),
  body('filas.*.ruta')
    .optional({ values: 'null' })
    .isLength({ max: 150 })
    .withMessage('La ruta no puede superar 150 caracteres'),
  body('filas.*.tipo_viaje')
    .optional()
    .isIn(['ida', 'vuelta', 'ida_vuelta'])
    .withMessage('El tipo de viaje no es valido'),
  body('filas.*.grupo_familiar_id')
    .optional({ values: 'null' })
    .isUUID()
    .withMessage('La persona del grupo familiar debe ser un UUID valido'),
  validarCampos,
  confirmarDocumento
);

export default router;
