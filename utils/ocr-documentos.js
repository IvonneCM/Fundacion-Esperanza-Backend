import {
  AlmuerzoRegistro,
  Documento,
  FichaSocialDatos,
  FichaSocialGrupoFamiliar,
  ReferenciaSocialDatos,
  SalidaEntradaRegistro,
  TicketTransporteRegistro
} from '../models/index.js';
import { interpretarReferencia, pareceReferenciaSocial } from './ocr-referencias.js';
import {
  construirFilasSalidas,
  encontrarTablaSalidas,
  extraerFilasSalidas
} from './ocr-salidas.js';
import {
  construirFilasAlmuerzos,
  encontrarTablaAlmuerzos,
  extraerFilasAlmuerzos
} from './ocr-almuerzos.js';
import { analizarDocumento } from '../services/textract.js';
import { medirTinta, decidirTipoViaje } from './detectar-marcas.js';
import { ErrorNegocio } from './error-negocio.js';
import { normalizarTexto } from './similitud-texto.js';
import {
  encontrarTablaTickets,
  extraerFilasTickets,
  parsearFecha,
  construirVocabulario,
  corregirNombre,
  corregirRuta,
  indicesFechasFueraDeOrden
} from './ocr-tickets.js';
import { MODOS_VINCULO } from './vinculos-fichas.js';

// Lectura con OCR de cada tipo de documento (design.md §8.11 Fase 3 y §14.7). Hoy TICKETS y ALMUERZOS;
// cada tipo nuevo se agrega aqui con su modelo, sus campos y su funcion `leer`.
export const EXTENSIONES_OCR = ['jpg', 'jpeg', 'png'];

// Dos filas son la misma si comparten nro_ticket; sin nro_ticket, si coinciden nombre y fecha.
export const claveDeFilaTicket = (fila) => {
  if (fila.nro_ticket) {
    return `T:${normalizarTexto(fila.nro_ticket)}`;
  }

  return `N:${normalizarTexto(fila.nombre_solicitante)}|${fila.fecha_ticket ?? ''}`;
};

const construirFilasTickets = async (bytes, tabla, vocabulario) => {
  const crudas = extraerFilasTickets(tabla);

  const cajas = [];

  for (const fila of crudas) {
    cajas.push(fila.caja_ida);
    cajas.push(fila.caja_retorno);
  }

  const tintas = await medirTinta(bytes, cajas);

  const fechas = crudas.map((fila) => parsearFecha(fila.fecha_leida));
  const fueraDeOrden = indicesFechasFueraDeOrden(fechas);

  const conteoTickets = new Map();

  for (const fila of crudas) {
    if (fila.nro_ticket) {
      conteoTickets.set(fila.nro_ticket, (conteoTickets.get(fila.nro_ticket) || 0) + 1);
    }
  }

  return crudas.map((fila, indice) => {
    const nombre = corregirNombre(fila.nombre_leido, vocabulario);
    const ruta = corregirRuta(fila.ruta_leida, vocabulario);
    const viaje = decidirTipoViaje(tintas[indice * 2], tintas[indice * 2 + 1]);
    const advertencias = [];

    if (!nombre.valor) {
      advertencias.push('Nombre no legible');
    }

    if (nombre.corregido) {
      advertencias.push(`Nombre corregido con los ya conocidos (leido: ${fila.nombre_leido})`);
    }

    if (ruta.corregido) {
      advertencias.push(`Ruta corregida con las ya validadas (leida: ${fila.ruta_leida})`);
    }

    if (!fechas[indice]) {
      advertencias.push(`Fecha no legible (leida: ${fila.fecha_leida || 'vacia'})`);
    } else if (fueraDeOrden.has(indice)) {
      advertencias.push(`Fecha fuera de orden (${fechas[indice]})`);
    }

    if (!fila.nro_ticket) {
      advertencias.push('Numero de ticket no legible');
    } else if (conteoTickets.get(fila.nro_ticket) > 1) {
      advertencias.push('Numero de ticket repetido en la hoja');
    }

    if (!viaje.clara) {
      advertencias.push('Sin marca en IDA ni RETORNO; se dejo ida');
    }

    return {
      fila_numero: indice + 1,
      fecha_ticket: fechas[indice],
      nombre_solicitante: nombre.valor,
      nro_ticket: fila.nro_ticket,
      ruta: ruta.valor,
      tipo_viaje: viaje.tipo_viaje,
      advertencias
    };
  });
};

