import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import {
  AlmuerzoRegistro,
  Documento,
  FichaSocialDatos,
  FichaSocialGrupoFamiliar,
  ReferenciaSocialDatos,
  SalidaEntradaRegistro,
  TicketTransporteRegistro,
  TipoDocumento
} from '../models/index.js';
import { eliminarArchivo, existeArchivo, subirArchivo } from '../services/s3.js';
import { MAXIMO_CODIGO, obtenerExtension, sanearCodigo } from '../utils/archivos-documentos.js';
import { siguienteCodigoCorrelativo } from '../utils/codigos-documentos.js';
import { ErrorNegocio } from '../utils/error-negocio.js';
import { buscarFichasSimilares } from '../utils/fichas-similares.js';
import { responderError } from '../utils/responder-error.js';
import {
  aplicarEstadoDocumento,
  documentoConEstado,
  recalcularDocumento
} from '../utils/validacion-documentos.js';
import { filtroDocumentosVisibles, puedeVerDocumento } from '../utils/visibilidad-documentos.js';
import { MODOS_VINCULO, resolverVinculos } from '../utils/vinculos-fichas.js';
import { CAMPOS_FICHA, CAMPOS_GRUPO } from './fichas-sociales.js';

const CODIGO_TIPO_FICHA = 'FICHA';

const RECURSOS_VINCULABLES = {
  almuerzos: {
    modelo: AlmuerzoRegistro,
    modo: MODOS_VINCULO.FICHA_Y_PERSONA,
    tabular: true
  },
  'salidas-entradas': {
    modelo: SalidaEntradaRegistro,
    modo: MODOS_VINCULO.FICHA_Y_PERSONA,
    tabular: true
  },
  tickets: {
    modelo: TicketTransporteRegistro,
    modo: MODOS_VINCULO.PERSONA,
    tabular: true
  },
  'referencia-social': {
    modelo: ReferenciaSocialDatos,
    modo: MODOS_VINCULO.FICHA,
    tabular: false
  }
};

export const NOMBRES_RECURSOS_VINCULABLES = Object.keys(RECURSOS_VINCULABLES);

const fichaResumen = (ficha) => ({
  id: ficha.id,
  documento_id: ficha.documento_id,
  codigo: ficha.documento?.codigo ?? null,
  nombre_paciente: ficha.nombre_paciente,
  ficha_reconstruida: ficha.ficha_reconstruida,
  estado_validacion: ficha.documento?.estado_validacion ?? null
});

const integrantePublico = (integrante) => ({
  id: integrante.id,
  nombre_apellido: integrante.nombre_apellido,
  parentesco: integrante.parentesco
});

const documentoPublico = (documento) => ({
  id: documento.id,
  codigo: documento.codigo,
  tipos_documentos_id: documento.tipos_documentos_id,
  ruta_archivo: documento.ruta_archivo,
  estado_ocr: documento.estado_ocr,
  estado_validacion: documento.estado_validacion,
  fecha_registro: documento.fecha_registro,
  fecha_validacion: documento.fecha_validacion
});

// Un formulario multipart manda texto: "" equivale a "sin dato".
const limpiarTexto = (valor) => {
  if (valor === undefined || valor === null) {
    return undefined;
  }

  const texto = String(valor).trim();

  return texto === '' ? undefined : texto;
};

const tomarCampos = (origen, campos) => {
  const datos = {};

  for (const campo of campos) {
    const valor = limpiarTexto(origen[campo]);

    if (valor !== undefined) {
      datos[campo] = valor;
    }
  }

  return datos;
};

const esVerdadero = (valor) => valor === true || valor === 'true';

// `grupo_familiar` llega como texto JSON en multipart (o ya como arreglo si el cliente lo manda asi).
const leerGrupoFamiliar = (valor) => {
  if (valor === undefined || valor === null || valor === '') {
    return [];
  }

  let arreglo = valor;

  if (typeof valor === 'string') {
    try {
      arreglo = JSON.parse(valor);
    } catch {
      throw new ErrorNegocio(400, 'grupo_familiar debe ser un arreglo JSON valido');
    }
  }

  if (!Array.isArray(arreglo)) {
    throw new ErrorNegocio(400, 'grupo_familiar debe ser un arreglo');
  }

  return arreglo.map((integrante, indice) => {
    const datos = tomarCampos(integrante ?? {}, CAMPOS_GRUPO);

    if (!datos.nombre_apellido) {
      throw new ErrorNegocio(400, `Integrante ${indice + 1} del grupo familiar: el nombre es obligatorio`);
    }

    return datos;
  });
};

