import { randomUUID } from 'node:crypto';
import { sequelize } from '../config/database.js';
import { Documento, TipoDocumento } from '../models/index.js';
import {
  copiarArchivo,
  eliminarArchivo,
  existeArchivo,
  subirArchivo
} from '../services/s3.js';
import { MAXIMO_CODIGO, obtenerExtension, sanearCodigo } from '../utils/archivos-documentos.js';
import {
  buscarDocumentosConCodigoBase,
  codigoLibreConSufijo,
  codigoPorRango,
  generarCodigoPorMarcaDeTiempo,
  siguienteCodigoCorrelativo
} from '../utils/codigos-documentos.js';
import { ErrorNegocio } from '../utils/error-negocio.js';
import { buscarFichasSimilares, crearBuscadorDePersonas } from '../utils/fichas-similares.js';
import { EXTENSIONES_OCR, OCR_POR_TIPO, tipoTieneOcr } from '../utils/ocr-documentos.js';
import { responderError } from '../utils/responder-error.js';
import { recalcularDocumento } from '../utils/validacion-documentos.js';
import { resolverVinculos } from '../utils/vinculos-fichas.js';

// Flujo "leer y luego crear" (design.md §14.7): analizar sube el archivo a una clave temporal y lee
// con OCR sin escribir en la base; confirmar crea el documento y sus filas con lo que la persona revisó.

const MAXIMO_SUGERENCIAS_FICHA = 3;

const esVerdadero = (valor) => valor === true || valor === 'true';

const limpiarTexto = (valor) => {
  if (valor === undefined || valor === null) {
    return undefined;
  }

  const texto = String(valor).trim();

  return texto === '' ? undefined : texto;
};

const prefijoTemporal = (usuario) => `staging/${usuario.id}/`;

const esClaveTemporalValida = (clave, usuario) => {
  const patron = new RegExp(`^${prefijoTemporal(usuario)}[0-9a-f-]{36}\\.(jpg|jpeg|png)$`);

  return patron.test(clave);
};

const documentoPublico = (documento) => ({
  id: documento.id,
  codigo: documento.codigo,
  tipos_documentos_id: documento.tipos_documentos_id,
  ruta_archivo: documento.ruta_archivo,
  estado_ocr: documento.estado_ocr,
  estado_validacion: documento.estado_validacion,
  fecha_registro: documento.fecha_registro
});

const coincidenciaPublica = (documento) => ({
  id: documento.id,
  codigo: documento.codigo,
  estado_validacion: documento.estado_validacion,
  fecha_registro: documento.fecha_registro
});

const obtenerTipoConOcr = async (tipoId) => {
  const tipo = await TipoDocumento.findByPk(tipoId);

  if (!tipo) {
    throw new ErrorNegocio(404, 'Tipo de documento no encontrado');
  }

  if (!tipoTieneOcr(tipo.codigo)) {
    throw new ErrorNegocio(400, `El tipo ${tipo.codigo} todavia no tiene OCR: use POST /api/documentos`);
  }

  return { tipo, ocr: OCR_POR_TIPO[tipo.codigo] };
};

// Codigo base propuesto: por rango de fechas si se leyo alguna, o por fecha y hora actuales.
const proponerCodigoBase = (tipo, ocr, filas) => {
  const porRango = codigoPorRango(
    tipo.codigo,
    filas.map((fila) => fila[ocr.campoFecha])
  );

  return {
    base: porRango ?? generarCodigoPorMarcaDeTiempo(tipo.codigo),
    porRango: porRango !== null
  };
};

