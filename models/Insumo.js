import { DataTypes } from 'sequelize';
import { sequelize } from '../config/database.js';

// Un insumo agrupa las presentaciones de un mismo producto (azucar: quintal, bolsa, granel).
// `codigo` son 4 digitos: 2 de categoria + 2 del insumo. La categoria no es tabla: sale de los
// 2 primeros digitos y su lista vive en utils/categorias.js (design.md 13.2).
const Insumo = sequelize.define(
  'Insumo',
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true
    },
    codigo: {
      type: DataTypes.STRING(4),
      allowNull: false,
      unique: true
    },
    nombre: {
      type: DataTypes.STRING(150),
      allowNull: false
    },
    unidad_medida: {
      type: DataTypes.STRING(20),
      allowNull: false
    },
    stock_minimo_base: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true
    },
    medida_casera_nombre: {
      type: DataTypes.STRING(30),
      allowNull: true
    },
    medida_casera_cantidad: {
      type: DataTypes.DECIMAL(10, 4),
      allowNull: true
    }
  },
  {
    tableName: 'insumo',
    timestamps: false
  }
);

export default Insumo;
