import SalidaEntradaRegistro from '../models/SalidaEntradaRegistro.js';
import { crearControladorFilas } from '../utils/crud-filas.js';
import { MODOS_VINCULO } from '../utils/vinculos-fichas.js';

const controlador = crearControladorFilas({
  modelo: SalidaEntradaRegistro,
  codigoTipo: 'SALIDAS',
  nombreRecurso: 'Salida/entrada',
  vinculos: MODOS_VINCULO.FICHA_Y_PERSONA,
  camposPermitidos: [
    'nombre_nino',
    'nombre_acompanante',
    'ci_acompanante',
    'celular_acompanante',
    'fecha_ingreso',
    'fecha_salida'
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
