import { Router } from 'express';
import { body, param, query } from 'express-validator';
import {
  NOMBRES_RECURSOS_VINCULABLES,
  crearFichaReconstruida,
  getFicha,
  getFichas,
  getFichasSimilares,
  reemplazarRespaldo,
  vincularFilas
} from '../controllers/fichas.js';
import { validarCampos } from '../middlewares/validar-campos.js';
import { validarPaginacion } from '../middlewares/validar-paginacion.js';
import { procesarArchivo } from '../middlewares/procesar-archivo.js';
import { validarRol } from '../middlewares/validar-rol.js';

// Se monta en /api/documentos/fichas (lectura para todos los roles, escritura solo admin y archivista).
const router = Router();

// Se monta en /api/documentos/fichas-reconstruidas.
export const fichasReconstruidasRouter = Router();

const validarFicha = param('fichaId').isUUID().withMessage('El id de la ficha debe ser un UUID valido');

/**
 * @openapi
 * /api/documentos/fichas:
 *   get:
 *     tags: [Documentos]
 *     summary: Buscar fichas sociales
 *     description: >
 *       Disponible para todos los roles. Lista las fichas con su grupo familiar resumido para
 *       elegir a que ficha vincular un servicio. `buscar` coincide con el nombre del paciente o con
 *       el codigo de la ficha. Cada ficha trae `ficha_reconstruida`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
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
 *         description: Fichas paginadas.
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
 *                 fichas:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/FichaResumen'
 *       400:
 *         description: Query invalida.
 */
router.get(
  '/',
  query('buscar')
    .optional()
    .isString()
    .withMessage('La busqueda debe ser texto')
    .isLength({ max: 150 })
    .withMessage('La busqueda no puede superar 150 caracteres'),
  ...validarPaginacion,
  validarCampos,
  getFichas
);

/**
 * @openapi
 * /api/documentos/fichas/similares:
 *   get:
 *     tags: [Documentos]
 *     summary: Fichas con un nombre de paciente parecido
 *     description: >
 *       Disponible para todos los roles. Compara sin acentos ni mayusculas y sin importar el orden
 *       de las palabras. Sirve para avisar "ya existe una ficha con un nombre parecido" antes de
 *       subir o reconstruir una; la persona decide, nada se bloquea.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: nombre
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: "`{ ok, msg, coincidencias }`, la mas parecida primero (similitud de 0.8 a 1)."
 *       400:
 *         description: Falta el nombre.
 */
router.get(
  '/similares',
  query('nombre')
    .notEmpty()
    .withMessage('El nombre es obligatorio')
    .isLength({ max: 150 })
    .withMessage('El nombre no puede superar 150 caracteres'),
  validarCampos,
  getFichasSimilares
);

/**
 * @openapi
 * /api/documentos/fichas/{fichaId}:
 *   get:
 *     tags: [Documentos]
 *     summary: Detalle de una ficha con lo que tiene vinculado
 *     description: >
 *       Disponible para todos los roles. `vinculos` cuenta las filas vinculadas a la ficha y a su
 *       grupo familiar; sirve para avisar el peso de reemplazar el respaldo de una ficha
 *       reconstruida.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: fichaId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: "`{ ok, msg, ficha, documento, grupo_familiar, vinculos }`."
 *       400:
 *         description: Id invalido.
 *       404:
 *         description: Ficha no encontrada.
 */
router.get('/:fichaId', validarFicha, validarCampos, getFicha);

/**
 * @openapi
 * /api/documentos/fichas/{fichaId}/vincular:
 *   post:
 *     tags: [Documentos]
 *     summary: Vincular varias filas a una ficha
 *     description: >
 *       Solo admin y archivista. Una sola transaccion: si una fila falla, no se vincula ninguna
 *       (el mensaje indica el numero de fila). Almuerzos y salidas-entradas se vinculan a la ficha
 *       y, si se envia `grupo_familiar_id`, a esa persona. Los tickets se vinculan solo a una persona
 *       (`grupo_familiar_id` obligatorio, de esta ficha). La referencia social se vincula a la ficha.
 *       Vincular cuenta como edicion manual: la fila queda validada y el documento se recalcula.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: fichaId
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
 *             required: [filas]
 *             properties:
 *               filas:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 500
 *                 items:
 *                   type: object
 *                   required: [recurso, fila_id]
 *                   properties:
 *                     recurso:
 *                       type: string
 *                       enum: [almuerzos, salidas-entradas, tickets, referencia-social]
 *                     fila_id:
 *                       type: string
 *                       format: uuid
 *                       description: Id de la fila (o de la referencia social).
 *                     grupo_familiar_id:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *     responses:
 *       200:
 *         description: "`{ ok, msg, vinculadas, documentos }` con el estado actualizado de cada documento."
 *       400:
 *         description: Datos invalidos o la persona no pertenece a la ficha.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: Ficha o fila inexistente.
 */
