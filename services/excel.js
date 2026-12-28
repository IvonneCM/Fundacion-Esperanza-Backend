import ExcelJS from 'exceljs';

// Armado de archivos .xlsx (design.md §14.9). Toda la integracion con exceljs vive aqui.

const ANCHO_POR_DEFECTO = 18;
const ANCHO_MAXIMO = 60;

// Un texto que empieza con = + - @ lo interpreta Excel como formula. Los datos vienen de OCR y de
// personas, asi que se escapan para que una celda nunca ejecute nada al abrirse.
const protegerCelda = (valor) => {
  if (typeof valor === 'string' && /^[=+\-@\t\r]/.test(valor)) {
    return `'${valor}`;
  }

  return valor ?? '';
};

// `hojas` es un arreglo de { nombre, columnas: [{ encabezado, ancho? }], filas: [[valor, ...]] }.
// Devuelve el libro como Buffer, sin tocar el disco.
export const armarLibro = async (hojas) => {
  const libro = new ExcelJS.Workbook();

  libro.creator = 'Fundacion Nuestra Esperanza';
  libro.created = new Date();

  for (const hoja of hojas) {
    // Excel limita el nombre de la hoja a 31 caracteres.
    const sheet = libro.addWorksheet(hoja.nombre.slice(0, 31));

    sheet.columns = hoja.columnas.map((columna) => ({
      header: columna.encabezado,
      width: Math.min(columna.ancho ?? ANCHO_POR_DEFECTO, ANCHO_MAXIMO)
    }));

    const encabezado = sheet.getRow(1);

    encabezado.font = { bold: true };
    encabezado.alignment = { vertical: 'middle', wrapText: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    for (const fila of hoja.filas) {
      sheet.addRow(fila.map(protegerCelda));
    }

    if (hoja.columnas.length > 0 && hoja.filas.length > 0) {
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: hoja.columnas.length }
      };
    }
  }

  return libro.xlsx.writeBuffer();
};

export default {
  armarLibro
};
