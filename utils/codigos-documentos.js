import { sequelize } from '../config/database.js';

const DIGITOS_CORRELATIVO = 4;

const escaparRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Codigo correlativo de un tipo (design.md §14.8): `FICHA-0001`, `FICHA-0002`, ...
// Toma el maximo entre los codigos del tipo con ese formato y suma uno. Debe llamarse dentro de
// la transaccion que crea el documento: el bloqueo asesor impide que dos cargas simultaneas
// reciban el mismo numero y se libera al terminar la transaccion. Un codigo editado a mano con
// otro formato no cuenta.
export const siguienteCodigoCorrelativo = async (codigoTipo, transaccion) => {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
    replacements: { clave: `correlativo-${codigoTipo}` },
    transaction: transaccion
  });

  const [fila] = await sequelize.query(
    `SELECT COALESCE(MAX(substring(codigo from :patron)::bigint), 0) AS maximo
       FROM documentos
      WHERE codigo ~ :patronCompleto`,
    {
      replacements: {
        patron: `^${escaparRegex(codigoTipo)}-([0-9]{1,12})$`,
        patronCompleto: `^${escaparRegex(codigoTipo)}-[0-9]{1,12}$`
      },
      type: sequelize.QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  const siguiente = Number(fila.maximo) + 1;

  return `${codigoTipo}-${String(siguiente).padStart(DIGITOS_CORRELATIVO, '0')}`;
};

const dosDigitos = (numero) => String(numero).padStart(2, '0');

// Codigo por defecto de Fase 1: `TIPO-aaaammdd-hhmmss` con la hora actual.
export const generarCodigoPorMarcaDeTiempo = (codigoTipo) => {
  const ahora = new Date();
  const fecha = `${ahora.getFullYear()}${dosDigitos(ahora.getMonth() + 1)}${dosDigitos(ahora.getDate())}`;
  const hora = `${dosDigitos(ahora.getHours())}${dosDigitos(ahora.getMinutes())}${dosDigitos(ahora.getSeconds())}`;

  return `${codigoTipo}-${fecha}-${hora}`;
};

const sinGuiones = (fecha) => fecha.replaceAll('-', '');

// Codigo por rango de fechas (design.md §14.8): `TIPO-aaaammdd-aaaammdd` (o `TIPO-aaaammdd` si es un
// solo dia). `fechas` son textos `YYYY-MM-DD`; las vacias o nulas se ignoran. Sin ninguna fecha
// devuelve null y quien llama usa el codigo por marca de tiempo.
export const codigoPorRango = (codigoTipo, fechas) => {
  const validas = fechas.filter((fecha) => /^\d{4}-\d{2}-\d{2}$/.test(fecha ?? '')).sort();

  if (validas.length === 0) {
    return null;
  }

  const desde = sinGuiones(validas[0]);
  const hasta = sinGuiones(validas[validas.length - 1]);

  return desde === hasta ? `${codigoTipo}-${desde}` : `${codigoTipo}-${desde}-${hasta}`;
};

// Documentos del tipo cuyo codigo es `base` o `base-N` (el sufijo que se agrega al aceptar un repetido).
export const buscarDocumentosConCodigoBase = async (tipoId, base, transaccion) => {
  const filas = await sequelize.query(
    `SELECT id, codigo, estado_validacion, fecha_registro
       FROM documentos
      WHERE tipos_documentos_id = :tipoId
        AND codigo ~ :patron
      ORDER BY fecha_registro ASC`,
    {
      replacements: {
        tipoId,
        // El sufijo tiene 1 a 3 digitos: asi un dia suelto no confunde a un rango (-aaaammdd).
        patron: `^${escaparRegex(base)}(-[0-9]{1,3})?$`
      },
      type: sequelize.QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  return filas;
};

// Codigo libre a partir de `base`: la base si nadie la usa; si no, `base-2`, `base-3`, ...
// Debe llamarse dentro de la transaccion que crea el documento (bloqueo asesor por base).
export const codigoLibreConSufijo = async (tipoId, base, transaccion) => {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
    replacements: { clave: `codigo-${tipoId}-${base}` },
    transaction: transaccion
  });

  const existentes = await buscarDocumentosConCodigoBase(tipoId, base, transaccion);

  if (existentes.length === 0) {
    return base;
  }

  let maximo = 1;

  for (const documento of existentes) {
    const sufijo = documento.codigo.slice(base.length + 1);

    if (sufijo !== '') {
      maximo = Math.max(maximo, Number(sufijo));
    }
  }

  return `${base}-${maximo + 1}`;
};

export default {
  siguienteCodigoCorrelativo,
  generarCodigoPorMarcaDeTiempo,
  codigoPorRango,
  buscarDocumentosConCodigoBase,
  codigoLibreConSufijo
};
