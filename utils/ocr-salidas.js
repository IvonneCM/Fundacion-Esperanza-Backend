import { normalizarTexto } from './similitud-texto.js';
import { corregirNombre, parsearFecha } from './ocr-tickets.js';

// Interpretacion de la hoja de ingresos y salidas (design.md §14.12). Son funciones puras: no tocan
// red, base ni disco. EDAD y PROCEDENCIA de la hoja no se guardan (ya estan en la ficha social).

const COLUMNAS = [
  { campo: 'nino', patron: /NINA|NINO/ },
  { campo: 'acompanante', patron: /ACOMPANANTE/ },
  { campo: 'ci', patron: /^C\.?\s?I\.?$/ },
  { campo: 'celular', patron: /CELULAR/ },
  { campo: 'ingreso', patron: /INGRESO/ },
  { campo: 'salida', patron: /SALIDA/ }
];

const OBLIGATORIAS = ['nino', 'acompanante', 'ingreso', 'salida'];

const MAXIMO_CI = 20;
const MAXIMO_CELULAR = 20;

const limpiar = (texto) => String(texto ?? '').replace(/\s+/g, ' ').trim();

const tieneLetras = (texto) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(texto);

// Quita los signos sueltos que el OCR deja pegados a un nombre.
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

export const encontrarTablaSalidas = (tablas) => {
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

// Filas con nombre de nino o de acompanante; las demas son renglones vacios del formulario.
export const extraerFilasSalidas = ({ tabla, indiceEncabezado, columnas }) => {
  const filas = [];

  for (let indice = indiceEncabezado + 1; indice < tabla.length; indice += 1) {
    const celdas = tabla[indice];
    const texto = (campo) => (columnas[campo] === undefined ? '' : limpiar(celdas[columnas[campo]]?.texto));

    const nino = textoDeNombre(texto('nino'));
    const acompanante = textoDeNombre(texto('acompanante'));

    if (!nino && !acompanante) {
      continue;
    }

    filas.push({
      nino_leido: nino,
      acompanante_leido: acompanante,
      ci_leido: texto('ci'),
      celular_leido: texto('celular'),
      ingreso_leido: texto('ingreso'),
      salida_leida: texto('salida')
    });
  }

  return filas;
};

// El CI boliviano son 5 a 10 digitos, a veces con un complemento de 1 o 2 letras ("1234567 1B").
const esCiPlausible = (ci) => /^\d{5,10}(\s?-?\s?[A-Za-z0-9]{1,2})?$/.test(ci);

// Un celular boliviano tiene 8 digitos.
const esCelularPlausible = (celular) => /^\d{8}$/.test(celular.replace(/\s/g, ''));

// Año que mas se repite entre las fechas de la hoja; sirve para detectar "20" leido en vez de "26".
const anioMasComun = (fechas) => {
  const conteo = new Map();

  for (const fecha of fechas) {
    if (fecha) {
      const anio = fecha.slice(0, 4);

      conteo.set(anio, (conteo.get(anio) ?? 0) + 1);
    }
  }

  let mejor = null;

  for (const [anio, veces] of conteo) {
    if (!mejor || veces > mejor.veces) {
      mejor = { anio, veces };
    }
  }

  return mejor?.anio ?? null;
};

export const construirFilasSalidas = (crudas, vocabulario) => {
  const ingresos = crudas.map((fila) => parsearFecha(fila.ingreso_leido));
  const salidas = crudas.map((fila) => parsearFecha(fila.salida_leida));
  const anioDeLaHoja = anioMasComun([...ingresos, ...salidas]);
  const conteo = new Map();

  const claves = crudas.map((fila, indice) => {
    const clave = `${normalizarTexto(fila.nino_leido)}|${ingresos[indice] ?? ''}`;

    conteo.set(clave, (conteo.get(clave) ?? 0) + 1);

    return clave;
  });

  return crudas.map((fila, indice) => {
    const nino = corregirNombre(fila.nino_leido, vocabulario);
    const acompanante = corregirNombre(fila.acompanante_leido, vocabulario);
    const ci = fila.ci_leido.slice(0, MAXIMO_CI);
    const celular = fila.celular_leido.slice(0, MAXIMO_CELULAR);
    const advertencias = [];

    if (!nino.valor) {
      advertencias.push('Nombre del nino no legible');
    }

    if (!acompanante.valor) {
      advertencias.push('Nombre del acompanante no legible');
    }

    if (nino.corregido) {
      advertencias.push(`Nombre del nino corregido con los ya conocidos (leido: ${fila.nino_leido})`);
    }

    if (acompanante.corregido) {
      advertencias.push(`Acompanante corregido con los ya conocidos (leido: ${fila.acompanante_leido})`);
    }

    if (ci && !esCiPlausible(ci)) {
      advertencias.push(`CI dudoso (leido: ${ci})`);
    }

    if (celular && !esCelularPlausible(celular)) {
      advertencias.push(`Celular dudoso (leido: ${celular})`);
    }

    if (!ingresos[indice]) {
      advertencias.push(`Fecha de ingreso no legible (leida: ${fila.ingreso_leido || 'vacia'})`);
    }

    if (fila.salida_leida && !salidas[indice]) {
      advertencias.push(`Fecha de salida no legible (leida: ${fila.salida_leida})`);
    }

    if (anioDeLaHoja && ingresos[indice] && !ingresos[indice].startsWith(anioDeLaHoja)) {
      advertencias.push(`El año del ingreso (${ingresos[indice].slice(0, 4)}) difiere del de la hoja (${anioDeLaHoja})`);
    }

    if (anioDeLaHoja && salidas[indice] && !salidas[indice].startsWith(anioDeLaHoja)) {
      advertencias.push(`El año de la salida (${salidas[indice].slice(0, 4)}) difiere del de la hoja (${anioDeLaHoja})`);
    }

    if (ingresos[indice] && salidas[indice] && salidas[indice] < ingresos[indice]) {
      advertencias.push('La salida es anterior al ingreso: revise las fechas');
    }

    if (conteo.get(claves[indice]) > 1) {
      advertencias.push('Nino repetido con la misma fecha de ingreso');
    }

    return {
      fila_numero: indice + 1,
      nombre_nino: nino.valor ?? '',
      nombre_acompanante: acompanante.valor,
      ci_acompanante: ci || null,
      celular_acompanante: celular || null,
      fecha_ingreso: ingresos[indice],
      fecha_salida: salidas[indice],
      advertencias
    };
  });
};

export default {
  encontrarTablaSalidas,
  extraerFilasSalidas,
  construirFilasSalidas
};
