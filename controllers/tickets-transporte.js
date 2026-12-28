import TicketTransporteRegistro from '../models/TicketTransporteRegistro.js';
import { crearControladorFilas } from '../utils/crud-filas.js';
import { MODOS_VINCULO } from '../utils/vinculos-fichas.js';

const controlador = crearControladorFilas({
  modelo: TicketTransporteRegistro,
  codigoTipo: 'TICKETS',
  nombreRecurso: 'Ticket de transporte',
  vinculos: MODOS_VINCULO.PERSONA,
  camposPermitidos: [
    'fecha_ticket',
    'nombre_solicitante',
    'nro_ticket',
    'ruta',
    'tipo_viaje'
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
