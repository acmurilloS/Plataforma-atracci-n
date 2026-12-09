import { FieldValue, type DocumentReference, type DocumentSnapshot } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from '../utils/admin';
import { enviarConGmail } from '../notificaciones/enviarConGmail';
import {
  APP_URL,
  FROM_SENA,
  ROLES_SENA,
  type AnalistaSena,
  type ConfigSena,
  botonHtml,
  correosAlertasSena,
  esc,
  formatearConsecutivoAprendiz,
  formatearCOP,
  htmlSena,
  leerConfigSena,
  nombreUsuario,
  numeroDeConsecutivoAprendiz,
} from './comun';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

/**
 * Módulo SENA · solicitudes de aprendiz.
 *
 * Guía Karen, paso 1: el líder usa la MISMA plantilla de solicitud pero sin
 * comisiones, garantizado ni condiciones; con el salario básico según la etapa
 * (lectiva / productiva), el tipo (SENA / universitario), el programa, a quién
 * reemplaza y observaciones. NO pasa por la revisión de GH: la solicitud nace
 * aprobada y las analistas tienen el 100% del control (pueden cambiar empresa y
 * unidad sin bloqueos).
 *
 * La solicitud es una VACANTE con `es_aprendiz: true` (reutiliza perfilamiento,
 * pruebas, carpeta, portal y contratación) y consecutivo AP-XX-n global.
 */

/** Quién puede pedir un aprendiz: los líderes y el equipo de Atracción. */
const ROLES_CREAN = ['lider', 'gh', ...ROLES_SENA];

export const TIPOS_APRENDIZ = ['sena', 'universitario'] as const;
export const ETAPAS_APRENDIZ = ['lectiva', 'productiva', 'cualquiera'] as const;
export const MOTIVOS_APRENDIZ = ['reemplazo', 'cupo_nuevo', 'compensacion'] as const;

const ESTADOS_CERRADOS = ['cerrada', 'desierta', 'cancelada'];

function s(v: unknown, max = 160): string {
  return String(v ?? '').trim().slice(0, max);
}

function cargoDeAprendiz(tipo: string, programa: string) {
  const base = tipo === 'universitario' ? 'Practicante universitario' : 'Aprendiz SENA';
  return {
    cargo_id: tipo === 'universitario' ? 'APRENDIZ_UNIVERSITARIO' : 'APRENDIZ_SENA',
    cargo_nombre: programa ? `${base} · ${programa}` : base,
  };
}

/** Salario por etapa: lectiva = % del SMMLV (75% por defecto), productiva = 100%. */
export function salariosAprendiz(smmlv: number, porcentajeLectiva: number) {
  return {
    salario_lectiva: Math.round((smmlv * porcentajeLectiva) / 100),
    salario_productiva: Math.round(smmlv),
  };
}

interface DatosSolicitud {
  empresa_codigo: string;
  empresa_nombre: string;
  sede_codigo: string;
  sede_nombre: string;
  unidad_id: string;
  unidad_nombre: string;
  empresa_servicio_codigo: string;
  empresa_servicio_nombre: string;
  tipo_aprendiz: string;
  etapa_aprendiz: string;
  programa_aprendiz: string;
  nivel_formacion: string;
  duracion_meses_aprendiz: number | null;
  motivo_aprendiz: string;
  reemplaza_aprendiz_id: string;
  reemplaza_a_nombre: string;
  funciones_aprendiz: string;
  horario_laboral: string;
  fecha_inicio_deseada: string;
  justificacion: string;
  cupo_cubre: string;
}

function leerDatos(d: Record<string, unknown>): DatosSolicitud {
  const meses = Number(d.duracion_meses_aprendiz);
  return {
    empresa_codigo: s(d.empresa_codigo, 20),
    empresa_nombre: s(d.empresa_nombre),
    sede_codigo: s(d.sede_codigo, 20),
    sede_nombre: s(d.sede_nombre),
    unidad_id: s(d.unidad_id, 60),
    unidad_nombre: s(d.unidad_nombre),
    empresa_servicio_codigo: s(d.empresa_servicio_codigo, 20),
    empresa_servicio_nombre: s(d.empresa_servicio_nombre),
    tipo_aprendiz: s(d.tipo_aprendiz, 20),
    etapa_aprendiz: s(d.etapa_aprendiz, 20),
    programa_aprendiz: s(d.programa_aprendiz, 160),
    nivel_formacion: s(d.nivel_formacion, 60),
    duracion_meses_aprendiz: Number.isFinite(meses) && meses > 0 && meses <= 36 ? Math.round(meses) : null,
    motivo_aprendiz: s(d.motivo_aprendiz, 20),
    reemplaza_aprendiz_id: s(d.reemplaza_aprendiz_id, 80),
    reemplaza_a_nombre: s(d.reemplaza_a_nombre),
    funciones_aprendiz: s(d.funciones_aprendiz, 1500),
    horario_laboral: s(d.horario_laboral, 200),
    fecha_inicio_deseada: /^\d{4}-\d{2}-\d{2}$/.test(s(d.fecha_inicio_deseada, 10))
      ? s(d.fecha_inicio_deseada, 10)
      : '',
    justificacion: s(d.justificacion, 1500),
    cupo_cubre: s(d.cupo_cubre, 500),
  };
}

