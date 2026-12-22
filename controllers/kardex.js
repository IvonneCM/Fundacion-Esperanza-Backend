import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import Insumo from '../models/Insumo.js';
import InventarioAlmacenProducto from '../models/InventarioAlmacenProducto.js';
import { resumirPresentaciones } from '../utils/insumos.js';
import { fechaLocal } from '../utils/fechas-bolivia.js';
import { presentacionPublica, redondear } from '../utils/inventario-publico.js';
import { responderError } from '../utils/responder-error.js';

// Kardex de un producto (design.md 13.6). No hay tabla: se juntan los detalles de ingreso y de
// salida de los lotes del producto y el saldo corrido se acumula en la consulta.
//
// - Orden: por dia (calendario de La Paz) y, dentro del dia, las entradas antes que las salidas.
// - Los movimientos anulados salen en la lista pero no suman ni restan: al anularse, el documento
//   queda como traza y las cantidades ya se devolvieron o descontaron de los lotes.
// - Cada fila es un detalle (un lote); un documento con varios lotes del producto da varias filas.
const CONSULTA_KARDEX = `
  WITH movimientos AS (
    SELECT
      'ingreso'::text AS movimiento,
      0 AS orden_tipo,
      i.id AS documento_id,
      d.id AS detalle_id,
      i.fecha AS fecha,
      i.tipo_ingreso::text AS subtipo,
      i.nro_cia::text AS numero,
      i.estado::text AS estado,
      i.motivo_anulacion::text AS motivo_anulacion,
      i.motivo::text AS motivo,
      i.observaciones::text AS observaciones,
      d.cantidad_ingresada AS entrada,
      0::numeric AS salida,
      l.fecha_expiracion AS fecha_expiracion,
      COALESCE(d.precio_unitario_bs, ROUND(d.precio_unitario_usd * i.tipo_cambio_bs_usd, 2)) AS precio_unitario_bs,
      pr.razon_proveedor::text AS proveedor,
      NULL::text AS origen,
      NULL::text AS responsable,
      NULL::text AS ci_responsable,
      NULL::boolean AS recibido_conforme,
      NULL::integer AS dias_vencido,
      NULL::text AS motivo_vencido
    FROM detalle_ingreso_almacen AS d
    JOIN ingreso_almacen AS i ON i.id = d.ingreso_almacen_id
    JOIN inventario_almacen_lote AS l ON l.id = d.inventario_almacen_lote_id
    LEFT JOIN proveedor AS pr ON pr.id = i.proveedor_id
    WHERE l.producto_id = :productoId

    UNION ALL

    SELECT
      'salida'::text AS movimiento,
      1 AS orden_tipo,
      s.id AS documento_id,
      d.id AS detalle_id,
      s.fecha AS fecha,
      s.tipo_salida::text AS subtipo,
      s.nro_csa::text AS numero,
      s.estado::text AS estado,
      s.motivo_anulacion::text AS motivo_anulacion,
      NULL::text AS motivo,
      s.observaciones::text AS observaciones,
      0::numeric AS entrada,
      d.cantidad_salida AS salida,
      l.fecha_expiracion AS fecha_expiracion,
      NULL::numeric AS precio_unitario_bs,
      NULL::text AS proveedor,
      (
        SELECT i2.tipo_ingreso::text
        FROM detalle_ingreso_almacen AS d2
        JOIN ingreso_almacen AS i2 ON i2.id = d2.ingreso_almacen_id
        WHERE d2.inventario_almacen_lote_id = l.id
        ORDER BY i2.fecha ASC
        LIMIT 1
      ) AS origen,
      s.responsable::text AS responsable,
      s.ci_responsable::text AS ci_responsable,
      s.recibido_conforme AS recibido_conforme,
      d.dias_vencido AS dias_vencido,
      d.motivo_vencido::text AS motivo_vencido
    FROM detalle_salida_almacen AS d
    JOIN salida_almacen AS s ON s.id = d.salida_almacen_id
    JOIN inventario_almacen_lote AS l ON l.id = d.inventario_almacen_lote_id
    WHERE l.producto_id = :productoId
  ),
  con_dia AS (
    SELECT
      m.*,
      to_char((m.fecha AT TIME ZONE 'America/La_Paz')::date, 'YYYY-MM-DD') AS dia
    FROM movimientos AS m
  )
  SELECT
    c.*,
    SUM(CASE WHEN c.estado = 'activo' THEN c.entrada - c.salida ELSE 0 END) OVER (
      ORDER BY c.dia, c.orden_tipo, c.fecha, c.documento_id, c.detalle_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS saldo
  FROM con_dia AS c
  ORDER BY c.dia, c.orden_tipo, c.fecha, c.documento_id, c.detalle_id
`;

