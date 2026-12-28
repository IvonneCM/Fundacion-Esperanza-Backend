import { Documento, FichaSocialDatos, FichaSocialGrupoFamiliar } from '../models/index.js';
import { normalizarTexto, similitud } from './similitud-texto.js';

const MINIMO_SIMILITUD = 0.8;
const LIMITE_COINCIDENCIAS = 10;

// Normaliza y ordena las palabras para que "Perez Juan" y "Juan Perez" se parezcan.
const claveDeNombre = (nombre) => {
  return normalizarTexto(nombre).split(' ').filter(Boolean).sort().join(' ');
};

// Fichas cuyo nombre de paciente se parece al indicado (design.md §14.2: aviso de nombres
// parecidos, sin impedir nada). Hay unas cuantas centenas de fichas, asi que se compara en memoria.
export const buscarFichasSimilares = async (nombre, { minimo = MINIMO_SIMILITUD, transaccion } = {}) => {
  const objetivo = claveDeNombre(nombre);

  if (!objetivo) {
    return [];
  }

  const fichas = await FichaSocialDatos.findAll({
    attributes: ['id', 'documento_id', 'nombre_paciente', 'ficha_reconstruida'],
    include: [
      {
        model: Documento,
        as: 'documento',
        attributes: ['codigo']
      }
    ],
    transaction: transaccion
  });

  return fichas
    .map((ficha) => ({
      ficha,
      parecido: similitud(objetivo, claveDeNombre(ficha.nombre_paciente))
    }))
    .filter((coincidencia) => coincidencia.parecido >= minimo)
    .sort((a, b) => b.parecido - a.parecido)
    .slice(0, LIMITE_COINCIDENCIAS)
    .map(({ ficha, parecido }) => ({
      id: ficha.id,
      documento_id: ficha.documento_id,
      codigo: ficha.documento?.codigo ?? null,
      nombre_paciente: ficha.nombre_paciente,
      ficha_reconstruida: ficha.ficha_reconstruida,
      similitud: Math.round(parecido * 100) / 100
    }));
};

const MAXIMO_SUGERENCIAS = 3;

// Prepara un buscador de personas del grupo familiar parecidas a un nombre (design.md §14.4). Carga el
// grupo familiar una sola vez para comparar muchas filas de una misma hoja. Solo sugiere: nada se vincula.
export const crearBuscadorDePersonas = async ({ minimo = MINIMO_SIMILITUD, transaccion } = {}) => {
  const personas = await FichaSocialGrupoFamiliar.findAll({
    attributes: ['id', 'ficha_social_id', 'nombre_apellido', 'parentesco'],
    include: [
      {
        model: FichaSocialDatos,
        as: 'fichaSocial',
        attributes: ['id', 'nombre_paciente', 'ficha_reconstruida'],
        include: [
          {
            model: Documento,
            as: 'documento',
            attributes: ['codigo']
          }
        ]
      }
    ],
    transaction: transaccion
  });

  const claves = personas.map((persona) => ({
    persona,
    clave: claveDeNombre(persona.nombre_apellido)
  }));

  return (nombre) => {
    const objetivo = claveDeNombre(nombre);

    if (!objetivo) {
      return [];
    }

    return claves
      .map(({ persona, clave }) => ({ persona, parecido: similitud(objetivo, clave) }))
      .filter((coincidencia) => coincidencia.parecido >= minimo)
      .sort((a, b) => b.parecido - a.parecido)
      .slice(0, MAXIMO_SUGERENCIAS)
      .map(({ persona, parecido }) => ({
        grupo_familiar_id: persona.id,
        nombre_apellido: persona.nombre_apellido,
        parentesco: persona.parentesco,
        ficha: {
          id: persona.fichaSocial.id,
          codigo: persona.fichaSocial.documento?.codigo ?? null,
          nombre_paciente: persona.fichaSocial.nombre_paciente,
          ficha_reconstruida: persona.fichaSocial.ficha_reconstruida
        },
        similitud: Math.round(parecido * 100) / 100
      }));
  };
};

export default {
  buscarFichasSimilares,
  crearBuscadorDePersonas
};
