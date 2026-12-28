import {
  AlmuerzoRegistro,
  Documento,
  FichaSocialDatos,
  FichaSocialGrupoFamiliar,
  ReferenciaSocialDatos,
  SalidaEntradaRegistro,
  TicketTransporteRegistro
} from '../models/index.js';
import { ErrorNegocio } from './error-negocio.js';
import { MODOS_VINCULO, filaConVinculos, incluirVinculos } from './vinculos-fichas.js';

// Que se exporta de cada tipo de documento (design.md §14.9). Cada entrada tiene `cargar`, que
// devuelve las hojas del libro: { nombre, columnas, filas }.

export const MAXIMO_FILAS_EXPORTACION = 20000;

const SIN_VINCULAR = 'Sin vincular';

const atributosDocumento = ['id', 'codigo', 'estado_validacion', 'estado_ocr'];

const incluirDocumento = (filtroDocumento) => ({
  model: Documento,
  as: 'documento',
  attributes: atributosDocumento,
  where: filtroDocumento,
  required: true
});

const verificarTope = (filas) => {
  if (filas.length > MAXIMO_FILAS_EXPORTACION) {
    throw new ErrorNegocio(
      400,
      `La exportacion supera ${MAXIMO_FILAS_EXPORTACION} filas. Acota con fecha_desde, fecha_hasta o el estado`
    );
  }
};

// Columnas comunes de los servicios: a que documento pertenece la fila y a quien esta vinculada.
const columnasDocumento = [
  { encabezado: 'Codigo del documento', valor: (fila) => fila.documento?.codigo },
  { encabezado: 'Validacion del documento', valor: (fila) => fila.documento?.estado_validacion },
  { encabezado: 'Estado de la fila', valor: (fila) => fila.estado_fila_validacion }
];

const columnasVinculo = [
  { encabezado: 'Ficha vinculada', valor: (fila) => fila.ficha?.codigo ?? SIN_VINCULAR },
  { encabezado: 'Paciente de la ficha', valor: (fila) => fila.ficha?.nombre_paciente ?? '' },
  { encabezado: 'Ficha reconstruida', valor: (fila) => (fila.ficha?.ficha_reconstruida ? 'Si' : '') },
  { encabezado: 'Persona vinculada', valor: (fila) => fila.persona?.nombre_apellido ?? '' },
  { encabezado: 'Parentesco', valor: (fila) => fila.persona?.parentesco ?? '' }
];

const aFilas = (columnas, registros) => {
  return registros.map((registro) => columnas.map((columna) => columna.valor(registro)));
};

const hojaDe = (nombre, columnas, registros) => ({
  nombre,
  columnas,
  filas: aFilas(columnas, registros)
});

// Servicios tabulares: una fila de Excel por fila del documento.
const cargarTabular = async ({ nombre, modelo, modo, columnas, orden, filtroDocumento }) => {
  const filas = await modelo.findAll({
    include: [incluirDocumento(filtroDocumento), ...incluirVinculos(modo)],
    order: [[{ model: Documento, as: 'documento' }, 'codigo', 'ASC'], ...orden, ['fila_numero', 'ASC']],
    limit: MAXIMO_FILAS_EXPORTACION + 1
  });

  verificarTope(filas);

  const registros = filas.map((fila) => filaConVinculos(fila, modo));

  return [hojaDe(nombre, [...columnasDocumento, ...columnas, ...columnasVinculo], registros)];
};

const campo = (encabezado, clave) => ({
  encabezado,
  valor: (fila) => fila[clave]
});