const aNumero = (valor) => (valor === null || valor === undefined ? null : Number(valor));

const enPresentaciones = (cantidadBase, contenido) => {
  if (cantidadBase === null || contenido <= 0) {
    return null;
  }

  return redondear(cantidadBase / contenido);
};

// 'ajuste' se separa en ajuste_ingreso y ajuste_salida; el resto conserva ingreso o salida.
const tipoDeMovimiento = (fila) => {
  if (fila.subtipo === 'ajuste') {
    return fila.movimiento === 'ingreso' ? 'ajuste_ingreso' : 'ajuste_salida';
  }

  return fila.movimiento;
};

const movimientoPublico = (fila, contenido) => {
  const entrada = fila.movimiento === 'ingreso' ? Number(fila.entrada) : null;
  const salida = fila.movimiento === 'salida' ? Number(fila.salida) : null;
  const saldo = redondear(Number(fila.saldo));

  const publico = {
    fecha: fila.fecha,
    dia: fila.dia,
    tipo: tipoDeMovimiento(fila),
    documento: {
      id: fila.documento_id,
      numero: fila.numero,
      subtipo: fila.subtipo
    },
    estado: fila.estado,
    motivo_anulacion: fila.motivo_anulacion,
    entrada_base: entrada,
    entrada_presentaciones: enPresentaciones(entrada, contenido),
    salida_base: salida,
    salida_presentaciones: enPresentaciones(salida, contenido),
    saldo_base: saldo,
    saldo_presentaciones: enPresentaciones(saldo, contenido),
    vence_el: fechaLocal(fila.fecha_expiracion),
    observaciones: fila.observaciones
  };

  if (fila.movimiento === 'ingreso') {
    publico.motivo = fila.motivo;
    publico.proveedor = fila.proveedor;
    publico.precio_unitario_bs = aNumero(fila.precio_unitario_bs);
  } else {
    publico.origen = fila.origen;
    publico.receptor = {
      nombre: fila.responsable,
      ci: fila.ci_responsable,
      recibido_conforme: fila.recibido_conforme
    };
    publico.dias_vencido = fila.dias_vencido;
    publico.motivo_vencido = fila.motivo_vencido;
  }

  return publico;
};

export const getKardexProducto = async (req, res) => {
  try {
    const producto = await InventarioAlmacenProducto.findByPk(req.params.id, {
      include: [
        {
          model: Insumo,
          as: 'insumo',
          attributes: ['id', 'codigo', 'nombre', 'unidad_medida']
        }
      ]
    });

    if (!producto) {
      return res.status(404).json({ ok: false, msg: 'Producto no encontrado' });
    }

    const { desde = null, hasta = null } = req.query;
    const contenido = Number(producto.contenido_neto_referencia);

    const filas = await sequelize.query(CONSULTA_KARDEX, {
      replacements: { productoId: producto.id },
      type: QueryTypes.SELECT
    });

    // El saldo inicial es el saldo del ultimo movimiento anterior a `desde`.
    let saldoInicial = 0;

    if (desde) {
      const anteriores = filas.filter((fila) => fila.dia < desde);

      if (anteriores.length > 0) {
        saldoInicial = redondear(Number(anteriores[anteriores.length - 1].saldo));
      }
    }

    const enRango = filas.filter((fila) => {
      return (!desde || fila.dia >= desde) && (!hasta || fila.dia <= hasta);
    });

    // Control: el saldo de todos los movimientos activos debe coincidir con las existencias.
    const saldoFinal = filas.length > 0 ? redondear(Number(filas[filas.length - 1].saldo)) : 0;
    const resumen = await resumirPresentaciones([producto.insumo_id]);
    const datosProducto = resumen.get(producto.id);
    const stockBase = datosProducto ? redondear(Number(datosProducto.stock_base)) : 0;

    return res.json({
      ok: true,
      msg: 'Kardex obtenido',
      producto: {
        ...presentacionPublica(producto, datosProducto),
        insumo: {
          id: producto.insumo.id,
          codigo: producto.insumo.codigo,
          nombre: producto.insumo.nombre,
          unidad_medida: producto.insumo.unidad_medida
        }
      },
      desde,
      hasta,
      saldo_inicial_base: saldoInicial,
      saldo_inicial_presentaciones: enPresentaciones(saldoInicial, contenido),
      total: enRango.length,
      movimientos: enRango.map((fila) => movimientoPublico(fila, contenido)),
      control: {
        saldo_final_base: saldoFinal,
        stock_base: stockBase,
        descuadre_base: redondear(stockBase - saldoFinal)
      }
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default { getKardexProducto };
