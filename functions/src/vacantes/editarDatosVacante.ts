import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from '../utils/admin';
import { formatearConsecutivo } from './onVacanteCreate';
import { formatearConsecutivoAprendiz, numeroDeConsecutivoAprendiz } from '../sena/comun';
import { motivosAval, textoMotivoAval } from './condicionesSolicitud';

/**
 * editarDatosVacante · reu líder Juan Sebastián Cañón (19-ago). Un líder creó su
 * vacante y necesitaba corregir la SEDE, pero la app no dejaba editar una vacante
 * ya creada (VacanteForm es solo de creación) y las reglas de Firestore no permiten
 * que un `lider` actualice vacantes. Esta callable (Admin SDK) permite editar la
 * IDENTIFICACIÓN (empresa/sede/unidad/criticidad/tipo/duración) de forma controlada:
 *
 *  - Puede editar el STAFF (analista/coordinador/gh/admin) o el LÍDER CREADOR
 *    (lider_uid == uid) — así el propio líder corrige su solicitud sin abrir las
 *    reglas a todos los líderes.
 *  - Solo en estados TEMPRANOS (no cuando ya hay terna/contratación/cierre): cambiar
 *    la sede a mitad del proceso desordena el sourcing. El staff tiene un poco más
 *    de margen (puede editar en_proceso); nadie edita una vacante cerrada.
 *  - Si cambia empresa o sede, RECALCULA el prefijo del consecutivo (conserva el
 *    número) para que no quede inconsistente con la nueva ubicación.
 */

const STAFF = ['analista', 'coordinador', 'gh', 'admin'];
// Estados donde cambiar la identificación ya es disruptivo (para el líder).
const BLOQUEADOS_LIDER = ['terna_enviada', 'seleccionado', 'en_contratacion', 'cerrada', 'desierta', 'cancelada'];
// Estados terminales: nadie edita la identificación (ni el staff).
const BLOQUEADOS_TODOS = ['cerrada', 'desierta', 'cancelada'];

const CRITICIDADES = ['Baja', 'Media', 'Alta'];
const TIPOS = ['reemplazo_indefinido', 'aumento_planta', 'necesidad_temporal'];

function s(v: unknown, max = 120): string {
  return String(v ?? '').trim().slice(0, max);
}

