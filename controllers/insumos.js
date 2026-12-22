import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import Insumo from '../models/Insumo.js';
import InventarioAlmacenProducto from '../models/InventarioAlmacenProducto.js';
import InventarioAlmacenLote from '../models/InventarioAlmacenLote.js';
import { ErrorNegocio } from '../utils/error-negocio.js';
import { resumirInsumos, resumirPresentaciones } from '../utils/insumos.js';
import { responderError } from '../utils/responder-error.js';
import { insumoPublico, presentacionPublica, lotePublico } from '../utils/inventario-publico.js';
import { inicioDelDia, fechaLocal } from '../utils/fechas-bolivia.js';

const MENSAJE_NO_ENCONTRADO = 'Insumo no encontrado';

// El alias de tabla "Insumo" lo genera Sequelize a partir del nombre del modelo.
const STOCK_TOTAL = sequelize.literal(`(
  SELECT COALESCE(SUM(l.cantidad_actual), 0)
  FROM inventario_almacen_lote AS l
  JOIN inventario_almacen_producto AS p ON p.id = l.producto_id
  WHERE p.insumo_id = "Insumo"."id"
)`);

// Stock que se puede usar hoy: no cuenta los lotes vencidos; los SFV si cuentan.
// Se arma en cada consulta porque depende de la fecha de hoy en La Paz.
const stockDisponibleHoy = () => {
  const desde = inicioDelDia(fechaLocal(new Date())).toISOString();

  return sequelize.literal(`(
    SELECT COALESCE(SUM(l.cantidad_actual), 0)
    FROM inventario_almacen_lote AS l
    JOIN inventario_almacen_producto AS p ON p.id = l.producto_id
    WHERE p.insumo_id = "Insumo"."id"
      AND (l.fecha_expiracion IS NULL OR l.fecha_expiracion >= ${sequelize.escape(desde)})
  )`);
};

const textoOpcional = (valor) => {
  if (valor === undefined || valor === null) {
    return null;
  }

  const texto = String(valor).trim();

  return texto === '' ? null : texto;
};

// Campos que se guardan en un alta o en una edicion. PUT reemplaza todo: lo que no llega queda en null.
const datosEditables = (body) => {
  return {
    nombre: String(body.nombre).trim(),
    unidad_medida: String(body.unidad_medida).trim(),
    stock_minimo_base: body.stock_minimo_base ?? null,
    medida_casera_nombre: textoOpcional(body.medida_casera_nombre),
    medida_casera_cantidad: body.medida_casera_cantidad ?? null
  };
};

// Dos insumos de la misma categoria no pueden llamarse igual (sin distinguir mayusculas).
const validarNombreLibre = async (categoria, nombre, idPropio, transaccion) => {
  const where = {
    codigo: { [Op.like]: `${categoria}%` },
    [Op.and]: [
      sequelize.where(sequelize.fn('lower', sequelize.col('nombre')), nombre.toLowerCase())
    ]
  };

  if (idPropio) {
    where.id = { [Op.ne]: idPropio };
  }

  const repetido = await Insumo.findOne({
    where,
    transaction: transaccion
  });

  if (repetido) {
    throw new ErrorNegocio(409, `Ya existe el insumo "${repetido.nombre}" en esa categoria (${repetido.codigo})`);
  }
};

// Codigo = categoria (2 digitos) + siguiente numero libre de esa categoria (2 digitos).
const siguienteCodigo = async (categoria, transaccion) => {
  const ultimo = await Insumo.findOne({
    attributes: ['codigo'],
    where: { codigo: { [Op.like]: `${categoria}%` } },
    order: [['codigo', 'DESC']],
    transaction: transaccion
  });

  const numero = ultimo ? Number(ultimo.codigo.slice(2)) + 1 : 1;

  if (numero > 99) {
    throw new ErrorNegocio(409, `La categoria ${categoria} ya tiene 99 insumos`);
  }

  return `${categoria}${String(numero).padStart(2, '0')}`;
};

// Arma los insumos publicos con sus totales y presentaciones (sin lotes).
const armarInsumos = async (insumos) => {
  const ids = insumos.map((insumo) => insumo.id);

  const presentaciones = ids.length === 0
    ? []
    : await InventarioAlmacenProducto.findAll({
        where: { insumo_id: { [Op.in]: ids } },
        order: [['codigo', 'ASC']]
      });

  const resumenInsumos = await resumirInsumos(insumos);
  const resumenPresentaciones = await resumirPresentaciones(ids);

  const porInsumo = new Map();

  for (const producto of presentaciones) {
    const lista = porInsumo.get(producto.insumo_id) ?? [];

    lista.push(presentacionPublica(producto, resumenPresentaciones.get(producto.id)));
    porInsumo.set(producto.insumo_id, lista);
  }

  return insumos.map((insumo) => {
    return insumoPublico(insumo, resumenInsumos.get(insumo.id), porInsumo.get(insumo.id) ?? []);
  });
};

