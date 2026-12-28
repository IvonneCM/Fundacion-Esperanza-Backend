import {
  Documento,
  FichaSocialDatos,
  FichaSocialGrupoFamiliar
} from '../models/index.js';
import { ErrorNegocio } from './error-negocio.js';

// Vinculos de un servicio con la ficha social y su grupo familiar (design.md §14.3 y §14.4).
// - FICHA_Y_PERSONA: almuerzos y salidas/entradas (paciente + persona del grupo familiar).
// - PERSONA: tickets (la ficha se deduce de la persona).
// - FICHA: referencia social (solo el paciente).
export const MODOS_VINCULO = {
  FICHA_Y_PERSONA: 'ficha_y_persona',
  PERSONA: 'persona',
  FICHA: 'ficha'
};

const usaFicha = (modo) => {
  return modo === MODOS_VINCULO.FICHA_Y_PERSONA || modo === MODOS_VINCULO.FICHA;
};

const usaPersona = (modo) => {
  return modo === MODOS_VINCULO.FICHA_Y_PERSONA || modo === MODOS_VINCULO.PERSONA;
};

// Devuelve los campos de vinculo que hay que escribir en la fila.
// `undefined` en el body no cambia nada y `null` desvincula.
// `existente` es la fila actual (en un PATCH o PUT) para comprobar el par ficha/persona completo.
export const resolverVinculos = async ({ body, modo, existente = null, transaccion }) => {
  const enviaFicha = usaFicha(modo) && body.ficha_social_id !== undefined;
  const enviaPersona = usaPersona(modo) && body.grupo_familiar_id !== undefined;

  if (!enviaFicha && !enviaPersona) {
    return {};
  }

  let fichaId = enviaFicha ? body.ficha_social_id : (existente?.ficha_social_id ?? null);
  const personaId = enviaPersona ? body.grupo_familiar_id : (existente?.grupo_familiar_id ?? null);

  let ficha = null;

  if (fichaId) {
    ficha = await FichaSocialDatos.findByPk(fichaId, { transaction: transaccion });

    if (!ficha) {
      throw new ErrorNegocio(404, 'La ficha social no existe');
    }
  }

  let persona = null;

  if (personaId) {
    persona = await FichaSocialGrupoFamiliar.findByPk(personaId, { transaction: transaccion });

    if (!persona) {
      throw new ErrorNegocio(404, 'La persona del grupo familiar no existe');
    }
  }

  if (persona && usaFicha(modo)) {
    if (enviaFicha && fichaId === null) {
      throw new ErrorNegocio(400, 'Para quitar la ficha tambien hay que quitar a la persona del grupo familiar');
    }

    if (!fichaId) {
      // Solo se indico la persona: la ficha se completa con la suya.
      fichaId = persona.ficha_social_id;
    } else if (persona.ficha_social_id !== fichaId) {
      throw new ErrorNegocio(400, 'La persona del grupo familiar no pertenece a la ficha indicada');
    }
  }

  const datos = {};

  if (usaFicha(modo)) {
    datos.ficha_social_id = fichaId;
  }

  if (enviaPersona) {
    datos.grupo_familiar_id = personaId;
  }

  return datos;
};

const incluirFicha = () => {
  return {
    model: FichaSocialDatos,
    as: 'fichaSocial',
    attributes: ['id', 'documento_id', 'nombre_paciente', 'ficha_reconstruida'],
    include: [
      {
        model: Documento,
        as: 'documento',
        attributes: ['codigo']
      }
    ]
  };
};

const incluirPersona = (conFicha) => {
  const persona = {
    model: FichaSocialGrupoFamiliar,
    as: 'grupoFamiliar',
    attributes: ['id', 'ficha_social_id', 'nombre_apellido', 'parentesco']
  };

  if (conFicha) {
    persona.include = [incluirFicha()];
  }

  return persona;
};

// Relaciones que hay que cargar para presentar los vinculos de una fila.
export const incluirVinculos = (modo) => {
  if (modo === MODOS_VINCULO.FICHA_Y_PERSONA) {
    return [incluirFicha(), incluirPersona(false)];
  }

  if (modo === MODOS_VINCULO.PERSONA) {
    return [incluirPersona(true)];
  }

  if (modo === MODOS_VINCULO.FICHA) {
    return [incluirFicha()];
  }

  return [];
};

const presentarFicha = (ficha) => {
  if (!ficha) {
    return null;
  }

  return {
    id: ficha.id,
    documento_id: ficha.documento_id,
    codigo: ficha.documento?.codigo ?? null,
    nombre_paciente: ficha.nombre_paciente,
    ficha_reconstruida: ficha.ficha_reconstruida
  };
};

const presentarPersona = (persona) => {
  if (!persona) {
    return null;
  }

  return {
    id: persona.id,
    nombre_apellido: persona.nombre_apellido,
    parentesco: persona.parentesco
  };
};

// Convierte una fila cargada con `incluirVinculos` en el objeto de la respuesta:
// sus columnas, el texto original y los objetos `ficha` y `persona` (null si no hay vinculo).
export const filaConVinculos = (fila, modo) => {
  const plano = fila.toJSON();
  const persona = plano.grupoFamiliar ?? null;
  const ficha = modo === MODOS_VINCULO.PERSONA ? (persona?.fichaSocial ?? null) : (plano.fichaSocial ?? null);

  delete plano.fichaSocial;
  delete plano.grupoFamiliar;

  return {
    ...plano,
    ficha: presentarFicha(ficha),
    persona: presentarPersona(persona)
  };
};

export default {
  MODOS_VINCULO,
  resolverVinculos,
  incluirVinculos,
  filaConVinculos
};
