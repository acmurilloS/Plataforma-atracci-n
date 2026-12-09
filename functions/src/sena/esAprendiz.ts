import { db } from '../utils/admin';

/**
 * Módulo SENA · ¿la postulación pertenece a una solicitud de APRENDIZ?
 *
 * La marca vive en la vacante (`es_aprendiz`) y se copia a la postulación
 * (`onPostulacionAprendizMarca`). Como red de seguridad, si la postulación aún
 * no la tiene, se consulta la vacante.
 */
export async function postulacionEsAprendiz(post: Record<string, unknown>): Promise<boolean> {
  if (post.es_aprendiz === true) return true;
  const vacanteId = String(post.vacante_id ?? '').trim();
  if (!vacanteId) return false;
  try {
    const v = await db.collection('vacantes').doc(vacanteId).get();
    return v.data()?.es_aprendiz === true;
  } catch {
    return false;
  }
}

/** Igual que `postulacionEsAprendiz` pero a partir del id de la postulación. */
export async function postulacionIdEsAprendiz(postulacionId: string): Promise<boolean> {
  if (!postulacionId) return false;
  const p = await db.collection('postulaciones').doc(postulacionId).get();
  if (!p.exists) return false;
  return postulacionEsAprendiz((p.data() ?? {}) as Record<string, unknown>);
}
