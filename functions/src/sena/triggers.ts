import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentWritten,
} from 'firebase-functions/v2/firestore';
import { db } from '../utils/admin';
import { enviarConGmail } from '../notificaciones/enviarConGmail';
import { archivosDe } from '../portal/registrarDocumentoCarpetaPortal';
import { tokenVigente } from '../portal/tokenVigente';
import {
  APP_URL,
  FROM_SENA,
  botonHtml,
  esc,
  htmlSena,
  isoBogota,
  leerConfigSena,
  tsAIso,
} from './comun';
import { fechaFinContratoIso } from './calculos';
import { postulacionEsAprendiz } from './esAprendiz';
import { CLAVES_CONTRATACION_APRENDIZ, leerTutor } from './portalAprendiz';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

/**
 * onPostulacionAprendizMarca · copia la marca `es_aprendiz` de la vacante a cada
 * postulación nueva (y al candidato), para que el portal, la carpeta y los
 * filtros sepan que es un aprendiz sin volver a leer la vacante.
 */
export const onPostulacionAprendizMarca = onDocumentCreated(
  { document: 'postulaciones/{postId}', region: 'us-central1' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const p = snap.data() as Record<string, unknown>;
    // La fuente de verdad es la VACANTE (un cliente no puede crear vacantes de
    // aprendiz). Una postulación que llegue marcada sin serlo se desmarca.
    const esAprendiz = await postulacionEsAprendiz(p);
    if (!esAprendiz) {
      if (p.es_aprendiz === true) await snap.ref.update({ es_aprendiz: false });
      return;
    }
    if (p.es_aprendiz !== true) await snap.ref.update({ es_aprendiz: true });
    const candidatoId = String(p.candidato_id ?? '').trim();
    if (candidatoId) {
      // update (no set): no crea candidatos fantasma si el id no existe.
      await db
        .collection('candidatos')
        .doc(candidatoId)
        .update({ es_aprendiz: true })
        .catch((e) => logger.warn('[sena] no se pudo marcar el candidato', { candidatoId, e: String(e) }));
    }
  },
);

/** Id estable del aprendiz que nace de una contratación en la plataforma. */
export const idAprendizDePostulacion = (postId: string) => `post_${postId}`;

/**
 * onPostulacionAprendizContratado · cuando una postulación de una solicitud de
 * aprendiz llega a `contratado`, crea su registro de seguimiento en
 * `aprendices` (etapas, fechas, meses de contrato, tutor…) y, si la solicitud
 * era un reemplazo, marca el cupo del aprendiz anterior como cubierto (cierra la
 * mora). Si después se registra/corrige la fecha de vinculación, la sincroniza
 * mientras las analistas no hayan fijado la fecha a mano.
 */