// GET /api/documentos/fichas: busca fichas para elegirlas o vincularlas (design.md §14.4).
export const getFichas = async (req, res) => {
  try {
    const pagina = Number(req.query.pagina) || 1;
    const limite = Number(req.query.limite) || 20;
    const where = {};

    if (req.query.buscar) {
      const patron = `%${req.query.buscar}%`;

      where[Op.or] = [
        { nombre_paciente: { [Op.iLike]: patron } },
        { '$documento.codigo$': { [Op.iLike]: patron } }
      ];
    }

    const { count, rows } = await FichaSocialDatos.findAndCountAll({
      where,
      include: [
        {
          model: Documento,
          as: 'documento',
          attributes: ['id', 'codigo', 'estado_validacion'],
          where: filtroDocumentosVisibles(req.usuario),
          required: true
        }
      ],
      order: [['nombre_paciente', 'ASC']],
      limit: limite,
      offset: (pagina - 1) * limite
    });

    const grupos = rows.length
      ? await FichaSocialGrupoFamiliar.findAll({
          where: { ficha_social_id: rows.map((ficha) => ficha.id) },
          order: [['nombre_apellido', 'ASC']]
        })
      : [];

    const fichas = rows.map((ficha) => ({
      ...fichaResumen(ficha),
      grupo_familiar: grupos
        .filter((integrante) => integrante.ficha_social_id === ficha.id)
        .map(integrantePublico)
    }));

    return res.json({
      ok: true,
      msg: 'Fichas obtenidas',
      total: count,
      pagina,
      limite,
      fichas
    });
  } catch (error) {
    responderError(res, error);
  }
};

// GET /api/documentos/fichas/similares?nombre=: aviso de nombres parecidos antes de crear una ficha.
export const getFichasSimilares = async (req, res) => {
  try {
    const coincidencias = await buscarFichasSimilares(req.query.nombre);

    return res.json({
      ok: true,
      msg: 'Fichas con nombre parecido obtenidas',
      coincidencias
    });
  } catch (error) {
    responderError(res, error);
  }
};

// GET /api/documentos/fichas/:fichaId: la ficha con su grupo familiar y cuanto tiene vinculado.
export const getFicha = async (req, res) => {
  try {
    const ficha = await FichaSocialDatos.findByPk(req.params.fichaId, {
      include: [
        {
          model: Documento,
          as: 'documento',
          attributes: ['id', 'codigo', 'estado_ocr', 'estado_validacion', 'fecha_registro']
        }
      ]
    });

    if (!ficha || !puedeVerDocumento(req.usuario, ficha.documento)) {
      return res.status(404).json({ ok: false, msg: 'Ficha no encontrada' });
    }

    const grupo = await FichaSocialGrupoFamiliar.findAll({
      where: { ficha_social_id: ficha.id },
      order: [['nombre_apellido', 'ASC']]
    });

    const idsPersonas = grupo.map((integrante) => integrante.id);

    const [almuerzos, salidasEntradas, referenciasSociales, tickets] = await Promise.all([
      AlmuerzoRegistro.count({ where: { ficha_social_id: ficha.id } }),
      SalidaEntradaRegistro.count({ where: { ficha_social_id: ficha.id } }),
      ReferenciaSocialDatos.count({ where: { ficha_social_id: ficha.id } }),
      idsPersonas.length
        ? TicketTransporteRegistro.count({ where: { grupo_familiar_id: idsPersonas } })
        : 0
    ]);

    const { documento, ...datosFicha } = ficha.toJSON();

    return res.json({
      ok: true,
      msg: 'Ficha obtenida',
      ficha: {
        ...datosFicha,
        codigo: documento.codigo,
        estado_validacion: documento.estado_validacion
      },
      documento,
      grupo_familiar: grupo,
      vinculos: {
        personas_grupo_familiar: grupo.length,
        almuerzos,
        salidas_entradas: salidasEntradas,
        referencias_sociales: referenciasSociales,
        tickets
      }
    });
  } catch (error) {
    responderError(res, error);
  }
};