// POST /api/documentos/analizar
export const analizarArchivo = async (req, res) => {
  let claveTemporal = null;

  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, msg: 'Falta el archivo' });
    }

    const { tipo, ocr } = await obtenerTipoConOcr(req.body.tipos_documentos_id);
    const extension = obtenerExtension(req.file);

    if (!EXTENSIONES_OCR.includes(extension)) {
      return res.status(400).json({
        ok: false,
        msg: extension === 'pdf'
          ? 'Para leer con OCR sube una imagen (jpg o png). El PDF se convierte a imagen, una pagina por documento, antes de subirlo'
          : 'El OCR solo acepta imagenes jpg o png por ahora'
      });
    }

    let lectura;

    try {
      lectura = await ocr.leer(req.file.buffer);
    } catch (error) {
      if (error.name === 'ErrorNegocio') {
        throw error;
      }

      console.log(error);

      throw new ErrorNegocio(502, 'No se pudo procesar el documento con Textract');
    }

    // El archivo se sube una sola vez: confirmar lo mueve a su clave final sin volver a subirlo.
    claveTemporal = `${prefijoTemporal(req.usuario)}${randomUUID()}.${extension}`;

    await subirArchivo({
      clave: claveTemporal,
      contenido: req.file.buffer,
      tipoContenido: req.file.mimetype
    });

    const advertencias = [];
    let base;
    let coincidencias = [];

    if (ocr.codigoCorrelativo) {
      // Referencias: codigo correlativo (design.md §14.8). El numero definitivo se asigna al confirmar.
      base = await siguienteCodigoCorrelativo(tipo.codigo);
    } else {
      const propuesto = proponerCodigoBase(tipo, ocr, lectura.filas);

      base = propuesto.base;

      if (!propuesto.porRango) {
        advertencias.push('No se pudo leer ninguna fecha: el codigo se armo con la fecha y hora actuales');
      } else {
        coincidencias = await buscarDocumentosConCodigoBase(tipo.id, base);
      }
    }

    if (ocr.avisarRepetidos) {
      advertencias.push(...(await ocr.avisarRepetidos(lectura.filas)));
    }
    const buscarPersonas = await crearBuscadorDePersonas();

    // Los pacientes se repiten mucho en una hoja: cada nombre se busca una sola vez.
    const fichasPorNombre = new Map();

    const sugerirFichas = async (nombre) => {
      if (!fichasPorNombre.has(nombre)) {
        const similares = await buscarFichasSimilares(nombre);

        fichasPorNombre.set(nombre, similares.slice(0, MAXIMO_SUGERENCIAS_FICHA));
      }

      return fichasPorNombre.get(nombre);
    };

    const filas = [];

    for (const fila of lectura.filas) {
      const completa = {
        ...fila,
        sugerencias: ocr.campoPersona ? buscarPersonas(fila[ocr.campoPersona]) : []
      };

      // Tipos con paciente en cada fila (almuerzos): ademas de la persona se sugiere la ficha.
      if (ocr.nombrePaciente) {
        const nombre = ocr.nombrePaciente(fila);

        completa.sugerencias_ficha = nombre ? await sugerirFichas(nombre) : [];
      }

      filas.push(completa);
    }

    return res.json({
      ok: true,
      msg: 'Documento leido. Revise los datos y confirme para crearlo',
      analisis: {
        clave_temporal: claveTemporal,
        tipo: {
          id: tipo.id,
          codigo: tipo.codigo,
          nombre_tipo: tipo.nombre_tipo
        },
        codigo_sugerido: base,
        coincidencias: coincidencias.map(coincidenciaPublica),
        advertencias,
        filas,
        texto_ocr: lectura.texto
      }
    });
  } catch (error) {
    if (claveTemporal) {
      await eliminarArchivo(claveTemporal).catch((errorBorrado) => console.log(errorBorrado));
    }

    responderError(res, error);
  }
};

