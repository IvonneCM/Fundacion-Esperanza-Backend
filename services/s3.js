import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { bucket, s3 } from '../config/aws.js';

const EXPIRACION_POR_DEFECTO_SEGUNDOS = 900;

const leerExpiracion = () => {
  const valor = Number(process.env.S3_URL_EXPIRA_SEGUNDOS);

  if (!Number.isInteger(valor) || valor < 60) {
    return EXPIRACION_POR_DEFECTO_SEGUNDOS;
  }

  return valor;
};

export const EXPIRACION_URL_SEGUNDOS = leerExpiracion();

export const subirArchivo = async ({ clave, contenido, tipoContenido }) => {
  const comando = new PutObjectCommand({
    Bucket: bucket,
    Key: clave,
    Body: contenido,
    ContentType: tipoContenido
  });

  await s3.send(comando);

  return clave;
};

export const obtenerUrlFirmada = async (
  clave,
  expiraEn = EXPIRACION_URL_SEGUNDOS
) => {
  const comando = new GetObjectCommand({
    Bucket: bucket,
    Key: clave
  });

  return getSignedUrl(s3, comando, { expiresIn: expiraEn });
};

export const descargarArchivo = async (clave) => {
  const respuesta = await s3.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: clave
    })
  );

  const bytes = await respuesta.Body.transformToByteArray();

  return Buffer.from(bytes);
};

export const existeArchivo = async (clave) => {
  try {
    await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: clave
      })
    );

    return true;
  } catch (error) {
    if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
      return false;
    }

    throw error;
  }
};

// S3 no renombra: mover un objeto es copiarlo a la clave nueva y borrar la anterior.
export const copiarArchivo = async (claveOrigen, claveDestino) => {
  await s3.send(
    new CopyObjectCommand({
      Bucket: bucket,
      CopySource: encodeURI(`${bucket}/${claveOrigen}`),
      Key: claveDestino
    })
  );

  return claveDestino;
};

export const eliminarArchivo = async (clave) => {
  await s3.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: clave
    })
  );
};
