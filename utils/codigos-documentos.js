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

export default {
  siguienteCodigoCorrelativo
};