function validar(x: DatosSolicitud) {
  if (!x.empresa_codigo || !x.empresa_nombre) throw new HttpsError('invalid-argument', 'Selecciona la empresa que contrata.');
  if (!x.sede_codigo || !x.sede_nombre) throw new HttpsError('invalid-argument', 'Selecciona la sede.');
  if (!x.unidad_id || !x.unidad_nombre) throw new HttpsError('invalid-argument', 'Selecciona la unidad.');
  if (!(TIPOS_APRENDIZ as readonly string[]).includes(x.tipo_aprendiz)) {
    throw new HttpsError('invalid-argument', 'Indica si es aprendiz SENA o universitario.');
  }
  if (!(ETAPAS_APRENDIZ as readonly string[]).includes(x.etapa_aprendiz)) {
    throw new HttpsError('invalid-argument', 'Indica la etapa (lectiva o productiva).');
  }
  if (!(MOTIVOS_APRENDIZ as readonly string[]).includes(x.motivo_aprendiz)) {
    throw new HttpsError('invalid-argument', 'Indica el motivo de la solicitud.');
  }
  if (!x.programa_aprendiz) throw new HttpsError('invalid-argument', 'Escribe el programa de formación.');
  if (x.motivo_aprendiz === 'reemplazo' && !x.reemplaza_a_nombre && !x.reemplaza_aprendiz_id) {
    throw new HttpsError('invalid-argument', 'Indica a qué aprendiz reemplaza.');
  }
}

type LeerDoc = (ref: DocumentReference) => Promise<DocumentSnapshot>;

// ── Analistas SENA (Karen 09-dic: hoy Catalina y Camila; se cambia en el panel) ──

/** Usuario que puede quedar como analista responsable (mismo criterio que asignarAnalista). */
async function analistaHabilitada(uid: string): Promise<AnalistaSena | null> {
  if (!uid) return null;
  const u = await db.collection('usuarios').doc(uid).get();
  if (!u.exists) return null;
  const x = u.data() as Record<string, unknown>;
  if (x.activo === false) return null;
  if (!(x.rol === 'analista' || x.asignable_como_analista === true)) return null;
  const nombre = `${String(x.nombre ?? '').trim()} ${String(x.apellido ?? '').trim()}`.trim();
  return { uid, nombre: nombre || String(x.email ?? '') || 'Analista', email: String(x.email ?? '').trim() };
}

/**
 * Analista para una solicitud nueva: de las analistas SENA configuradas, la que
 * tenga MENOS solicitudes de aprendiz abiertas (empate: el orden de la lista).
 * Sin analistas configuradas queda sin asignar, como antes.
 */
async function elegirAnalistaSena(cfg: ConfigSena): Promise<AnalistaSena | null> {
  const habilitadas = (await Promise.all(cfg.analistas_sena.map((a) => analistaHabilitada(a.uid)))).filter(
    (a): a is AnalistaSena => !!a,
  );
  if (habilitadas.length <= 1) return habilitadas[0] ?? null;
  const abiertas = await db.collection('vacantes').where('es_aprendiz', '==', true).get();
  const carga = new Map(habilitadas.map((a) => [a.uid, 0]));
  for (const v of abiertas.docs) {
    const x = v.data() as Record<string, unknown>;
    if (ESTADOS_CERRADOS.includes(String(x.estado ?? ''))) continue;
    const a = String(x.analista_uid ?? '');
    if (carga.has(a)) carga.set(a, (carga.get(a) ?? 0) + 1);
  }
  return habilitadas.reduce((min, a) => ((carga.get(a.uid) ?? 0) < (carga.get(min.uid) ?? 0) ? a : min));
}

/**
 * ¿Se puede abrir (o pasar) una solicitud de reemplazo a este aprendiz? No si su
 * reemplazo ya se contrató, si quedó como "no requiere", o si otra solicitud
 * abierta ya lo está reemplazando. `vacantePropia` es la solicitud que se edita
 * (no cuenta como "otra"). Se usa también dentro de la transacción de creación,
 * con `leer = tx.get`, para que dos clics seguidos no abran dos solicitudes.
 */