export const editarDatosVacante = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const uid = req.auth.uid;
  const rol = String(req.auth.token.rol ?? '');
  const esStaff = STAFF.includes(rol);

  const vacanteId = s(req.data?.vacante_id);
  if (!vacanteId) throw new HttpsError('invalid-argument', 'Falta vacante_id.');
  const c = (req.data?.cambios ?? {}) as Record<string, unknown>;

  const ref = db.collection('vacantes').doc(vacanteId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'La vacante no existe.');
  const vac = snap.data() as Record<string, unknown>;

  // Permiso: staff o el líder creador de ESTA vacante.
  const esCreador = String(vac.lider_uid ?? '') === uid;
  if (!esStaff && !esCreador) {
    throw new HttpsError('permission-denied', 'Solo el líder solicitante o el equipo pueden editar esta vacante.');
  }

  const estado = String(vac.estado ?? '');
  if (BLOQUEADOS_TODOS.includes(estado)) {
    throw new HttpsError('failed-precondition', 'La vacante ya está cerrada; no se puede editar.');
  }
  if (!esStaff && BLOQUEADOS_LIDER.includes(estado)) {
    throw new HttpsError(
      'failed-precondition',
      'El proceso ya avanzó (terna/contratación). Pídele al equipo de Atracción que haga el cambio.',
    );
  }

  // Construye el patch solo con lo que llegó (identificación).
  const patch: Record<string, unknown> = {};
  const empresaCodigo = s(c.empresa_codigo, 20);
  const sedeCodigo = s(c.sede_codigo, 20);
  if (empresaCodigo) {
    patch.empresa_codigo = empresaCodigo;
    patch.empresa_nombre = s(c.empresa_nombre);
  }
  if (sedeCodigo) {
    patch.sede_codigo = sedeCodigo;
    patch.sede_nombre = s(c.sede_nombre);
  }
  if ('unidad_id' in c) {
    patch.unidad_id = s(c.unidad_id, 60);
    patch.unidad_nombre = s(c.unidad_nombre);
  }
  if (c.criticidad != null) {
    const crit = s(c.criticidad, 10);
    if (!CRITICIDADES.includes(crit)) throw new HttpsError('invalid-argument', 'Criticidad inválida.');
    patch.criticidad = crit;
  }
  if (c.tipo_solicitud != null) {
    const tipo = s(c.tipo_solicitud, 40);
    if (!TIPOS.includes(tipo)) throw new HttpsError('invalid-argument', 'Tipo de solicitud inválido.');
    patch.tipo_solicitud = tipo;
    // Coherencia de los campos dependientes del tipo.
    if (tipo === 'necesidad_temporal') {
      const meses = Number(c.temporalidad_meses);
      patch.temporalidad_meses = Number.isFinite(meses) && meses > 0 ? Math.round(meses) : null;
      patch.temporalidad_descripcion = s(c.temporalidad_descripcion, 200);
      patch.reemplaza_a_nombre = '';
    } else if (tipo === 'reemplazo_indefinido') {
      patch.reemplaza_a_nombre = s(c.reemplaza_a_nombre);
      patch.temporalidad_meses = null;
      patch.temporalidad_descripcion = '';
      // Cargo de quien sale y si entra con sus condiciones (reu 08-oct).
      if ('reemplaza_a_cargo_id' in c) {
        patch.reemplaza_a_cargo_id = s(c.reemplaza_a_cargo_id, 120);
        patch.reemplaza_a_cargo_nombre = s(c.reemplaza_a_cargo_nombre, 160);
      }
      if ('reemplazo_mismas_condiciones' in c) {
        const m = c.reemplazo_mismas_condiciones;
        patch.reemplazo_mismas_condiciones = m === true ? true : m === false ? false : null;
      }
    } else {
      patch.reemplaza_a_nombre = '';
      patch.temporalidad_meses = null;
      patch.temporalidad_descripcion = '';
    }
    if (tipo !== 'reemplazo_indefinido') {
      patch.reemplaza_a_cargo_id = '';
      patch.reemplaza_a_cargo_nombre = '';
      patch.reemplazo_mismas_condiciones = null;
    }
  }

  // Aval que llega con la edición (cuando el cambio lo vuelve obligatorio).
  const avalUrl = s(c.aval_url, 1000);
  if (avalUrl) {
    if (!/^https:\/\//i.test(avalUrl)) throw new HttpsError('invalid-argument', 'El enlace del aval no es válido.');
    patch.aval_url = avalUrl;
    patch.aval_drive_file_id = s(c.aval_drive_file_id, 200);
    patch.aval_pendiente = false;
    patch.aval_no_requiere = false;
  }
  // Antes del visto bueno de GH, una edición no puede dejar sin aval una
  // solicitud que lo exige (aumento de planta o reemplazo con cambio, reu 08-oct).
  if (estado === 'borrador' || estado === 'devuelta') {
    const final = { ...vac, ...patch };
    const motivos = motivosAval(final);
    if (motivos.length && !String(final.aval_url ?? '').trim()) {
      throw new HttpsError(
        'failed-precondition',
        `${textoMotivoAval(motivos)}: adjunta el aval firmado para guardar el cambio.`,
      );
    }
  }

  // Quitar la marca de movimiento interno (Karen 10-nov, CU-CAL-1266: la casilla
  // se marcó por error al crear la solicitud y el flujograma saltaba perfilamiento
  // y publicación). Solo coordinación / admin / GH, y solo si nadie entró ya a la
  // vacante como movimiento interno (esa persona quedaría en un proceso que no es).
  let quitoMovimiento = false;
  if (c.es_movimiento_interno === false && vac.es_movimiento_interno === true) {
    if (!['coordinador', 'admin', 'gh'].includes(rol)) {
      throw new HttpsError('permission-denied', 'Solo coordinación puede quitar la marca de movimiento interno.');
    }
    const mov = await db
      .collection('postulaciones')
      .where('vacante_id', '==', vacanteId)
      .where('movimiento_interno', '==', true)
      .limit(1)
      .get();
    if (!mov.empty) {
      const quien = String(mov.docs[0].data().candidato_nombre ?? '').trim() || 'Una persona';
      throw new HttpsError(
        'failed-precondition',
        `${quien} ya entró a esta vacante como movimiento interno, así que la marca no se puede quitar.`,
      );
    }
    patch.es_movimiento_interno = false;
    patch.tipo_movimiento = null;
    quitoMovimiento = true;
  }

  if (Object.keys(patch).length === 0) {
    throw new HttpsError('invalid-argument', 'No hay cambios para guardar.');
  }

  // Recalcula el prefijo del consecutivo si cambió empresa o sede (conserva el número).
  const empresaFinal = (patch.empresa_codigo as string) ?? String(vac.empresa_codigo ?? '');
  const sedeFinal = (patch.sede_codigo as string) ?? String(vac.sede_codigo ?? '');
  const cambioUbicacion =
    (patch.empresa_codigo && patch.empresa_codigo !== vac.empresa_codigo) ||
    (patch.sede_codigo && patch.sede_codigo !== vac.sede_codigo);
  let consecutivoNuevo: string | null = null;
  if (cambioUbicacion && typeof vac.consecutivo === 'string' && vac.consecutivo) {
    // Solicitudes de aprendiz (módulo SENA): AP-XX-n, el prefijo solo depende de la empresa.
    const numAp = vac.es_aprendiz === true ? numeroDeConsecutivoAprendiz(vac.consecutivo) : null;
    if (numAp != null) {
      consecutivoNuevo = formatearConsecutivoAprendiz(empresaFinal, numAp);
      patch.consecutivo = consecutivoNuevo;
    } else {
      const partes = vac.consecutivo.split('-');
      const numero = Number(partes[partes.length - 1]);
      if (Number.isFinite(numero)) {
        consecutivoNuevo = formatearConsecutivo(empresaFinal, sedeFinal, numero);
        patch.consecutivo = consecutivoNuevo;
      }
    }
  }

  patch.actualizado_en = FieldValue.serverTimestamp();
  patch.actualizado_por = uid;

  await ref.update(patch);

  if (quitoMovimiento) {
    // Queda en la bitácora: cambia qué pasos aplican a la vacante.
    const usr = (await db.collection('usuarios').doc(uid).get()).data() ?? {};
    const nombreActor = `${String(usr.nombre ?? '')} ${String(usr.apellido ?? '')}`.trim() || 'Coordinación';
    const novRef = db.collection('vacante_novedades').doc();
    await novRef.set({
      id: novRef.id,
      vacante_id: vacanteId,
      vacante_consecutivo: String(vac.consecutivo ?? ''),
      tipo: 'observacion',
      motivo:
        'Se quitó la marca de movimiento interno: la vacante sigue el proceso completo ' +
        '(perfilamiento, publicación y selección).',
      estado_anterior: null,
      estado_nuevo: null,
      registrado_por_nombre: nombreActor,
      creado_en: FieldValue.serverTimestamp(),
      creado_por: uid,
      actualizado_en: FieldValue.serverTimestamp(),
      actualizado_por: uid,
    });
  }

  await db.collection('eventos').add({
    tipo: 'vacante.identificacion_editada',
    entidad_tipo: 'vacante',
    entidad_id: vacanteId,
    vacante_id: vacanteId,
    por_uid: uid,
    por_rol: rol,
    campos: Object.keys(patch).filter((k) => k !== 'actualizado_en' && k !== 'actualizado_por'),
    consecutivo_nuevo: consecutivoNuevo,
    creado_en: FieldValue.serverTimestamp(),
    creado_por: uid,
  });

  logger.info('editarDatosVacante', { vacanteId, uid, rol, campos: Object.keys(patch), consecutivoNuevo });
  return { ok: true as const, consecutivo: consecutivoNuevo ?? String(vac.consecutivo ?? '') };
});