router.post(
  '/:fichaId/vincular',
  validarRol('admin', 'archivista'),
  validarFicha,
  body('filas').isArray({ min: 1, max: 500 }).withMessage('filas debe ser un arreglo de 1 a 500 elementos'),
  body('filas.*.recurso')
    .isIn(NOMBRES_RECURSOS_VINCULABLES)
    .withMessage(`El recurso debe ser uno de: ${NOMBRES_RECURSOS_VINCULABLES.join(', ')}`),
  body('filas.*.fila_id').isUUID().withMessage('fila_id debe ser un UUID valido'),
  body('filas.*.grupo_familiar_id')
    .optional({ values: 'null' })
    .isUUID()
    .withMessage('grupo_familiar_id debe ser un UUID valido'),
  validarCampos,
  vincularFilas
);

/**
 * @openapi
 * /api/documentos/fichas/{fichaId}/reemplazar-respaldo:
 *   post:
 *     tags: [Documentos]
 *     summary: Reemplazar el respaldo de una ficha reconstruida por la ficha oficial
 *     description: >
 *       Solo admin y archivista. Conserva el mismo registro, el mismo codigo y todos los vinculos.
 *       La ficha deja de ser reconstruida y el documento vuelve a `pendiente` hasta que se guarden
 *       sus datos de nuevo. El archivo de respaldo anterior no se borra del bucket, pero deja de verse
 *       en el sistema. Antes de llamar, el frontend debe mostrar el aviso con `vinculos` de
 *       `GET /fichas/{fichaId}`. Requiere `confirmar=true`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: fichaId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [archivo, confirmar]
 *             properties:
 *               archivo:
 *                 type: string
 *                 format: binary
 *                 description: Ficha oficial. jpg, jpeg, png o pdf, maximo 25 MB.
 *               confirmar:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Respaldo reemplazado.
 *       400:
 *         description: Falta el archivo o la confirmacion.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: Ficha no encontrada.
 *       409:
 *         description: La ficha no es reconstruida, o ya existe un archivo oficial con ese codigo.
 */
router.post(
  '/:fichaId/reemplazar-respaldo',
  validarRol('admin', 'archivista'),
  procesarArchivo,
  validarFicha,
  validarCampos,
  reemplazarRespaldo
);

/**
 * @openapi
 * /api/documentos/fichas-reconstruidas:
 *   post:
 *     tags: [Documentos]
 *     summary: Crear una ficha reconstruida a partir de un respaldo
 *     description: >
 *       Solo admin y archivista. Para fichas perdidas o que nunca existieron: se sube un respaldo
 *       real (por ejemplo, la hoja donde el paciente aparecio por primera vez) y se crea el documento
 *       de tipo `FICHA` con codigo correlativo (`FICHA-0001`) y su ficha marcada
 *       `ficha_reconstruida=true`. Queda validada porque la escribe una persona. Solo
 *       `nombre_paciente` es obligatorio; el resto de la ficha y el grupo familiar son opcionales.
 *       Si ya hay una ficha con un nombre parecido responde 409 con `coincidencias` y no crea nada,
 *       salvo que se envie `confirmar_duplicado=true`.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [archivo, nombre_paciente]
 *             properties:
 *               archivo:
 *                 type: string
 *                 format: binary
 *                 description: Respaldo. jpg, jpeg, png o pdf, maximo 25 MB.
 *               nombre_paciente:
 *                 type: string
 *               codigo:
 *                 type: string
 *                 maxLength: 30
 *                 description: Opcional. Si no se envia, se asigna el siguiente correlativo.
 *               grupo_familiar:
 *                 type: string
 *                 description: >
 *                   Opcional. Texto JSON con un arreglo de integrantes
 *                   (`nombre_apellido`, `parentesco`, `edad`, `estado_civil`,
 *                   `grado_instruccion`, `ocupacion`).
 *               confirmar_duplicado:
 *                 type: boolean
 *             additionalProperties:
 *               type: string
 *               description: Demas campos de la ficha (fecha_nacimiento, diagnostico, hospital, etc.).
 *     responses:
 *       201:
 *         description: "`{ ok, msg, ficha, documento, grupo_familiar }`."
 *       400:
 *         description: Datos invalidos o falta el archivo.
 *       403:
 *         description: Rol sin permiso de escritura.
 *       404:
 *         description: El tipo FICHA no existe.
 *       409:
 *         description: Nombre parecido a una ficha existente, o ya existe un archivo con ese codigo.
 */
fichasReconstruidasRouter.post(
  '/',
  validarRol('admin', 'archivista'),
  procesarArchivo,
  body('nombre_paciente')
    .trim()
    .notEmpty()
    .withMessage('El nombre del paciente es obligatorio')
    .isLength({ max: 150 })
    .withMessage('El nombre del paciente no puede superar 150 caracteres'),
  body('codigo')
    .optional({ values: 'falsy' })
    .isLength({ max: 30 })
    .withMessage('El codigo no puede superar 30 caracteres'),
  body('fecha_nacimiento')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de nacimiento no es valida'),
  body('fecha_diagnostico')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de diagnostico no es valida'),
  body('edad_entrada')
    .optional({ values: 'falsy' })
    .isInt({ min: 0, max: 120 })
    .withMessage('La edad de entrada debe ser un entero entre 0 y 120'),
  validarCampos,
  crearFichaReconstruida
);

export default router;