async function validarReemplazable(
  leer: LeerDoc,
  ap: Record<string, unknown>,
  vacantePropia: string | null,
) {
  const nombre = s(ap.nombre_completo) || 'este aprendiz';
  const r = (ap.reemplazo ?? {}) as Record<string, unknown>;
  const estado = s(r.estado, 20);
  if (estado === 'cubierto') {
    throw new HttpsError('failed-precondition', `El reemplazo de ${nombre} ya fue contratado.`);
  }
  if (estado === 'no_requiere') {
    throw new HttpsError(
      'failed-precondition',
      `${nombre} quedó marcado como "no requiere reemplazo". Si sí se necesita, pídele a Atracción que lo cambie.`,
    );
  }
  const vacPrev = s(r.vacante_id, 80);
  if (vacPrev && vacPrev !== vacantePropia) {
    const vp = await leer(db.collection('vacantes').doc(vacPrev));
    if (vp.exists && !ESTADOS_CERRADOS.includes(String(vp.data()?.estado ?? ''))) {
      throw new HttpsError(
        'already-exists',
        `Ya hay una solicitud abierta para reemplazar a ${nombre} (${String(vp.data()?.consecutivo ?? '')}).`,
      );
    }
  }
}

/** Campos de la vacante que dependen del tipo / motivo (comunes a crear y editar). */
function camposVacante(x: DatosSolicitud, salarios: ReturnType<typeof salariosAprendiz>) {
  const cargo = cargoDeAprendiz(x.tipo_aprendiz, x.programa_aprendiz);
  const esReemplazo = x.motivo_aprendiz === 'reemplazo';
  const salarioBase = x.etapa_aprendiz === 'lectiva' ? salarios.salario_lectiva : salarios.salario_productiva;
  const servicio = x.empresa_servicio_codigo && x.empresa_servicio_codigo !== x.empresa_codigo;
  return {
    ...cargo,
    // El reemplazo de un aprendiz es por el mismo cargo y condiciones: no exige
    // aval. El cupo nuevo / compensación va como necesidad temporal con la
    // duración del contrato de aprendizaje (no es aumento de planta).
    tipo_solicitud: esReemplazo ? 'reemplazo_indefinido' : 'necesidad_temporal',
    reemplaza_a_nombre: esReemplazo ? x.reemplaza_a_nombre : '',
    reemplaza_a_cargo_id: esReemplazo ? cargo.cargo_id : '',
    reemplaza_a_cargo_nombre: esReemplazo ? cargo.cargo_nombre : '',
    reemplazo_mismas_condiciones: esReemplazo ? true : null,
    temporalidad_meses: esReemplazo ? null : x.duracion_meses_aprendiz,
    temporalidad_descripcion: esReemplazo
      ? ''
      : x.motivo_aprendiz === 'compensacion'
        ? 'Compensación de cuota SENA'
        : 'Cupo de aprendiz',
    justificacion: x.justificacion,
    horario_laboral: x.horario_laboral,
    tipo_contrato: 'temporal',
    tiempo_contrato: x.duracion_meses_aprendiz ? `${x.duracion_meses_aprendiz} meses` : '',
    salario_base: salarioBase,
    // Campos SENA
    es_aprendiz: true,
    tipo_aprendiz: x.tipo_aprendiz,
    etapa_aprendiz: x.etapa_aprendiz,
    programa_aprendiz: x.programa_aprendiz,
    nivel_formacion: x.nivel_formacion,
    duracion_meses_aprendiz: x.duracion_meses_aprendiz,
    motivo_aprendiz: x.motivo_aprendiz,
    reemplaza_aprendiz_id: esReemplazo ? x.reemplaza_aprendiz_id : '',
    funciones_aprendiz: x.funciones_aprendiz,
    fecha_inicio_deseada: x.fecha_inicio_deseada,
    salario_lectiva: salarios.salario_lectiva,
    salario_productiva: salarios.salario_productiva,
    empresa_servicio_codigo: servicio ? x.empresa_servicio_codigo : '',
    empresa_servicio_nombre: servicio ? x.empresa_servicio_nombre : '',
  };
}

// ─────────────────────────────────────────────────────────────────────────────

