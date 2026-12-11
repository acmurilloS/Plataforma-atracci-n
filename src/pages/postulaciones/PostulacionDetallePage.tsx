import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  ArrowLeft,
  Calendar,
  Check,
  ClipboardCheck,
  Copy,
  FileSignature,
  FileText,
  HeartPulse,
  Mail,
  Pencil,
  Phone,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { functions, storage } from '../../lib/firebase';
import { MB, mensajeErrorSubida, prepararArchivo } from '../../utils/archivos';
import { useDoc } from '../../hooks/useDoc';
import { useColeccion } from '../../hooks/useColeccion';
import { useMutacion } from '../../hooks/useMutacion';
import { formatearFecha } from '../../utils/fechas';
import { formatearCOP, soloDigitos } from '../../utils/moneda';
import { condicionesLaboralesInputSchema } from '../../schemas/condicionesLaboralesSchema';
import { useAuth } from '../../hooks/useAuth';
import { ReferenciasTab } from './ReferenciasTab';
import { DocumentosTab } from './DocumentosTab';
import { DebidaDiligenciaTab } from './DebidaDiligenciaTab';
import { DatosBasicosTab } from './DatosBasicosTab';
import { politicaParaCriticidad } from '../../schemas';
import { PoliticaCriticidadBanner } from '../../components/vacantes/PoliticaCriticidadBanner';
import { FaseCandidato, etiquetaEstado } from '../../components/postulaciones/FaseCandidato';
import { EditarDatosModal } from '../../components/postulaciones/EditarDatosModal';
import { CartaBienvenidaModal } from '../../components/postulaciones/CartaBienvenidaModal';
import { TIPO_MOVIMIENTO_LABEL } from '../../schemas';
import { Button, Card, Pill, type PillTono } from '../../components/brand';
import { esSoloCarpeta } from '../../utils/accesoRutas';
import { cn } from '../../utils/cn';
import { mensajeErrorFuncion } from '../../utils/errores';
import type { PostulacionDoc, VacanteDoc, Criticidad, CargoDoc } from '../../schemas';

/**
 * PostulacionDetallePage · sistema brand.
 *
 * Hero header con candidato + pills (estado + criticidad). Tabs brand con
 * underline activo y badge "opcional" según política de criticidad.
 * Tabs internas: Pruebas (paso 7), Entrevistas (paso 8, 13), Informe (paso 11-12).
 * Tabs externas en archivos propios: Referencias / Documentos / Diligencia / Datos básicos.
 */

const TABS = [
  'pruebas',
  'entrevistas',
  'referencias',
  'documentos',
  'diligencia',
  'datos básicos',
] as const;
/**
 * 'informe' (Informe por candidato, pasos 11-12) queda OCULTO (reu Karen 09-sep):
 * al líder solo se le envía el Concepto de Atracción de la vacante, y el Informe
 * por candidato se usó una sola vez en producción. Sigue en el tipo para poder
 * reactivarlo agregándolo de nuevo a TABS / TABS_LIDER.
 */
type Tab = (typeof TABS)[number] | 'informe';

/**
 * Tabs de CARPETA. GH (Diego/Paola) y Documentación (Carla) entran a esta página
 * SOLO para su parte: subir/verificar los documentos de la carpeta (contrato,
 * ARL, EPS, caja), la debida diligencia y los datos básicos. NO ven el pipeline
 * de reclutamiento (pruebas / entrevistas / referencias / informe) — reu Karen
 * 09-jul, validado con Mari.
 */
const TABS_CARPETA: readonly Tab[] = ['documentos', 'diligencia', 'datos básicos'];

/**
 * Tabs del LÍDER: ve el pipeline de su candidato y la hoja de vida, pero NO la
 * carpeta sensible. La debida diligencia (SAGRILAFT) trae cédula del cónyuge,
 * vínculos PEP y declaración económica, y los datos básicos traen la cuenta
 * bancaria, el grupo sanguíneo y los hijos: el líder decide sobre la terna, no
 * gestiona la vinculación. Las reglas ya lo excluyen (auditoría de PII 15-jul),
 * así que sin esto vería dos tabs vacíos.
 */
const TABS_LIDER: readonly Tab[] = [
  'pruebas',
  'entrevistas',
  'referencias',
  'documentos',
];

/**
 * Tabs de un MOVIMIENTO INTERNO (reu Karen sep-2026): la persona ya es empleada,
 * así que no hay pruebas/entrevistas/referencias/informe. Solo la carpeta
 * simplificada (reporte de novedad / solicitud de integrante).
 */
const TABS_MOVIMIENTO: readonly Tab[] = ['documentos'];

function tabEsOpcional(tab: Tab, criticidad: Criticidad | null): boolean {
  if (!criticidad) return false;
  const p = politicaParaCriticidad(criticidad);
  switch (tab) {
    case 'pruebas':
      return !p.pruebas.obligatorio;
    case 'referencias':
      return !p.referencias.obligatorio;
    case 'informe':
      return !p.informe_formal.obligatorio;
    case 'diligencia':
      return !p.debida_diligencia.obligatorio;
    default:
      return false;
  }
}

// Tono de la Pill para cada estado de postulación (consistente con SeguimientoPage / VacanteCard).
const ESTADO_TONO: Record<string, PillTono> = {
  sourceado_por_ia: 'info',
  postulado: 'neutral',
  pre_entrevistado_pendiente: 'warning',
  pre_entrevistado_ok: 'info',
  pre_entrevistado_no_interesado: 'neutral',
  filtrado_no_cumple: 'warning',
  pruebas_enviadas: 'info',
  pruebas_completadas: 'info',
  entrevistado_analista: 'info',
  referencias_validadas: 'success',
  en_terna: 'brand',
  seleccionado_por_lider: 'success',
  en_examenes_medicos: 'info',
  descartado_por_lider: 'warning',
  descartado_examenes_medicos: 'danger',
  en_contratacion: 'brand',
  contratado: 'success',
  desistio_candidato: 'neutral',
};

const inputClass =
  'w-full rounded-brand-input bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[13px] text-text-strong placeholder:text-text-subtle transition-colors duration-150 ease-out focus:bg-white focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40';

const textareaClass = inputClass + ' resize-none leading-relaxed';

interface ExamenMin {
  id: string;
  estado?: string;
  centro_medico?: string | null;
  orden_direccion?: string | null;
  orden_instrucciones?: string | null;
  orden_url?: string | null;
  enviada_al_candidato_en?: { toMillis?: () => number } | null;
  [k: string]: unknown;
}

