import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from '../utils/admin';
import { AdjuntoCorreo, enviarConGmail } from '../notificaciones/enviarConGmail';
import { asegurarPortalEscribible } from '../portal/portalEscribible';
import { tokenVigente } from '../portal/tokenVigente';
import { verificarCedula } from '../portal/verificarCedula';
import { FROM_SENA, ROLES_SENA, esc, htmlSena, nombreUsuario } from './comun';
import { postulacionEsAprendiz } from './esAprendiz';
import { CLAVES_CONTRATACION_APRENDIZ, TutorAprendiz, documentosContratacion } from './portalAprendiz';
import { idAprendizDePostulacion } from './triggers';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Tope de envíos a la institución por postulación (evita usar el portal como relé de spam). */
const MAX_ENVIOS_DIA = 5;
const MIN_MINUTOS_ENTRE_ENVIOS = 5;
/** Gmail admite ~25 MB por correo; por encima se mandan enlaces. */
const MAX_BYTES_ADJUNTOS = 18 * 1024 * 1024;

function s(v: unknown, max = 160): string {
  return String(v ?? '').trim().slice(0, max);
}

function leerTutorInput(d: Record<string, unknown>): TutorAprendiz {
  const tutor = {
    nombre: s(d.nombre, 120),
    telefono: s(d.telefono, 30).replace(/[^\d+()\s-]/g, ''),
    correo: s(d.correo, 160).toLowerCase(),
  };
  if (tutor.nombre.length < 3) throw new HttpsError('invalid-argument', 'Escribe el nombre de tu tutor.');
  if (tutor.telefono.replace(/\D/g, '').length < 7) {
    throw new HttpsError('invalid-argument', 'Escribe un teléfono válido de tu tutor.');
  }
  if (tutor.correo && !EMAIL_RE.test(tutor.correo)) {
    throw new HttpsError('invalid-argument', 'El correo del tutor no es válido.');
  }
  return tutor;
}

/** Valida token + cédula del portal y que la postulación sea de un aprendiz. */
async function abrirPortalAprendiz(token: string, cedula: string) {
  if (!/^[A-Za-z0-9]{8,12}$/.test(token)) throw new HttpsError('not-found', 'Token inválido.');
  const tokenRef = db.collection('portal_candidato_tokens').doc(token);
  const tSnap = await tokenRef.get();
  if (!tSnap.exists) throw new HttpsError('not-found', 'Token no encontrado.');
  const t = tSnap.data() as Record<string, unknown>;
  if (!tokenVigente(t)) {
    throw new HttpsError(
      'failed-precondition',
      'El enlace expiró o fue revocado. Pídele al equipo de Atracción que te reenvíe tu portal.',
    );
  }
  const ced = await verificarCedula(tokenRef, cedula);
  if (!ced.ok) {
    if (ced.bloqueado) throw new HttpsError('resource-exhausted', 'Demasiados intentos. Intenta de nuevo más tarde.');
    throw new HttpsError('permission-denied', 'Verifica tu número de cédula para continuar.');
  }
  const { postulacionId, postulacion } = await asegurarPortalEscribible(t);
  if (!(await postulacionEsAprendiz(postulacion))) {
    throw new HttpsError('failed-precondition', 'Esta opción es solo para aprendices.');
  }
  return { postulacionId, postulacion };
}

/**
 * registrarTutorPortal · Guía, paso 4: una vez asignado, el aprendiz registra el
 * nombre y el teléfono de su tutor (y su correo, para el envío de documentos).
 */
export const registrarTutorPortal = onCall({ region: 'us-central1' }, async (req) => {
  const token = s(req.data?.token, 20);
  const cedula = s(req.data?.cedula, 20);
  const tutor = leerTutorInput((req.data?.tutor ?? {}) as Record<string, unknown>);
  const { postulacionId } = await abrirPortalAprendiz(token, cedula);

  await db.collection('postulaciones').doc(postulacionId).update({
    aprendiz_tutor: { ...tutor, registrado_en: FieldValue.serverTimestamp() },
    actualizado_en: FieldValue.serverTimestamp(),
    actualizado_por: 'portal_candidato',
  });
  // Si ya es aprendiz activo, el trigger de la postulación sincroniza el tutor.
  logger.info('[sena] tutor registrado desde el portal', { postulacionId });
  return { ok: true as const, tutor };
});

// ── Envío de documentos a la institución ────────────────────────────────────

/** Ruta del objeto de Storage a partir de su URL de descarga. */
function rutaStorageDeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/o\/([^/?]+)$/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

