import { createHash } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from '../utils/admin';
import { enviarConGmail } from '../notificaciones/enviarConGmail';
import { validarTurnstile } from '../security/validarTurnstile';
import { FROM_SENA, esc, htmlSena, isoBogota, leerConfigSena } from './comun';
import { sumarMesesIso } from './calculos';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');
const TURNSTILE_SECRET = defineSecret('TURNSTILE_SECRET');

/**
 * Módulo SENA · registro público de aprendices (Guía Karen, paso 2).
 *
 * El postulante llena sus datos personales, tipo (SENA / universitario),
 * institución, programa, ficha, estado de formación, modalidad de práctica,
 * fecha desde la que puede iniciar, contacto de su instructor y a quién se le
 * pide la carta de aval. Reglas:
 *  - Solo es viable la modalidad CONTRATO DE APRENDIZAJE y estando en formación:
 *    si no, se le envía automáticamente un correo de agradecimiento.
 *  - Si no puede iniciar pronto (30 días), queda en la BOLSA DE HV: se avisa a
 *    las analistas a los 90 y a los 30 días de su fecha de inicio, y cada N
 *    meses para recontactarlo.
 *  - Una sola inscripción por persona (deduplica por documento); puede
 *    postularse a otras solicitudes después.
 *
 * La respuesta nunca dice si la persona ya existía (no es un oráculo de
 * cédulas): depende solo de lo que se envió.
 */

export const MODALIDADES = ['contrato_aprendizaje', 'pasantia', 'proyecto_productivo', 'vinculacion_laboral'] as const;
/**
 * Estado de formación (Guía, paso 3: "lectiva, productiva; debe estar
 * estudiando efectivamente, porque muchos se postulan ya certificados").
 * El formulario pregunta la etapa; quien ya terminó la formación no es viable.
 */
export const ESTADOS_FORMACION = ['estudiando', 'terminado'] as const;
export const NIVELES_FORMACION = ['tecnico', 'tecnologo', 'profesional', 'otro'] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOC_TIPOS = ['CC', 'TI', 'CE', 'PA', 'PEP', 'PPT'];
/** Estados de la solicitud en los que recibe postulaciones. */
const VACANTE_ABIERTA = ['aprobada', 'lista_para_publicar', 'publicada', 'en_proceso'];

function s(v: unknown, max = 160): string {
  return String(v ?? '').trim().slice(0, max);
}

function contacto(v: unknown) {
  const c = (v ?? {}) as Record<string, unknown>;
  const out = {
    nombre: s(c.nombre, 120),
    cargo: s(c.cargo, 120),
    telefono: s(c.telefono, 30),
    correo: s(c.correo, 160).toLowerCase(),
  };
  if (out.correo && !EMAIL_RE.test(out.correo)) out.correo = '';
  return out.nombre || out.telefono || out.correo ? out : null;
}

