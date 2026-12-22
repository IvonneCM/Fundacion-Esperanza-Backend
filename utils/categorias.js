// Categorias de insumos (nivel C1 del codigo del Excel). No es una tabla: son los 2 primeros
// digitos de `insumo.codigo` (design.md 13.2). Para agregar una categoria se agrega una linea aqui.
export const CATEGORIAS = [
  {
    codigo: '01',
    nombre: 'Artículos comestibles secos'
  },
  {
    codigo: '02',
    nombre: 'Artículos de limpieza general'
  },
  {
    codigo: '03',
    nombre: 'Artículos de higiene personal'
  },
  {
    codigo: '04',
    nombre: 'Material de ferretería y herramientas'
  }
];

export const CODIGOS_CATEGORIA = CATEGORIAS.map((categoria) => categoria.codigo);

export const esCategoriaValida = (codigo) => CODIGOS_CATEGORIA.includes(String(codigo));

// Categoria de un insumo a partir de su codigo de 4 digitos (o de un producto de 7).
export const categoriaDeCodigo = (codigo) => {
  const prefijo = String(codigo ?? '').slice(0, 2);

  return CATEGORIAS.find((categoria) => categoria.codigo === prefijo) ?? null;
};

export default {
  CATEGORIAS,
  CODIGOS_CATEGORIA,
  esCategoriaValida,
  categoriaDeCodigo
};
