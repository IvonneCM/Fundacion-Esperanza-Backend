import { CATEGORIAS } from '../utils/categorias.js';
import { responderError } from '../utils/responder-error.js';

// Lista fija de categorias (design.md 13.2). No es una tabla.
export const getCategorias = async (req, res) => {
  try {
    return res.json({
      ok: true,
      msg: 'Categorias obtenidas',
      categorias: CATEGORIAS
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default { getCategorias };