export const onPostulacionAprendizContratado = onDocumentUpdated(
  { document: 'postulaciones/{postId}', region: 'us-central1' },
  async (event) => {
    const before = event.data?.before.data() as Record<string, unknown> | undefined;
    const after = event.data?.after.data() as Record<string, unknown> | undefined;
    if (!before || !after) return;
    const postId = event.params.postId;

    const llegoContratado = before.estado !== 'contratado' && after.estado === 'contratado';
    const fechaAntes = (before.fecha_vinculacion as Timestamp | undefined)?.toMillis?.() ?? null;
    const fechaDespues = (after.fecha_vinculacion as Timestamp | undefined)?.toMillis?.() ?? null;
    const cambioFecha = after.estado === 'contratado' && fechaAntes !== fechaDespues;
    const cambioTutor =
      JSON.stringify(before.aprendiz_tutor ?? null) !== JSON.stringify(after.aprendiz_tutor ?? null);
    if (!llegoContratado && !cambioFecha && !cambioTutor) return;
    if (!(await postulacionEsAprendiz(after))) return;

    const apRef = db.collection('aprendices').doc(idAprendizDePostulacion(postId));

    // Sincronizaciones sobre un aprendiz que ya existe.
    if (!llegoContratado) {
      const ap = await apRef.get();
      if (!ap.exists) return;
      const patch: Record<string, unknown> = {};
      const a = ap.data() ?? {};
      if (cambioFecha && a.fecha_ingreso_origen !== 'manual') {
        const ingreso = tsAIso(after.fecha_vinculacion);
        if (ingreso) {
          patch.fecha_ingreso = ingreso;
          const meses = Number(a.meses_contrato);
          if (Number.isFinite(meses) && meses > 0 && a.fecha_fin_origen !== 'manual') {
            patch.fecha_fin_contrato = fechaFinContratoIso(ingreso, meses);
          }
          if (a.etapa_actual === 'productiva' && !a.fecha_inicio_productiva) patch.fecha_inicio_productiva = ingreso;
        }
      }
      if (cambioTutor) {
        const t = leerTutor(after.aprendiz_tutor);
        if (t) patch.tutor = t;
      }
      if (Object.keys(patch).length) {
        patch.actualizado_en = FieldValue.serverTimestamp();
        patch.actualizado_por = 'system';
        await apRef.update(patch);
      }
      return;
    }

    const existe = await apRef.get();
    if (existe.exists) return; // idempotente

    const vacanteId = String(after.vacante_id ?? '');
    const vac = vacanteId ? ((await db.collection('vacantes').doc(vacanteId).get()).data() ?? {}) : {};
    const candidatoId = String(after.candidato_id ?? '');
    const cand = candidatoId
      ? ((await db.collection('candidatos').doc(candidatoId).get()).data() ?? {})
      : {};
    const perfil = (cand.perfil_aprendiz ?? {}) as Record<string, unknown>;

    const ingreso = tsAIso(after.fecha_vinculacion);
    const meses = Number(vac.duracion_meses_aprendiz) || null;
    const etapa =
      String(perfil.etapa ?? '') ||
      (vac.etapa_aprendiz === 'lectiva' || vac.etapa_aprendiz === 'productiva' ? String(vac.etapa_aprendiz) : '');
    const nombre =
      `${String(cand.nombres ?? '').trim()} ${String(cand.apellidos ?? '').trim()}`.trim() ||
      String(after.candidato_nombre ?? '').trim();

    const ahora = FieldValue.serverTimestamp();
    const doc: Record<string, unknown> = {
      id: apRef.id,
      origen: 'plataforma',
      nombre_completo: nombre,
      documento_tipo: cand.documento_tipo ?? null,
      documento_numero: String(cand.documento_numero ?? '') || null,
      email: String(cand.email ?? after.candidato_email ?? ''),
      telefono: String(cand.telefono ?? after.candidato_telefono ?? ''),
      tipo_aprendiz: String(vac.tipo_aprendiz ?? perfil.tipo ?? 'sena'),
      empresa_codigo: String(vac.empresa_codigo ?? ''),
      empresa_nombre: String(vac.empresa_nombre ?? ''),
      empresa_servicio_codigo: String(vac.empresa_servicio_codigo ?? '') || String(vac.empresa_codigo ?? ''),
      empresa_servicio_nombre: String(vac.empresa_servicio_nombre ?? '') || String(vac.empresa_nombre ?? ''),
      sede_codigo: String(vac.sede_codigo ?? ''),
      sede_nombre: String(vac.sede_nombre ?? ''),
      unidad_id: String(vac.unidad_id ?? ''),
      unidad_nombre: String(vac.unidad_nombre ?? ''),
      lider_uid: String(vac.lider_uid ?? ''),
      lider_nombre: String(vac.lider_nombre ?? ''),
      analista_uid: String(vac.analista_uid ?? after.analista_uid ?? '') || null,
      analista_nombre: String(vac.analista_nombre ?? '') || null,
      institucion_id: String(perfil.institucion_id ?? '') || null,
      institucion_nombre: String(perfil.institucion_nombre ?? '') || (vac.tipo_aprendiz === 'sena' ? 'SENA' : ''),
      programa: String(perfil.programa ?? '') || String(vac.programa_aprendiz ?? ''),
      ficha: String(perfil.ficha ?? ''),
      nivel_formacion: String(perfil.nivel_formacion ?? vac.nivel_formacion ?? ''),
      etapa_actual: etapa || null,
      fecha_inicio_lectiva: null,
      fecha_fin_lectiva: null,
      fecha_inicio_productiva: etapa === 'productiva' ? ingreso : null,
      fecha_fin_productiva: null,
      fecha_ingreso: ingreso,
      fecha_ingreso_origen: ingreso ? 'vinculacion' : null,
      meses_contrato: meses,
      fecha_fin_contrato: ingreso && meses ? fechaFinContratoIso(ingreso, meses) : null,
      fecha_fin_origen: ingreso && meses ? 'calculada' : null,
      estado: 'activo',
      fecha_retiro: null,
      motivo_retiro: null,
      observacion_retiro: '',
      reemplazo: null,
      reemplaza_a_nombre: String(vac.reemplaza_a_nombre ?? ''),
      reemplaza_aprendiz_id: String(vac.reemplaza_aprendiz_id ?? '') || null,
      cupo_cubre: String(vac.cupo_cubre ?? ''),
      tutor: leerTutor(after.aprendiz_tutor),
      contacto_aval: perfil.contacto_aval ?? null,
      instructor: perfil.instructor ?? null,
      salario: Number(vac.salario_base) || null,
      vacante_id: vacanteId || null,
      vacante_consecutivo: String(vac.consecutivo ?? after.vacante_consecutivo ?? ''),
      postulacion_id: postId,
      candidato_id: candidatoId || null,
      ultima_bitacora: null,
      recordatorio_reemplazo_enviado_en: null,
      creado_en: ahora,
      creado_por: 'system',
      actualizado_en: ahora,
      actualizado_por: 'system',
    };

    const batch = db.batch();
    // create (no set): si el evento llega dos veces, el segundo commit falla
    // entero y no duplica el historial ni el reemplazo.
    batch.create(apRef, doc);
    batch.set(apRef.collection('historial').doc(), {
      tipo: 'ingreso',
      texto:
        `Contratado desde la solicitud ${doc.vacante_consecutivo || ''}` +
        (ingreso ? ` · ingreso ${ingreso}` : ' · falta registrar la fecha de vinculación') +
        (doc.cupo_cubre ? `\nCupo que cubre: ${String(doc.cupo_cubre)}` : ''),
      creado_en: ahora,
      creado_por: 'system',
      creado_por_nombre: 'Plataforma',
    });

    const remId = String(vac.reemplaza_aprendiz_id ?? '').trim();
    if (remId) {
      const remRef = db.collection('aprendices').doc(remId);
      const rem = await remRef.get();
      const remReemplazo = (rem.data()?.reemplazo ?? {}) as Record<string, unknown>;
      // Si otro aprendiz ya cubrió ese cupo, no se le cambia la fecha de cobertura.
      const yaCubiertoPorOtro = remReemplazo.estado === 'cubierto' && !!remReemplazo.aprendiz_id && remReemplazo.aprendiz_id !== apRef.id;
      if (rem.exists && !yaCubiertoPorOtro) {
        batch.set(
          remRef,
          {
            reemplazo: {
              ...((rem.data()?.reemplazo ?? {}) as Record<string, unknown>),
              requerido: true,
              estado: 'cubierto',
              aprendiz_id: apRef.id,
              aprendiz_nombre: nombre,
              cubierto_en: ingreso ?? isoBogota(new Date()),
              vacante_id: vacanteId,
            },
            actualizado_en: ahora,
            actualizado_por: 'system',
          },
          { merge: true },
        );
        batch.set(remRef.collection('historial').doc(), {
          tipo: 'reemplazo_cubierto',
          texto: `Reemplazo contratado: ${nombre} (${String(doc.vacante_consecutivo ?? '')}).`,
          creado_en: ahora,
          creado_por: 'system',
          creado_por_nombre: 'Plataforma',
        });
      }
    }
    try {
      await batch.commit();
    } catch (e) {
      if ((e as { code?: number }).code === 6) return; // ALREADY_EXISTS: evento repetido
      throw e;
    }

    // El candidato sale de la bolsa: ya está vinculado.
    if (candidatoId) {
      await db
        .collection('candidatos')
        .doc(candidatoId)
        .set(
          {
            es_aprendiz: true,
            bolsa_aprendiz: { estado: 'vinculado', actualizado_en: FieldValue.serverTimestamp() },
          },
          { merge: true },
        )
        .catch(() => undefined);
    }
    logger.info('[sena] aprendiz creado desde contratación', { postId, aprendizId: apRef.id });
  },
);