// Listado comun de GET /api/insumos y GET /api/insumos/por-agotarse.
const listarInsumos = async (req, res, { soloBajoMinimo, msg }) => {
  const {
    buscar,
    categoria,
    con_stock: conStock,
    solo_bajo_minimo: soloBajoMinimoQuery
  } = req.query;
  const pagina = Number(req.query.pagina ?? 1);
  const limite = Number(req.query.limite ?? 20);

  const disponible = stockDisponibleHoy();
  const condiciones = [];

  if (buscar) {
    const termino = `%${buscar}%`;

    condiciones.push({
      [Op.or]: [
        { nombre: { [Op.iLike]: termino } },
        { codigo: { [Op.iLike]: termino } }
      ]
    });
  }

  if (categoria) {
    condiciones.push({ codigo: { [Op.like]: `${categoria}%` } });
  }

  if (conStock) {
    condiciones.push(sequelize.where(STOCK_TOTAL, { [Op.gt]: 0 }));
  }

  if (soloBajoMinimo || soloBajoMinimoQuery) {
    condiciones.push({ stock_minimo_base: { [Op.ne]: null } });
    condiciones.push(sequelize.where(disponible, '<=', sequelize.col('Insumo.stock_minimo_base')));
  }

  const { rows, count } = await Insumo.findAndCountAll({
    where: { [Op.and]: condiciones },
    order: soloBajoMinimo
      ? [[disponible, 'ASC'], ['nombre', 'ASC']]
      : [['codigo', 'ASC']],
    offset: (pagina - 1) * limite,
    limit: limite
  });

  return res.json({
    ok: true,
    msg,
    total: count,
    pagina,
    limite,
    insumos: await armarInsumos(rows)
  });
};

export const getInsumos = async (req, res) => {
  try {
    return await listarInsumos(req, res, {
      soloBajoMinimo: false,
      msg: 'Insumos obtenidos'
    });
  } catch (error) {
    responderError(res, error);
  }
};

// Alerta de stock bajo: insumos con minimo definido cuyo stock disponible llego a ese minimo
// (design.md 13.5). Sin minimo, un insumo nunca alerta.
export const getInsumosPorAgotarse = async (req, res) => {
  try {
    return await listarInsumos(req, res, {
      soloBajoMinimo: true,
      msg: 'Insumos por agotarse obtenidos'
    });
  } catch (error) {
    responderError(res, error);
  }
};

export const getInsumo = async (req, res) => {
  try {
    const insumo = await Insumo.findByPk(req.params.id);

    if (!insumo) {
      return res.status(404).json({
        ok: false,
        msg: MENSAJE_NO_ENCONTRADO
      });
    }

    const [publico] = await armarInsumos([insumo]);

    const lotes = await InventarioAlmacenLote.findAll({
      where: {
        producto_id: { [Op.in]: publico.presentaciones.map((presentacion) => presentacion.id) },
        cantidad_actual: { [Op.gt]: 0 }
      },
      order: [
        ['fecha_expiracion', 'ASC NULLS LAST'],
        ['fecha_inventario_inicial', 'ASC']
      ]
    });

    for (const presentacion of publico.presentaciones) {
      presentacion.lotes = lotes
        .filter((lote) => lote.producto_id === presentacion.id)
        .map(lotePublico);
    }

    return res.json({
      ok: true,
      msg: 'Insumo obtenido',
      insumo: publico
    });
  } catch (error) {
    responderError(res, error);
  }
};

export const crearInsumo = async (req, res) => {
  try {
    const categoria = String(req.body.categoria);
    const datos = datosEditables(req.body);

    const insumo = await sequelize.transaction(async (transaccion) => {
      await validarNombreLibre(categoria, datos.nombre, null, transaccion);

      const codigo = await siguienteCodigo(categoria, transaccion);

      return Insumo.create(
        { ...datos, codigo },
        { transaction: transaccion }
      );
    });

    const [publico] = await armarInsumos([insumo]);

    return res.status(201).json({
      ok: true,
      msg: 'Insumo creado',
      insumo: publico
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      return responderError(
        res,
        new ErrorNegocio(409, 'Otro usuario creo un insumo al mismo tiempo; vuelve a intentarlo')
      );
    }

    responderError(res, error);
  }
};

// El codigo y la categoria no cambian una vez creado el insumo.
export const actualizarInsumo = async (req, res) => {
  try {
    const insumo = await Insumo.findByPk(req.params.id);

    if (!insumo) {
      return res.status(404).json({
        ok: false,
        msg: MENSAJE_NO_ENCONTRADO
      });
    }

    const datos = datosEditables(req.body);

    if (datos.unidad_medida !== insumo.unidad_medida) {
      const presentaciones = await InventarioAlmacenProducto.count({
        where: { insumo_id: insumo.id }
      });

      if (presentaciones > 0) {
        throw new ErrorNegocio(409, 'No se puede cambiar la unidad de un insumo que ya tiene presentaciones');
      }
    }

    await validarNombreLibre(insumo.codigo.slice(0, 2), datos.nombre, insumo.id);

    await insumo.update(datos);

    const [publico] = await armarInsumos([insumo]);

    return res.json({
      ok: true,
      msg: 'Insumo actualizado',
      insumo: publico
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default {
  getInsumos,
  getInsumosPorAgotarse,
  getInsumo,
  crearInsumo,
  actualizarInsumo
};
