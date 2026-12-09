import { FieldValue } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db } from '../utils/admin';
import { enviarConGmail } from '../notificaciones/enviarConGmail';
import {
  APP_URL,
  FROM_SENA,
  ROLES_SENA,
  botonHtml,
  cargarFestivos,
  correosAlertasSena,
  diasCalendarioEntreIso,
  esc,
  fechaDesdeIso,
  formatearCOP,
  formatearFechaCorta,
  htmlSena,
  isoBogota,
  leerConfigSena,
  nombreUsuario,
} from './comun';
import { estadoReemplazo, proximaBitacoraIso, sumarMesesIso } from './calculos';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

/**
 * enviarRecordatorioReemplazoAprendiz · Guía, paso 3: tres meses antes de que
 * termine la práctica, LA ANALISTA dispara el aviso al líder (no es automático)
 * con el enlace para crear la solicitud del reemplazo ya diligenciada.
 */
export const enviarRecordatorioReemplazoAprendiz = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
    const uid = req.auth.uid;
    const rol = String(req.auth.token.rol ?? '');
    if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');

    const aprendizId = String(req.data?.aprendiz_id ?? '').trim().slice(0, 80);
    const mensaje = String(req.data?.mensaje ?? '').trim().slice(0, 1000);
    if (!aprendizId) throw new HttpsError('invalid-argument', 'Falta aprendiz_id.');
    const ref = db.collection('aprendices').doc(aprendizId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'El aprendiz no existe.');
    const ap = snap.data() as Record<string, unknown>;

    const liderUid = String(ap.lider_uid ?? '').trim();
    if (!liderUid) throw new HttpsError('failed-precondition', 'El aprendiz no tiene líder asignado. Edítalo primero.');
    const lider = await nombreUsuario(liderUid);
    if (!lider.email) throw new HttpsError('failed-precondition', 'El líder no tiene correo registrado.');
    const analista = await nombreUsuario(uid);

    const nombre = String(ap.nombre_completo ?? 'el aprendiz');
    const fin = String(ap.fecha_fin_contrato ?? '') || null;
    const link = `${APP_URL}/sena/solicitud?reemplaza=${encodeURIComponent(aprendizId)}`;
    const cuerpo =
      `<p>Hola ${esc(lider.nombre.split(' ')[0] || '')},</p>` +
      `<p>El contrato de aprendizaje de <strong>${esc(nombre)}</strong>` +
      ` (${esc(String(ap.programa ?? ''))}) en ${esc(String(ap.unidad_nombre ?? 'tu unidad'))}` +
      ` termina el <strong>${esc(formatearFechaCorta(fin))}</strong>.</p>` +
      '<p>Para no perder el cupo ante el SENA, crea desde ya la solicitud de su reemplazo. ' +
      'El formulario ya viene con los datos del aprendiz que sale.</p>' +
      (mensaje ? `<p><em>${esc(mensaje)}</em></p>` : '') +
      botonHtml(link, 'Crear solicitud de reemplazo') +
      `<p style="color:#64748b;font-size:13px;">Te escribe ${esc(analista.nombre || 'el equipo de Atracción')} · módulo SENA.</p>`;

    await enviarConGmail({
      from: FROM_SENA,
      to: [lider.email],
      cc: analista.email ? [analista.email] : undefined,
      replyTo: analista.email || undefined,
      subject: `Reemplazo de aprendiz · ${nombre} termina el ${formatearFechaCorta(fin)}`,
      html: htmlSena(cuerpo, `Crea la solicitud de reemplazo de ${nombre}`),
    });

    const ahora = FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.update(ref, {
      recordatorio_reemplazo_enviado_en: ahora,
      recordatorio_reemplazo_por: uid,
      actualizado_en: ahora,
      actualizado_por: uid,
    });
    batch.set(ref.collection('historial').doc(), {
      tipo: 'recordatorio_lider',
      texto: `Aviso de reemplazo enviado a ${lider.nombre} (${lider.email}).${mensaje ? `\n${mensaje}` : ''}`,
      creado_en: ahora,
      creado_por: uid,
      creado_por_nombre: analista.nombre,
    });
    batch.set(db.collection('notificaciones').doc(), {
      destinatario_uid: liderUid,
      tipo: 'sena_reemplazo',
      titulo: `Crea el reemplazo de ${nombre}`,
      mensaje: `Su contrato de aprendizaje termina el ${formatearFechaCorta(fin)}.`,
      link: `/sena/solicitud?reemplaza=${aprendizId}`,
      vacante_id: null,
      leida: false,
      leida_en: null,
      solo_campana: true,
      creado_en: ahora,
      creado_por: uid,
      actualizado_en: ahora,
      actualizado_por: uid,
    });
    await batch.commit();
    logger.info('[sena] recordatorio de reemplazo enviado', { aprendizId, liderUid, uid });
    return { ok: true as const, a: lider.email };
  },
);

