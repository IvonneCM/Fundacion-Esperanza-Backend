import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { fechaLocal, inicioDelDia } from './fechas-bolivia.js';
import { redondear } from './inventario-publico.js';

// Un insumo es la tabla `insumo` y agrupa sus presentaciones (productos con su `insumo_id`)
// (design.md 13). Todo se expresa en la unidad base del insumo.

const desdeHoy = () => inicioDelDia(fechaLocal(new Date())).toISOString();

// Stock total y disponible (sin lotes vencidos; los SFV cuentan) de varios insumos a la vez.
const consultarStock = async (insumoIds, transaccion) => {
  const filas = await sequelize.query(
    `SELECT p.insumo_id,
            COALESCE(SUM(l.cantidad_actual), 0) AS stock_base,
            COALESCE(SUM(l.cantidad_actual) FILTER (
              WHERE l.fecha_expiracion IS NULL OR l.fecha_expiracion >= :desde
            ), 0) AS stock_disponible_base
     FROM inventario_almacen_producto AS p
     JOIN inventario_almacen_lote AS l ON l.producto_id = p.id
     WHERE p.insumo_id IN (:insumoIds)
     GROUP BY p.insumo_id`,
    {
      replacements: { insumoIds, desde: desdeHoy() },
      type: QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  return new Map(filas.map((fila) => [fila.insumo_id, fila]));
};

// Precio vigente por unidad base: el del lote que se usaria primero (FEFO: el no vencido con
// stock que vence antes; los SFV al final, y entre ellos el ingreso mas antiguo).
const consultarPrecios = async (insumoIds, transaccion) => {
  const filas = await sequelize.query(
    `SELECT DISTINCT ON (p.insumo_id)
            p.insumo_id,
            COALESCE(l.precio_unitario_usd, p.precio_referencia_usd) / p.contenido_neto_referencia AS precio_base_usd
     FROM inventario_almacen_producto AS p
     JOIN inventario_almacen_lote AS l ON l.producto_id = p.id
     WHERE p.insumo_id IN (:insumoIds)
       AND l.cantidad_actual > 0
       AND (l.fecha_expiracion IS NULL OR l.fecha_expiracion >= :desde)
     ORDER BY p.insumo_id, l.fecha_expiracion ASC NULLS LAST, l.fecha_inventario_inicial ASC`,
    {
      replacements: { insumoIds, desde: desdeHoy() },
      type: QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  return new Map(filas.map((fila) => [fila.insumo_id, Number(fila.precio_base_usd)]));
};

// Sin stock se usa el precio de referencia mas barato por unidad base entre las presentaciones.
const consultarPreciosReferencia = async (insumoIds, transaccion) => {
  const filas = await sequelize.query(
    `SELECT p.insumo_id,
            MIN(p.precio_referencia_usd / p.contenido_neto_referencia) AS precio_base_usd
     FROM inventario_almacen_producto AS p
     WHERE p.insumo_id IN (:insumoIds)
     GROUP BY p.insumo_id`,
    {
      replacements: { insumoIds },
      type: QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  return new Map(filas.map((fila) => [fila.insumo_id, Number(fila.precio_base_usd)]));
};

// Recibe insumos (modelos) y devuelve, por id, su disponibilidad y precio.
export const resumirInsumos = async (insumos, transaccion) => {
  const resumen = new Map();

  if (insumos.length === 0) {
    return resumen;
  }

  const insumoIds = insumos.map((insumo) => insumo.id);
  const stock = await consultarStock(insumoIds, transaccion);
  const precios = await consultarPrecios(insumoIds, transaccion);
  const referencias = await consultarPreciosReferencia(insumoIds, transaccion);

  for (const insumo of insumos) {
    const fila = stock.get(insumo.id);
    const precioLote = precios.get(insumo.id);
    const precioReferencia = referencias.get(insumo.id);
    const precioBase = precioLote ?? precioReferencia;

    resumen.set(insumo.id, {
      stock_total_base: fila ? Number(fila.stock_base) : 0,
      stock_disponible_base: fila ? Number(fila.stock_disponible_base) : 0,
      precio_base_usd: precioBase === undefined ? null : redondear(precioBase, 4),
      precio_fuente: precioLote !== undefined ? 'lote' : precioReferencia !== undefined ? 'referencia' : null
    });
  }

  return resumen;
};

// Stock y vencimientos de cada presentacion (producto) de varios insumos: Map producto_id -> fila.
export const resumirPresentaciones = async (insumoIds, transaccion) => {
  if (insumoIds.length === 0) {
    return new Map();
  }

  const filas = await sequelize.query(
    `SELECT p.id AS producto_id,
            COALESCE(SUM(l.cantidad_actual), 0) AS stock_base,
            COALESCE(SUM(l.cantidad_actual) FILTER (
              WHERE l.fecha_expiracion IS NULL OR l.fecha_expiracion >= :desde
            ), 0) AS stock_disponible_base,
            COUNT(l.id) FILTER (
              WHERE l.cantidad_actual > 0 AND l.fecha_expiracion IS NULL
            ) AS lotes_sin_fecha,
            COUNT(l.id) FILTER (
              WHERE l.cantidad_actual > 0 AND l.fecha_expiracion < :desde
            ) AS lotes_vencidos,
            MIN(l.fecha_expiracion) FILTER (
              WHERE l.cantidad_actual > 0 AND l.fecha_expiracion >= :desde
            ) AS proximo_vencimiento
     FROM inventario_almacen_producto AS p
     LEFT JOIN inventario_almacen_lote AS l ON l.producto_id = p.id
     WHERE p.insumo_id IN (:insumoIds)
     GROUP BY p.id`,
    {
      replacements: { insumoIds, desde: desdeHoy() },
      type: QueryTypes.SELECT,
      transaction: transaccion
    }
  );

  return new Map(filas.map((fila) => [fila.producto_id, fila]));
};

export default { resumirInsumos, resumirPresentaciones };
