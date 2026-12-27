import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import Insumo from '../models/Insumo.js';
import InventarioAlmacenProducto from '../models/InventarioAlmacenProducto.js';
import InventarioAlmacenLote from '../models/InventarioAlmacenLote.js';
import { ErrorNegocio } from '../utils/error-negocio.js';
import { tipoCambioPorDefecto, usdDesdeBs } from '../utils/moneda.js';
import { responderError } from '../utils/responder-error.js';
import { productoPublico, lotePublico } from '../utils/inventario-publico.js';

const MENSAJE_NO_ENCONTRADO = 'Producto no encontrado';
const MENSAJE_DUPLICADO = 'Ya existe un producto con ese codigo';
const FORMATO_CODIGO = /^\d{7}$/;

// Stock de un producto = suma de cantidad_actual de sus lotes (unidad base).
// El alias de tabla "InventarioAlmacenProducto" lo genera Sequelize a partir del nombre del modelo.
const STOCK_BASE = sequelize.literal(`(
  SELECT COALESCE(SUM(l.cantidad_actual), 0)
  FROM inventario_almacen_lote AS l
  WHERE l.producto_id = "InventarioAlmacenProducto"."id"
)`);

const ATRIBUTOS_CON_STOCK = {
  include: [[STOCK_BASE, 'stock_base']]
};

const INCLUIR_INSUMO = {
  model: Insumo,
  as: 'insumo',
  attributes: ['id', 'codigo', 'nombre', 'unidad_medida', 'medida_casera_nombre', 'medida_casera_cantidad']
};

const normalizarCodigo = (codigo) => String(codigo).trim().toUpperCase();

const textoOpcional = (valor) => {
  if (valor === undefined || valor === null) {
    return null;
  }

  const texto = String(valor).trim();

  return texto === '' ? null : texto;
};

// El precio de referencia se guarda en USD; si llega en Bs se convierte con el tipo de
// cambio por defecto (design.md 12.3). Si llegan los dos, manda el USD.
const precioReferenciaUsd = (body) => {
  if (body.precio_referencia_usd !== undefined && body.precio_referencia_usd !== null) {
    return body.precio_referencia_usd;
  }

  return usdDesdeBs(body.precio_referencia_bs, tipoCambioPorDefecto());
};

// La presentacion debe pertenecer a un insumo que exista y usar su misma unidad base
// (design.md 13.2).
const validarInsumo = async (insumoId, unidadMedida) => {
  const insumo = await Insumo.findByPk(insumoId);

  if (!insumo) {
    throw new ErrorNegocio(400, 'El insumo no existe');
  }

  if (insumo.unidad_medida !== unidadMedida) {
    throw new ErrorNegocio(409, `La unidad de medida debe ser la de su insumo (${insumo.unidad_medida})`);
  }

  return insumo;
};

// Codigo de presentacion: 7 digitos que empiezan con el codigo de su insumo (design.md 13.3).
const validarCodigoDeInsumo = (codigo, insumo) => {
  if (!FORMATO_CODIGO.test(codigo) || !codigo.startsWith(insumo.codigo)) {
    throw new ErrorNegocio(
      400,
      `El codigo debe tener 7 digitos y empezar con el codigo del insumo (${insumo.codigo})`
    );
  }
};

// Codigo del insumo + siguiente numero libre de 3 digitos entre sus presentaciones.
const siguienteCodigo = async (insumo) => {
  const existentes = await InventarioAlmacenProducto.findAll({
    attributes: ['codigo'],
    where: { codigo: { [Op.like]: `${insumo.codigo}___` } }
  });

  const numeros = existentes
    .filter((producto) => FORMATO_CODIGO.test(producto.codigo))
    .map((producto) => Number(producto.codigo.slice(4)));

  const numero = numeros.length === 0 ? 1 : Math.max(...numeros) + 1;

  if (numero > 999) {
    throw new ErrorNegocio(409, `El insumo ${insumo.codigo} ya tiene 999 presentaciones`);
  }

  return `${insumo.codigo}${String(numero).padStart(3, '0')}`;
};

const buscarProductoConStock = (id) => {
  return InventarioAlmacenProducto.findByPk(id, {
    attributes: ATRIBUTOS_CON_STOCK,
    include: [INCLUIR_INSUMO]
  });
};

export const getProductos = async (req, res) => {
  try {
    const {
      buscar,
      tipo_envase: tipoEnvase,
      insumo_id: insumoId
    } = req.query;
    const pagina = Number(req.query.pagina ?? 1);
    const limite = Number(req.query.limite ?? 20);

    const where = {};

    if (tipoEnvase) {
      where.tipo_envase = { [Op.iLike]: tipoEnvase };
    }

    if (insumoId) {
      where.insumo_id = insumoId;
    }

    if (buscar) {
      const termino = `%${buscar}%`;

      where[Op.or] = [
        { nombre: { [Op.iLike]: termino } },
        { codigo: { [Op.iLike]: termino } },
        { marca: { [Op.iLike]: termino } }
      ];
    }

    const { rows, count } = await InventarioAlmacenProducto.findAndCountAll({
      attributes: ATRIBUTOS_CON_STOCK,
      include: [INCLUIR_INSUMO],
      where,
      order: [['nombre', 'ASC']],
      offset: (pagina - 1) * limite,
      limit: limite
    });

    return res.json({
      ok: true,
      msg: 'Productos obtenidos',
      total: count,
      pagina,
      limite,
      productos: rows.map(productoPublico)
    });
  } catch (error) {
    responderError(res, error);
  }
};

