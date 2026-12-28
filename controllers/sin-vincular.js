import {
  AlmuerzoRegistro,
  Documento,
  ReferenciaSocialDatos,
  SalidaEntradaRegistro,
  TicketTransporteRegistro
} from '../models/index.js';
import { buscarFichasSimilares, crearBuscadorDePersonas } from '../utils/fichas-similares.js';
import { responderError } from '../utils/responder-error.js';
import { normalizarTexto } from '../utils/similitud-texto.js';
import { filtroDocumentosVisibles } from '../utils/visibilidad-documentos.js';

const PAGINA_POR_DEFECTO = 1;
const LIMITE_POR_DEFECTO = 20;

// Que columnas de cada recurso guardan un nombre y a que se vincula (design.md §14.6).
// `paciente` se vincula a una ficha; `persona` a un integrante del grupo familiar.
export const ORIGENES_SIN_VINCULAR = [
  {
    recurso: 'almuerzos',
    modelo: AlmuerzoRegistro,
    tipo: 'paciente',
    columnaVinculo: 'ficha_social_id',
    nombre: (fila) => `${fila.apellido_paciente ?? ''} ${fila.nombres_paciente ?? ''}`
  },
  {
    recurso: 'almuerzos',
    modelo: AlmuerzoRegistro,
    tipo: 'persona',
    columnaVinculo: 'grupo_familiar_id',
    nombre: (fila) => fila.nombre_cuidador
  },
  {
    recurso: 'salidas-entradas',
    modelo: SalidaEntradaRegistro,
    tipo: 'paciente',
    columnaVinculo: 'ficha_social_id',
    nombre: (fila) => fila.nombre_nino
  },
  {
    recurso: 'salidas-entradas',
    modelo: SalidaEntradaRegistro,
    tipo: 'persona',
    columnaVinculo: 'grupo_familiar_id',
    nombre: (fila) => fila.nombre_acompanante
  },
  {
    recurso: 'tickets',
    modelo: TicketTransporteRegistro,
    tipo: 'persona',
    columnaVinculo: 'grupo_familiar_id',
    nombre: (fila) => fila.nombre_solicitante
  },
  {
    recurso: 'referencia-social',
    modelo: ReferenciaSocialDatos,
    tipo: 'paciente',
    columnaVinculo: 'ficha_social_id',
    nombre: (fila) => fila.nombre_paciente
  }
];

const limpiar = (texto) => String(texto ?? '').replace(/\s+/g, ' ').trim();

const crearGrupo = (tipo, clave) => ({
  tipo,
  clave,
  variantes: new Map(),
  total_filas: 0,
  por_recurso: {},
  filas: []
});

// Junta en `grupos` las filas sin vincular de un origen, agrupadas por nombre normalizado.
const agruparOrigen = async (origen, usuario, grupos) => {
  const filas = await origen.modelo.findAll({
    where: { [origen.columnaVinculo]: null },
    include: [
      {
        model: Documento,
        as: 'documento',
        attributes: ['id'],
        where: filtroDocumentosVisibles(usuario),
        required: true
      }
    ]
  });

  for (const fila of filas) {
    const escrito = limpiar(origen.nombre(fila));
    const clave = normalizarTexto(escrito);

    // Sin nombre no hay nada que vincular por nombre.
    if (!clave) {
      continue;
    }

    const llave = `${origen.tipo}|${clave}`;

    if (!grupos.has(llave)) {
      grupos.set(llave, crearGrupo(origen.tipo, clave));
    }

    const grupo = grupos.get(llave);

    grupo.variantes.set(escrito, (grupo.variantes.get(escrito) ?? 0) + 1);
    grupo.total_filas += 1;
    grupo.por_recurso[origen.recurso] = (grupo.por_recurso[origen.recurso] ?? 0) + 1;
    grupo.filas.push({
      recurso: origen.recurso,
      fila_id: fila.id
    });
  }
};

const presentarGrupo = (grupo) => {
  const variantes = [...grupo.variantes.entries()].sort((a, b) => b[1] - a[1]);

  return {
    tipo: grupo.tipo,
    nombre: variantes[0][0],
    variantes: variantes.map(([texto]) => texto),
    total_filas: grupo.total_filas,
    por_recurso: grupo.por_recurso,
    filas: grupo.filas
  };
};

// GET /api/documentos/sin-vincular: nombres escritos que todavia no apuntan a una ficha o persona.
export const getSinVincular = async (req, res) => {
  try {
    const pagina = Number(req.query.pagina) || PAGINA_POR_DEFECTO;
    const limite = Number(req.query.limite) || LIMITE_POR_DEFECTO;
    const buscar = normalizarTexto(req.query.buscar);

    const origenes = ORIGENES_SIN_VINCULAR.filter((origen) => {
      if (req.query.tipo && origen.tipo !== req.query.tipo) {
        return false;
      }

      if (req.query.recurso && origen.recurso !== req.query.recurso) {
        return false;
      }

      return true;
    });

    const grupos = new Map();

    for (const origen of origenes) {
      await agruparOrigen(origen, req.usuario, grupos);
    }

    const filtrados = [...grupos.values()]
      .filter((grupo) => !buscar || grupo.clave.includes(buscar))
      .sort((a, b) => b.total_filas - a.total_filas || a.clave.localeCompare(b.clave));

    const pagina_grupos = filtrados
      .slice((pagina - 1) * limite, pagina * limite)
      .map(presentarGrupo);

    // Las sugerencias solo se calculan para los grupos de la pagina pedida.
    const hayPersonas = pagina_grupos.some((grupo) => grupo.tipo === 'persona');
    const buscadorPersonas = hayPersonas ? await crearBuscadorDePersonas() : null;

    for (const grupo of pagina_grupos) {
      grupo.sugerencias =
        grupo.tipo === 'persona'
          ? buscadorPersonas(grupo.nombre)
          : await buscarFichasSimilares(grupo.nombre);
    }

    return res.json({
      ok: true,
      msg: 'Nombres sin vincular obtenidos',
      total: filtrados.length,
      pagina,
      limite,
      grupos: pagina_grupos
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default {
  ORIGENES_SIN_VINCULAR,
  getSinVincular
};
