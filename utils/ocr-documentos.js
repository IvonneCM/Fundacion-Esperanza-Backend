import {
  FichaSocialGrupoFamiliar,
  TicketTransporteRegistro
} from '../models/index.js';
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

// Lectura con OCR de cada tipo de documento (design.md §8.11 Fase 3 y §14.7). Hoy solo TICKETS;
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

export const OCR_POR_TIPO = {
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