export const crearSolicitudAprendiz = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
    const uid = req.auth.uid;
    const rol = String(req.auth.token.rol ?? '');
    if (!ROLES_CREAN.includes(rol)) throw new HttpsError('permission-denied', 'Tu rol no puede pedir aprendices.');
    const esSena = ROLES_SENA.includes(rol);

    const d = (req.data ?? {}) as Record<string, unknown>;
    const x = leerDatos(d);
    validar(x);
    // El Tetris (qué cupo cubre) es decisión de las analistas.
    if (!esSena) x.cupo_cubre = '';

    // Líder de la solicitud: el propio usuario; las analistas pueden crearla a
    // nombre de un líder.
    let liderUid = uid;
    const liderPedido = s(d.lider_uid, 128);
    if (esSena && liderPedido) liderUid = liderPedido;
    const lider = await nombreUsuario(liderUid);
    const liderCargo = s(
      ((await db.collection('usuarios').doc(liderUid).get()).data() ?? {}).cargo ?? '',
      120,
    );
    const creador = liderUid === uid ? lider : await nombreUsuario(uid);

    // Reemplazo: el aprendiz reemplazado debe existir (si se eligió de la lista).
    let reemplazado: Record<string, unknown> | null = null;
    if (x.motivo_aprendiz === 'reemplazo' && x.reemplaza_aprendiz_id) {
      const r = await db.collection('aprendices').doc(x.reemplaza_aprendiz_id).get();
      if (!r.exists) throw new HttpsError('not-found', 'No encontramos al aprendiz que se reemplaza.');
      reemplazado = r.data() ?? {};
      // El líder (o gh) solo pide el reemplazo de SUS aprendices; Atracción, de cualquiera.
      if (!esSena && s(reemplazado.lider_uid, 128) !== uid) {
        throw new HttpsError('permission-denied', 'Solo puedes pedir el reemplazo de aprendices a tu cargo.');
      }
      if (!x.reemplaza_a_nombre) x.reemplaza_a_nombre = s(reemplazado.nombre_completo);
      // Aviso temprano; se vuelve a validar dentro de la transacción.
      await validarReemplazable((ref) => ref.get(), reemplazado, null);
    }

    const cfg = await leerConfigSena();
    const salarios = salariosAprendiz(cfg.smmlv, cfg.porcentaje_lectiva);
    const campos = camposVacante(x, salarios);

    const contadorRef = db.collection('contadores').doc('AP');
    const vacRef = db.collection('vacantes').doc();
    const ahora = FieldValue.serverTimestamp();

    const apReemplazadoRef =
      x.motivo_aprendiz === 'reemplazo' && x.reemplaza_aprendiz_id
        ? db.collection('aprendices').doc(x.reemplaza_aprendiz_id)
        : null;

    const analista = await elegirAnalistaSena(cfg);
    const consecutivo = await db.runTransaction(async (tx) => {
      // Todas las lecturas antes de cualquier escritura.
      const c = await tx.get(contadorRef);
      if (apReemplazadoRef) {
        const a = await tx.get(apReemplazadoRef);
        if (!a.exists) throw new HttpsError('not-found', 'No encontramos al aprendiz que se reemplaza.');
        await validarReemplazable((ref) => tx.get(ref), a.data() ?? {}, null);
      }
      const actual = c.exists ? Number(c.data()?.ultimo_numero ?? 0) : 0;
      const numero = Math.max(actual, cfg.consecutivo_inicial) + 1;
      tx.set(
        contadorRef,
        {
          id: 'AP',
          empresa_codigo: 'AP',
          descripcion: 'Consecutivo global de solicitudes de aprendiz (módulo SENA)',
          ultimo_numero: numero,
          actualizado_en: ahora,
          ...(c.exists ? {} : { creado_en: ahora }),
        },
        { merge: true },
      );
      const cons = formatearConsecutivoAprendiz(x.empresa_codigo, numero);
      tx.set(vacRef, {
        empresa_codigo: x.empresa_codigo,
        empresa_nombre: x.empresa_nombre,
        sede_codigo: x.sede_codigo,
        sede_nombre: x.sede_nombre,
        unidad_id: x.unidad_id,
        unidad_nombre: x.unidad_nombre,
        cargo_criticidad_al_crear: 'Media',
        ...campos,
        cupo_cubre: x.cupo_cubre,
        // Sin comisiones, garantizado ni condiciones (Guía, paso 1).
        comisiones_texto: '',
        comision_tipo: 'ninguna',
        comision_base: '',
        comision_medicion: '',
        comision_aplica_bolsa: false,
        comision_bolsa_detalle: '',
        rodamiento: false,
        rodamiento_valor: '',
        garantizado_total_mes: null,
        garantizado_duracion: '',
        garantizado_texto: '',
        en_banda: null,
        sin_banda_validada: false,
        requiere_validacion_gh: false,
        aval_url: '',
        aval_drive_file_id: '',
        aval_pendiente: false,
        aval_no_requiere: true,
        es_movimiento_interno: false,
        tipo_movimiento: null,
        fecha_entrevista_propuesta: null,
        fecha_entrevista_pactada: null,
        lider_uid: liderUid,
        lider_nombre: lider.nombre || 'Líder',
        lider_cargo: liderCargo,
        // Nace aprobada: GH no revisa condiciones de aprendices.
        estado: 'aprobada',
        aval_aprobado_por: 'modulo_sena',
        aval_aprobado_en: ahora,
        proceso_activo_id: null,
        // Se reparte entre las analistas SENA configuradas (o queda sin asignar).
        analista_uid: analista?.uid ?? null,
        analista_nombre: analista?.nombre ?? null,
        ...(analista
          ? {
              analista_asignado_por: 'modulo_sena',
              analista_asignado_en: ahora,
              analista_primera_asignacion_en: ahora,
            }
          : {}),
        cerrada_en: null,
        razon_cierre: null,
        consecutivo: cons,
        creado_en: ahora,
        creado_por: uid,
        actualizado_en: ahora,
        actualizado_por: uid,
      });
      const novRef = db.collection('vacante_novedades').doc();
      tx.set(novRef, {
        id: novRef.id,
        vacante_id: vacRef.id,
        vacante_consecutivo: cons,
        tipo: 'observacion',
        motivo:
          `Solicitud de aprendiz creada por ${creador.nombre || 'el usuario'}` +
          (liderUid !== uid ? ` a nombre de ${lider.nombre}` : '') +
          '. Módulo SENA: no requiere revisión de Gestión Humana.' +
          (analista ? `\nAnalista asignada: ${analista.nombre}.` : '') +
          (x.cupo_cubre ? `\nCupo que cubre: ${x.cupo_cubre}` : ''),
        estado_anterior: null,
        estado_nuevo: 'aprobada',
        registrado_por_nombre: creador.nombre || 'Sistema',
        creado_en: ahora,
        creado_por: uid,
        actualizado_en: ahora,
        actualizado_por: uid,
      });
      if (analista) {
        const notiRef = db.collection('notificaciones').doc();
        tx.set(notiRef, {
          destinatario_uid: analista.uid,
          tipo: 'generica',
          titulo: 'Te asignaron una solicitud de aprendiz',
          mensaje: `Quedaste como analista de ${cons} (${x.programa_aprendiz || 'aprendiz'} · ${x.empresa_nombre}).`,
          link: `/vacantes/${vacRef.id}`,
          leida: false,
          leida_en: null,
          creado_en: ahora,
          creado_por: uid,
          actualizado_en: ahora,
          actualizado_por: uid,
        });
      }
      if (apReemplazadoRef) {
        tx.set(
          apReemplazadoRef,
          {
            reemplazo: {
              requerido: true,
              estado: 'en_proceso',
              vacante_id: vacRef.id,
              vacante_consecutivo: cons,
            },
            actualizado_en: ahora,
            actualizado_por: uid,
          },
          { merge: true },
        );
        const hRef = db.collection('aprendices').doc(x.reemplaza_aprendiz_id).collection('historial').doc();
        tx.set(hRef, {
          tipo: 'reemplazo_solicitado',
          texto: `Se creó la solicitud de reemplazo ${cons}.`,
          vacante_id: vacRef.id,
          creado_en: ahora,
          creado_por: uid,
          creado_por_nombre: creador.nombre,
        });
      }
      return cons;
    });

    await db.collection('eventos').add({
      tipo: 'sena.solicitud_creada',
      entidad_tipo: 'vacante',
      entidad_id: vacRef.id,
      vacante_id: vacRef.id,
      autor_uid: uid,
      autor_rol: rol,
      payload: { consecutivo, tipo_aprendiz: x.tipo_aprendiz, motivo: x.motivo_aprendiz },
      creado_en: FieldValue.serverTimestamp(),
    });

    // Aviso a las analistas SENA (no bloquea la creación si el correo falla).
    try {
      const para = await correosAlertasSena(cfg);
      if (para.length) {
        const filas: [string, string][] = [
          ['Consecutivo', consecutivo],
          ['Tipo', x.tipo_aprendiz === 'universitario' ? 'Universitario' : 'SENA'],
          ['Empresa que contrata', x.empresa_nombre],
          ['Unidad', `${x.unidad_nombre} · ${x.sede_nombre}`],
          ['Programa', x.programa_aprendiz],
          ['Etapa', x.etapa_aprendiz],
          ['Motivo', x.motivo_aprendiz === 'reemplazo' ? `Reemplazo de ${x.reemplaza_a_nombre}` : x.motivo_aprendiz === 'compensacion' ? 'Compensación de cuota' : 'Cupo nuevo'],
          ['Salario', `${formatearCOP(campos.salario_base)} (${x.etapa_aprendiz === 'lectiva' ? 'lectiva' : 'productiva'})`],
          ['Líder', lider.nombre],
          ['Analista', analista?.nombre ?? 'Sin asignar'],
        ];
        const tabla = filas
          .map(
            ([k, v]) =>
              `<tr><td style="padding:4px 12px 4px 0;color:#64748b;">${esc(k)}</td><td style="padding:4px 0;color:#0f172a;">${esc(v)}</td></tr>`,
          )
          .join('');
        const cuerpo =
          `<p>Hola equipo,</p><p><strong>${esc(lider.nombre)}</strong> pidió un aprendiz. La solicitud quedó aprobada (no pasa por GH)${analista ? ` y asignada a <strong>${esc(analista.nombre)}</strong>` : ' y lista para asignar analista'}.</p>` +
          `<table style="border-collapse:collapse;font-size:14px;">${tabla}</table>` +
          (x.justificacion ? `<p style="margin-top:14px;"><strong>Observaciones:</strong> ${esc(x.justificacion)}</p>` : '') +
          botonHtml(`${APP_URL}/vacantes/${vacRef.id}`, 'Abrir solicitud');
        await enviarConGmail({
          from: FROM_SENA,
          to: para,
          subject: `Nueva solicitud de aprendiz ${consecutivo} · ${x.empresa_nombre}`,
          html: htmlSena(cuerpo, `Solicitud ${consecutivo}`),
        });
      }
    } catch (e) {
      logger.error('[sena] no se pudo avisar la solicitud a las analistas', { e: String(e), consecutivo });
    }

    logger.info('[sena] solicitud de aprendiz creada', { vacanteId: vacRef.id, consecutivo, uid, rol });
    return { ok: true as const, vacante_id: vacRef.id, consecutivo };
  },
);