// POST /api/documentos/confirmar
export const confirmarDocumento = async (req, res) => {
  let claveFinal = null;

  try {
    const { tipo, ocr } = await obtenerTipoConOcr(req.body.tipos_documentos_id);
    const claveTemporal = req.body.clave_temporal;

    if (!esClaveTemporalValida(claveTemporal, req.usuario)) {
      return res.status(400).json({ ok: false, msg: 'La clave temporal no es valida' });
    }

    if (!(await existeArchivo(claveTemporal))) {
      return res.status(404).json({
        ok: false,
        msg: 'El archivo temporal no existe o ya se uso. Vuelva a analizar el documento'
      });
    }

    const extension = claveTemporal.split('.').pop();
    const filas = req.body.filas;

    if (ocr.tabular === false && filas.length !== 1) {
      return res.status(400).json({
        ok: false,
        msg: `Un documento de tipo ${tipo.codigo} lleva una sola fila de datos`
      });
    }

    const codigoIndicado = limpiarTexto(req.body.codigo);

    // Con codigo correlativo, el numero se toma dentro de la transaccion (sin repetirse) salvo que la
    // persona haya escrito un codigo propio, que sigue la regla de los repetidos con sufijo.
    const patronAutomatico = new RegExp(`^${tipo.codigo}-[0-9]{1,12}$`);
    const usaCorrelativo = Boolean(
      ocr.codigoCorrelativo && (!codigoIndicado || patronAutomatico.test(sanearCodigo(codigoIndicado)))
    );

    let base = null;

    if (!usaCorrelativo) {
      base = codigoIndicado
        ? sanearCodigo(codigoIndicado)
        : proponerCodigoBase(tipo, ocr, filas).base;
    }

    if (base && base.length > MAXIMO_CODIGO) {
      return res.status(400).json({ ok: false, msg: `El codigo no puede superar ${MAXIMO_CODIGO} caracteres` });
    }

    if (base && !esVerdadero(req.body.aceptar_duplicado)) {
      const coincidencias = await buscarDocumentosConCodigoBase(tipo.id, base);

      if (coincidencias.length > 0) {
        return res.status(409).json({
          ok: false,
          msg: 'Ya hay un documento con ese codigo o rango de fechas. Envie aceptar_duplicado=true para crearlo igual con un sufijo',
          coincidencias: coincidencias.map(coincidenciaPublica)
        });
      }
    }

    const textoOcr = limpiarTexto(req.body.texto_ocr);

    const documento = await sequelize.transaction(async (transaccion) => {
      const codigo = usaCorrelativo
        ? await siguienteCodigoCorrelativo(tipo.codigo, transaccion)
        : await codigoLibreConSufijo(tipo.id, base, transaccion);

      if (codigo.length > MAXIMO_CODIGO) {
        throw new ErrorNegocio(400, `El codigo con sufijo no puede superar ${MAXIMO_CODIGO} caracteres`);
      }

      const clave = `documentos/${tipo.codigo}/${codigo}.${extension}`;

      if (await existeArchivo(clave)) {
        throw new ErrorNegocio(409, 'Ya existe un archivo con ese codigo');
      }

      await copiarArchivo(claveTemporal, clave);

      claveFinal = clave;

      const creado = await Documento.create(
        {
          codigo,
          tipos_documentos_id: tipo.id,
          ruta_archivo: clave,
          texto_ocr: textoOcr ?? null,
          estado_ocr: 'procesado',
          usuario_registro_id: req.usuario.id
        },
        { transaction: transaccion }
      );

      // texto_ocr_tsv no esta en el modelo (§8.9): se llena con SQL crudo.
      if (textoOcr) {
        await sequelize.query(
          "UPDATE documentos SET texto_ocr_tsv = to_tsvector('spanish', :texto) WHERE id = :id",
          {
            replacements: { texto: textoOcr, id: creado.id },
            transaction: transaccion
          }
        );
      }

      for (const [indice, fila] of filas.entries()) {
        const datos = {};

        for (const campo of ocr.camposFila) {
          if (fila[campo] !== undefined) {
            datos[campo] = fila[campo];
          }
        }

        const vinculos = await resolverVinculos({
          body: fila,
          modo: ocr.modoVinculo,
          transaccion
        });

        if (ocr.tabular === false) {
          // Documento de una sola fila (referencia): no tiene estado por fila; el documento queda
          // `pendiente` (valor por defecto) hasta que alguien lo valide.
          await ocr.modelo.create(
            {
              ...datos,
              ...vinculos,
              documento_id: creado.id
            },
            { transaction: transaccion }
          );

          continue;
        }

        // Lo que viene del OCR queda pendiente hasta que alguien lo valide (design.md §10.1),
        // aunque la persona haya corregido datos en la vista previa.
        await ocr.modelo.create(
          {
            ...datos,
            ...vinculos,
            fila_numero: datos.fila_numero ?? indice + 1,
            documento_id: creado.id,
            estado_fila_validacion: 'pendiente'
          },
          { transaction: transaccion }
        );
      }

      if (ocr.tabular !== false) {
        await recalcularDocumento(creado, ocr.modelo, req.usuario, transaccion);
      }

      return creado;
    });

    claveFinal = null;

    await eliminarArchivo(claveTemporal).catch((errorBorrado) => console.log(errorBorrado));

    return res.status(201).json({
      ok: true,
      msg: 'Documento creado. Las filas quedaron pendientes de validacion',
      documento: documentoPublico(documento),
      filas_creadas: filas.length
    });
  } catch (error) {
    if (claveFinal) {
      await eliminarArchivo(claveFinal).catch((errorBorrado) => console.log(errorBorrado));
    }

    responderError(res, error);
  }
};

export default {
  analizarArchivo,
  confirmarDocumento
};