// POST /api/documentos/fichas-reconstruidas (design.md §14.5).
export const crearFichaReconstruida = async (req, res) => {
  let claveSubida = null;

  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, msg: 'Falta el archivo de respaldo' });
    }

    const datos = tomarCampos(req.body, CAMPOS_FICHA);
    const grupoFamiliar = leerGrupoFamiliar(req.body.grupo_familiar);

    const tipo = await TipoDocumento.findOne({ where: { codigo: CODIGO_TIPO_FICHA } });

    if (!tipo) {
      return res.status(404).json({ ok: false, msg: 'El tipo de documento FICHA no existe' });
    }

    if (!esVerdadero(req.body.confirmar_duplicado)) {
      const coincidencias = await buscarFichasSimilares(datos.nombre_paciente);

      if (coincidencias.length > 0) {
        return res.status(409).json({
          ok: false,
          msg: 'Ya existe una ficha con un nombre parecido. Envie confirmar_duplicado=true para crearla igual',
          coincidencias
        });
      }
    }

    const extension = obtenerExtension(req.file);

    const resultado = await sequelize.transaction(async (transaccion) => {
      let codigo;
      const codigoIndicado = limpiarTexto(req.body.codigo);

      if (codigoIndicado) {
        codigo = sanearCodigo(codigoIndicado);

        if (codigo.length > MAXIMO_CODIGO) {
          throw new ErrorNegocio(400, `El codigo no puede superar ${MAXIMO_CODIGO} caracteres`);
        }
      } else {
        codigo = await siguienteCodigoCorrelativo(tipo.codigo, transaccion);
      }

      const clave = `documentos/${tipo.codigo}/${codigo}.${extension}`;

      if (await existeArchivo(clave)) {
        throw new ErrorNegocio(409, 'Ya existe un archivo con ese codigo');
      }

      await subirArchivo({
        clave,
        contenido: req.file.buffer,
        tipoContenido: req.file.mimetype
      });

      claveSubida = clave;

      // Lo escribe una persona: queda validado (design.md §10.1).
      const documento = await Documento.create(
        {
          codigo,
          tipos_documentos_id: tipo.id,
          ruta_archivo: clave,
          estado_validacion: 'validado',
          usuario_registro_id: req.usuario.id,
          usuario_validacion_id: req.usuario.id,
          fecha_validacion: new Date()
        },
        { transaction: transaccion }
      );

      const ficha = await FichaSocialDatos.create(
        {
          ...datos,
          documento_id: documento.id,
          ficha_reconstruida: true
        },
        { transaction: transaccion }
      );

      const integrantes = await FichaSocialGrupoFamiliar.bulkCreate(
        grupoFamiliar.map((integrante) => ({
          ...integrante,
          ficha_social_id: ficha.id
        })),
        { transaction: transaccion }
      );

      return { documento, ficha, integrantes };
    });

    claveSubida = null;

    return res.status(201).json({
      ok: true,
      msg: 'Ficha reconstruida creada',
      ficha: resultado.ficha,
      documento: documentoPublico(resultado.documento),
      grupo_familiar: resultado.integrantes
    });
  } catch (error) {
    if (claveSubida) {
      await eliminarArchivo(claveSubida).catch((errorBorrado) => console.log(errorBorrado));
    }

    responderError(res, error);
  }
};