// ── Alerta diaria a las analistas ───────────────────────────────────────────

interface ItemAlerta {
  clave: string;
  seccion: 'mora' | 'plazo' | 'fin' | 'bitacora' | 'convenio' | 'inicio' | 'bolsa';
  texto: string;
}

const TITULOS: Record<ItemAlerta['seccion'], string> = {
  mora: 'En mora con el SENA (reemplazo no contratado)',
  plazo: 'Plazo de reemplazo por vencer (≤ 5 días hábiles)',
  fin: 'Contratos que terminan pronto sin aviso al líder',
  bitacora: 'Bitácoras / seguimientos por hacer',
  convenio: 'Convenios por vencer',
  inicio: 'Bolsa de HV: aprendices que pueden iniciar pronto',
  bolsa: 'Bolsa de HV: recontactar',
};

export async function correrAlertasSena(simular: boolean, resumenLunes = true) {
  const cfg = await leerConfigSena();
  const festivos = await cargarFestivos();
  const hoy = isoBogota(new Date());
  const items: ItemAlerta[] = [];

  const aps = await db.collection('aprendices').where('estado', 'in', ['activo', 'finalizado', 'retirado']).get();
  const limiteFin = sumarMesesIso(hoy, cfg.meses_alerta_fin);
  for (const d of aps.docs) {
    const a = d.data() as Record<string, unknown>;
    const nombre = String(a.nombre_completo ?? d.id);
    const emp = String(a.empresa_nombre ?? a.empresa_codigo ?? '');
    const r = estadoReemplazo(a, hoy, festivos, cfg);
    if (r.aplica && !r.cubierto) {
      if (r.en_mora) {
        items.push({
          clave: `mora:${d.id}`,
          seccion: 'mora',
          texto: `${nombre} (${emp}): ${r.dias_mora} días en mora (${r.meses_mora} ${r.meses_mora === 1 ? 'mes' : 'meses'} de cobro) · ${formatearCOP(r.costo_mora)} · límite ${formatearFechaCorta(r.fecha_limite)}`,
        });
      } else if (r.dias_habiles_restantes != null && r.dias_habiles_restantes <= 5) {
        items.push({
          clave: `plazo:${d.id}`,
          seccion: 'plazo',
          texto: `${nombre} (${emp}): quedan ${r.dias_habiles_restantes} días hábiles para contratar el reemplazo (límite ${formatearFechaCorta(r.fecha_limite)})`,
        });
      }
    }
    if (a.estado === 'activo') {
      const fin = typeof a.fecha_fin_contrato === 'string' ? a.fecha_fin_contrato : '';
      if (fin && fin >= hoy && fin <= limiteFin && !a.recordatorio_reemplazo_enviado_en) {
        items.push({
          clave: `fin:${d.id}`,
          seccion: 'fin',
          texto: `${nombre} (${emp} · ${String(a.unidad_nombre ?? '')}): termina el ${formatearFechaCorta(fin)} · líder ${String(a.lider_nombre ?? '—')}`,
        });
      }
      const prox = proximaBitacoraIso(a, cfg.meses_bitacora);
      if (prox && prox <= hoy) {
        items.push({
          clave: `bitacora:${d.id}:${prox}`,
          seccion: 'bitacora',
          texto: `${nombre} (${emp}): seguimiento pendiente desde ${formatearFechaCorta(prox)}`,
        });
      }
    }
  }

  const inst = await db.collection('instituciones').where('activa', '==', true).get();
  for (const d of inst.docs) {
    const x = d.data() as Record<string, unknown>;
    const vence = typeof x.convenio_vence === 'string' ? x.convenio_vence : '';
    if (!vence) continue;
    const dias = diasCalendarioEntreIso(hoy, vence);
    if (dias <= cfg.dias_alerta_convenio) {
      items.push({
        clave: `convenio:${d.id}:${vence}`,
        seccion: 'convenio',
        texto: `${String(x.nombre ?? d.id)}: ${dias < 0 ? `venció hace ${-dias} días` : `vence en ${dias} días`} (${formatearFechaCorta(vence)})`,
      });
    }
  }

  // Aviso de inicio (Karen 09-dic): HV de la bolsa cuya fecha de inicio está a
  // 90 días y, otra vez, a 30 días. Cada umbral sale una vez (la clave lo lleva).
  const hastaAviso = isoBogota(new Date(fechaDesdeIso(hoy).getTime() + Math.max(cfg.dias_aviso_inicio, cfg.dias_inicio_pronto) * 86_400_000));
  const porIniciar = await db
    .collection('candidatos')
    .where('bolsa_aprendiz.fecha_disponibilidad', '>=', hoy)
    .where('bolsa_aprendiz.fecha_disponibilidad', '<=', hastaAviso)
    .get();
  for (const d of porIniciar.docs) {
    const c = d.data() as Record<string, unknown>;
    const b = (c.bolsa_aprendiz ?? {}) as Record<string, unknown>;
    if (!['disponible', 'futuro'].includes(String(b.estado ?? ''))) continue;
    const fecha = String(b.fecha_disponibilidad ?? '');
    const dias = diasCalendarioEntreIso(hoy, fecha);
    const umbral = dias <= cfg.dias_inicio_pronto ? cfg.dias_inicio_pronto : cfg.dias_aviso_inicio;
    const p = (c.perfil_aprendiz ?? {}) as Record<string, unknown>;
    items.push({
      clave: `inicio${umbral}:${d.id}:${fecha}`,
      seccion: 'inicio',
      texto: `${String(c.nombres ?? '')} ${String(c.apellidos ?? '')} · ${String(p.programa ?? '')} · puede iniciar el ${formatearFechaCorta(fecha)} (en ${dias} días)`,
    });
  }

  const bolsa = await db.collection('candidatos').where('bolsa_aprendiz.proximo_recontacto', '<=', hoy).get();
  const bolsaVencidos: string[] = [];
  for (const d of bolsa.docs) {
    const c = d.data() as Record<string, unknown>;
    const b = (c.bolsa_aprendiz ?? {}) as Record<string, unknown>;
    if (!['disponible', 'futuro'].includes(String(b.estado ?? ''))) continue;
    const p = (c.perfil_aprendiz ?? {}) as Record<string, unknown>;
    items.push({
      clave: `bolsa:${d.id}:${String(b.proximo_recontacto ?? '')}`,
      seccion: 'bolsa',
      texto: `${String(c.nombres ?? '')} ${String(c.apellidos ?? '')} · ${String(p.programa ?? '')} · disponible desde ${formatearFechaCorta(String(b.fecha_disponibilidad ?? '') || null)}`,
    });
    bolsaVencidos.push(d.id);
  }

  // Solo se avisa lo NUEVO (y el lunes, el resumen completo).
  const estadoRef = db.collection('sena_config').doc('alertas_estado');
  const previo = ((await estadoRef.get()).data()?.enviadas ?? {}) as Record<string, string>;
  // El resumen completo solo lo manda la corrida programada del lunes, no una
  // corrida manual desde el panel.
  const esLunes = resumenLunes && new Date(`${hoy}T12:00:00-05:00`).getUTCDay() === 1;
  const nuevos = items.filter((i) => !previo[i.clave]);
  const aEnviar = esLunes ? items : nuevos;

  let enviado = false;
  if (aEnviar.length && !simular) {
    const para = await correosAlertasSena(cfg);
    if (para.length) {
      const secciones = (Object.keys(TITULOS) as ItemAlerta['seccion'][])
        .map((sec) => {
          const xs = aEnviar.filter((i) => i.seccion === sec);
          if (!xs.length) return '';
          return (
            `<h3 style="margin:18px 0 6px;font-size:15px;color:#0f172a;">${esc(TITULOS[sec])} (${xs.length})</h3>` +
            `<ul style="margin:0;padding-left:18px;">${xs
              .map((i) => `<li style="margin:3px 0;">${esc(i.texto)}${previo[i.clave] ? '' : ' <strong style="color:#be1e0d;">· nuevo</strong>'}</li>`)
              .join('')}</ul>`
          );
        })
        .join('');
      await enviarConGmail({
        from: FROM_SENA,
        to: para,
        subject: `Módulo SENA · ${esLunes ? 'resumen semanal' : 'alertas nuevas'} (${aEnviar.length})`,
        html: htmlSena(
          `<p>Hola equipo,</p><p>${esLunes ? 'Este es el resumen de la semana' : 'Hay novedades'} en el módulo SENA:</p>${secciones}` +
            botonHtml(`${APP_URL}/sena`, 'Abrir panel SENA'),
          'Alertas del módulo SENA',
        ),
      });
      enviado = true;
    }
  }

  // Si había algo que avisar y no salió (no hay correos de analistas
  // configurados), NO se marca como avisado: saldrá cuando haya a quién.
  if (!simular && (enviado || !aEnviar.length)) {
    const enviadas: Record<string, string> = {};
    for (const i of items) enviadas[i.clave] = previo[i.clave] ?? hoy; // poda lo que ya no aplica
    await estadoRef.set({ enviadas, actualizado_en: FieldValue.serverTimestamp() });
    // La bolsa se recontacta cada N meses: corre la próxima fecha.
    if (enviado && bolsaVencidos.length) {
      const w = db.bulkWriter();
      const prox = sumarMesesIso(hoy, cfg.meses_recontacto_bolsa);
      for (const id of bolsaVencidos) {
        w.update(db.collection('candidatos').doc(id), {
          'bolsa_aprendiz.proximo_recontacto': prox,
          'bolsa_aprendiz.ultimo_aviso': hoy,
        });
      }
      await w.close();
    }
  }

  return { hoy, total: items.length, nuevos: nuevos.length, enviado, items: simular ? items : undefined };
}

/** Todos los días a las 7:00 (Bogotá). */
export const alertasSena = onSchedule(
  {
    schedule: '0 7 * * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async () => {
    const r = await correrAlertasSena(false);
    logger.info('[sena] alertas diarias', r);
  },
);

/** Para probar desde el panel: por defecto SIMULA (no envía ni escribe). */
export const correrAlertasSenaCallable = onCall(
  { region: 'us-central1', secrets: [GMAIL_USER, GMAIL_APP_PASSWORD] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión.');
    const rol = String(req.auth.token.rol ?? '');
    if (!ROLES_SENA.includes(rol)) throw new HttpsError('permission-denied', 'Solo las analistas del módulo SENA.');
    const simular = (req.data as { simular?: boolean } | undefined)?.simular !== false;
    return correrAlertasSena(simular, false);
  },
);
