import { normalizarTexto } from './similitud-texto.js';
import {
  corregirNombre,
  corregirRuta,
  indicesFechasFueraDeOrden,
  parsearFecha
} from './ocr-tickets.js';

// Interpretacion de la hoja "Registro de almuerzos" (design.md §14.12). Son funciones puras: no tocan
// red, base ni disco. La columna NUM es el numero del paciente, no de la fila, asi que se ignora.

const COLUMNAS = [
  { campo: 'fecha', patron: /FECHA/ },
  { campo: 'apellido', patron: /APELLIDO/ },
  { campo: 'nombres', patron: /NOMBRES/ },
  { campo: 'cuidador', patron: /CUIDADOR|FAMILIAR/ },
  { campo: 'hospital', patron: /HOSPITAL/ },
  { campo: 'cantidad', patron: /CANTIDAD/ }
];

const OBLIGATORIAS = ['fecha', 'apellido', 'nombres', 'cantidad'];

const CANTIDAD_POR_DEFECTO = 1;
const CANTIDAD_MAXIMA = 50;

const limpiar = (texto) => String(texto ?? '').replace(/\s+/g, ' ').trim();

// Un guion, un trazo o una raya suelta no es un nombre: la fila no tiene dato en esa celda.
const tieneLetras = (texto) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(texto);

// Quita los signos sueltos que el OCR deja pegados a un nombre ("Kristel -", "'Shirley").
const textoDeNombre = (texto) => {
  if (!tieneLetras(texto)) {
    return '';
  }

  return texto
    .replace(/^[^A-Za-zÁÉÍÓÚÑáéíóúñ]+/, '')
    .replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ.)]+$/, '')
    .trim();
};

const mapearEncabezado = (fila) => {
  const columnas = {};

  fila.forEach((celda, indice) => {
    const texto = normalizarTexto(celda?.texto);

    for (const { campo, patron } of COLUMNAS) {
      if (columnas[campo] === undefined && patron.test(texto)) {
        columnas[campo] = indice;
        break;
      }
    }
  });

  return columnas;
};

// Elige la tabla que tenga una fila de encabezados con todas las columnas obligatorias.
export const encontrarTablaAlmuerzos = (tablas) => {
  let elegida = null;

  for (const tabla of tablas) {
    for (let indiceFila = 0; indiceFila < Math.min(tabla.length, 3); indiceFila += 1) {
      const columnas = mapearEncabezado(tabla[indiceFila]);
      const completa = OBLIGATORIAS.every((campo) => columnas[campo] !== undefined);

      if (completa && (!elegida || tabla.length > elegida.tabla.length)) {
        elegida = { tabla, indiceEncabezado: indiceFila, columnas };
      }
    }
  }

  return elegida;
};

// Filas de datos de la hoja. Se descartan las que no tienen apellido ni nombres: son los
// separadores de fecha ("2-03-26") y los totales del dia ("1/13") que la hoja trae a mano.
export const extraerFilasAlmuerzos = ({ tabla, indiceEncabezado, columnas }) => {
  const filas = [];

  for (let indice = indiceEncabezado + 1; indice < tabla.length; indice += 1) {
    const celdas = tabla[indice];
    const texto = (campo) => (columnas[campo] === undefined ? '' : limpiar(celdas[columnas[campo]]?.texto));

    const apellido = textoDeNombre(texto('apellido'));
    const nombres = textoDeNombre(texto('nombres'));

    if (!apellido && !nombres) {
      continue;
    }

    filas.push({
      fecha_leida: texto('fecha'),
      apellido_leido: apellido,
      nombres_leidos: nombres,
      cuidador_leido: textoDeNombre(texto('cuidador')),
      hospital_leido: textoDeNombre(texto('hospital')),
      cantidad_leida: texto('cantidad')
    });
  }

  return filas;
};

// Solo se acepta un entero solo. "2/12", "2 3" o un garabato son ambiguos: se deja 1 y se avisa.
export const interpretarCantidad = (texto) => {
  const limpio = limpiar(texto);

  if (/^\d{1,2}$/.test(limpio)) {
    const cantidad = Number(limpio);

    if (cantidad >= 1 && cantidad <= CANTIDAD_MAXIMA) {
      return { valor: cantidad, clara: true };
    }
  }

  return { valor: CANTIDAD_POR_DEFECTO, clara: false };
};

// `vocabulario` es el de construirVocabulario: palabras de nombres y "rutas" (aqui, hospitales).
export const construirFilasAlmuerzos = (crudas, vocabulario) => {
  const fechas = crudas.map((fila) => parsearFecha(fila.fecha_leida));
  const fueraDeOrden = indicesFechasFueraDeOrden(fechas);
  const conteo = new Map();

  const claves = crudas.map((fila, indice) => {
    const clave = `${normalizarTexto(fila.apellido_leido)}|${normalizarTexto(fila.nombres_leidos)}|${fechas[indice] ?? ''}`;

    conteo.set(clave, (conteo.get(clave) ?? 0) + 1);

    return clave;
  });

  return crudas.map((fila, indice) => {
    const apellido = corregirNombre(fila.apellido_leido, vocabulario);
    const nombres = corregirNombre(fila.nombres_leidos, vocabulario);
    const cuidador = corregirNombre(fila.cuidador_leido, vocabulario);
    const hospital = corregirRuta(fila.hospital_leido, vocabulario);
    const cantidad = interpretarCantidad(fila.cantidad_leida);
    const advertencias = [];

    if (!apellido.valor) {
      advertencias.push('Apellido no legible');
    }

    if (!nombres.valor) {
      advertencias.push('Nombres no legibles');
    }

    if (apellido.corregido) {
      advertencias.push(`Apellido corregido con los ya conocidos (leido: ${fila.apellido_leido})`);
    }

    if (nombres.corregido) {
      advertencias.push(`Nombres corregidos con los ya conocidos (leido: ${fila.nombres_leidos})`);
    }

    if (cuidador.corregido) {
      advertencias.push(`Cuidador corregido con los ya conocidos (leido: ${fila.cuidador_leido})`);
    }

    if (hospital.corregido) {
      advertencias.push(`Hospital corregido con los ya validados (leido: ${fila.hospital_leido})`);
    }

    if (!fechas[indice]) {
      advertencias.push(`Fecha no legible (leida: ${fila.fecha_leida || 'vacia'})`);
    } else if (fueraDeOrden.has(indice)) {
      advertencias.push(`Fecha fuera de orden (${fechas[indice]})`);
    }

    if (!cantidad.clara) {
      advertencias.push(`Cantidad no legible; se dejo ${CANTIDAD_POR_DEFECTO} (leida: ${fila.cantidad_leida || 'vacia'})`);
    }

    if (conteo.get(claves[indice]) > 1) {
      advertencias.push('Paciente repetido en la misma fecha');
    }

    return {
      fila_numero: indice + 1,
      fecha_almuerzo: fechas[indice],
      apellido_paciente: apellido.valor,
      nombres_paciente: nombres.valor ?? '',
      nombre_cuidador: cuidador.valor,
      hospital: hospital.valor,
      cantidad_almuerzos: cantidad.valor,
      advertencias
    };
  });
};

export default {
  encontrarTablaAlmuerzos,
  extraerFilasAlmuerzos,
  interpretarCantidad,
  construirFilasAlmuerzos
};