// Lee la hoja de tickets: devuelve el texto completo y las filas con sus advertencias.
// El vocabulario para corregir nombres y rutas sale de las filas ya validadas y de los nombres
// de los grupos familiares de las fichas (design.md §14.4); nunca se sobrescribe el texto guardado.
// Si Textract falla, el error original sube a quien llama; si no hay tabla, ErrorNegocio 422.
const leerTickets = async (bytes) => {
  const analisis = await analizarDocumento(bytes);

  const encontrada = encontrarTablaTickets(analisis.tablas);

  if (!encontrada) {
    throw new ErrorNegocio(422, 'No se reconocio la tabla de tickets en la imagen');
  }

  const validadas = await TicketTransporteRegistro.findAll({
    where: { estado_fila_validacion: 'validado' },
    attributes: ['nombre_solicitante', 'ruta'],
    raw: true
  });

  const familiares = await FichaSocialGrupoFamiliar.findAll({
    attributes: ['nombre_apellido'],
    raw: true
  });

  const vocabulario = construirVocabulario([
    ...validadas,
    ...familiares.map((integrante) => ({
      nombre_solicitante: integrante.nombre_apellido,
      ruta: null
    }))
  ]);

  const filas = await construirFilasTickets(bytes, encontrada, vocabulario);

  return { texto: analisis.texto, filas };
};

// Lee la hoja de almuerzos. El vocabulario sale de las filas ya validadas, de los nombres de los
// grupos familiares y de los pacientes de las fichas; el "hospital" se corrige como una ruta.
const leerAlmuerzos = async (bytes) => {
  const analisis = await analizarDocumento(bytes);

  const encontrada = encontrarTablaAlmuerzos(analisis.tablas);

  if (!encontrada) {
    throw new ErrorNegocio(422, 'No se reconocio la tabla de almuerzos en la imagen');
  }

  const validadas = await AlmuerzoRegistro.findAll({
    where: { estado_fila_validacion: 'validado' },
    attributes: ['apellido_paciente', 'nombres_paciente', 'nombre_cuidador', 'hospital'],
    raw: true
  });

  const familiares = await FichaSocialGrupoFamiliar.findAll({
    attributes: ['nombre_apellido'],
    raw: true
  });

  const pacientes = await FichaSocialDatos.findAll({
    attributes: ['nombre_paciente'],
    raw: true
  });

  const nombres = [
    ...familiares.map((integrante) => integrante.nombre_apellido),
    ...pacientes.map((paciente) => paciente.nombre_paciente)
  ];

  const filasVocabulario = [];

  for (const fila of validadas) {
    filasVocabulario.push({ nombre_solicitante: fila.apellido_paciente, ruta: fila.hospital });
    filasVocabulario.push({ nombre_solicitante: fila.nombres_paciente, ruta: null });
    filasVocabulario.push({ nombre_solicitante: fila.nombre_cuidador, ruta: null });
  }

  for (const nombre of nombres) {
    filasVocabulario.push({ nombre_solicitante: nombre, ruta: null });
  }

  const vocabulario = construirVocabulario(filasVocabulario);
  const filas = construirFilasAlmuerzos(extraerFilasAlmuerzos(encontrada), vocabulario);

  return { texto: analisis.texto, filas };
};

// Lee la hoja de ingresos y salidas. El vocabulario sale de las filas ya validadas, de los grupos
// familiares y de los pacientes de las fichas.
const leerSalidas = async (bytes) => {
  const analisis = await analizarDocumento(bytes);

  const encontrada = encontrarTablaSalidas(analisis.tablas);

  if (!encontrada) {
    throw new ErrorNegocio(422, 'No se reconocio la tabla de ingresos y salidas en la imagen');
  }

  const validadas = await SalidaEntradaRegistro.findAll({
    where: { estado_fila_validacion: 'validado' },
    attributes: ['nombre_nino', 'nombre_acompanante'],
    raw: true
  });

  const familiares = await FichaSocialGrupoFamiliar.findAll({
    attributes: ['nombre_apellido'],
    raw: true
  });

  const pacientes = await FichaSocialDatos.findAll({
    attributes: ['nombre_paciente'],
    raw: true
  });

  const nombres = [
    ...validadas.map((fila) => fila.nombre_nino),
    ...validadas.map((fila) => fila.nombre_acompanante),
    ...familiares.map((integrante) => integrante.nombre_apellido),
    ...pacientes.map((paciente) => paciente.nombre_paciente)
  ];

  const vocabulario = construirVocabulario(
    nombres.map((nombre) => ({ nombre_solicitante: nombre, ruta: null }))
  );

  const filas = construirFilasSalidas(extraerFilasSalidas(encontrada), vocabulario);

  return { texto: analisis.texto, filas };
};