/**
 * onDocContratacionAprendiz · Guía, paso 6: cuando GH sube el contrato de
 * aprendizaje, la ARL o una afiliación, el aprendiz recibe un correo para verlo
 * y descargarlo en su portal. Un correo por archivo nuevo (deduplicado por
 * número de archivos ya avisados).
 */
export const onDocContratacionAprendiz = onDocumentWritten(
  {
    document: 'documentos_candidato/{docId}',
    region: 'us-central1',
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async (event) => {
    const after = event.data?.after?.data() as Record<string, unknown> | undefined;
    if (!after) return;
    const clave = String(after.clave ?? '');
    if (!(CLAVES_CONTRATACION_APRENDIZ as readonly string[]).includes(clave)) return;
    const n = archivosDe(after).filter((a) => a.url).length;
    const avisados = Number(after.aviso_aprendiz_archivos ?? 0);
    if (n <= avisados) return;

    const postId = String(after.postulacion_id ?? '');
    if (!postId) return;
    const pSnap = await db.collection('postulaciones').doc(postId).get();
    const post = (pSnap.data() ?? {}) as Record<string, unknown>;
    if (!(await postulacionEsAprendiz(post))) return;

    // Marca primero (idempotencia ante reintentos) y luego avisa.
    await event.data!.after!.ref.update({ aviso_aprendiz_archivos: n });

    const email = String(post.candidato_email ?? '').trim();
    const token = String(post.portal_token ?? '').trim();
    if (!email || !token) {
      logger.info('[sena] doc de contratación sin correo o sin portal; no se avisa', { postId, clave });
      return;
    }
    const t = await db.collection('portal_candidato_tokens').doc(token).get();
    if (!t.exists || !tokenVigente(t.data() ?? {})) {
      logger.info('[sena] portal vencido; no se avisa el documento', { postId, clave });
      return;
    }
    const nombres = String(post.candidato_nombre ?? '').split(' ')[0] || 'aprendiz';
    const doc =
      clave === 'contrato_trabajo'
        ? 'tu contrato de aprendizaje'
        : clave === 'afiliacion_arl'
          ? 'tu afiliación a la ARL'
          : clave === 'afiliacion_eps'
            ? 'tu afiliación a la EPS'
            : 'tu afiliación a la caja de compensación';
    try {
      await enviarConGmail({
        from: FROM_SENA,
        to: [email],
        subject: `Ya puedes descargar ${doc}`,
        html: htmlSena(
          `<p>Hola ${esc(nombres)},</p>` +
            `<p>Gestión Humana cargó <strong>${esc(doc)}</strong>. Entra a tu portal para verlo, descargarlo y, si lo necesitas, enviarlo a tu institución con un clic.</p>` +
            botonHtml(`${APP_URL}/portal/${token}`, 'Ir a mi portal'),
          'Tienes un documento nuevo en tu portal',
        ),
      });
    } catch (e) {
      logger.error('[sena] no se pudo avisar el documento al aprendiz', { postId, clave, e: String(e) });
    }
  },
);

// ── Resumen público (vista del líder) ───────────────────────────────────────

/**
 * Los líderes no leen la colección `aprendices` completa (solo los suyos), pero
 * su vista muestra cuántos aprendices tiene su unidad y los cupos universitarios
 * abiertos. Este resumen (sin datos personales) lo mantiene el servidor en
 * `sena_config/resumen_publico`.
 */
export async function recalcularResumenSena(): Promise<void> {
  const cfg = await leerConfigSena();
  const snap = await db.collection('aprendices').where('estado', '==', 'activo').get();
  const porEmpresa: Record<string, { activos: number; sena: number; universitarios: number }> = {};
  const porUnidad: Record<string, { unidad_nombre: string; empresa_codigo: string; activos: number; universitarios: number }> = {};
  for (const d of snap.docs) {
    const a = d.data() as Record<string, unknown>;
    const emp = String(a.empresa_codigo ?? '') || 'SIN';
    const uni = String(a.unidad_id ?? '') || 'SIN';
    const univ = a.tipo_aprendiz === 'universitario';
    porEmpresa[emp] ??= { activos: 0, sena: 0, universitarios: 0 };
    porEmpresa[emp].activos += 1;
    if (univ) porEmpresa[emp].universitarios += 1;
    else porEmpresa[emp].sena += 1;
    porUnidad[uni] ??= {
      unidad_nombre: String(a.unidad_nombre ?? ''),
      empresa_codigo: String(a.empresa_servicio_codigo ?? a.empresa_codigo ?? ''),
      activos: 0,
      universitarios: 0,
    };
    porUnidad[uni].activos += 1;
    if (univ) porUnidad[uni].universitarios += 1;
  }
  const cuposUnidad: Record<string, { unidad_nombre: string; empresa_codigo: string; cupos: number; ocupados: number; abiertos: number }> = {};
  for (const [uid, c] of Object.entries(cfg.cupos_universitarios_unidad)) {
    const ocupados = porUnidad[uid]?.universitarios ?? 0;
    cuposUnidad[uid] = { ...c, ocupados, abiertos: Math.max(0, c.cupos - ocupados) };
  }
  const empresas: Record<string, unknown> = {};
  const codigos = new Set([...Object.keys(cfg.cuotas), ...Object.keys(porEmpresa)]);
  for (const emp of codigos) {
    const q = cfg.cuotas[emp] ?? { cuota: 0, compensacion: 0, cupos_universitarios: 0 };
    const e = porEmpresa[emp] ?? { activos: 0, sena: 0, universitarios: 0 };
    empresas[emp] = {
      cuota: q.cuota + q.compensacion,
      activos: e.activos,
      faltan: Math.max(0, q.cuota + q.compensacion - e.activos),
      cupos_universitarios: q.cupos_universitarios,
      universitarios: e.universitarios,
      cupos_universitarios_abiertos: Math.max(0, q.cupos_universitarios - e.universitarios),
    };
  }
  await db.collection('sena_config').doc('resumen_publico').set({
    empresas,
    unidades: porUnidad,
    cupos_universitarios_unidad: cuposUnidad,
    actualizado_en: FieldValue.serverTimestamp(),
  });
}

export const onAprendizResumen = onDocumentWritten(
  { document: 'aprendices/{apId}', region: 'us-central1' },
  async (event) => {
    const a = event.data?.before?.data() as Record<string, unknown> | undefined;
    const b = event.data?.after?.data() as Record<string, unknown> | undefined;
    const campos = ['estado', 'empresa_codigo', 'empresa_servicio_codigo', 'unidad_id', 'unidad_nombre', 'tipo_aprendiz'];
    if (a && b && campos.every((k) => a[k] === b[k])) return;
    await recalcularResumenSena();
  },
);

export const onConfigSenaResumen = onDocumentWritten(
  { document: 'sena_config/general', region: 'us-central1' },
  async (event) => {
    const a = event.data?.before?.data() as Record<string, unknown> | undefined;
    const b = event.data?.after?.data() as Record<string, unknown> | undefined;
    if (
      a &&
      b &&
      JSON.stringify(a.cuotas ?? null) === JSON.stringify(b.cuotas ?? null) &&
      JSON.stringify(a.cupos_universitarios_unidad ?? null) === JSON.stringify(b.cupos_universitarios_unidad ?? null)
    ) {
      return;
    }
    await recalcularResumenSena();
  },
);