// POST /api/documentos/fichas/:fichaId/vincular: vincula varias filas a la ficha en una transaccion.
export const vincularFilas = async (req, res) => {
  try {
    const { filas } = req.body;

    const resultado = await sequelize.transaction(async (transaccion) => {
      const ficha = await FichaSocialDatos.findByPk(req.params.fichaId, { transaction: transaccion });

      if (!ficha) {
        throw new ErrorNegocio(404, 'Ficha no encontrada');
      }

      // Documento de cada fila tocada, para recalcular su estado una sola vez al final.
      const documentosTocados = new Map();

      for (const [indice, item] of filas.entries()) {
        const recurso = RECURSOS_VINCULABLES[item.recurso];

        try {
          const fila = await recurso.modelo.findByPk(item.fila_id, {
            transaction: transaccion,
            lock: transaccion.LOCK.UPDATE
          });

          if (!fila) {
            throw new ErrorNegocio(404, 'la fila no existe');
          }

          const body = {};

          if (recurso.modo === MODOS_VINCULO.PERSONA) {
            if (!item.grupo_familiar_id) {
              throw new ErrorNegocio(400, 'los tickets se vinculan a una persona: falta grupo_familiar_id');
            }

            const perteneceAFicha = await FichaSocialGrupoFamiliar.findOne({
              where: {
                id: item.grupo_familiar_id,
                ficha_social_id: ficha.id
              },
              transaction: transaccion
            });

            if (!perteneceAFicha) {
              throw new ErrorNegocio(400, 'la persona no existe o no pertenece a esta ficha');
            }

            body.grupo_familiar_id = item.grupo_familiar_id;
          } else {
            body.ficha_social_id = ficha.id;

            if (recurso.modo === MODOS_VINCULO.FICHA_Y_PERSONA && item.grupo_familiar_id !== undefined) {
              body.grupo_familiar_id = item.grupo_familiar_id;
            }
          }

          const datosVinculos = await resolverVinculos({
            body,
            modo: recurso.modo,
            existente: fila,
            transaccion
          });

          // Vincular es una edicion hecha por una persona: la fila queda validada (design.md §14.4).
          await fila.update(
            {
              ...datosVinculos,
              ...(recurso.tabular ? { estado_fila_validacion: 'validado' } : {})
            },
            { transaction: transaccion }
          );

          if (!documentosTocados.has(fila.documento_id)) {
            const documento = await Documento.findByPk(fila.documento_id, { transaction: transaccion });

            documentosTocados.set(fila.documento_id, { documento, recurso });
          }
        } catch (error) {
          if (error.name === 'ErrorNegocio') {
            throw new ErrorNegocio(error.estado, `Fila ${indice + 1}: ${error.message}`);
          }

          throw error;
        }
      }

      const documentos = [];

      for (const { documento, recurso } of documentosTocados.values()) {
        if (recurso.tabular) {
          await recalcularDocumento(documento, recurso.modelo, req.usuario, transaccion);
        } else {
          await aplicarEstadoDocumento(documento, 'validado', req.usuario, transaccion);
        }

        documentos.push(documentoConEstado(documento));
      }

      return documentos;
    });

    return res.json({
      ok: true,
      msg: `${filas.length} fila(s) vinculada(s)`,
      vinculadas: filas.length,
      documentos: resultado
    });
  } catch (error) {
    responderError(res, error);
  }
};

// POST /api/documentos/fichas/:fichaId/reemplazar-respaldo (design.md §14.5): llega la ficha oficial
// de una ficha reconstruida. Se conserva el registro, el codigo y todos los vinculos.
export const reemplazarRespaldo = async (req, res) => {
  let claveSubida = null;

  try {
    if (!esVerdadero(req.body.confirmar)) {
      return res.status(400).json({
        ok: false,
        msg: 'Hay que confirmar el reemplazo con confirmar=true'
      });
    }

    if (!req.file) {
      return res.status(400).json({ ok: false, msg: 'Falta el archivo de la ficha oficial' });
    }

    const extension = obtenerExtension(req.file);

    const resultado = await sequelize.transaction(async (transaccion) => {
      const ficha = await FichaSocialDatos.findByPk(req.params.fichaId, {
        transaction: transaccion,
        lock: transaccion.LOCK.UPDATE
      });

      if (!ficha) {
        throw new ErrorNegocio(404, 'Ficha no encontrada');
      }

      if (!ficha.ficha_reconstruida) {
        throw new ErrorNegocio(409, 'La ficha no es reconstruida: no hay respaldo que reemplazar');
      }

      const documento = await Documento.findByPk(ficha.documento_id, { transaction: transaccion });
      const clave = `documentos/${CODIGO_TIPO_FICHA}/${documento.codigo}-oficial.${extension}`;

      if (await existeArchivo(clave)) {
        throw new ErrorNegocio(409, 'Ya existe un archivo oficial con ese codigo');
      }

      await subirArchivo({
        clave,
        contenido: req.file.buffer,
        tipoContenido: req.file.mimetype
      });

      claveSubida = clave;

      await documento.update({ ruta_archivo: clave }, { transaction: transaccion });
      await ficha.update({ ficha_reconstruida: false }, { transaction: transaccion });

      // Sus datos no se revisaron contra el original: vuelve a pendiente hasta que se guarde de nuevo.
      await aplicarEstadoDocumento(documento, 'pendiente', req.usuario, transaccion);

      return { ficha, documento };
    });

    claveSubida = null;

    return res.json({
      ok: true,
      msg: 'Respaldo reemplazado por la ficha oficial. Revise los datos de la ficha',
      ficha: resultado.ficha,
      documento: documentoPublico(resultado.documento)
    });
  } catch (error) {
    if (claveSubida) {
      await eliminarArchivo(claveSubida).catch((errorBorrado) => console.log(errorBorrado));
    }

    responderError(res, error);
  }
};

export default {
  getFichas,
  getFichasSimilares,
  getFicha,
  crearFichaReconstruida,
  vincularFilas,
  reemplazarRespaldo
};