// Lee una referencia social: texto libre, una sola "fila" con todos los campos. Sin vocabulario:
// el texto es impreso. Si Textract no encuentra el encabezado de la carta, 422.
const leerReferencia = async (bytes) => {
  const analisis = await analizarDocumento(bytes);

  if (!pareceReferenciaSocial(analisis.texto)) {
    throw new ErrorNegocio(422, 'No se reconocio una referencia social en la imagen');
  }

  return {
    texto: analisis.texto,
    filas: [interpretarReferencia(analisis.texto)]
  };
};

// Avisa si ya hay una referencia con el mismo cite (design.md §14.12). No bloquea nada.
const avisarReferenciasRepetidas = async (filas) => {
  const cite = normalizarTexto(filas[0]?.cite);

  if (!cite) {
    return [];
  }

  const existentes = await ReferenciaSocialDatos.findAll({
    attributes: ['cite'],
    include: [{ model: Documento, as: 'documento', attributes: ['codigo'] }]
  });

  const repetidas = existentes.filter((referencia) => normalizarTexto(referencia.cite) === cite);

  if (repetidas.length === 0) {
    return [];
  }

  const codigos = repetidas.map((referencia) => referencia.documento?.codigo).filter(Boolean);

  return [`Ya existe una referencia con el mismo cite (${filas[0].cite}): ${codigos.join(', ')}`];
};

export const OCR_POR_TIPO = {
  REFERENCIA: {
    modelo: ReferenciaSocialDatos,
    modoVinculo: MODOS_VINCULO.FICHA,
    tabular: false,
    codigoCorrelativo: true,
    campoFecha: 'fecha',
    nombrePaciente: (fila) => fila.nombre_paciente,
    avisarRepetidos: avisarReferenciasRepetidas,
    camposFila: [
      'cite',
      'fecha',
      'remitente_nombre',
      'remitente_cargo',
      'institucion_remitente',
      'nombre_paciente',
      'edad_paciente',
      'expediente_clinico',
      'diagnostico',
      'procedencia',
      'contenido'
    ],
    leer: leerReferencia
  },
  SALIDAS: {
    modelo: SalidaEntradaRegistro,
    modoVinculo: MODOS_VINCULO.FICHA_Y_PERSONA,
    campoFecha: 'fecha_ingreso',
    campoPersona: 'nombre_acompanante',
    nombrePaciente: (fila) => fila.nombre_nino,
    camposFila: [
      'fila_numero',
      'nombre_nino',
      'nombre_acompanante',
      'ci_acompanante',
      'celular_acompanante',
      'fecha_ingreso',
      'fecha_salida'
    ],
    leer: leerSalidas
  },
  ALMUERZOS: {
    modelo: AlmuerzoRegistro,
    modoVinculo: MODOS_VINCULO.FICHA_Y_PERSONA,
    campoFecha: 'fecha_almuerzo',
    campoPersona: 'nombre_cuidador',
    nombrePaciente: (fila) => [fila.apellido_paciente, fila.nombres_paciente].filter(Boolean).join(' '),
    camposFila: [
      'fila_numero',
      'fecha_almuerzo',
      'apellido_paciente',
      'nombres_paciente',
      'nombre_cuidador',
      'hospital',
      'cantidad_almuerzos'
    ],
    leer: leerAlmuerzos
  },
  TICKETS: {
    modelo: TicketTransporteRegistro,
    modoVinculo: MODOS_VINCULO.PERSONA,
    campoFecha: 'fecha_ticket',
    campoPersona: 'nombre_solicitante',
    camposFila: [
      'fila_numero',
      'fecha_ticket',
      'nombre_solicitante',
      'nro_ticket',
      'ruta',
      'tipo_viaje'
    ],
    leer: leerTickets
  }
};

export const tipoTieneOcr = (codigoTipo) => Object.hasOwn(OCR_POR_TIPO, codigoTipo);

export default {
  EXTENSIONES_OCR,
  OCR_POR_TIPO,
  claveDeFilaTicket,
  tipoTieneOcr
};
