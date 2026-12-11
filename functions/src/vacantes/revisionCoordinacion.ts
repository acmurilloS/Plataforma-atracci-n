import { defineSecret } from 'firebase-functions/params';
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from '../utils/admin';
import { avisarCondicionesCultura } from './avisarCondicionesCultura';

/**
 * Revisión de coordinación ANTES del correo a Cultura y Desarrollo (pedido de
 * Karen, 11-dic): la solicitud que radica un líder (o GH) le llega primero a
 * coordinación, y a Diego le sale el correo para ajustar condiciones solo cuando
 * coordinación le da «Aprobar y enviar a Diego». Mientras tanto la vacante
 * lleva `revision_coordinacion_pendiente: true` y no aparece en la bandeja de GH.
 * Si la solicitud la crea coordinación o admin, ya está revisada y sale directo.
 *
 * Flujo que precisó Karen (11-dic): 1) primera revisión de Cultura y Desarrollo
 * (CyD = coordinación / admin en la plataforma): que la información esté completa
 * y correcta; 2) si hay inconsistencias, vuelve al líder para ajustes y la
 * corrección regresa a CyD; 3) cuando CyD la valida («Aprobar y enviar a Diego»)
 * le sale a Diego el correo para aprobar las condiciones salariales; 4) el botón
 * de aprobación queda habilitado tanto para CyD como para Diego.
 *
 *  - onVacanteCreate decide según el rol de quien la creó.
 *  - `enviarSolicitudACultura` (coordinación / admin): manda el correo a Diego y
 *    deja la revisión en la bitácora.
 *  - decidirSolicitudVacante: GH no decide una pendiente de coordinación; si
 *    coordinación la aprueba directo, también queda revisada.
 *  - reenviarSolicitudVacante: si coordinación la devolvió antes de enviarla, la
 *    corrección vuelve a coordinación, no a Diego.
 */

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

export const ROLES_COORDINACION = ['coordinador', 'admin'];

/**
 * Coordinación = coordinadores + admins ACTIVOS. Karen y Mari tienen cuenta
 * admin (no hay coordinadores activos en prod): mismo criterio que los avisos de
 * exámenes (`destinatariosExamen`).
 */
export async function uidsCoordinacion(): Promise<string[]> {
  const uids = new Set<string>();
  for (const rol of ROLES_COORDINACION) {
    const snap = await db.collection('usuarios').where('rol', '==', rol).where('activo', '==', true).get();
    snap.forEach((d) => uids.add(d.id));
  }
  return [...uids];
}

export async function nombreDe(uid: string, token: Record<string, unknown>): Promise<string> {
  try {
    const d = (await db.collection('usuarios').doc(uid).get()).data() ?? {};
    const n = `${String(d.nombre ?? '')} ${String(d.apellido ?? '')}`.trim();
    if (n) return n;
  } catch (e) {
    logger.warn('[revisionCoordinacion] no se pudo leer el nombre', { uid, e: String(e) });
  }
  return String(token.name ?? token.email ?? 'Usuario');
}

/** Rol de un usuario ('' si no existe o no se pudo leer). */
export async function rolDeUsuario(uid: string): Promise<string> {
  if (!uid) return '';
  try {
    return String((await db.collection('usuarios').doc(uid).get()).data()?.rol ?? '');
  } catch (e) {
    logger.warn('[revisionCoordinacion] no se pudo leer el rol', { uid, e: String(e) });
    return '';
  }
}

/**
 * Aviso a coordinación (campana + correo, vía onNotificacionCreate) de una
 * solicitud nueva que espera su revisión. Devuelve a cuántos les llegó.
 */