export const EXPORTACIONES = {
  TICKETS: {
    cargar: (filtroDocumento) =>
      cargarTabular({
        nombre: 'Tickets',
        modelo: TicketTransporteRegistro,
        modo: MODOS_VINCULO.PERSONA,
        orden: [['fecha_ticket', 'ASC']],
        filtroDocumento,
        columnas: [
          campo('Fila', 'fila_numero'),
          campo('Fecha', 'fecha_ticket'),
          campo('Solicitante (texto leido)', 'nombre_solicitante'),
          campo('Nro de ticket', 'nro_ticket'),
          campo('Ruta', 'ruta'),
          campo('Tipo de viaje', 'tipo_viaje')
        ]
      })
  },
  ALMUERZOS: {
    cargar: (filtroDocumento) =>
      cargarTabular({
        nombre: 'Almuerzos',
        modelo: AlmuerzoRegistro,
        modo: MODOS_VINCULO.FICHA_Y_PERSONA,
        orden: [['fecha_almuerzo', 'ASC']],
        filtroDocumento,
        columnas: [
          campo('Fila', 'fila_numero'),
          campo('Fecha', 'fecha_almuerzo'),
          campo('Apellido del paciente (texto leido)', 'apellido_paciente'),
          campo('Nombres del paciente (texto leido)', 'nombres_paciente'),
          campo('Cuidador (texto leido)', 'nombre_cuidador'),
          campo('Hospital', 'hospital'),
          campo('Cantidad de almuerzos', 'cantidad_almuerzos')
        ]
      })
  },
  SALIDAS: {
    cargar: (filtroDocumento) =>
      cargarTabular({
        nombre: 'Salidas y entradas',
        modelo: SalidaEntradaRegistro,
        modo: MODOS_VINCULO.FICHA_Y_PERSONA,
        orden: [['fecha_salida', 'ASC']],
        filtroDocumento,
        columnas: [
          campo('Fila', 'fila_numero'),
          campo('Nino (texto leido)', 'nombre_nino'),
          campo('Acompanante (texto leido)', 'nombre_acompanante'),
          campo('CI del acompanante', 'ci_acompanante'),
          campo('Celular del acompanante', 'celular_acompanante'),
          campo('Fecha de ingreso', 'fecha_ingreso'),
          campo('Fecha de salida', 'fecha_salida')
        ]
      })
  },
  REFERENCIA: {
    cargar: async (filtroDocumento) => {
      const filas = await ReferenciaSocialDatos.findAll({
        include: [incluirDocumento(filtroDocumento), ...incluirVinculos(MODOS_VINCULO.FICHA)],
        order: [[{ model: Documento, as: 'documento' }, 'codigo', 'ASC']],
        limit: MAXIMO_FILAS_EXPORTACION + 1
      });

      verificarTope(filas);

      const columnas = [
        { encabezado: 'Codigo del documento', valor: (fila) => fila.documento?.codigo },
        { encabezado: 'Validacion del documento', valor: (fila) => fila.documento?.estado_validacion },
        campo('Cite', 'cite'),
        campo('Fecha', 'fecha'),
        campo('Remitente', 'remitente_nombre'),
        campo('Cargo del remitente', 'remitente_cargo'),
        campo('Institucion', 'institucion_remitente'),
        campo('Paciente (texto leido)', 'nombre_paciente'),
        campo('Edad', 'edad_paciente'),
        campo('Expediente clinico', 'expediente_clinico'),
        campo('Diagnostico', 'diagnostico'),
        campo('Procedencia', 'procedencia'),
        campo('Contenido', 'contenido'),
        { encabezado: 'Ficha vinculada', valor: (fila) => fila.ficha?.codigo ?? SIN_VINCULAR },
        { encabezado: 'Paciente de la ficha', valor: (fila) => fila.ficha?.nombre_paciente ?? '' },
        { encabezado: 'Ficha reconstruida', valor: (fila) => (fila.ficha?.ficha_reconstruida ? 'Si' : '') }
      ];

      const registros = filas.map((fila) => filaConVinculos(fila, MODOS_VINCULO.FICHA));

      return [hojaDe('Referencias sociales', columnas, registros)];
    }
  },
  FICHA: {
    cargar: async (filtroDocumento) => {
      const fichas = await FichaSocialDatos.findAll({
        include: [incluirDocumento(filtroDocumento)],
        order: [[{ model: Documento, as: 'documento' }, 'codigo', 'ASC']],
        limit: MAXIMO_FILAS_EXPORTACION + 1
      });

      verificarTope(fichas);

      const columnasFicha = [
        { encabezado: 'Codigo de la ficha', valor: (ficha) => ficha.documento?.codigo },
        { encabezado: 'Validacion del documento', valor: (ficha) => ficha.documento?.estado_validacion },
        { encabezado: 'Ficha reconstruida', valor: (ficha) => (ficha.ficha_reconstruida ? 'Si' : '') },
        campo('Paciente', 'nombre_paciente'),
        campo('Fecha de nacimiento', 'fecha_nacimiento'),
        campo('Edad de entrada', 'edad_entrada'),
        campo('Grado de escolaridad', 'grado_escolaridad'),
        campo('Procedencia', 'procedencia'),
        campo('Zona', 'domicilio_zona'),
        campo('Calle', 'calle'),
        campo('Numero de casa', 'numero_casa'),
        campo('Celular del padre', 'celular_padre'),
        campo('Celular de la madre', 'celular_madre'),
        campo('Diagnostico', 'diagnostico'),
        campo('Fecha del diagnostico', 'fecha_diagnostico'),
        campo('Medico tratante', 'medico_tratante'),
        campo('Hospital', 'hospital'),
        campo('Observaciones', 'observaciones')
      ];

      const integrantes = fichas.length
        ? await FichaSocialGrupoFamiliar.findAll({
            where: { ficha_social_id: fichas.map((ficha) => ficha.id) },
            order: [['nombre_apellido', 'ASC']],
            limit: MAXIMO_FILAS_EXPORTACION + 1
          })
        : [];

      verificarTope(integrantes);

      const codigoPorFicha = new Map(fichas.map((ficha) => [ficha.id, ficha.documento?.codigo]));
      const pacientePorFicha = new Map(fichas.map((ficha) => [ficha.id, ficha.nombre_paciente]));

      const columnasGrupo = [
        { encabezado: 'Codigo de la ficha', valor: (persona) => codigoPorFicha.get(persona.ficha_social_id) },
        { encabezado: 'Paciente', valor: (persona) => pacientePorFicha.get(persona.ficha_social_id) },
        campo('Nombre y apellido', 'nombre_apellido'),
        campo('Parentesco', 'parentesco'),
        campo('Edad', 'edad'),
        campo('Estado civil', 'estado_civil'),
        campo('Grado de instruccion', 'grado_instruccion'),
        campo('Ocupacion', 'ocupacion')
      ];

      return [
        hojaDe('Fichas', columnasFicha, fichas),
        hojaDe('Grupo familiar', columnasGrupo, integrantes)
      ];
    }
  }
};

export const tipoSeExporta = (codigoTipo) => Object.hasOwn(EXPORTACIONES, codigoTipo);

export default {
  MAXIMO_FILAS_EXPORTACION,
  EXPORTACIONES,
  tipoSeExporta
};
