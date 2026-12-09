import { db } from '../utils/admin';

/**
 * Módulo SENA · ¿la postulación pertenece a una solicitud de APRENDIZ?
 *
 * Siempre se decide por la VACANTE (`es_aprendiz`), nunca por la marca de la
 * postulación: un cliente puede crear postulaciones con cualquier campo, pero no
 * vacantes de aprendiz (las crea solo `crearSolicitudAprendiz`). La copia en la
 * postulación es solo para filtros de la interfaz.
 */
export async function postulacionEsAprendiz(post: Record<string, unknown>): Promise<boolean> {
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
