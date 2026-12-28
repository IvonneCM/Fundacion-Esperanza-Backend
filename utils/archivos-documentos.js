import path from 'node:path';

// Reglas compartidas de archivos y codigos de documentos (design.md §8.11 y §14.8).
export const EXTENSIONES_PERMITIDAS = ['jpg', 'jpeg', 'png', 'pdf'];

export const EXTENSION_POR_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf'
};

export const MAXIMO_CODIGO = 30;

export const sanearCodigo = (codigo) => {
  return String(codigo)
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '-');
};

export const obtenerExtension = (archivo) => {
  const extension = path.extname(archivo.originalname).replace('.', '').toLowerCase();

  if (EXTENSIONES_PERMITIDAS.includes(extension)) {
    return extension;
  }

  return EXTENSION_POR_MIME[archivo.mimetype];
};

export default {
  EXTENSIONES_PERMITIDAS,
  EXTENSION_POR_MIME,
  MAXIMO_CODIGO,
  sanearCodigo,
  obtenerExtension
};