export default function PostulacionDetallePage() {
  const { id } = useParams<{ id: string }>();
  const { doc: post } = useDoc<PostulacionDoc>('postulaciones', id);
  const { doc: vacante } = useDoc<VacanteDoc>('vacantes', post?.vacante_id ?? null);
  const { doc: cargo } = useDoc<CargoDoc>('cargos_catalogo', vacante?.cargo_id ?? null);
  // Horario/tipo de contrato quedan BLOQUEADOS en el panel de condiciones si la
  // vacante los define (reu 18-ago: que la analista no los edite). Si la vacante no
  // los trae (vacantes viejas), quedan editables para no bloquear el envío.
  const horarioBloqueado = !!String(vacante?.horario_laboral ?? '').trim();
  const tipoBloqueado = !!String(vacante?.tipo_contrato ?? '').trim();
  const { actualizar } = useMutacion();
  const { rol } = useAuth();
  // examenes_medicos solo lo pueden leer staff/analista/gestor (dato médico). Sin
  // este gate, el líder y Documentación (Carla) disparaban un permission-denied en
  // consola al abrir la ficha (revisión 16-jul).
  const puedeLeerExamenes = ['analista', 'coordinador', 'gh', 'admin', 'gestor'].includes(rol ?? '');
  const { docs: examenes } = useColeccion<ExamenMin>('examenes_medicos', {
    filtros: [['postulacion_id', '==', id ?? '___']],
    habilitado: puedeLeerExamenes,
  });
  const puedeEditarDatos = ['analista', 'coordinador', 'gh', 'admin'].includes(rol ?? '');
  const [editarDatosAbierto, setEditarDatosAbierto] = useState(false);
  const [cartaBienvenidaAbierta, setCartaBienvenidaAbierta] = useState(false);
  // Movimiento interno: exámenes MANUALES (reu Karen sep-2026). Pasar a
  // en_examenes_medicos dispara onPostulacionEnExamenes (crea la orden); al
  // registrar el resultado vuelve a en_contratacion.
  const { actualizar: actualizarMov } = useMutacion();
  async function solicitarExamenesMovimiento() {
    if (!post) return;
    if (!window.confirm('¿Solicitar exámenes médicos para este movimiento interno? Se creará la orden para los gestores SST.')) return;
    const ahora = Timestamp.now();
    await actualizarMov('postulaciones', post.id, {
      estado: 'en_examenes_medicos',
      ultima_transicion_estado: ahora,
      'marcas.en_examenes_medicos_en': ahora,
    });
  }
  const [tab, setTab] = useState<Tab>('pruebas');
  // GH / Documentación solo ven los tabs de carpeta. Como el `rol` llega async,
  // corregimos en render: si el tab actual no les corresponde, cae al primero
  // permitido (documentos) — sin efectos ni parpadeo.
  const soloCarpeta = esSoloCarpeta(rol);
  // Movimiento interno: solo la carpeta simplificada, sin pipeline de selección.
  const tabsVisibles: readonly Tab[] = post?.movimiento_interno
    ? TABS_MOVIMIENTO
    : soloCarpeta
      ? TABS_CARPETA
      : rol === 'lider'
        ? TABS_LIDER
        : TABS;
  const tabActivo: Tab = tabsVisibles.includes(tab) ? tab : tabsVisibles[0];
  const [enviandoPortal, setEnviandoPortal] = useState(false);
  const [copiadoEnlace, setCopiadoEnlace] = useState(false);
  const [agradecerAbierto, setAgradecerAbierto] = useState(false);
  const [mensajeAgradecimiento, setMensajeAgradecimiento] = useState('');
  const [enviandoAgradecimiento, setEnviandoAgradecimiento] = useState(false);
  const [maquillando, setMaquillando] = useState(false);
  const [condicionesAbierto, setCondicionesAbierto] = useState(false);
  const [salario, setSalario] = useState('');
  const [comisiones, setComisiones] = useState('');
  const [rodamiento, setRodamiento] = useState('');
  const [horario, setHorario] = useState('');
  const [tipoContrato, setTipoContrato] = useState<'indefinido' | 'temporal'>('indefinido');
  const [tiempoContrato, setTiempoContrato] = useState('');
  const [perfilCargo, setPerfilCargo] = useState<File | null>(null);
  const [enviandoCondiciones, setEnviandoCondiciones] = useState(false);
  const [examenAbierto, setExamenAbierto] = useState(false);
  const [exCentro, setExCentro] = useState('');
  const [exDireccion, setExDireccion] = useState('');
  const [exRecomendaciones, setExRecomendaciones] = useState('');
  const [exFecha, setExFecha] = useState('');
  const [exOrdenFile, setExOrdenFile] = useState<File | null>(null);
  const [exOrdenUrl, setExOrdenUrl] = useState('');
  const [enviandoExamen, setEnviandoExamen] = useState(false);

  if (!post)
    return (
      <div className="max-w-5xl mx-auto px-6 py-12 text-text-muted text-sm">Cargando…</div>
    );

  const criticidad = vacante?.criticidad ?? null;
  const tono = ESTADO_TONO[post.estado] ?? 'neutral';

  // Enlace al portal del candidato (mismo origen que la plataforma → sirve en
  // localhost y en producción). La cédula del candidato es su 2º factor.
  const enlacePortal =
    post.portal_token && !post.portal_revocado_en
      ? `${window.location.origin}/portal/${post.portal_token}`
      : '';

  async function copiarEnlacePortal() {
    if (!enlacePortal) return;
    try {
      await navigator.clipboard.writeText(enlacePortal);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = enlacePortal;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        /* sin clipboard */
      }
      document.body.removeChild(ta);
    }
    setCopiadoEnlace(true);
    window.setTimeout(() => setCopiadoEnlace(false), 1800);
  }

  /** Envía (o reenvía) al candidato el link a su portal público de consentimientos. */
  async function enviarPortal() {
    if (!post) return;
    setEnviandoPortal(true);
    try {
      const fn = httpsCallable<
        { postulacion_id: string },
        { ok: true; url: string; email_destinatario: string }
      >(functions, 'enviarPortalCandidato');
      const res = await fn({ postulacion_id: post.id });
      window.alert(`Portal enviado al integrante (${res.data.email_destinatario}).`);
    } catch (e) {
      window.alert('No se pudo enviar el portal: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setEnviandoPortal(false);
    }
  }

  async function revocarPortal() {
    if (!post) return;
    if (
      !window.confirm(
        '¿Revocar el portal del integrante? El enlace dejará de funcionar. Puedes reabrirlo con "Reenviar portal".',
      )
    )
      return;
    try {
      const fn = httpsCallable<{ postulacion_id: string }, { ok: true }>(
        functions,
        'revocarPortalCandidato',
      );
      await fn({ postulacion_id: post.id });
      window.alert('Portal revocado. El enlace ya no funciona.');
    } catch (e) {
      window.alert('No se pudo revocar: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  // D.3 · agradecimiento al candidato descartado (texto editable, sin causa).
  const DESCARTES = [
    'filtrado_no_cumple',
    'pre_entrevistado_no_interesado',
    'descartado_por_lider',
    'descartado_examenes_medicos',
    'desistio_candidato',
  ];
  const esDescartado = DESCARTES.includes(post.estado);

  function abrirAgradecimiento() {
    if (!post) return;
    const primer = post.candidato_nombre?.split(' ')[0] || 'integrante';
    setMensajeAgradecimiento(
      `Hola ${primer},\n\n` +
        `Te agradecemos sinceramente tu interés y el tiempo que dedicaste a nuestro proceso de ` +
        `atracción${post.cargo_nombre ? ` para el cargo ${post.cargo_nombre}` : ''} en Equitel.\n\n` +
        `En esta ocasión hemos continuado con otros integrantes. Valoramos mucho tu participación y ` +
        `conservaremos tu perfil para futuras oportunidades.\n\n` +
        `Te deseamos muchos éxitos.\n\n` +
        `Cordialmente,\nEquipo de Atracción · Organización Equitel`,
    );
    setAgradecerAbierto(true);
  }

  // Borrador con IA (enchufable). La categoría segura la decide el backend según
  // el estado; para casos confidenciales devuelve lenguaje neutro para revisar.
  async function maquillarConIA() {
    if (!post) return;
    setMaquillando(true);
    try {
      const fn = httpsCallable<
        { postulacion_id: string },
        { ok: true; mensaje: string; requiere_aprobacion: boolean; via: string }
      >(functions, 'maquillarMensajeIA');
      const res = await fn({ postulacion_id: post.id });
      setMensajeAgradecimiento(res.data.mensaje);
    } catch (e) {
      window.alert('No se pudo generar el borrador: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setMaquillando(false);
    }
  }

  async function enviarAgradecimiento() {
    if (!post) return;
    setEnviandoAgradecimiento(true);
    try {
      const fn = httpsCallable<
        { postulacion_id: string; mensaje: string },
        { ok: true; email_destinatario: string }
      >(functions, 'enviarAgradecimientoCandidato');
      const res = await fn({ postulacion_id: post.id, mensaje: mensajeAgradecimiento });
      window.alert(`Mensaje de agradecimiento enviado a ${res.data.email_destinatario}.`);
      setAgradecerAbierto(false);
    } catch (e) {
      window.alert('No se pudo enviar: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setEnviandoAgradecimiento(false);
    }
  }

  // E · prellenar y abrir el panel de condiciones (reenvío respeta lo ya enviado).
  function abrirCondiciones() {
    const c = (post?.condiciones_laborales ?? null) as Record<string, string> | null;
    const sb = Number(vacante?.salario_base ?? 0);
    const salarioVacante = sb > 0 ? formatearCOP(sb) : '';
    if (c) {
      setSalario(c.salario || salarioVacante);
      setComisiones(c.comisiones && c.comisiones !== 'No aplica' ? c.comisiones : '');
      setRodamiento(c.rodamiento && c.rodamiento !== 'No aplica' ? c.rodamiento : '');
    } else {
      setSalario(salarioVacante);
      setComisiones('');
      setRodamiento('');
    }
    // Horario y tipo de contrato se PRELLENAN desde la vacante (reu 18-ago); si la
    // vacante no los define, caen a lo ya enviado o quedan vacíos/editables.
    const horarioVac = String(vacante?.horario_laboral ?? '').trim();
    const tipoVac = String(vacante?.tipo_contrato ?? '').trim();
    const tiempoVac = String(vacante?.tiempo_contrato ?? '').trim();
    setHorario(horarioVac || c?.horario || '');
    if (tipoVac === 'temporal' || (!tipoVac && c?.tiempo_contrato)) {
      setTipoContrato('temporal');
      setTiempoContrato(tiempoVac || c?.tiempo_contrato || '');
    } else {
      setTipoContrato('indefinido');
      setTiempoContrato('');
    }
    setCondicionesAbierto(true);
  }

  // E · enviar condiciones laborales (tras apto médico = en_contratacion).
  async function enviarCondiciones() {
    if (!post) return;
    const parsed = condicionesLaboralesInputSchema.safeParse({
      salario,
      comisiones,
      rodamiento,
      horario,
      tipo_contrato: tipoContrato,
      tiempo_contrato: tiempoContrato,
    });
    if (!parsed.success) {
      window.alert(parsed.error.issues[0]?.message ?? 'Revisa los campos de condiciones.');
      return;
    }
    setEnviandoCondiciones(true);
    try {
      // Sube el perfil de cargo (PDF) a Storage para adjuntarlo al correo.
      let perfilCargoUrl = '';
      if (perfilCargo) {
        // Tipo por contenido (un PDF sin extensión se rechazaba): utils/archivos.
        const listo = await prepararArchivo(perfilCargo, { permitidos: ['pdf'], maxBytes: 8 * MB });
        const r = storageRef(storage, `perfiles_cargo/${post.id}/${Date.now()}_${listo.nombreSeguro}`);
        await uploadBytes(r, listo.blob, { contentType: listo.contentType });
        perfilCargoUrl = await getDownloadURL(r);
      }
      const fn = httpsCallable<
        {
          postulacion_id: string;
          salario: string;
          comisiones: string;
          rodamiento: string;
          horario: string;
          tipo_contrato: string;
          tiempo_contrato: string;
          perfil_cargo_url?: string;
        },
        { ok: true; email_destinatario: string }
      >(functions, 'enviarCondicionesLaborales');
      const res = await fn({
        postulacion_id: post.id,
        salario,
        comisiones,
        rodamiento,
        horario,
        tipo_contrato: tipoContrato,
        tiempo_contrato: tiempoContrato,
        perfil_cargo_url: perfilCargoUrl || undefined,
      });
      window.alert(`Condiciones laborales enviadas a ${res.data.email_destinatario}.`);
      setCondicionesAbierto(false);
    } catch (e) {
      window.alert('No se pudo enviar: ' + mensajeErrorSubida(e, 'inténtalo de nuevo.'));
    } finally {
      setEnviandoCondiciones(false);
    }
  }

  // Paso 16 · enviar la orden de exámenes al candidato (con la orden del gestor).
  function abrirExamen() {
    const ex = examenes[0];
    setExCentro((ex?.centro_medico as string) || '');
    setExDireccion((ex?.orden_direccion as string) || '');
    setExRecomendaciones((ex?.orden_instrucciones as string) || '');
    setExFecha('');
    setExOrdenUrl((ex?.orden_url as string) || '');
    setExOrdenFile(null);
    setExamenAbierto(true);
  }

  async function enviarExamen() {
    if (!post) return;
    const ex = examenes[0];
    if (!ex) {
      window.alert(
        'Aún no hay solicitud de exámenes para este integrante; aparece al entrar a "en exámenes médicos".',
      );
      return;
    }
    if (!post.candidato_email) {
      window.alert(
        'El integrante no tiene correo registrado. Agrégalo en Datos Básicos antes de enviar la orden.',
      );
      return;
    }
    if (!exCentro.trim() && !exDireccion.trim() && !exOrdenFile && !exOrdenUrl.trim()) {
      window.alert('Indica al menos el centro / dirección o adjunta la orden.');
      return;
    }
    setEnviandoExamen(true);
    try {
      // Sube el PDF de la orden a Storage (si se adjuntó) → orden_url descargable.
      let ordenUrl = exOrdenUrl.trim();
      if (exOrdenFile) {
        const listo = await prepararArchivo(exOrdenFile, { permitidos: ['pdf', 'imagen'], maxBytes: 8 * MB });
        const r = storageRef(storage, `ordenes_examenes/${ex.id}/${Date.now()}_${listo.nombreSeguro}`);
        await uploadBytes(r, listo.blob, { contentType: listo.contentType });
        ordenUrl = await getDownloadURL(r);
      }
      const cita = exFecha ? Timestamp.fromDate(new Date(`${exFecha}T08:00:00`)) : null;
      // Solo los datos de la orden: el estado «enviada» y su fecha los pone el
      // servidor cuando el correo sale de verdad (incidente ET-MOS-1037, 10-dic).
      await actualizar('examenes_medicos', ex.id, {
        centro_medico: exCentro.trim(),
        orden_direccion: exDireccion.trim(),
        orden_instrucciones: exRecomendaciones.trim(),
        orden_url: ordenUrl || null,
        cita_para: cita,
      });
      const fn = httpsCallable<{ examen_id: string }, { ok: true; email_destinatario: string }>(
        functions,
        'enviarOrdenExamenCandidato',
      );
      const res = await fn({ examen_id: ex.id });
      window.alert(`Orden de exámenes enviada al integrante (${res.data.email_destinatario}).`);
      setExamenAbierto(false);
    } catch (e) {
      window.alert('No se pudo enviar la orden: ' + mensajeErrorSubida(e, 'inténtalo de nuevo.'));
    } finally {
      setEnviandoExamen(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-12 space-y-8">
      {/* Volver · GH y Documentación no pueden abrir /vacantes/:id/postulaciones
          (es del pipeline del analista): ellos vienen de Carpetas y vuelven allá. */}
      <Link
        to={soloCarpeta ? '/carpetas' : `/vacantes/${post.vacante_id}/postulaciones`}
        className="inline-flex items-center gap-1.5 text-[12px] text-text-muted hover:text-text-strong transition-colors"
      >
        <ArrowLeft size={13} strokeWidth={1.75} />
        {soloCarpeta ? 'Volver a carpetas' : 'Volver a postulaciones'}
      </Link>

      {/* ─── Hero ────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-6 flex-wrap">
        <div className="max-w-2xl">
          <Pill tono="brand" dot>
            Pasos 7 – 12 · Analista
          </Pill>
          <h1
            className="mt-4 text-[44px] font-light leading-[1.05] tracking-[-0.035em] text-text-strong"
            style={{ textWrap: 'balance' }}
          >
            {post.candidato_nombre}
          </h1>
          <p className="mt-3 flex items-center gap-3 text-[13px] text-text-muted flex-wrap">
            {post.candidato_email && (
              <span className="inline-flex items-center gap-1.5">
                <Mail size={12} strokeWidth={1.5} className="text-text-subtle" />
                {post.candidato_email}
              </span>
            )}
            {post.candidato_telefono && (
              <span className="inline-flex items-center gap-1.5">
                <Phone size={12} strokeWidth={1.5} className="text-text-subtle" />
                {post.candidato_telefono}
              </span>
            )}
          </p>
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <Pill tono={tono} dot>
              {etiquetaEstado(post.estado)}
            </Pill>
            {post.fuente === 'base_interna' && <Pill tono="info">🏢 Interno</Pill>}
            {post.movimiento_interno && (
              <Pill tono="info">
                ↔ Movimiento interno · {TIPO_MOVIMIENTO_LABEL[post.movimiento_interno.tipo]}
              </Pill>
            )}
          </div>
          <div className="mt-4">
            <FaseCandidato estado={post.estado} variante="full" />
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {puedeEditarDatos && (
            <button
              type="button"
              onClick={() => setEditarDatosAbierto(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
            >
              <Pencil size={12} strokeWidth={1.75} />
              Editar datos del candidato
            </button>
          )}
          <Link
            to={`/postulaciones/${post.id}/autorizacion-datos`}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
          >
            <FileSignature size={12} strokeWidth={1.75} />
            Autorización tratamiento de datos
          </Link>
          <Link
            to={`/postulaciones/${post.id}/autorizacion-imagen`}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
          >
            <FileSignature size={12} strokeWidth={1.75} />
            Acuerdo de imagen y voz
          </Link>
          {/* Portal del candidato: enlace siempre a la mano (copiar + reenviar). */}
          <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2 w-full sm:w-72">
            <p className="text-[11px] uppercase tracking-[0.1em] font-semibold text-text-subtle">
              Portal del integrante
            </p>
            {enlacePortal ? (
              <>
                <div className="flex items-center gap-1.5">
                  <input
                    readOnly
                    value={enlacePortal}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-text-body"
                  />
                  <button
                    onClick={copiarEnlacePortal}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-text-strong hover:bg-slate-50"
                  >
                    {copiadoEnlace ? (
                      <Check size={12} strokeWidth={2} className="text-success-700" />
                    ) : (
                      <Copy size={12} strokeWidth={1.75} />
                    )}
                    {copiadoEnlace ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
                <p className="text-[10.5px] text-text-subtle leading-[1.45]">
                  Cópialo y compártelo por WhatsApp u otro medio si hace falta. El integrante entra con
                  su número de cédula.
                </p>
              </>
            ) : (
              <p className="text-[11px] text-text-muted leading-[1.45]">
                {post.portal_revocado_en
                  ? 'El portal está revocado. Reenvíalo para reabrir el enlace.'
                  : 'Aún no hay enlace. Envíalo al integrante para generarlo (le llega por correo).'}
              </p>
            )}
            <button
              onClick={enviarPortal}
              disabled={enviandoPortal}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-brand-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-brand-700 disabled:opacity-60 transition-colors duration-150"
            >
              <Mail size={12} strokeWidth={1.75} />
              {enviandoPortal
                ? 'Enviando…'
                : post.portal_enviado_en
                  ? 'Reenviar por correo'
                  : 'Enviar al integrante'}
            </button>
            {post.portal_token && !post.portal_revocado_en && (
              <button
                onClick={revocarPortal}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-muted hover:bg-slate-50 transition-colors duration-150"
              >
                Revocar portal
              </button>
            )}
          </div>
          {esDescartado && (
            <button
              onClick={abrirAgradecimiento}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
            >
              <Mail size={12} strokeWidth={1.75} />
              {post.agradecimiento_enviado_en ? 'Reenviar agradecimiento' : 'Enviar agradecimiento'}
            </button>
          )}
          {post.estado === 'en_contratacion' && (
            <button
              onClick={abrirCondiciones}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
            >
              <Mail size={12} strokeWidth={1.75} />
              {post.condiciones_enviadas_en
                ? 'Reenviar condiciones laborales'
                : 'Enviar condiciones laborales'}
            </button>
          )}
          {post.movimiento_interno && post.estado === 'en_contratacion' && (
            <button
              onClick={solicitarExamenesMovimiento}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
              title="Solo si aplica para este movimiento (opcional)"
            >
              <HeartPulse size={12} strokeWidth={1.75} />
              Solicitar exámenes médicos
            </button>
          )}
          {post.estado === 'en_contratacion' && <FechaIngresoPrevistaInline postulacion={post} />}
          {(post.estado === 'en_contratacion' || post.estado === 'contratado') && (
            <FechaVinculacionInline postulacion={post} />
          )}
          {(post.estado === 'en_contratacion' || post.estado === 'contratado') && (
            <button
              onClick={() => setCartaBienvenidaAbierta(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
            >
              <FileText size={12} strokeWidth={1.75} />
              Carta de bienvenida
            </button>
          )}
          {post.estado === 'en_examenes_medicos' && (
            <button
              onClick={abrirExamen}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50 transition-colors duration-150"
            >
              <HeartPulse size={12} strokeWidth={1.75} />
              {examenes[0]?.enviada_al_candidato_en
                ? 'Reenviar orden de exámenes'
                : 'Enviar orden de exámenes'}
            </button>
          )}
          {(post.consentimiento_datos_aceptado_en || post.consentimiento_imagen_aceptado_en) && (
            <p className="text-[11px] text-text-muted leading-[1.5] px-0.5">
              Consentimientos:{' '}
              <span className={post.consentimiento_datos_aceptado_en ? 'text-success-700 font-medium' : ''}>
                {post.consentimiento_datos_aceptado_en ? '✓' : '○'} datos
              </span>
              {' · '}
              <span className={post.consentimiento_imagen_aceptado_en ? 'text-success-700 font-medium' : ''}>
                {post.consentimiento_imagen_aceptado_en ? '✓' : '○'} imagen y voz
              </span>
            </p>
          )}
        </div>
      </div>

      {editarDatosAbierto && (
        <EditarDatosModal
          candidatoId={post.candidato_id}
          postulacionId={post.id}
          postulacionEstado={post.estado}
          onClose={() => setEditarDatosAbierto(false)}
        />
      )}

      {cartaBienvenidaAbierta && (
        <CartaBienvenidaModal postulacion={post} onClose={() => setCartaBienvenidaAbierta(false)} />
      )}

      {agradecerAbierto && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3 print:hidden">
          <div>
            <p className="text-[13px] font-semibold text-text-strong">
              Mensaje de agradecimiento al integrante
            </p>
            <p className="text-[11px] text-text-muted mt-0.5">
              Edítalo si quieres. <strong>No menciones el motivo del descarte.</strong>
            </p>
          </div>
          {post.estado === 'descartado_examenes_medicos' && (
            <div className="rounded-md border border-danger-500/30 bg-danger-50 px-3 py-2.5">
              <p className="text-[12px] font-semibold text-danger-700">
                ⚠️ Descarte CONFIDENCIAL · exámenes médicos
              </p>
              <p className="text-[11px] text-danger-700 mt-0.5 leading-[1.5]">
                El mensaje <strong>nunca</strong> debe revelar la causa: no menciones exámenes,
                salud, diagnóstico ni aptitud médica. Usa solo lenguaje neutro de agradecimiento.
                Se valida antes de enviar.
              </p>
            </div>
          )}
          <textarea
            value={mensajeAgradecimiento}
            onChange={(e) => setMensajeAgradecimiento(e.target.value)}
            rows={9}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] text-text-strong focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
          />
          <div className="flex gap-2 justify-end items-center">
            <button
              onClick={maquillarConIA}
              disabled={maquillando}
              className="mr-auto inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-brand-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Sparkles size={12} strokeWidth={1.75} />
              {maquillando ? 'Generando…' : 'Mejorar con IA'}
            </button>
            <button
              onClick={() => setAgradecerAbierto(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              onClick={enviarAgradecimiento}
              disabled={enviandoAgradecimiento || mensajeAgradecimiento.trim().length < 10}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              <Mail size={12} strokeWidth={1.75} />
              {enviandoAgradecimiento ? 'Enviando…' : 'Enviar agradecimiento'}
            </button>
          </div>
        </div>
      )}

      {condicionesAbierto && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3 print:hidden">
          <div>
            <p className="text-[13px] font-semibold text-text-strong">Enviar condiciones laborales</p>
            <p className="text-[11px] text-text-muted mt-0.5">
              Cargo, empresa y unidad salen de la vacante. Diligencia el salario, comisiones,
              rodamiento, horario y tipo de contrato.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">Salario *</span>
              <input
                value={salario}
                onChange={(e) => {
                  const d = soloDigitos(e.target.value);
                  setSalario(d ? formatearCOP(Number(d)) : '');
                }}
                inputMode="numeric"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="$ 2.500.000"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Horario
                {horarioBloqueado && (
                  <span className="font-normal text-text-subtle"> · definido en la vacante</span>
                )}
              </span>
              <input
                value={horario}
                onChange={(e) => setHorario(e.target.value)}
                readOnly={horarioBloqueado}
                className={cn(
                  'w-full rounded-md border border-slate-300 px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40',
                  horarioBloqueado ? 'bg-slate-50 text-text-muted' : 'bg-white',
                )}
                placeholder="L–V 8:00–17:00"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Comisiones <span className="font-normal text-text-subtle">(si aplica)</span>
              </span>
              <input
                value={comisiones}
                onChange={(e) => setComisiones(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="Ej. 3% sobre ventas · vacío = No aplica"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Rodamiento <span className="font-normal text-text-subtle">(si aplica)</span>
              </span>
              <input
                value={rodamiento}
                onChange={(e) => {
                  const d = soloDigitos(e.target.value);
                  setRodamiento(d ? formatearCOP(Number(d)) : '');
                }}
                inputMode="numeric"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="$ · vacío = No aplica"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Tipo de contrato
                {tipoBloqueado && (
                  <span className="font-normal text-text-subtle"> · definido en la vacante</span>
                )}
              </span>
              <select
                value={tipoContrato}
                onChange={(e) => setTipoContrato(e.target.value as 'indefinido' | 'temporal')}
                disabled={tipoBloqueado}
                className={cn(
                  'w-full rounded-md border border-slate-300 px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40',
                  tipoBloqueado ? 'bg-slate-50 text-text-muted' : 'bg-white',
                )}
              >
                <option value="indefinido">Indefinido</option>
                <option value="temporal">Temporal</option>
              </select>
            </label>
            {tipoContrato === 'temporal' && (
              <label className="block">
                <span className="block text-[11px] font-medium text-text-muted mb-1">
                  Tiempo del contrato *
                </span>
                <input
                  value={tiempoContrato}
                  onChange={(e) => setTiempoContrato(e.target.value)}
                  readOnly={tipoBloqueado}
                  className={cn(
                    'w-full rounded-md border border-slate-300 px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40',
                    tipoBloqueado ? 'bg-slate-50 text-text-muted' : 'bg-white',
                  )}
                  placeholder="6 meses / 1 año"
                />
              </label>
            )}
          </div>
          <label className="block">
            <span className="block text-[11px] font-medium text-text-muted mb-1">
              Perfil de cargo (PDF, opcional — se adjunta al correo)
            </span>
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setPerfilCargo(e.target.files?.[0] ?? null)}
              className="block w-full text-[12px] text-text-muted file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-text-strong hover:file:bg-slate-50"
            />
            {perfilCargo && (
              <span className="mt-1 inline-block text-[11px] text-text-subtle">
                Adjunto: {perfilCargo.name}
              </span>
            )}
          </label>
          <p className="text-[11px] text-text-subtle">
            Se envía al integrante con <strong>copia a coordinación</strong> y responder le llega al
            analista.
          </p>
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setCondicionesAbierto(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              onClick={enviarCondiciones}
              disabled={enviandoCondiciones}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              <Mail size={12} strokeWidth={1.75} />
              {enviandoCondiciones ? 'Enviando…' : 'Enviar condiciones'}
            </button>
          </div>
        </div>
      )}

      {examenAbierto && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3 print:hidden">
          <div>
            <p className="text-[13px] font-semibold text-text-strong">
              Enviar orden de exámenes médicos
            </p>
            <p className="text-[11px] text-text-muted mt-0.5">
              Con la orden que te devolvió el gestor: diligencia los datos, adjunta el PDF y
              envíasela al integrante. Le llega por correo y queda descargable en su portal.
            </p>
          </div>
          {!post.candidato_email && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              El integrante no tiene correo registrado. Agrégalo en Datos Básicos antes de enviar.
            </p>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">Centro médico</span>
              <input
                value={exCentro}
                onChange={(e) => setExCentro(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="Colsanitas"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Fecha / cita <span className="font-normal text-text-subtle">(opcional)</span>
              </span>
              <input
                type="date"
                value={exFecha}
                onChange={(e) => setExFecha(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-[11px] font-medium text-text-muted mb-1">Dirección</span>
              <input
                value={exDireccion}
                onChange={(e) => setExDireccion(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="Cra 00 # 00-00, ciudad"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-[11px] font-medium text-text-muted mb-1">
                Recomendaciones
              </span>
              <textarea
                value={exRecomendaciones}
                onChange={(e) => setExRecomendaciones(e.target.value)}
                rows={2}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px] focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40"
                placeholder="Ayuno de 8 h, llevar documento, horario de atención…"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-[11px] font-medium text-text-muted mb-1">
              Orden de exámenes (PDF o imagen) — se adjunta al correo y queda en el portal
            </span>
            <input
              type="file"
              accept="application/pdf,image/*"
              onChange={(e) => setExOrdenFile(e.target.files?.[0] ?? null)}
              className="block w-full text-[12px] text-text-muted file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-text-strong hover:file:bg-slate-50"
            />
            {exOrdenFile ? (
              <span className="mt-1 inline-block text-[11px] text-text-subtle">
                Adjunto: {exOrdenFile.name}
              </span>
            ) : exOrdenUrl ? (
              <span className="mt-1 inline-block text-[11px] text-text-subtle">
                Ya hay una orden cargada. Adjunta otra solo si quieres reemplazarla.
              </span>
            ) : null}
          </label>
          <p className="text-[11px] text-text-subtle">
            Se envía al integrante; al responder le llega al analista.
          </p>
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setExamenAbierto(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-[12px] font-medium text-text-strong hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              onClick={enviarExamen}
              disabled={enviandoExamen}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              <HeartPulse size={12} strokeWidth={1.75} />
              {enviandoExamen ? 'Enviando…' : 'Enviar orden'}
            </button>
          </div>
          {enviandoExamen && (
            <p className="mt-2 text-right text-[11px] text-text-muted">
              Enviando el correo… puede tardar unos segundos. No cierres ni recargues la página.
            </p>
          )}
        </div>
      )}

      {criticidad && <PoliticaCriticidadBanner criticidad={criticidad} />}

      {/* ─── Tabs ────────────────────────────────────────────── */}
      <div className="border-b border-slate-200">
        <nav className="flex gap-6 flex-wrap -mb-px">
          {tabsVisibles.map((t) => {
            const opcional = tabEsOpcional(t, criticidad);
            const activo = tabActivo === t;
            return (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  'relative pb-3 text-[13px] font-medium capitalize transition-colors duration-150 ease-out flex items-center gap-1.5',
                  activo
                    ? 'text-text-strong border-b-2 border-brand-600'
                    : 'text-text-muted hover:text-text-strong border-b-2 border-transparent',
                )}
              >
                {t}
                {opcional && (
                  <span className="rounded-full bg-success-50 text-success-700 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.06em] normal-case">
                    opcional
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* ─── Contenido tabs ──────────────────────────────────── */}
      <div>
        {tabActivo === 'pruebas' && (
          <PruebasTab postulacion={post} pruebasSugeridas={cargo?.pruebas_sugeridas ?? []} />
        )}
        {tabActivo === 'entrevistas' && (
          <EntrevistasTab
            postulacion={post}
            liderUid={vacante?.lider_uid ?? null}
            liderNombre={vacante?.lider_nombre ?? null}
          />
        )}
        {tabActivo === 'referencias' && <ReferenciasTab postulacion={post} />}
        {tabActivo === 'documentos' && (
          <DocumentosTab
            postulacion={post}
            esAprendiz={post.es_aprendiz === true || vacante?.es_aprendiz === true}
          />
        )}
        {tabActivo === 'informe' && <InformeTab postulacion={post} />}
        {tabActivo === 'diligencia' && <DebidaDiligenciaTab postulacion={post} />}
        {tabActivo === 'datos básicos' && <DatosBasicosTab postulacion={post} />}
      </div>
    </div>
  );
}

interface SubProps {
  postulacion: PostulacionDoc;
}

// ───────────────────────────────────────────────────────────────
// Fecha PREVISTA de ingreso (DotaTrack 17-nov): el primer día de trabajo acordado,
// registrado en contratación SIN cerrar el proceso (eso lo hace la fecha de
// vinculación). DotaTrack la recibe por la API para tener la dotación ese día.
// Escritura directa: las reglas permiten a staff/analista/documentación
// actualizar la postulación sin cambiar el estado.
// ───────────────────────────────────────────────────────────────
function FechaIngresoPrevistaInline({ postulacion }: SubProps) {
  const { actualizar } = useMutacion();
  const actual = postulacion.fecha_ingreso_prevista?.toDate?.();
  const [fecha, setFecha] = useState(actual ? formatearFecha(actual, 'yyyy-MM-dd') : '');
  const [guardando, setGuardando] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar() {
    setError(null);
    setGuardando(true);
    setOk(false);
    try {
      await actualizar('postulaciones', postulacion.id, {
        // Mediodía de Bogotá: la fecha no se corre de día por la zona horaria.
        fecha_ingreso_prevista: fecha ? Timestamp.fromDate(new Date(`${fecha}T12:00:00-05:00`)) : null,
      });
      setOk(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la fecha.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5 print:hidden">
      <p className="text-[10px] font-bold uppercase tracking-[0.10em] text-text-muted mb-1.5">
        Fecha prevista de ingreso
      </p>
      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="date"
          value={fecha}
          onChange={(e) => {
            setFecha(e.target.value);
            setOk(false);
          }}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-[12px] text-text-strong"
        />
        <button
          onClick={guardar}
          disabled={guardando}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-text-strong hover:bg-slate-50 disabled:opacity-50"
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
        {ok && <span className="text-[11px] text-success-700 font-medium">✓ Guardada</span>}
      </div>
      <p className="text-[11px] text-text-subtle mt-1">
        Primer día de trabajo acordado. No cierra el proceso; lo recibe DotaTrack para tener lista la
        dotación.
      </p>
      {error && <p className="text-[11px] text-danger-700 mt-1">{error}</p>}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────
// Fecha de vinculación (reu 18-ago): la analista registra a mano la fecha REAL de
// ingreso del integrante en la fase de contratación (distinta del estado
// 'contratado'). Alimenta el indicador. Escritura directa — las reglas permiten a
// staff/analista/documentación actualizar la postulación sin cambiar el estado.
// ───────────────────────────────────────────────────────────────
function FechaVinculacionInline({ postulacion }: SubProps) {
  const actual = postulacion.fecha_vinculacion?.toDate?.();
  const [fecha, setFecha] = useState(actual ? actual.toISOString().slice(0, 10) : '');
  const [guardando, setGuardando] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Registrar la fecha CIERRA el proceso: la callable marca contratado + cierra la
  // vacante (reu Karen 27-ago). Se confirma porque es una acción de cierre.
  async function guardar() {
    if (!fecha) return;
    setError(null);
    const yaContratado = postulacion.estado === 'contratado';
    if (
      !yaContratado &&
      !window.confirm(
        'Al registrar la fecha de vinculación, el candidato quedará CONTRATADO y el proceso se CERRARÁ automáticamente. ¿Continuar?',
      )
    )
      return;
    setGuardando(true);
    setOk(false);
    try {
      const fn = httpsCallable<
        { postulacion_id: string; fecha: string },
        { ok: true; cerroVacante: boolean; yaContratado: boolean }
      >(functions, 'registrarFechaVinculacion');
      await fn({ postulacion_id: postulacion.id, fecha });
      setOk(true);
    } catch (e) {
      setError(mensajeErrorFuncion(e, 'No se pudo registrar la fecha.'));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5 print:hidden">
      <p className="text-[10px] font-bold uppercase tracking-[0.10em] text-text-muted mb-1.5">
        Fecha de vinculación
      </p>
      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="date"
          value={fecha}
          onChange={(e) => {
            setFecha(e.target.value);
            setOk(false);
          }}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-[12px] text-text-strong"
        />
        <button
          onClick={guardar}
          disabled={guardando || !fecha}
          className="rounded-md bg-brand-600 text-white px-3 py-1.5 text-[12px] font-semibold hover:bg-brand-500 disabled:opacity-50"
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
        {ok && <span className="text-[11px] text-success-700 font-medium">✓ Guardada · proceso cerrado</span>}
      </div>
      {error && <p className="text-[11px] text-danger-700 mt-1.5">{error}</p>}
      <p className="text-[10px] text-text-subtle mt-1.5">
        Fecha real de ingreso del integrante. Al guardarla, el candidato queda contratado y el
        proceso se cierra automáticamente.
      </p>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────
// Pruebas (paso 7)
// ───────────────────────────────────────────────────────────────
/** Pruebas estándar que se envían siempre (Karen 19-ago): 2 formularios de Google
 *  + "Queremos conocerte". Las que son PDF se cargan con el botón "Subir PDF". */
const PRUEBAS_ESTANDAR = {
  filas: [
    // Link nuevo pedido por Karen (20-oct).
    {
      nombre: 'Test 1',
      link: 'https://docs.google.com/forms/d/e/1FAIpQLSdea3Gp5untHo5pmfD4eCD4S5O4kzVKBmO_d9omuoAnYw0FMg/viewform',
    },
    {
      nombre: 'Test 2',
      link: 'https://docs.google.com/forms/d/e/1FAIpQLSfCvLYIM1V_zjn6K37BxrPY67mzNV2goMIv1UShYGYYQDh_rg/viewform',
    },
    {
      nombre: 'Queremos conocerte',
      link: 'https://docs.google.com/forms/d/e/1FAIpQLSd6DYIcZlO5m_YW_wVyJxHAiuApCJ67ytimgSigRzDPbTm-SQ/viewform',
    },
  ],
  instrucciones: [
    'Buen día,',
    '',
    'Recibe un cordial saludo.',
    '',
    'Para continuar nuestro proceso de atracción, a continuación encontrarás las instrucciones para que puedas realizar o diligenciar los siguientes test y formularios en el menor tiempo posible y de manera concentrada. Lee las instrucciones para compartir los resultados de cada uno.',
    '',
    'Test 1. Encontrarás un formulario de preguntas muy simples; esta prueba no tiene tiempo determinado, no existen respuestas correctas o incorrectas. Tus respuestas ayudarán a conocer cómo piensas, cómo te sientes y cómo te comportas generalmente.',
    '',
    'Test 2. Encontrarás un formulario con instrucciones claras. En la Parte A, marca 1 en las frases que sean muy descriptivas de ti y 0 en las que no; en la Parte B, califica de 0 a 5 qué tanto te describen los párrafos, siendo 0 (en absoluto) y 5 (completamente).',
    '',
    'Formulario "Queremos conocerte": buscamos conocer un poco más de ti y de tu contexto.',
    '',
    'Agradecemos tu atención y quedamos atentos a cualquier inquietud.',
  ].join('\n'),
};

function PruebasTab({
  postulacion,
  pruebasSugeridas = [],
}: SubProps & { pruebasSugeridas?: string[] }) {
  interface P {
    id: string;
    nombre: string;
    tipo: string;
    proveedor: string;
    enviada_en: Timestamp;
    realizada_en: Timestamp | null;
    resultado_resumen: string | null;
    cumple_expectativas: boolean | null;
    [k: string]: unknown;
  }
  const { docs } = useColeccion<P>('pruebas', {
    filtros: [['postulacion_id', '==', postulacion.id]],
  });
  const { crear, actualizar } = useMutacion();
  const [tipo, setTipo] = useState<'psicotecnica' | 'tecnica' | 'conocimiento'>('psicotecnica');
  const [instrucciones, setInstrucciones] = useState('');
  // Lista de pruebas a enviar de una sola vez (varios links en un correo).
  const [filas, setFilas] = useState<{ nombre: string; link: string }[]>([
    { nombre: '', link: '' },
  ]);
  const [enviandoCorreo, setEnviandoCorreo] = useState(false);
  const [registrando, setRegistrando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);
  const [subiendoIdx, setSubiendoIdx] = useState<number | null>(null);

  const emailCandidato = (postulacion.candidato_email ?? '').trim();
  const filasCompletas = filas.filter((f) => f.nombre.trim() && f.link.trim());
  const filasConNombre = filas.filter((f) => f.nombre.trim());

  function setFila(i: number, patch: Partial<{ nombre: string; link: string }>) {
    setFilas((prev) => prev.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
    setMsg(null);
  }
  function agregarFila() {
    setFilas((prev) => [...prev, { nombre: '', link: '' }]);
  }
  function quitarFila(i: number) {
    setFilas((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : prev));
  }

  // Sube un PDF de la prueba a Storage y usa su URL de descarga como link: esa URL
  // (con token) SÍ abre para el integrante sin cuenta, a diferencia de un Drive
  // restringido que le pedía "solicitar acceso" (reu 18-ago).
  async function subirPdf(i: number, file: File) {
    setSubiendoIdx(i);
    setMsg(null);
    try {
      const listo = await prepararArchivo(file, { permitidos: ['pdf'], maxBytes: 10 * MB });
      const r = storageRef(storage, `pruebas_docs/${postulacion.id}/${Date.now()}_${listo.nombreSeguro}`);
      await uploadBytes(r, listo.blob, { contentType: listo.contentType });
      const url = await getDownloadURL(r);
      setFilas((prev) =>
        prev.map((f, idx) =>
          idx === i ? { nombre: f.nombre.trim() || file.name.replace(/\.pdf$/i, ''), link: url } : f,
        ),
      );
      setMsg({ tipo: 'ok', texto: 'PDF subido. El integrante lo abrirá desde el correo.' });
    } catch (e) {
      setMsg({ tipo: 'err', texto: mensajeErrorSubida(e, 'No se pudo subir el PDF.') });
    } finally {
      setSubiendoIdx(null);
    }
  }

  // Pre-carga los nombres de las pruebas definidas para el cargo (matriz
  // prueba×cargo). Los links se pegan a mano (Magneto/formulario). Así se
  // pueden enviar "todas las del cargo" sin teclear cada nombre.
  function cargarDelCargo() {
    if (pruebasSugeridas.length === 0) {
      setMsg({ tipo: 'err', texto: 'Este cargo no tiene pruebas sugeridas en el catálogo.' });
      return;
    }
    const yaPresentes = new Set(
      filas.map((f) => f.nombre.trim().toLowerCase()).filter(Boolean),
    );
    const nuevas = pruebasSugeridas
      .filter((n) => n.trim() && !yaPresentes.has(n.trim().toLowerCase()))
      .map((n) => ({ nombre: n.trim(), link: '' }));
    if (nuevas.length === 0) {
      setMsg({ tipo: 'ok', texto: 'Las pruebas del cargo ya están en la lista. Pega los links.' });
      return;
    }
    setFilas((prev) => {
      const base = prev.filter((f) => f.nombre.trim() || f.link.trim());
      return [...base, ...nuevas];
    });
    setMsg({ tipo: 'ok', texto: `Se cargaron ${nuevas.length} prueba(s) del cargo. Pega los links.` });
  }

  // Carga las 2 pruebas de Google + "Queremos conocerte" con sus links e instrucciones fijos.
  function cargarEstandar() {
    const yaLinks = new Set(filas.map((f) => f.link.trim()).filter(Boolean));
    const nuevas = PRUEBAS_ESTANDAR.filas.filter((f) => !yaLinks.has(f.link));
    setFilas((prev) => {
      const base = prev.filter((f) => f.nombre.trim() || f.link.trim());
      return [...base, ...nuevas];
    });
    if (!instrucciones.trim()) setInstrucciones(PRUEBAS_ESTANDAR.instrucciones);
    setMsg({
      tipo: 'ok',
      texto:
        nuevas.length > 0
          ? `Se cargaron ${nuevas.length} prueba(s) estándar. Los PDF se suben aparte con "Subir PDF".`
          : 'Las pruebas estándar ya estaban en la lista.',
    });
  }

  // Envía un solo correo con todas las pruebas que tengan nombre + link.
  async function enviarPorCorreo() {
    setMsg(null);
    if (filasCompletas.length === 0) {
      setMsg({ tipo: 'err', texto: 'Agrega al menos una prueba con nombre y link.' });
      return;
    }
    setEnviandoCorreo(true);
    try {
      const fn = httpsCallable<
        {
          postulacion_id: string;
          tipo: string;
          instrucciones: string;
          pruebas: { nombre: string; link: string }[];
        },
        { ok: true; enviadas: number; email_destinatario: string }
      >(functions, 'enviarPruebaCandidato');
      const res = await fn({
        postulacion_id: postulacion.id,
        tipo,
        instrucciones,
        pruebas: filasCompletas,
      });
      setMsg({
        tipo: 'ok',
        texto: `${res.data.enviadas} prueba(s) enviada(s) a ${res.data.email_destinatario}.`,
      });
      setFilas([{ nombre: '', link: '' }]);
      setInstrucciones('');
    } catch (e) {
      const raw = e instanceof Error ? e.message : 'No se pudieron enviar las pruebas.';
      setMsg({ tipo: 'err', texto: raw });
    } finally {
      setEnviandoCorreo(false);
    }
  }

  // Registra las pruebas (con nombre) sin mandar correo — para envíos por fuera.
  async function registrarSolo() {
    if (filasConNombre.length === 0) return;
    setRegistrando(true);
    try {
      for (const f of filasConNombre) {
        await crear('pruebas', {
          postulacion_id: postulacion.id,
          candidato_id: postulacion.candidato_id,
          proceso_id: postulacion.proceso_id,
          tipo,
          proveedor: 'externo',
          codigo_prueba: f.nombre.toLowerCase().replace(/\s+/g, '_'),
          nombre: f.nombre,
          link_prueba: f.link.trim() || null,
          instrucciones: instrucciones.trim() || null,
          enviada_en: Timestamp.now(),
          realizada_en: null,
          resultado_url: null,
          resultado_resumen: null,
          competencias: null,
          cumple_expectativas: null,
        });
      }
      setMsg({ tipo: 'ok', texto: `${filasConNombre.length} prueba(s) registrada(s) sin correo.` });
      setFilas([{ nombre: '', link: '' }]);
      setInstrucciones('');
    } catch (e) {
      setMsg({ tipo: 'err', texto: e instanceof Error ? e.message : 'No se pudo registrar.' });
    } finally {
      setRegistrando(false);
    }
  }

  async function registrarResultado(p: P) {
    const resumen = window.prompt('Resumen del resultado:');
    if (resumen == null) return;
    const cumple = window.confirm('¿Cumple expectativas? OK = sí');
    await actualizar('pruebas', p.id, {
      realizada_en: Timestamp.now(),
      resultado_resumen: resumen,
      cumple_expectativas: cumple,
    });
  }

  return (
    <div className="space-y-6">
      <Card padding="lg">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <div className="flex items-center gap-2">
            <Sparkles size={14} strokeWidth={1.75} className="text-text-muted" />
            <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
              Enviar pruebas · paso 7
            </p>
          </div>
          <select
            value={tipo}
            onChange={(e) =>
              setTipo(e.target.value as 'psicotecnica' | 'tecnica' | 'conocimiento')
            }
            className={cn(inputClass, 'w-auto')}
          >
            <option value="psicotecnica">Psicotécnica</option>
            <option value="tecnica">Técnica</option>
            <option value="conocimiento">Conocimiento</option>
          </select>
        </div>

        <div className="space-y-3">
          {/* Filas de pruebas: varios links en un solo correo */}
          {filas.map((f, i) => (
            <div key={i} className="flex gap-2 flex-wrap items-start">
              <input
                value={f.nombre}
                onChange={(e) => setFila(i, { nombre: e.target.value })}
                placeholder="Nombre de la prueba"
                className={cn(inputClass, 'w-full md:w-[220px]')}
              />
              <input
                value={f.link}
                onChange={(e) => setFila(i, { link: e.target.value })}
                placeholder="Link (Magneto, formulario…) o sube un PDF →"
                className={cn(inputClass, 'flex-1 min-w-[200px]')}
              />
              <label
                className={cn(
                  'cursor-pointer inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-medium text-text-muted hover:bg-slate-50 whitespace-nowrap',
                  subiendoIdx === i && 'opacity-60 pointer-events-none',
                )}
                title="Sube un PDF (se aloja para que el integrante lo abra desde el correo)"
              >
                {subiendoIdx === i ? 'Subiendo…' : 'Subir PDF'}
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void subirPdf(i, file);
                    e.target.value = '';
                  }}
                />
              </label>
              {filas.length > 1 && (
                <button
                  type="button"
                  onClick={() => quitarFila(i)}
                  className="px-2 py-2 text-text-subtle hover:text-danger-600"
                  title="Quitar"
                >
                  <X size={15} strokeWidth={1.75} />
                </button>
              )}
            </div>
          ))}

          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={agregarFila}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:text-brand-800"
            >
              + Agregar otra prueba
            </button>
            {pruebasSugeridas.length > 0 && (
              <button
                type="button"
                onClick={cargarDelCargo}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:text-brand-800"
              >
                Cargar pruebas del cargo ({pruebasSugeridas.length})
              </button>
            )}
            <button
              type="button"
              onClick={cargarEstandar}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:text-brand-800"
            >
              Cargar pruebas estándar (3)
            </button>
          </div>

          <textarea
            value={instrucciones}
            onChange={(e) => setInstrucciones(e.target.value)}
            rows={2}
            placeholder="Instrucciones para el integrante (opcional): plazo, duración, recomendaciones…"
            className={textareaClass}
          />

          <div className="flex items-center gap-2 flex-wrap pt-1">
            <Button
              onClick={enviarPorCorreo}
              variant="brand-primary"
              loading={enviandoCorreo}
              disabled={enviandoCorreo || registrando || filasCompletas.length === 0 || !emailCandidato}
              icon={<Mail size={13} strokeWidth={1.75} />}
            >
              {enviandoCorreo
                ? 'Enviando…'
                : `Enviar al integrante${filasCompletas.length > 1 ? ` (${filasCompletas.length})` : ''}`}
            </Button>
            <Button
              onClick={registrarSolo}
              variant="neutral-secondary"
              loading={registrando}
              disabled={enviandoCorreo || registrando || filasConNombre.length === 0}
            >
              Solo registrar (sin correo)
            </Button>
            {!emailCandidato && (
              <span className="text-[11px] text-warning-700">
                El integrante no tiene correo — agrégalo en Datos Básicos para poder enviarle la prueba.
              </span>
            )}
          </div>

          {msg && (
            <div
              className={cn(
                'rounded-md border px-3 py-2 text-[12px]',
                msg.tipo === 'ok'
                  ? 'border-success-500/20 bg-success-50 text-success-700'
                  : 'border-danger-500/20 bg-danger-50 text-danger-700',
              )}
            >
              {msg.texto}
            </div>
          )}
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 text-text-muted">
            <tr>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Nombre
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Tipo
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Enviada
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Realizada
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Resultado
              </th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-text-muted text-[13px]">
                  Sin pruebas enviadas todavía.
                </td>
              </tr>
            )}
            {docs.map((p) => (
              <tr
                key={p.id}
                className="border-t border-slate-100 hover:bg-slate-50/30 transition-colors"
              >
                <td className="px-4 py-3 font-medium text-text-strong">{p.nombre}</td>
                <td className="px-4 py-3 text-text-muted capitalize">{p.tipo}</td>
                <td className="px-4 py-3 text-text-muted text-[12px] tabular-nums">
                  {formatearFecha(p.enviada_en.toDate())}
                </td>
                <td className="px-4 py-3 text-text-muted text-[12px] tabular-nums">
                  {p.realizada_en ? formatearFecha(p.realizada_en.toDate()) : '—'}
                </td>
                <td className="px-4 py-3 text-[12px]">
                  {p.cumple_expectativas === true && (
                    <Pill tono="success" dot>
                      Cumple
                    </Pill>
                  )}
                  {p.cumple_expectativas === false && (
                    <Pill tono="warning" dot>
                      No cumple
                    </Pill>
                  )}
                  {p.cumple_expectativas === null && p.resultado_resumen && (
                    <span className="text-text-body">{p.resultado_resumen}</span>
                  )}
                  {p.cumple_expectativas === null && !p.resultado_resumen && (
                    <span className="text-text-subtle">—</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {!p.realizada_en && (
                    <button
                      onClick={() => registrarResultado(p)}
                      className="text-[12px] text-brand-700 hover:text-brand-800 hover:underline font-medium"
                    >
                      Registrar resultado
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────
// Entrevistas (pasos 8 y 13)
// ───────────────────────────────────────────────────────────────
function EntrevistasTab({
  postulacion,
  liderUid,
  liderNombre,
}: SubProps & { liderUid?: string | null; liderNombre?: string | null }) {
  interface E {
    id: string;
    tipo: string;
    modalidad: string;
    programada_para: Timestamp;
    entrevistador_nombre: string;
    estado: string;
    feedback: { notas: string } | null;
    [k: string]: unknown;
  }
  const { docs } = useColeccion<E>('entrevistas', {
    filtros: [['postulacion_id', '==', postulacion.id]],
  });
  const { crear, actualizar } = useMutacion();
  const { user, perfil } = useAuth();
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState('10:00');
  const [tipo, setTipo] = useState<'analista' | 'lider'>('analista');
  const [modalidad, setModalidad] = useState<'presencial' | 'virtual' | 'telefonica'>('virtual');
  const [link, setLink] = useState('');
  const [sedeDireccion, setSedeDireccion] = useState('');
  const [agendando, setAgendando] = useState(false);

  // Sedes para el dropdown de dirección cuando la entrevista es presencial.
  const { docs: sedes } = useColeccion<{
    id: string;
    nombre: string;
    ciudad: string;
    direccion: string;
    activo: boolean;
  }>('sedes', {});

  // Una sola opción por ubicación: las sedes están duplicadas por empresa
  // (p. ej. Mosquera existe en EQT/CUM/ING/Silap). Se dedupe por ciudad para
  // el dropdown de la entrevista presencial.
  const sedesUnicas = useMemo(() => {
    const porUbicacion = new Map<string, (typeof sedes)[number]>();
    for (const s of sedes) {
      if (s.activo === false) continue;
      // Sin dirección no sirve para citar presencial (reu Karen 20-oct: Bogotá no
      // tiene sede propia y su opción confundía). Se carga en Catálogos → Sedes.
      if (!(s.direccion ?? '').trim()) continue;
      // Por ciudad + dirección: colapsa los duplicados por empresa (misma sede
      // física) pero conserva direcciones genuinamente distintas en una ciudad.
      const clave = `${(s.ciudad || s.nombre).trim().toLowerCase()}|${(s.direccion || '')
        .trim()
        .toLowerCase()}`;
      const prev = porUbicacion.get(clave);
      if (!prev || (!prev.direccion && s.direccion)) porUbicacion.set(clave, s);
    }
    return Array.from(porUbicacion.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [sedes]);

  async function agendar() {
    // Guard anti doble-submit: agendar dos veces creaba 2 entrevistas (2 correos).
    if (agendando || !fecha || !user || !perfil) return;
    setAgendando(true);
    try {
    const salaOLink =
      modalidad === 'virtual'
        ? link.trim() || null
        : modalidad === 'presencial'
          ? sedeDireccion.trim() || null
          : null;
    // Para entrevista con el líder (paso 13), el entrevistador es el LÍDER de la
    // vacante (no quien agenda). Así le llega la notificación y puede registrar
    // el feedback. Para la de analista (paso 8), el entrevistador es quien agenda.
    const esLider = tipo === 'lider';
    const entrevistadorUid = esLider && liderUid ? liderUid : user.uid;
    const entrevistadorNombre =
      esLider && liderNombre ? liderNombre : `${perfil.nombre} ${perfil.apellido}`;
    await crear('entrevistas', {
      postulacion_id: postulacion.id,
      candidato_id: postulacion.candidato_id,
      proceso_id: postulacion.proceso_id,
      tipo,
      modalidad,
      programada_para: Timestamp.fromDate(new Date(`${fecha}T${hora || '10:00'}:00`)),
      duracion_min: 45,
      sala_o_link: salaOLink,
      entrevistador_uid: entrevistadorUid,
      entrevistador_nombre: entrevistadorNombre,
      google_calendar_event_id: null,
      estado: 'programada',
      realizada_en: null,
      feedback: null,
    });
    setFecha('');
    setLink('');
    setSedeDireccion('');
    } finally {
      setAgendando(false);
    }
  }

  async function registrarFeedback(e: E) {
    const notas = window.prompt('Feedback de la entrevista:');
    if (notas == null) return;
    await actualizar('entrevistas', e.id, {
      estado: 'realizada',
      realizada_en: Timestamp.now(),
      feedback: {
        cumple_perfil: true,
        fortalezas: '',
        oportunidades: '',
        recomendacion: 'avanzar',
        notas,
        completado_en: Timestamp.now(),
        completado_por_uid: user?.uid ?? null,
      },
    });
  }

  return (
    <div className="space-y-6">
      <Card padding="lg">
        <div className="flex items-center gap-2 mb-4">
          <Calendar size={14} strokeWidth={1.75} className="text-text-muted" />
          <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
            Agendar entrevista · pasos 8 / 13
          </p>
        </div>
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap items-end">
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">Fecha</span>
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className={cn(inputClass, 'md:w-auto')}
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">Hora</span>
              <input
                type="time"
                value={hora}
                onChange={(e) => setHora(e.target.value)}
                className={cn(inputClass, 'md:w-auto')}
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">Tipo</span>
              <select
                value={tipo}
                onChange={(e) => setTipo(e.target.value as 'analista' | 'lider')}
                className={cn(inputClass, 'md:w-auto')}
              >
                <option value="analista">Con analista (paso 8)</option>
                <option value="lider">Con líder (paso 13)</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">Modalidad</span>
              <select
                value={modalidad}
                onChange={(e) =>
                  setModalidad(e.target.value as 'presencial' | 'virtual' | 'telefonica')
                }
                className={cn(inputClass, 'md:w-auto')}
              >
                <option value="virtual">Virtual</option>
                <option value="presencial">Presencial</option>
                <option value="telefonica">Telefónica</option>
              </select>
            </label>
          </div>

          {modalidad === 'virtual' && (
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">
                Link de la videollamada{' '}
                <span className="text-text-subtle font-normal">(se lo enviamos al integrante)</span>
              </span>
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://meet.google.com/… o el link de la reunión"
                className={inputClass}
              />
            </label>
          )}

          {modalidad === 'presencial' && (
            <label className="block">
              <span className="block text-[11px] font-medium text-text-strong mb-1">
                Sede / dirección
              </span>
              <select
                value={sedeDireccion}
                onChange={(e) => setSedeDireccion(e.target.value)}
                className={inputClass}
              >
                <option value="">Selecciona la sede…</option>
                {sedesUnicas.map((s) => {
                    const dir = [s.direccion, s.ciudad].filter(Boolean).join(', ');
                    const valor = dir ? `${dir} (${s.nombre})` : `${s.nombre}`;
                    return (
                      <option key={s.id} value={valor}>
                        {s.nombre}
                        {s.ciudad && s.ciudad !== s.nombre ? ` · ${s.ciudad}` : ''}
                        {` · ${s.direccion}`}
                      </option>
                    );
                  })}
              </select>
              <span className="block text-[11px] text-text-subtle mt-1">
                Solo aparecen las sedes con dirección registrada (Catálogos → Sedes).
              </span>
            </label>
          )}

          <div className="flex justify-end">
            <Button
              onClick={agendar}
              variant="brand-primary"
              disabled={!fecha || agendando}
              loading={agendando}
            >
              Agendar
            </Button>
          </div>
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 text-text-muted">
            <tr>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Tipo
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Fecha
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Modalidad
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Estado
              </th>
              <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                Feedback
              </th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-text-muted text-[13px]">
                  Sin entrevistas agendadas.
                </td>
              </tr>
            )}
            {docs.map((e) => (
              <tr
                key={e.id}
                className="border-t border-slate-100 hover:bg-slate-50/30 transition-colors"
              >
                <td className="px-4 py-3 capitalize text-text-strong font-medium">{e.tipo}</td>
                <td className="px-4 py-3 text-text-muted text-[12px] tabular-nums">
                  {formatearFecha(e.programada_para.toDate())}
                </td>
                <td className="px-4 py-3 capitalize text-text-body">{e.modalidad}</td>
                <td className="px-4 py-3">
                  <Pill
                    tono={
                      e.estado === 'realizada' ? 'success' : e.estado === 'programada' ? 'info' : 'neutral'
                    }
                    dot
                  >
                    {e.estado}
                  </Pill>
                </td>
                <td className="px-4 py-3 text-[12px] text-text-muted italic">
                  {e.feedback?.notas ?? '—'}
                </td>
                <td className="px-4 py-3 text-right">
                  {e.estado === 'programada' && (
                    <button
                      onClick={() => registrarFeedback(e)}
                      className="text-[12px] text-brand-700 hover:text-brand-800 hover:underline font-medium"
                    >
                      Marcar realizada
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────
// Informe (pasos 11 y 12)
// ───────────────────────────────────────────────────────────────
function InformeTab({ postulacion }: SubProps) {
  interface I {
    id: string;
    resumen_ejecutivo: string;
    trayectoria: string;
    recomendacion_analista: string;
    version: number;
    enviado_al_lider_en: Timestamp | null;
    [k: string]: unknown;
  }
  const { docs } = useColeccion<I>('informes', {
    filtros: [['postulacion_id', '==', postulacion.id]],
  });
  const { crear, actualizar } = useMutacion();
  const { doc: vacante } = useDoc<VacanteDoc>('vacantes', postulacion.vacante_id ?? null);
  const { perfil } = useAuth();
  const [resumen, setResumen] = useState('');
  const [trayectoria, setTrayectoria] = useState('');
  const [recomendacion, setRecomendacion] = useState<'avanzar' | 'descartar' | 'con_reservas'>(
    'avanzar',
  );

  const informeVigente = docs[0] ?? null;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const version = (informeVigente?.version ?? 0) + 1;
    await crear('informes', {
      postulacion_id: postulacion.id,
      proceso_id: postulacion.proceso_id,
      vacante_id: postulacion.vacante_id,
      resumen_ejecutivo: resumen,
      trayectoria,
      cumplimiento_criterios: {},
      competencias_destacadas: [],
      alertas: [],
      aspiracion_salarial: null,
      disponibilidad_ingreso: null,
      recomendacion_analista: recomendacion,
      version,
      enviado_al_lider_en: null,
      enviado_por_uid: null,
      url_pdf: null,
    });
    setResumen('');
    setTrayectoria('');
  }

  async function enviarAlLider(i: I) {
    const ahora = Timestamp.now();
    await actualizar('informes', i.id, { enviado_al_lider_en: ahora });
    await actualizar('postulaciones', postulacion.id, {
      estado: 'en_terna',
      ultima_transicion_estado: ahora,
      'marcas.en_terna_en': ahora,
    });
    // Avisar al líder por campana + correo (reu Karen 27-jul: "también correo").
    // El correo lo dispara onNotificacionCreate; reply-to al analista via vacante_id.
    if (vacante?.lider_uid) {
      try {
        const analista = perfil ? `${perfil.nombre} ${perfil.apellido}` : 'El equipo de Atracción';
        await crear('notificaciones', {
          destinatario_uid: vacante.lider_uid,
          tipo: 'informe_listo',
          titulo: 'Informe de un candidato listo para tu revisión',
          mensaje: `${analista} te compartió el informe de ${postulacion.candidato_nombre}${
            vacante.consecutivo ? ` (${vacante.consecutivo})` : ''
          } para el cargo ${postulacion.cargo_nombre}. Ábrelo para revisarlo desde la plataforma.`,
          link: `/vacantes/${postulacion.vacante_id}/terna`,
          vacante_id: postulacion.vacante_id,
          postulacion_id: postulacion.id,
          leida: false,
          leida_en: null,
        });
      } catch (e) {
        console.warn('[informe] no se pudo notificar al líder', e);
      }
    }
  }

  const recomendacionTono = (r: string): PillTono =>
    r === 'avanzar' ? 'success' : r === 'descartar' ? 'warning' : 'info';

  return (
    <div className="space-y-6">
      <Card padding="lg">
        <div className="flex items-center gap-2 mb-4">
          <FileText size={14} strokeWidth={1.75} className="text-text-muted" />
          <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
            Informe del analista · paso 11
          </p>
        </div>
        <form onSubmit={guardar} className="space-y-4">
          <label className="block">
            <span className="block text-[13px] font-medium text-text-strong mb-1.5">
              Resumen ejecutivo <span className="text-brand-600">*</span>
            </span>
            <textarea
              value={resumen}
              onChange={(e) => setResumen(e.target.value)}
              rows={3}
              required
              placeholder="3-4 líneas: quién es el integrante, qué pesa más, recomendación corta."
              className={textareaClass}
            />
          </label>
          <label className="block">
            <span className="block text-[13px] font-medium text-text-strong mb-1.5">
              Trayectoria profesional <span className="text-brand-600">*</span>
            </span>
            <textarea
              value={trayectoria}
              onChange={(e) => setTrayectoria(e.target.value)}
              rows={4}
              required
              placeholder="Trayectoria, empresas anteriores, logros relevantes para esta vacante."
              className={textareaClass}
            />
          </label>
          <div className="flex items-end gap-3 flex-wrap">
            <label className="block flex-1 min-w-[200px]">
              <span className="block text-[13px] font-medium text-text-strong mb-1.5">
                Recomendación
              </span>
              <select
                value={recomendacion}
                onChange={(e) =>
                  setRecomendacion(e.target.value as 'avanzar' | 'descartar' | 'con_reservas')
                }
                className={inputClass}
              >
                <option value="avanzar">Avanzar</option>
                <option value="con_reservas">Con reservas</option>
                <option value="descartar">Descartar</option>
              </select>
            </label>
            <Button type="submit" variant="brand-primary" disabled={!resumen || !trayectoria}>
              Guardar versión
            </Button>
          </div>
        </form>
      </Card>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
          <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
            Versiones del informe ·{' '}
            <span className="tabular-nums text-text-strong">{docs.length}</span>
          </p>
        </div>
        <Card padding="none" className="overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 text-text-muted">
              <tr>
                <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                  Versión
                </th>
                <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                  Recomendación
                </th>
                <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                  Enviado al líder
                </th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {docs.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-text-muted text-[13px]">
                    Sin informes guardados.
                  </td>
                </tr>
              )}
              {docs.map((i) => (
                <tr
                  key={i.id}
                  className="border-t border-slate-100 hover:bg-slate-50/30 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-text-strong tabular-nums">
                    v{i.version}
                  </td>
                  <td className="px-4 py-3">
                    <Pill tono={recomendacionTono(i.recomendacion_analista)} dot>
                      {i.recomendacion_analista.replace('_', ' ')}
                    </Pill>
                  </td>
                  <td className="px-4 py-3 text-text-muted text-[12px] tabular-nums">
                    {i.enviado_al_lider_en
                      ? formatearFecha(i.enviado_al_lider_en.toDate())
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!i.enviado_al_lider_en && (
                      <button
                        onClick={() => enviarAlLider(i)}
                        className="inline-flex items-center gap-1.5 text-[12px] text-brand-700 hover:text-brand-800 hover:underline font-medium"
                      >
                        <Send size={11} strokeWidth={1.75} />
                        Pasar a terna · paso 12
                      </button>
                    )}
                    {i.enviado_al_lider_en && (
                      <span className="inline-flex items-center gap-1 text-[12px] text-success-700">
                        <ClipboardCheck size={11} strokeWidth={1.75} />
                        Enviado
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