// ─────────────────────────────────────────────────────────────────────────────

/**
 * editarSolicitudAprendiz · las analistas cambian lo que necesiten (empresa que
 * contrata, unidad, tipo, etapa, programa…) sin bloqueos. Cada cambio exige una
 * observación que queda en la bitácora de la vacante (Guía: "cada proceso debe
 * tener su historial de observaciones"). Si cambia la empresa, el consecutivo
 * conserva el número y cambia el prefijo (AP-CU-203 → AP-ET-203).
 */
export const editarSolicitudAprendiz = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const uid = req.auth.uid;
  const rol = String(req.auth.token.rol ?? '');
  if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');

  const vacanteId = s(req.data?.vacante_id, 80);
  const observacion = s(req.data?.observacion, 1500);
  if (!vacanteId) throw new HttpsError('invalid-argument', 'Falta vacante_id.');
  if (observacion.length < 5) throw new HttpsError('invalid-argument', 'Escribe una observación del cambio.');

  const ref = db.collection('vacantes').doc(vacanteId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'La solicitud no existe.');
  const vac = snap.data() as Record<string, unknown>;
  if (vac.es_aprendiz !== true) throw new HttpsError('failed-precondition', 'No es una solicitud de aprendiz.');

  const base: Record<string, unknown> = {
    ...vac,
    ...((req.data?.cambios ?? {}) as Record<string, unknown>),
  };
  const x = leerDatos(base);
  validar(x);

  const cfg = await leerConfigSena();
  const salarios =
    base.recalcular_salario === false
      ? {
          salario_lectiva: Number(vac.salario_lectiva) || salariosAprendiz(cfg.smmlv, cfg.porcentaje_lectiva).salario_lectiva,
          salario_productiva:
            Number(vac.salario_productiva) || salariosAprendiz(cfg.smmlv, cfg.porcentaje_lectiva).salario_productiva,
        }
      : salariosAprendiz(cfg.smmlv, cfg.porcentaje_lectiva);
  const campos = camposVacante(x, salarios);

  const patch: Record<string, unknown> = {
    empresa_codigo: x.empresa_codigo,
    empresa_nombre: x.empresa_nombre,
    sede_codigo: x.sede_codigo,
    sede_nombre: x.sede_nombre,
    unidad_id: x.unidad_id,
    unidad_nombre: x.unidad_nombre,
    ...campos,
    cupo_cubre: x.cupo_cubre,
  };
  // Cambio de líder (las analistas pueden reasignar la solicitud).
  const liderNuevo = s((req.data?.cambios as Record<string, unknown> | undefined)?.lider_uid, 128);
  if (liderNuevo && liderNuevo !== vac.lider_uid) {
    const l = await nombreUsuario(liderNuevo);
    patch.lider_uid = liderNuevo;
    patch.lider_nombre = l.nombre || 'Líder';
  }

  let consecutivoNuevo: string | null = null;
  if (x.empresa_codigo !== vac.empresa_codigo) {
    const n = numeroDeConsecutivoAprendiz(String(vac.consecutivo ?? ''));
    if (n != null) {
      consecutivoNuevo = formatearConsecutivoAprendiz(x.empresa_codigo, n);
      patch.consecutivo = consecutivoNuevo;
    }
  }

  // Solo los campos que realmente cambian.
  const cambiados = Object.keys(patch).filter(
    (k) => JSON.stringify(patch[k] ?? null) !== JSON.stringify(vac[k] ?? null),
  );
  if (!cambiados.length) throw new HttpsError('invalid-argument', 'No hay cambios para guardar.');
  const final: Record<string, unknown> = {};
  for (const k of cambiados) final[k] = patch[k];
  final.actualizado_en = FieldValue.serverTimestamp();
  final.actualizado_por = uid;

  const actor = await nombreUsuario(uid);
  const batch = db.batch();
  batch.update(ref, final);
  const novRef = db.collection('vacante_novedades').doc();
  batch.set(novRef, {
    id: novRef.id,
    vacante_id: vacanteId,
    vacante_consecutivo: consecutivoNuevo ?? String(vac.consecutivo ?? ''),
    tipo: 'observacion',
    motivo:
      `${observacion}\n\nCambios: ${cambiados.join(', ')}` +
      (consecutivoNuevo ? `\nConsecutivo: ${String(vac.consecutivo ?? '')} → ${consecutivoNuevo}` : ''),
    estado_anterior: null,
    estado_nuevo: null,
    registrado_por_nombre: actor.nombre || 'Analista',
    creado_en: FieldValue.serverTimestamp(),
    creado_por: uid,
    actualizado_en: FieldValue.serverTimestamp(),
    actualizado_por: uid,
  });
  // Aprendiz reemplazado: si la solicitud deja de reemplazar a alguien (cambió de
  // aprendiz o de motivo), ese cupo vuelve a "pendiente"; el nuevo queda "en
  // proceso". Si solo cambió el consecutivo, se actualiza en el reemplazado.
  const consFinal = consecutivoNuevo ?? String(vac.consecutivo ?? '');
  const prevId = vac.motivo_aprendiz === 'reemplazo' ? s(vac.reemplaza_aprendiz_id, 80) : '';
  const nuevoId = x.motivo_aprendiz === 'reemplazo' ? x.reemplaza_aprendiz_id : '';
  const ts = FieldValue.serverTimestamp();
  const historial = (apRef: DocumentReference, tipo: string, texto: string) =>
    batch.set(apRef.collection('historial').doc(), {
      tipo,
      texto,
      vacante_id: vacanteId,
      creado_en: ts,
      creado_por: uid,
      creado_por_nombre: actor.nombre || 'Analista',
    });
  if (prevId && prevId !== nuevoId) {
    const prevRef = db.collection('aprendices').doc(prevId);
    const p = await prevRef.get();
    const pr = (p.data()?.reemplazo ?? {}) as Record<string, unknown>;
    if (p.exists && pr.vacante_id === vacanteId && pr.estado === 'en_proceso') {
      batch.set(
        prevRef,
        {
          reemplazo: { estado: 'pendiente', vacante_id: null, vacante_consecutivo: null },
          actualizado_en: ts,
          actualizado_por: uid,
        },
        { merge: true },
      );
      historial(prevRef, 'cambio', `La solicitud ${consFinal} ya no lo reemplaza: su reemplazo queda pendiente.\n${observacion}`);
    }
  }
  if (nuevoId && nuevoId !== prevId) {
    const nRef = db.collection('aprendices').doc(nuevoId);
    const n = await nRef.get();
    if (!n.exists) throw new HttpsError('not-found', 'No encontramos al aprendiz que se reemplaza.');
    await validarReemplazable((r) => r.get(), n.data() ?? {}, vacanteId);
    batch.set(
      nRef,
      {
        reemplazo: { requerido: true, estado: 'en_proceso', vacante_id: vacanteId, vacante_consecutivo: consFinal },
        actualizado_en: ts,
        actualizado_por: uid,
      },
      { merge: true },
    );
    historial(nRef, 'reemplazo_solicitado', `La solicitud ${consFinal} ahora es su reemplazo.`);
  } else if (nuevoId && consecutivoNuevo) {
    const nRef = db.collection('aprendices').doc(nuevoId);
    const n = await nRef.get();
    if (n.exists && (n.data()?.reemplazo ?? {}).vacante_id === vacanteId) {
      batch.set(nRef, { reemplazo: { vacante_consecutivo: consFinal }, actualizado_en: ts, actualizado_por: uid }, { merge: true });
    }
  }
  await batch.commit();

  // Las postulaciones guardan el consecutivo y el cargo: mantenerlos al día.
  if (consecutivoNuevo || cambiados.includes('cargo_nombre')) {
    const posts = await db.collection('postulaciones').where('vacante_id', '==', vacanteId).get();
    const w = db.bulkWriter();
    for (const p of posts.docs) {
      w.update(p.ref, {
        ...(consecutivoNuevo ? { vacante_consecutivo: consecutivoNuevo } : {}),
        ...(cambiados.includes('cargo_nombre') ? { cargo_nombre: campos.cargo_nombre } : {}),
        actualizado_en: FieldValue.serverTimestamp(),
      });
    }
    await w.close();
  }

  logger.info('[sena] solicitud editada', { vacanteId, uid, cambiados, consecutivoNuevo });
  return { ok: true as const, consecutivo: consecutivoNuevo ?? String(vac.consecutivo ?? ''), cambiados };
});