export async function avisarSolicitudPorRevisar(vacanteId: string): Promise<number> {
  const v = (await db.collection('vacantes').doc(vacanteId).get()).data() ?? {};
  const cargo = String(v.cargo_nombre ?? '').trim() || 'la vacante';
  const consecutivo = String(v.consecutivo ?? '').trim();
  const lider = String(v.lider_nombre ?? '').trim();
  const etiqueta = `${cargo}${consecutivo ? ` (${consecutivo})` : ''}`;
  const uids = await uidsCoordinacion();
  if (!uids.length) return 0;
  const batch = db.batch();
  for (const uid of uids) {
    batch.set(db.collection('notificaciones').doc(), {
      destinatario_uid: uid,
      tipo: 'generica',
      titulo: `Nueva solicitud por revisar · ${consecutivo || cargo}`,
      mensaje:
        `${lider || 'Un líder'} radicó la solicitud de ${etiqueta}.\n\n` +
        'Revísala en Aprobaciones. Si la información está completa y correcta, dale «Aprobar y ' +
        'enviar a Diego»: le llega el correo para aprobar las condiciones salariales. Si hay ' +
        'inconsistencias, recházala con el motivo para que el líder haga los ajustes.',
      link: '/aprobaciones-aval',
      vacante_id: vacanteId,
      leida: false,
      leida_en: null,
      creado_en: FieldValue.serverTimestamp(),
      creado_por: 'system',
      actualizado_en: FieldValue.serverTimestamp(),
      actualizado_por: 'system',
    });
  }
  await batch.commit();
  return uids.length;
}

/** «Aprobar y enviar a Diego»: coordinación revisó la solicitud. */
export const enviarSolicitudACultura = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
    const uid = req.auth.uid;
    const token = req.auth.token as Record<string, unknown>;
    if (!ROLES_COORDINACION.includes(String(token.rol ?? ''))) {
      throw new HttpsError(
        'permission-denied',
        'Solo Cultura y Desarrollo (coordinación) puede validar las solicitudes y enviarlas a Diego.',
      );
    }
    const vacanteId = String(req.data?.vacante_id ?? '').trim();
    if (!vacanteId) throw new HttpsError('invalid-argument', 'Falta la vacante.');

    const ref = db.collection('vacantes').doc(vacanteId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'La solicitud no existe.');
    const v = snap.data() ?? {};
    const estado = String(v.estado ?? '');
    if (estado !== 'borrador') {
      throw new HttpsError(
        'failed-precondition',
        estado === 'devuelta'
          ? 'La solicitud está devuelta al líder; cuando la corrija vuelve a tu revisión.'
          : 'Esta solicitud ya no está pendiente de aprobación. Recarga la página.',
      );
    }
    if (v.revision_coordinacion_pendiente !== true) {
      throw new HttpsError('failed-precondition', 'Esta solicitud ya se le envió a Diego. Recarga la página.');
    }

    // Primero el correo: si no sale, la solicitud sigue pendiente y se reintenta.
    const nombre = await nombreDe(uid, token);
    const r = await avisarCondicionesCultura(vacanteId, { validadaPor: nombre });
    if (r.estado !== 'enviado' && r.estado !== 'omitido_ya_enviado') {
      logger.error('[revisionCoordinacion] el correo a Diego no salió', { vacanteId, estado: r.estado, error: r.error });
      throw new HttpsError('internal', 'No se pudo enviar el correo a Diego. Inténtalo de nuevo en un momento.');
    }

    const ahora = FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.update(ref, {
      revision_coordinacion_pendiente: false,
      revisada_coordinacion_en: ahora,
      revisada_coordinacion_por: uid,
      revisada_coordinacion_por_nombre: nombre,
      actualizado_en: ahora,
      actualizado_por: uid,
    });
    const nov = db.collection('vacante_novedades').doc();
    batch.set(nov, {
      id: nov.id,
      vacante_id: vacanteId,
      vacante_consecutivo: String(v.consecutivo ?? '').trim(),
      tipo: 'revision_coordinacion',
      motivo: `Revisada y validada por ${nombre} (Cultura y Desarrollo). Se envió a Diego para la aprobación de condiciones salariales.`,
      estado_anterior: 'borrador',
      estado_nuevo: 'borrador',
      registrado_por_nombre: nombre,
      creado_en: ahora,
      creado_por: uid,
      actualizado_en: ahora,
      actualizado_por: uid,
    });
    await batch.commit();

    logger.info('[revisionCoordinacion] enviada a Cultura', { vacanteId, uid, correo: r.estado });
    return { ok: true as const, correo: r.estado };
  },
);
