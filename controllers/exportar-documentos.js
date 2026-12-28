import { Op } from 'sequelize';
import { Documento, TipoDocumento } from '../models/index.js';
import { armarLibro } from '../services/excel.js';
import { EXPORTACIONES, tipoSeExporta } from '../utils/columnas-exportacion.js';
import { responderError } from '../utils/responder-error.js';
import { filtroDocumentosVisibles, puedeVerDocumento } from '../utils/visibilidad-documentos.js';

const TIPO_CONTENIDO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const esFechaSola = (fecha) => /^\d{4}-\d{2}-\d{2}$/.test(fecha);

const finDelDia = (fecha) => {
  const fin = new Date(`${fecha}T00:00:00.000Z`);
  fin.setUTCDate(fin.getUTCDate() + 1);
  return fin;
};

// Mismos filtros que la lista de documentos (design.md §8.11), sobre la fecha de registro.
const filtroDocumentosDeLaConsulta = (req) => {
  const filtro = { ...filtroDocumentosVisibles(req.usuario) };

  if (!filtro.estado_validacion && req.query.estado_validacion) {
    filtro.estado_validacion = req.query.estado_validacion;
  }

  if (req.query.estado_ocr) {
    filtro.estado_ocr = req.query.estado_ocr;
  }

  if (req.query.fecha_desde) {
    filtro.fecha_registro = {
      ...(filtro.fecha_registro || {}),
      [Op.gte]: new Date(req.query.fecha_desde)
    };
  }

  if (req.query.fecha_hasta) {
    const limite = esFechaSola(req.query.fecha_hasta)
      ? { [Op.lt]: finDelDia(req.query.fecha_hasta) }
      : { [Op.lte]: new Date(req.query.fecha_hasta) };

    filtro.fecha_registro = {
      ...(filtro.fecha_registro || {}),
      ...limite
    };
  }

  return filtro;
};

const nombreArchivo = (base) => {
  const limpio = String(base).replace(/[^A-Za-z0-9._-]/g, '_');

  return `${limpio}.xlsx`;
};

const enviarLibro = async (res, hojas, base) => {
  const contenido = await armarLibro(hojas);

  res.setHeader('Content-Type', TIPO_CONTENIDO_XLSX);
  res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(base)}"`);
  res.setHeader('Cache-Control', 'no-store');

  return res.send(Buffer.from(contenido));
};

// GET /api/documentos/exportar?tipo=: consolidado de un tipo (design.md §14.9).
export const exportarConsolidado = async (req, res) => {
  try {
    const codigoTipo = String(req.query.tipo).toUpperCase();

    if (!tipoSeExporta(codigoTipo)) {
      return res.status(400).json({
        ok: false,
        msg: `Ese tipo todavia no se puede exportar. Tipos disponibles: ${Object.keys(EXPORTACIONES).join(', ')}`
      });
    }

    const hojas = await EXPORTACIONES[codigoTipo].cargar(filtroDocumentosDeLaConsulta(req));
    const hoy = new Date().toISOString().slice(0, 10);

    return await enviarLibro(res, hojas, `${codigoTipo}-${hoy}`);
  } catch (error) {
    responderError(res, error);
  }
};

// GET /api/documentos/:id/exportar: un solo documento.
export const exportarDocumento = async (req, res) => {
  try {
    const documento = await Documento.findByPk(req.params.id, {
      include: [
        {
          model: TipoDocumento,
          as: 'tipoDocumento',
          attributes: ['codigo']
        }
      ]
    });

    if (!documento || !puedeVerDocumento(req.usuario, documento)) {
      return res.status(404).json({ ok: false, msg: 'Documento no encontrado' });
    }

    const codigoTipo = documento.tipoDocumento?.codigo;

    if (!tipoSeExporta(codigoTipo)) {
      return res.status(400).json({
        ok: false,
        msg: 'Este tipo de documento no tiene datos para exportar'
      });
    }

    const hojas = await EXPORTACIONES[codigoTipo].cargar({ id: documento.id });

    return await enviarLibro(res, hojas, documento.codigo);
  } catch (error) {
    responderError(res, error);
  }
};

export default {
  exportarConsolidado,
  exportarDocumento
};