async function enviarDocsCore(args: {
  postulacionId: string;
  post: Record<string, unknown>;
  para: string;
  cc?: string[];
  replyTo?: string;
  mensaje?: string;
  enviadoPor: string;
}): Promise<{ enviados: number; adjuntos: boolean }> {
  const { postulacionId, post, para } = args;
  const postRef = db.collection('postulaciones').doc(postulacionId);
  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

  const docs = await db
    .collection('documentos_candidato')
    .where('postulacion_id', '==', postulacionId)
    .get();
  const porClave: Record<string, Record<string, unknown>> = {};
  for (const d of docs.docs) {
    const x = d.data() as Record<string, unknown>;
    const clave = String(x.clave ?? '');
    if ((CLAVES_CONTRATACION_APRENDIZ as readonly string[]).includes(clave)) porClave[clave] = x;
  }
  const lista = documentosContratacion(porClave);
  if (!lista.length) {
    throw new HttpsError('failed-precondition', 'Gestión Humana aún no ha cargado el contrato ni las afiliaciones.');
  }

  // Anti-abuso: pocos envíos por día y separados en el tiempo. El cupo se
  // RESERVA en una transacción antes de enviar, para que varias llamadas en
  // paralelo no manden varios correos.
  const enviosHoy = await db.runTransaction(async (tx) => {
    const p = await tx.get(postRef);
    const envio = (p.data()?.aprendiz_envio_institucion ?? {}) as Record<string, unknown>;
    const ultimo = (envio.enviado_en as Timestamp | undefined)?.toMillis?.() ?? 0;
    if (ultimo && Date.now() - ultimo < MIN_MINUTOS_ENTRE_ENVIOS * 60_000) {
      throw new HttpsError('resource-exhausted', 'Ya enviaste los documentos hace un momento. Intenta de nuevo en unos minutos.');
    }
    const n = envio.dia === hoy ? Number(envio.envios_dia ?? 0) : 0;
    if (n >= MAX_ENVIOS_DIA) {
      throw new HttpsError('resource-exhausted', 'Llegaste al máximo de envíos de hoy. Intenta mañana.');
    }
    tx.update(postRef, {
      aprendiz_envio_institucion: {
        ...envio,
        enviado_en: Timestamp.now(),
        dia: hoy,
        envios_dia: n + 1,
        en_curso: true,
      },
    });
    return n + 1;
  });

  // Adjunta los archivos (no expone enlaces permanentes); si algo falla o pesa
  // demasiado, manda los enlaces.
  const adjuntos: AdjuntoCorreo[] = [];
  let total = 0;
  let usarEnlaces = false;
  const bucket = getStorage().bucket();
  for (const d of lista) {
    for (const a of d.archivos) {
      const ruta = rutaStorageDeUrl(a.url);
      if (!ruta) {
        usarEnlaces = true;
        break;
      }
      try {
        const [buf] = await bucket.file(ruta).download();
        total += buf.length;
        if (total > MAX_BYTES_ADJUNTOS) {
          usarEnlaces = true;
          break;
        }
        adjuntos.push({ filename: a.nombre || `${d.clave}.pdf`, content: buf });
      } catch (e) {
        logger.warn('[sena] no se pudo adjuntar; se envían enlaces', { postulacionId, e: String(e) });
        usarEnlaces = true;
        break;
      }
    }
    if (usarEnlaces) break;
  }

  const nombre = s(post.candidato_nombre, 120) || 'el aprendiz';
  let empresa = '';
  const vacanteId = s(post.vacante_id, 80);
  if (vacanteId) {
    const v = (await db.collection('vacantes').doc(vacanteId).get()).data() ?? {};
    empresa = s(v.empresa_nombre, 120);
  }
  const listaHtml = lista
    .map((d) =>
      usarEnlaces
        ? `<li>${esc(d.nombre)}: ${d.archivos
            .map((a, i) => `<a href="${esc(a.url)}">${esc(a.nombre || `archivo ${i + 1}`)}</a>`)
            .join(', ')}</li>`
        : `<li>${esc(d.nombre)}</li>`,
    )
    .join('');
  const cuerpo =
    `<p>Buen día,</p>` +
    `<p>Compartimos los documentos de vinculación de <strong>${esc(nombre)}</strong>` +
    (empresa ? ` con <strong>${esc(empresa)}</strong>` : '') +
    ` (Organización Equitel) para su registro en la institución:</p>` +
    `<ul>${listaHtml}</ul>` +
    (usarEnlaces ? '' : '<p>Los encuentras adjuntos a este correo.</p>') +
    (args.mensaje ? `<p>${esc(args.mensaje)}</p>` : '') +
    '<p>Cualquier inquietud, responde a este correo.</p>';

  await enviarConGmail({
    from: FROM_SENA,
    to: [para],
    cc: args.cc?.length ? args.cc : undefined,
    replyTo: args.replyTo,
    subject: `Documentos de vinculación · ${nombre}`,
    html: htmlSena(cuerpo, `Documentos de vinculación de ${nombre}`),
    attachments: usarEnlaces ? undefined : adjuntos,
  });

  const registro = {
    enviado_en: FieldValue.serverTimestamp(),
    a: para,
    por: args.enviadoPor,
    documentos: lista.map((d) => d.clave),
    dia: hoy,
    envios_dia: enviosHoy,
    en_curso: false,
  };
  await postRef.update({ aprendiz_envio_institucion: registro });
  const apRef = db.collection('aprendices').doc(idAprendizDePostulacion(postulacionId));
  const ap = await apRef.get();
  if (ap.exists) {
    await apRef.collection('historial').add({
      tipo: 'envio_institucion',
      texto: `Documentos enviados a la institución (${para}): ${lista.map((d) => d.nombre).join(', ')}.`,
      creado_en: FieldValue.serverTimestamp(),
      creado_por: args.enviadoPor,
      creado_por_nombre: args.enviadoPor === 'portal_candidato' ? 'El aprendiz (portal)' : '',
    });
  }
  return { enviados: lista.length, adjuntos: !usarEnlaces };
}