/**
 * listarLideresSena · las analistas no leen `usuarios` (reglas: solo staff),
 * pero en el módulo SENA asignan el líder de cada aprendiz y de cada solicitud.
 * Devuelve solo uid + nombre de los usuarios que pueden ser líderes.
 */
export const listarLideresSena = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const rol = String(req.auth.token.rol ?? '');
  if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');
  const snap = await db
    .collection('usuarios')
    .where('rol', 'in', ['lider', 'gh', 'gerente', 'coordinador', 'admin'])
    .get();
  const lideres = snap.docs
    .map((d) => ({ uid: d.id, u: d.data() as Record<string, unknown> }))
    .filter(({ u }) => u.activo !== false)
    .map(({ uid, u }) => ({
      uid,
      nombre: `${String(u.nombre ?? '').trim()} ${String(u.apellido ?? '').trim()}`.trim() || String(u.email ?? ''),
      rol: String(u.rol ?? ''),
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return { lideres };
});

/**
 * listarAnalistasSena · usuarios que pueden ser analista responsable (rol
 * analista o habilitados con `asignable_como_analista`). Sirve para elegir en
 * Configuración quiénes manejan SENA y para reasignar una solicitud.
 */
export const listarAnalistasSena = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const rol = String(req.auth.token.rol ?? '');
  if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');
  const [porRol, habilitados] = await Promise.all([
    db.collection('usuarios').where('rol', '==', 'analista').get(),
    db.collection('usuarios').where('asignable_como_analista', '==', true).get(),
  ]);
  const vistos = new Map<string, { uid: string; nombre: string; email: string }>();
  for (const d of [...porRol.docs, ...habilitados.docs]) {
    const u = d.data() as Record<string, unknown>;
    if (u.activo === false || vistos.has(d.id)) continue;
    const nombre = `${String(u.nombre ?? '').trim()} ${String(u.apellido ?? '').trim()}`.trim();
    vistos.set(d.id, { uid: d.id, nombre: nombre || String(u.email ?? ''), email: String(u.email ?? '').trim() });
  }
  const analistas = [...vistos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return { analistas };
});

