import {
  sequelize,
  Documento,
  TipoDocumento,
  TicketTransporteRegistro
} from '../models/index.js';
import { descargarArchivo } from '../services/s3.js';
import { ErrorNegocio } from '../utils/error-negocio.js';
import { EXTENSIONES_OCR, OCR_POR_TIPO, claveDeFilaTicket } from '../utils/ocr-documentos.js';
import { recalcularDocumento } from '../utils/validacion-documentos.js';
import { responderError } from '../utils/responder-error.js';

const claveDeFila = claveDeFilaTicket;

// POST /api/documentos/:id/ocr (design.md §8.11, Fase 3). Solo TICKETS por ahora.
export const ejecutarOcr = async (req, res) => {
  try {
    const documento = await Documento.findByPk(req.params.id);

    if (!documento) {
      return res.status(404).json({ ok: false, msg: 'Documento no encontrado' });
    }

    const tipo = await TipoDocumento.findByPk(documento.tipos_documentos_id);

    if (!tipo || tipo.codigo !== 'TICKETS') {
      return res.status(400).json({
        ok: false,
        msg: 'El OCR solo esta disponible para documentos de tipo TICKETS'
      });
    }

    const extension = String(documento.ruta_archivo).split('.').pop().toLowerCase();

    if (!EXTENSIONES_OCR.includes(extension)) {
      return res.status(400).json({
        ok: false,
        msg: extension === 'pdf'
          ? 'El OCR solo lee imagenes jpg o png. Este documento es un PDF: sube la pagina como imagen'
          : 'El OCR solo acepta imagenes jpg o png por ahora'
      });
    }

    let analisis;
    let filas;

    try {
      const bytes = await descargarArchivo(documento.ruta_archivo);
      const lectura = await OCR_POR_TIPO.TICKETS.leer(bytes);

      analisis = { texto: lectura.texto };
      filas = lectura.filas;
    } catch (error) {
      await documento.update({ estado_ocr: 'error' });

      if (error.name === 'ErrorNegocio') {
        throw error;
      }

      console.log(error);

      throw new ErrorNegocio(502, 'No se pudo procesar el documento con Textract');
    }

    const resultado = await sequelize.transaction(async (transaccion) => {
      const existentes = await TicketTransporteRegistro.findAll({
        where: { documento_id: documento.id },
        attributes: ['fila_numero', 'nro_ticket', 'nombre_solicitante', 'fecha_ticket'],
        raw: true,
        transaction: transaccion
      });

      const clavesExistentes = new Set(existentes.map(claveDeFila));
      const base = existentes.reduce((maximo, fila) => Math.max(maximo, fila.fila_numero || 0), 0);

      const nuevas = filas.filter((fila) => !clavesExistentes.has(claveDeFila(fila)));

      if (nuevas.length > 0) {
        await TicketTransporteRegistro.bulkCreate(
          nuevas.map((fila) => ({
            documento_id: documento.id,
            fila_numero: base + fila.fila_numero,
            fecha_ticket: fila.fecha_ticket,
            nombre_solicitante: fila.nombre_solicitante,
            nro_ticket: fila.nro_ticket,
            ruta: fila.ruta,
            tipo_viaje: fila.tipo_viaje,
            estado_fila_validacion: 'pendiente'
          })),
          { transaction: transaccion }
        );
      }

      await documento.update(
        {
          texto_ocr: analisis.texto,
          estado_ocr: 'procesado'
        },
        { transaction: transaccion }
      );

      // texto_ocr_tsv no esta en el modelo (§8.9): se llena con SQL crudo.
      await sequelize.query(
        "UPDATE documentos SET texto_ocr_tsv = to_tsvector('spanish', :texto) WHERE id = :id",
        {
          replacements: { texto: analisis.texto, id: documento.id },
          transaction: transaccion
        }
      );

      await recalcularDocumento(documento, TicketTransporteRegistro, req.usuario, transaccion);

      return { nuevas, omitidas: filas.length - nuevas.length };
    });

    res.json({
      ok: true,
      msg: 'OCR procesado. Las filas nuevas quedaron pendientes de validacion',
      documento: {
        id: documento.id,
        estado_ocr: documento.estado_ocr,
        estado_validacion: documento.estado_validacion
      },
      extraidas: filas.length,
      agregadas: resultado.nuevas.length,
      omitidas: resultado.omitidas,
      filas: filas.map((fila) => ({
        fila_numero: fila.fila_numero,
        nro_ticket: fila.nro_ticket,
        advertencias: fila.advertencias,
        agregada: resultado.nuevas.includes(fila)
      }))
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default { ejecutarOcr };
