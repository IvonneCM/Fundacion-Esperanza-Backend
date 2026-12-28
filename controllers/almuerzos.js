import AlmuerzoRegistro from '../models/AlmuerzoRegistro.js';
import { crearControladorFilas } from '../utils/crud-filas.js';
import { MODOS_VINCULO } from '../utils/vinculos-fichas.js';

const controlador = crearControladorFilas({
  modelo: AlmuerzoRegistro,
  codigoTipo: 'ALMUERZOS',
  nombreRecurso: 'Almuerzo',
  vinculos: MODOS_VINCULO.FICHA_Y_PERSONA,
  camposPermitidos: [
    'fecha_almuerzo',
    'apellido_paciente',
    'nombres_paciente',
    'nombre_cuidador',
    'hospital',
    'cantidad_almuerzos'
  ]
});

export const {
  getFilas,
  crearFila,
  actualizarFila,
  eliminarFila,
  cambiarEstadoFila
} = controlador;

export default controlador;