export const getProducto = async (req, res) => {
  try {
    const producto = await buscarProductoConStock(req.params.id);

    if (!producto) {
      return res.status(404).json({ ok: false, msg: MENSAJE_NO_ENCONTRADO });
    }

    // Lotes con existencias, en orden FEFO (primero el que vence antes; los SFV al final).
    const lotes = await InventarioAlmacenLote.findAll({
      where: {
        producto_id: producto.id,
        cantidad_actual: { [Op.gt]: 0 }
      },
      order: [['fecha_expiracion', 'ASC NULLS LAST']]
    });

    return res.json({
      ok: true,
      msg: 'Producto obtenido',
      producto: productoPublico(producto),
      lotes: lotes.map(lotePublico)
    });
  } catch (error) {
    responderError(res, error);
  }
};

export const crearProducto = async (req, res) => {
  try {
    const insumo = await validarInsumo(req.body.insumo_id, req.body.unidad_medida);

    let codigo;

    if (textoOpcional(req.body.codigo)) {
      codigo = normalizarCodigo(req.body.codigo);

      validarCodigoDeInsumo(codigo, insumo);

      const existente = await InventarioAlmacenProducto.findOne({
        where: { codigo }
      });

      if (existente) {
        return res.status(409).json({ ok: false, msg: MENSAJE_DUPLICADO });
      }
    } else {
      codigo = await siguienteCodigo(insumo);
    }

    const creado = await InventarioAlmacenProducto.create({
      codigo,
      nombre: req.body.nombre,
      tipo_envase: req.body.tipo_envase,
      unidad_medida: req.body.unidad_medida,
      contenido_neto_referencia: req.body.contenido_neto_referencia,
      precio_referencia_usd: precioReferenciaUsd(req.body),
      insumo_id: insumo.id,
      marca: textoOpcional(req.body.marca)
    });

    const producto = await buscarProductoConStock(creado.id);

    return res.status(201).json({
      ok: true,
      msg: 'Producto creado',
      producto: productoPublico(producto)
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ ok: false, msg: MENSAJE_DUPLICADO });
    }

    responderError(res, error);
  }
};

export const actualizarProducto = async (req, res) => {
  try {
    const producto = await InventarioAlmacenProducto.findByPk(req.params.id);

    if (!producto) {
      return res.status(404).json({ ok: false, msg: MENSAJE_NO_ENCONTRADO });
    }

    if (req.body.insumo_id && req.body.insumo_id !== producto.insumo_id) {
      throw new ErrorNegocio(400, 'El insumo de una presentacion no se puede cambiar');
    }

    const insumo = await validarInsumo(producto.insumo_id, req.body.unidad_medida);
    const codigo = normalizarCodigo(req.body.codigo);

    if (codigo !== producto.codigo) {
      validarCodigoDeInsumo(codigo, insumo);

      const existente = await InventarioAlmacenProducto.findOne({
        where: { codigo }
      });

      if (existente) {
        return res.status(409).json({ ok: false, msg: MENSAJE_DUPLICADO });
      }
    }

    // Las cantidades de los lotes estan en la unidad base del producto y los precios
    // son por presentacion: cambiar cualquiera de los dos con lotes existentes
    // alteraria retroactivamente lo ya registrado.
    const cambiaUnidad = req.body.unidad_medida !== producto.unidad_medida;
    const cambiaContenido = Number(req.body.contenido_neto_referencia) !== Number(producto.contenido_neto_referencia);

    if (cambiaUnidad || cambiaContenido) {
      const lotes = await InventarioAlmacenLote.count({
        where: { producto_id: producto.id }
      });

      if (lotes > 0) {
        return res.status(409).json({
          ok: false,
          msg: 'No se puede cambiar la unidad de medida ni el contenido neto de un producto que ya tiene lotes'
        });
      }
    }

    producto.codigo = codigo;
    producto.nombre = req.body.nombre;
    producto.tipo_envase = req.body.tipo_envase;
    producto.unidad_medida = req.body.unidad_medida;
    producto.contenido_neto_referencia = req.body.contenido_neto_referencia;
    producto.precio_referencia_usd = precioReferenciaUsd(req.body);
    producto.marca = textoOpcional(req.body.marca);
    await producto.save();

    const actualizado = await buscarProductoConStock(producto.id);

    return res.json({
      ok: true,
      msg: 'Producto actualizado',
      producto: productoPublico(actualizado)
    });
  } catch (error) {
    responderError(res, error);
  }
};

export default {
  getProductos,
  getProducto,
  crearProducto,
  actualizarProducto
};