function cvUrlValida(url: string): boolean {
  if (!url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const emulador = process.env.FUNCTIONS_EMULATOR === 'true';
  const hostOk =
    u.hostname === 'firebasestorage.googleapis.com' ||
    (emulador && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  if (!hostOk) return false;
  const m = u.pathname.match(/\/b\/([^/]+)\/o\/([^/?]+)$/);
  if (!m) return false;
  try {
    // Solo HV subidas a un bucket de ESTE proyecto (no a otro proyecto de
    // Firebase). Acepta los dos nombres del bucket por defecto
    // (<proyecto>.appspot.com y <proyecto>.firebasestorage.app).
    const bucket = decodeURIComponent(m[1]);
    const propio = bucketPropio();
    const proyecto = process.env.GCLOUD_PROJECT ?? '';
    if ((propio || proyecto) && bucket !== propio && !(proyecto && bucket.startsWith(`${proyecto}.`))) return false;
    return decodeURIComponent(m[2]).startsWith('cvs/aprendices/');
  } catch {
    return false;
  }
}

function bucketPropio(): string {
  try {
    return String(JSON.parse(process.env.FIREBASE_CONFIG ?? '{}').storageBucket ?? '');
  } catch {
    return '';
  }
}

/** CC y TI: solo dígitos (1.023.456 → 1023456). Pasaporte, CE, PEP, PPT: letras y dígitos. */
function normalizarDocumento(tipo: string, raw: string): string {
  return ['CC', 'TI'].includes(tipo) ? raw.replace(/\D/g, '') : raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function ipDe(raw: unknown): string {
  const r = raw as { ip?: string; headers?: Record<string, string | undefined> };
  const xff = String(r?.headers?.['x-forwarded-for'] ?? '').split(',')[0].trim();
  return (xff || String(r?.ip ?? '').trim()).slice(0, 64);
}

/**
 * contextoRegistroAprendiz · datos públicos que necesita el formulario: el
 * consentimiento vigente, las instituciones con convenio (solo nombre y
 * programas) y, si llega por el enlace de una solicitud, su resumen.
 */
export const contextoRegistroAprendiz = onCall({ region: 'us-central1' }, async (req) => {
  let consent: { version: string; politica_url: string } | null = null;
  try {
    const cs = await db.collection('configuracion_global').doc('consentimiento_registro').get();
    if (cs.exists) {
      const d = cs.data() as Record<string, unknown>;
      consent = { version: String(d.version ?? ''), politica_url: String(d.politica_url ?? '') };
    }
  } catch (e) {
    logger.warn('[sena] no se pudo leer el consentimiento', { e: String(e) });
  }

  const inst = await db.collection('instituciones').where('activa', '==', true).get();
  const instituciones = inst.docs
    .map((d) => {
      const x = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        nombre: s(x.nombre, 160),
        tipo: s(x.tipo, 20),
        programas: Array.isArray(x.programas)
          ? (x.programas as unknown[])
              .map((p) => s((p as Record<string, unknown>)?.nombre ?? p, 160))
              .filter(Boolean)
          : [],
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  let vacante: Record<string, unknown> | null = null;
  const vacanteId = s(req.data?.vacante_id, 80);
  if (vacanteId) {
    const v = await db.collection('vacantes').doc(vacanteId).get();
    const x = (v.data() ?? {}) as Record<string, unknown>;
    if (v.exists && x.es_aprendiz === true && VACANTE_ABIERTA.includes(String(x.estado ?? ''))) {
      vacante = {
        id: v.id,
        consecutivo: s(x.consecutivo, 30),
        empresa_codigo: s(x.empresa_codigo, 20),
        empresa_nombre: s(x.empresa_nombre),
        sede_nombre: s(x.sede_nombre),
        tipo_aprendiz: s(x.tipo_aprendiz, 20),
        programa_aprendiz: s(x.programa_aprendiz),
        etapa_aprendiz: s(x.etapa_aprendiz, 20),
        funciones_aprendiz: s(x.funciones_aprendiz, 1500),
      };
    }
  }
  return { consent, instituciones, vacante };
});

// ─────────────────────────────────────────────────────────────────────────────

export const registrarAprendizPostulante = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD, TURNSTILE_SECRET] },
  async (req) => {
    const d = (req.data ?? {}) as Record<string, unknown>;
    const ip = ipDe(req.rawRequest);
    if (!(await validarTurnstile(s(d.captcha_token, 4000), ip))) {
      throw new HttpsError('permission-denied', 'No pudimos verificar que no eres un robot. Recarga la página e inténtalo de nuevo.');
    }

    // ── Validación ──
    const nombres = s(d.nombres, 80);
    const apellidos = s(d.apellidos, 80);
    const documentoTipo = s(d.documento_tipo, 5).toUpperCase();
    const documentoRaw = s(d.documento_numero, 20);
    const documentoNumero = normalizarDocumento(documentoTipo, documentoRaw);
    const email = s(d.email, 160).toLowerCase();
    const telefono = s(d.telefono, 30);
    const ciudad = s(d.ciudad_residencia, 80);
    const tipo = s(d.tipo_aprendiz, 20);
    const institucionId = s(d.institucion_id, 80);
    let institucionNombre = s(d.institucion_nombre, 160);
    const programa = s(d.programa, 160);
    const nivel = s(d.nivel_formacion, 20);
    const ficha = s(d.ficha, 40);
    const estadoFormacion = s(d.estado_formacion, 20);
    const etapa = s(d.etapa, 20);
    const modalidad = s(d.modalidad, 30);
    const fechaDisp = s(d.fecha_disponibilidad, 10);
    const cvUrl = s(d.cv_url, 2000);
    const vacanteId = s(d.vacante_id, 80);
    const habeas = (d.habeas ?? {}) as Record<string, unknown>;

    if (nombres.length < 2 || apellidos.length < 2) throw new HttpsError('invalid-argument', 'Escribe tus nombres y apellidos.');
    if (!DOC_TIPOS.includes(documentoTipo)) throw new HttpsError('invalid-argument', 'Selecciona el tipo de documento.');
    if (documentoNumero.length < 5) throw new HttpsError('invalid-argument', 'Escribe tu número de documento.');
    if (!EMAIL_RE.test(email)) throw new HttpsError('invalid-argument', 'Escribe un correo válido.');
    if (telefono.replace(/\D/g, '').length < 7) throw new HttpsError('invalid-argument', 'Escribe un celular válido.');
    if (!['sena', 'universitario'].includes(tipo)) throw new HttpsError('invalid-argument', 'Indica si eres aprendiz SENA o universitario.');
    if (!programa) throw new HttpsError('invalid-argument', 'Escribe tu programa de formación.');
    if (!(ESTADOS_FORMACION as readonly string[]).includes(estadoFormacion)) {
      throw new HttpsError('invalid-argument', 'Indica tu estado de formación.');
    }
    if (estadoFormacion === 'estudiando' && !['lectiva', 'productiva'].includes(etapa)) {
      throw new HttpsError('invalid-argument', 'Indica si estás en etapa lectiva o productiva.');
    }
    if (!(MODALIDADES as readonly string[]).includes(modalidad)) {
      throw new HttpsError('invalid-argument', 'Indica la modalidad de tu práctica.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaDisp)) throw new HttpsError('invalid-argument', 'Indica desde cuándo puedes iniciar.');
    if (!cvUrlValida(cvUrl)) throw new HttpsError('invalid-argument', 'Adjunta tu hoja de vida en PDF.');
    if (habeas.aceptado !== true) throw new HttpsError('invalid-argument', 'Debes aceptar el tratamiento de datos.');

    if (institucionId) {
      const i = await db.collection('instituciones').doc(institucionId).get();
      if (i.exists) institucionNombre = s(i.data()?.nombre, 160);
    }
    if (!institucionNombre) institucionNombre = tipo === 'sena' ? 'SENA' : '';
    if (!institucionNombre) throw new HttpsError('invalid-argument', 'Indica tu institución.');

    const cfg = await leerConfigSena();
    const hoy = isoBogota(new Date());
    const viable = modalidad === 'contrato_aprendizaje' && estadoFormacion === 'estudiando';
    const limitePronto = isoBogota(new Date(Date.now() + cfg.dias_inicio_pronto * 86_400_000));
    const futuro = viable && fechaDisp > limitePronto;

    const perfil = {
      tipo,
      institucion_id: institucionId || null,
      institucion_nombre: institucionNombre,
      programa,
      nivel_formacion: (NIVELES_FORMACION as readonly string[]).includes(nivel) ? nivel : '',
      ficha,
      estado_formacion: estadoFormacion,
      etapa: estadoFormacion === 'estudiando' && ['lectiva', 'productiva'].includes(etapa) ? etapa : '',
      modalidad,
      fecha_disponibilidad: fechaDisp,
      instructor: contacto(d.instructor),
      contacto_aval: contacto(d.contacto_aval),
      ciudad_residencia: ciudad,
      registrado_en: Timestamp.now(),
    };

    // ── Vacante destino (opcional) ──
    let vac: Record<string, unknown> | null = null;
    if (vacanteId) {
      const v = await db.collection('vacantes').doc(vacanteId).get();
      const x = (v.data() ?? {}) as Record<string, unknown>;
      if (v.exists && x.es_aprendiz === true && VACANTE_ABIERTA.includes(String(x.estado ?? ''))) vac = { id: v.id, ...x };
    }

    const estadoBolsa = !viable ? 'no_viable' : futuro ? 'futuro' : vac ? 'en_proceso' : 'disponible';
    const bolsa = {
      estado: estadoBolsa,
      motivo: !viable
        ? modalidad !== 'contrato_aprendizaje'
          ? `Modalidad: ${modalidad.replace(/_/g, ' ')}`
          : 'Ya terminó la formación'
        : futuro
          ? `Puede iniciar desde ${fechaDisp}`
          : '',
      fecha_disponibilidad: fechaDisp,
      proximo_recontacto: viable ? sumarMesesIso(hoy, cfg.meses_recontacto_bolsa) : null,
      actualizado_en: FieldValue.serverTimestamp(),
    };
    const habeasData = {
      aceptado: true,
      version: s(habeas.version, 40),
      politica_url: s(habeas.politica_url, 400),
      aceptado_en: FieldValue.serverTimestamp(),
      origen: 'registro_aprendices',
    };

    // ── Deduplicación por documento ──
    // Mismo TIPO y mismo número (normalizado, o tal como lo escribió: la landing
    // general guarda el número sin normalizar). Un CE 1234567 no es la CC 1234567
    // de otra persona: unirlos mandaría correos del proceso a quien no es.
    const numeros = [...new Set([documentoNumero, documentoRaw].filter(Boolean))];
    const existentes = await db.collection('candidatos').where('documento_numero', 'in', numeros).get();
    const mismoTipo = existentes.docs.filter((c) => s(c.data().documento_tipo, 5).toUpperCase() === documentoTipo || (!c.data().documento_tipo && documentoTipo === 'CC'));
    const canonico = mismoTipo.find((c) => !c.data().duplicado_de) ?? mismoTipo[0];

    let candidatoId: string;
    let candidato: Record<string, unknown>;
    const ahora = FieldValue.serverTimestamp();
    if (canonico) {
      candidatoId = canonico.id;
      candidato = canonico.data();
      // Anti-abuso: el perfil se actualiza como mucho cada 2 minutos. Si llegó por
      // una solicitud, igual sigue para crear la postulación (que se deduplica).
      const ultimo = (candidato.registro_aprendiz_en as Timestamp | undefined)?.toMillis?.() ?? 0;
      const reciente = Date.now() - ultimo < 120_000;
      if (reciente && !(viable && !futuro && vac)) {
        return { ok: true as const, resultado: viable ? 'bolsa' : 'no_viable' };
      }
      if (!reciente) {
        // No se pisan los datos de contacto ya validados por el equipo: solo se
        // completan los vacíos. El perfil de aprendiz se actualiza (lo más reciente).
        // Un aprendiz ya vinculado no vuelve a la bolsa por registrarse otra vez.
        const vinculado = (candidato.bolsa_aprendiz as Record<string, unknown> | undefined)?.estado === 'vinculado';
        const patch: Record<string, unknown> = {
          es_aprendiz: true,
          perfil_aprendiz: perfil,
          perfil_aprendiz_anterior: candidato.perfil_aprendiz ?? null,
          ...(vinculado ? {} : { bolsa_aprendiz: bolsa }),
          registro_aprendiz_en: ahora,
          actualizado_en: ahora,
          actualizado_por: 'registro_aprendices',
        };
        if (!s(candidato.email)) patch.email = email;
        if (!s(candidato.telefono)) patch.telefono = telefono;
        if (!s(candidato.fuente_hv_url)) patch.fuente_hv_url = cvUrl;
        if (!candidato.habeas_data) patch.habeas_data = habeasData;
        await canonico.ref.update(patch);
      }
    } else {
      const ref = db.collection('candidatos').doc();
      candidatoId = ref.id;
      candidato = {
        habeas_data: habeasData,
        nombres,
        apellidos,
        email,
        telefono,
        documento_tipo: documentoTipo,
        documento_numero: documentoNumero,
        provisional: false,
        ciudad_residencia: ciudad || null,
        dominio_principal: 'sin_clasificar',
        especialidad_tecnica: programa,
        skills_tags: [],
        anios_experiencia_aproximados: null,
        origen: 'instituciones',
        magneto_id: null,
        linkedin_url: null,
        fuente_hv_url: cvUrl,
        observaciones: '',
        alertas: [],
        alertas_tipos: [],
        total_postulaciones: 0,
        resultado_ultima_postulacion: 'sin_resultado_aun',
        fecha_ultima_postulacion: null,
        ultima_vacante_id: null,
        ultima_vacante_consecutivo: null,
        pruebas_historial: [],
        apto_para_pool_futuro: true,
        motivo_no_apto_pool: null,
        duplicado_de: null,
        duplicado_detectado_en: null,
        es_aprendiz: true,
        perfil_aprendiz: perfil,
        bolsa_aprendiz: bolsa,
        registro_aprendiz_en: ahora,
        creado_en: ahora,
        creado_por: 'registro_aprendices',
        actualizado_en: ahora,
        actualizado_por: 'registro_aprendices',
      };
      await ref.set(candidato);
    }

    // Bitácora del registro (auditoría; la IP va con hash).
    await db
      .collection('candidatos')
      .doc(candidatoId)
      .collection('registros_aprendiz')
      .add({
        ...perfil,
        nombres,
        apellidos,
        email,
        telefono,
        cv_url: cvUrl,
        vacante_id: vac ? vac.id : null,
        viable,
        futuro,
        ip_hash: ip ? createHash('sha256').update(ip).digest('hex').slice(0, 16) : null,
        creado_en: ahora,
      });

    // ── Postulación a la solicitud (si es viable y puede iniciar pronto) ──
    let resultado: 'postulado' | 'bolsa' | 'no_viable' = viable ? 'bolsa' : 'no_viable';
    if (viable && !futuro && vac) {
      const ya = await db
        .collection('postulaciones')
        .where('vacante_id', '==', vac.id)
        .where('candidato_id', '==', candidatoId)
        .limit(1)
        .get();
      if (ya.empty) {
        const now = Timestamp.now();
        const nombreCompleto = canonico
          ? `${s(candidato.nombres)} ${s(candidato.apellidos)}`.trim() || `${nombres} ${apellidos}`
          : `${nombres} ${apellidos}`;
        await db.collection('postulaciones').add({
          habeas_data: habeasData,
          candidato_id: candidatoId,
          proceso_id: vac.proceso_activo_id ?? null,
          vacante_id: vac.id,
          vacante_consecutivo: s(vac.consecutivo, 30),
          cargo_nombre: s(vac.cargo_nombre),
          candidato_nombre: nombreCompleto,
          candidato_email: canonico ? s(candidato.email) || email : email,
          candidato_telefono: canonico ? s(candidato.telefono) || telefono : telefono,
          candidato_cv_url: cvUrl,
          estado: 'postulado',
          cumple_criterios: null,
          fuente: 'registro_aprendices',
          marcas: { postulado_en: now },
          fecha_postulacion: now,
          ultima_transicion_estado: now,
          origen_publicacion_id: null,
          motivo_descarte: null,
          razon_descarte: null,
          descarte_etapa: null,
          analista_uid: (vac.analista_uid as string | null) ?? null,
          es_aprendiz: true,
          creado_en: ahora,
          creado_por: 'registro_aprendices',
          actualizado_en: ahora,
          actualizado_por: 'registro_aprendices',
        });
      }
      resultado = 'postulado';
    }

    // ── Agradecimiento automático si no es viable ──
    if (!viable) {
      try {
        await enviarConGmail({
          from: FROM_SENA,
          to: [email],
          subject: 'Gracias por tu interés en hacer tu práctica con nosotros',
          html: htmlSena(
            `<p>Hola ${esc(nombres.split(' ')[0])},</p><p>${esc(cfg.texto_no_viable)}</p>` +
              '<p>Un saludo,<br/>Equipo de Atracción · Organización Equitel</p>',
            'Gracias por tu interés',
          ),
        });
      } catch (e) {
        logger.error('[sena] no se pudo enviar el agradecimiento', { candidatoId, e: String(e) });
      }
    }

    logger.info('[sena] registro de aprendiz', { candidatoId, viable, futuro, resultado, vacante: vac?.id ?? null });
    return { ok: true as const, resultado };
  },
);