/**
 * enviarDocsInstitucionPortal · Guía, paso 6: el aprendiz envía con un clic su
 * contrato, ARL y afiliaciones al correo de su tutor/institución.
 */
export const enviarDocsInstitucionPortal = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    const token = s(req.data?.token, 20);
    const cedula = s(req.data?.cedula, 20);
    const { postulacionId, postulacion } = await abrirPortalAprendiz(token, cedula);
    const tutor = (postulacion.aprendiz_tutor ?? {}) as Record<string, unknown>;
    const para = s(tutor.correo, 160).toLowerCase();
    if (!EMAIL_RE.test(para)) {
      throw new HttpsError('failed-precondition', 'Primero registra el correo de tu tutor.');
    }
    const email = s(postulacion.candidato_email, 160);
    const r = await enviarDocsCore({
      postulacionId,
      post: postulacion,
      para,
      cc: EMAIL_RE.test(email) ? [email] : [],
      replyTo: EMAIL_RE.test(email) ? email : undefined,
      enviadoPor: 'portal_candidato',
    });
    logger.info('[sena] documentos enviados a la institución desde el portal', { postulacionId, ...r });
    return { ok: true as const, a: para, ...r };
  },
);

/** enviarDocsInstitucion · lo mismo, disparado por una analista desde el panel SENA. */
export const enviarDocsInstitucion = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
    const rol = String(req.auth.token.rol ?? '');
    if (![...ROLES_SENA, 'gh'].includes(rol)) throw new HttpsError('permission-denied', 'Rol no autorizado.');
    const postulacionId = s(req.data?.postulacion_id, 80);
    if (!postulacionId) throw new HttpsError('invalid-argument', 'Falta postulacion_id.');
    const pSnap = await db.collection('postulaciones').doc(postulacionId).get();
    if (!pSnap.exists) throw new HttpsError('not-found', 'La postulación no existe.');
    const post = pSnap.data() as Record<string, unknown>;
    if (!(await postulacionEsAprendiz(post))) throw new HttpsError('failed-precondition', 'No es un aprendiz.');

    let para = s(req.data?.para, 160).toLowerCase();
    if (!para) para = s(((post.aprendiz_tutor ?? {}) as Record<string, unknown>).correo, 160).toLowerCase();
    if (!EMAIL_RE.test(para)) throw new HttpsError('invalid-argument', 'Indica un correo válido de la institución.');
    const actor = await nombreUsuario(req.auth.uid);
    const r = await enviarDocsCore({
      postulacionId,
      post,
      para,
      cc: actor.email ? [actor.email] : [],
      replyTo: actor.email || undefined,
      mensaje: s(req.data?.mensaje, 800),
      enviadoPor: req.auth.uid,
    });
    logger.info('[sena] documentos enviados a la institución por staff', { postulacionId, uid: req.auth.uid, ...r });
    return { ok: true as const, a: para, ...r };
  },
);