/**
 * asignarAnalistaSena · el equipo SENA reasigna la analista de una solicitud de
 * aprendiz (en el flujo general solo coordinación asigna; en SENA el control es
 * 100% de las analistas). Deja la novedad y avisa por campana.
 */
export const asignarAnalistaSena = onCall({ region: 'us-central1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const uid = req.auth.uid;
  const rol = String(req.auth.token.rol ?? '');
  if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');
  const vacanteId = s(req.data?.vacante_id, 80);
  const analistaUid = s(req.data?.analista_uid, 128);
  if (!vacanteId || !analistaUid) throw new HttpsError('invalid-argument', 'Faltan datos (solicitud o analista).');

  const vacRef = db.collection('vacantes').doc(vacanteId);
  const vacSnap = await vacRef.get();
  if (!vacSnap.exists) throw new HttpsError('not-found', 'La solicitud no existe.');
  const vac = vacSnap.data() as Record<string, unknown>;
  if (vac.es_aprendiz !== true) throw new HttpsError('failed-precondition', 'Solo para solicitudes de aprendiz.');
  if (ESTADOS_CERRADOS.includes(String(vac.estado ?? ''))) {
    throw new HttpsError('failed-precondition', 'La solicitud ya está cerrada.');
  }
  const analista = await analistaHabilitada(analistaUid);
  if (!analista) throw new HttpsError('failed-precondition', 'Ese usuario no está habilitado como analista.');
  const anteriorNombre = (vac.analista_nombre as string | null) ?? null;
  if (vac.analista_uid === analista.uid) return { ok: true as const, sin_cambio: true, analista_nombre: analista.nombre };

  const autor = await nombreUsuario(uid);
  const ahora = FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.update(vacRef, {
    analista_uid: analista.uid,
    analista_nombre: analista.nombre,
    analista_asignado_por: uid,
    analista_asignado_en: ahora,
    ...(vac.analista_primera_asignacion_en ? {} : { analista_primera_asignacion_en: ahora }),
    actualizado_por: uid,
    actualizado_en: ahora,
  });
  const novRef = db.collection('vacante_novedades').doc();
  batch.set(novRef, {
    id: novRef.id,
    vacante_id: vacanteId,
    vacante_consecutivo: String(vac.consecutivo ?? ''),
    tipo: 'asignacion_analista',
    motivo: anteriorNombre
      ? `Analista reasignada: ${anteriorNombre} → ${analista.nombre}.`
      : `Analista asignada: ${analista.nombre}.`,
    estado_anterior: null,
    estado_nuevo: null,
    registrado_por_nombre: autor.nombre || 'Equipo SENA',
    creado_en: ahora,
    creado_por: uid,
    actualizado_en: ahora,
    actualizado_por: uid,
  });
  if (analista.uid !== uid) {
    const notiRef = db.collection('notificaciones').doc();
    batch.set(notiRef, {
      destinatario_uid: analista.uid,
      tipo: 'generica',
      titulo: 'Te asignaron una solicitud de aprendiz',
      mensaje: `Quedaste como analista de ${String(vac.consecutivo ?? 'una solicitud de aprendiz')}.`,
      link: `/vacantes/${vacanteId}`,
      leida: false,
      leida_en: null,
      creado_en: ahora,
      creado_por: uid,
      actualizado_en: ahora,
      actualizado_por: uid,
    });
  }
  await batch.commit();
  logger.info('[sena] analista asignada', { vacanteId, analista: analista.uid, por: uid });
  return { ok: true as const, analista_nombre: analista.nombre };
});
