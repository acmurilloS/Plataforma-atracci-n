import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Layers,
  UserCheck,
} from 'lucide-react';
import { useColeccion } from '../../hooks/useColeccion';
import { useFestivosTodos } from '../../hooks/useCatalogos';
import { Card, KpiCard, Pill, type PillTono } from '../../components/brand';
import { ReportesDescarga } from '../../components/dashboard/ReportesDescarga';
import { SemaforoANS } from '../../components/ui/SemaforoANS';
import { cn } from '../../utils/cn';
import {
  diasTranscurridos,
  esVacanteActiva,
  esVacanteSuspendida,
  etiquetaFasePipeline,
  FASE_SUSPENDIDA,
  FASES_PIPELINE,
  pipelineReal,
  tiemposPorEtapa,
  type FasePipeline,
  type PipelineReal,
} from '../../utils/reportesVacantes';
import type { PostulacionDoc, VacanteDoc } from '../../schemas';
import { SaludoInicio } from '../../components/SaludoInicio';
import { DrillDownVacantes, type DrillItem } from '../../components/dashboard/DrillDownVacantes';
import { CargandoPagina } from '../../components/ui/CargandoPagina';

/**
 * DashboardCoordPage · vista ejecutiva (coordinación / admin).
 *
 * Layout tipo "Atrium" adaptado a la atracción: card oscura del pipeline activo
 * (número gigante + sub-celdas por fase), 3 KPIs premium (ANS de terna vencidas /
 * en riesgo / contratadas del mes), donut de distribución por fase + criticidad/
 * empresa, y la lista de vacantes con ANS crítico. Solo la paleta de marca.
 *
 * Las fases son la fase REAL de cada vacante (reu Karen 09-sep): la más avanzada
 * entre su estado y el de sus candidatos en curso — ver `pipelineReal`.
 *
 * Reu Karen 08-oct: "Vacantes activas" ya NO incluye las suspendidas (la suma de
 * las fases daba 25 contando suspendidas). Las fases suman exactamente las
 * activas; las suspendidas se muestran aparte y tampoco cuentan en el ANS.
 */

const ESTADO_TONO: Record<string, PillTono> = {
  borrador: 'neutral',
  devuelta: 'danger',
  aprobada: 'brand',
  lista_para_publicar: 'brand',
  publicada: 'warning',
  en_proceso: 'info',
  terna_enviada: 'danger',
  seleccionado: 'success',
  en_contratacion: 'brand',
  cerrada: 'success',
  desierta: 'neutral',
  cancelada: 'neutral',
  pausada: 'warning',
};

const CRITICIDAD_TONO: Record<string, PillTono> = {
  Alta: 'danger',
  Media: 'warning',
  Baja: 'success',
};

// Color de cada fase real (mismo en la card oscura, el donut y la leyenda).
const FASE_COLOR: Record<FasePipeline, { bg: string; text: string }> = {
  aprobacion: { bg: 'bg-info-700', text: 'text-info-700' },
  reclutamiento: { bg: 'bg-info-500', text: 'text-info-500' },
  entrevista_analista: { bg: 'bg-warning-500', text: 'text-warning-500' },
  entrevista_lider: { bg: 'bg-brand-300', text: 'text-brand-300' },
  examenes: { bg: 'bg-brand-600', text: 'text-brand-600' },
  contratacion: { bg: 'bg-success-500', text: 'text-success-500' },
  suspendida: { bg: 'bg-slate-400', text: 'text-slate-400' },
};

type DrillMode =
  | 'vencidas'
  | 'en_riesgo'
  | `fase:${FasePipeline}`
  | 'contratadas'
  | 'contratadas_total'
  | `crit:${string}`
  | `emp:${string}`;

function fechaDe(ts: unknown): Date | null {
  return (ts as { toDate?: () => Date } | null | undefined)?.toDate?.() ?? null;
}

/** Ventana de "Días hábiles por etapa": 30/90 días o toda la historia (0). */
type VentanaTiempos = 30 | 90 | 0;
const VENTANAS: { valor: VentanaTiempos; etiqueta: string }[] = [
  { valor: 30, etiqueta: '30 días' },
  { valor: 90, etiqueta: '90 días' },
  { valor: 0, etiqueta: 'Histórico' },
];

export default function DashboardCoordPage() {
  const { docs: vacantesTodas, cargando } = useColeccion<VacanteDoc>('vacantes', {
    orden: ['creado_en', 'desc'],
    limit: 500,
  });
  const { docs: postulacionesTodas } = useColeccion<PostulacionDoc>('postulaciones', {
    orden: ['fecha_postulacion', 'desc'],
    limit: 5000,
  });
  // Módulo SENA: el tablero general de Atracción NO cuenta aprendices (viven en
  // la pestaña SENA). Filtro en cliente: un `!=` de Firestore descartaría las
  // vacantes viejas sin el campo. Las postulaciones se descartan por su marca o
  // por la de su vacante (la vacante es la fuente de verdad).
  const vacantes = useMemo(() => vacantesTodas.filter((v) => !v.es_aprendiz), [vacantesTodas]);
  const postulaciones = useMemo(() => {
    const idsAprendiz = new Set(vacantesTodas.filter((v) => v.es_aprendiz).map((v) => v.id));
    return postulacionesTodas.filter((p) => !p.es_aprendiz && !idsAprendiz.has(p.vacante_id));
  }, [vacantesTodas, postulacionesTodas]);

  const festivos = useFestivosTodos();

  // Todas las activas con días hábiles transcurridos (mayor riesgo primero). Las
  // suspendidas no corren ANS: están detenidas (reu Karen 08-oct).
  const activasFull = useMemo(() => {
    const hoy = new Date();
    return vacantes
      .filter((v) => esVacanteActiva(v.estado))
      .map((v) => ({ v, dias: diasTranscurridos(v, festivos, hoy) ?? 0 }))
      .sort((a, b) => b.dias - a.dias);
  }, [vacantes, festivos]);

  // Semáforo de ANS de terna: verde ≤10 · amarillo ≤15 · rojo >15 (días hábiles).
  const ansCounts = useMemo(() => {
    let vencidas = 0;
    let enRiesgo = 0;
    for (const { dias } of activasFull) {
      if (dias > 15) vencidas += 1;
      else if (dias > 10) enRiesgo += 1;
    }
    return { vencidas, enRiesgo };
  }, [activasFull]);

  const criticas = useMemo(() => activasFull.filter((a) => a.dias > 10).slice(0, 10), [activasFull]);
  // Por defecto los últimos 30 días: el promedio de toda la historia arrastraba
  // los traslados de agosto y "no bajaba nunca" (reu Karen 08-oct).
  const [ventana, setVentana] = useState<VentanaTiempos>(30);
  const tramos = useMemo(
    () =>
      tiemposPorEtapa(vacantes, festivos, {
        desde: ventana ? new Date(Date.now() - ventana * 24 * 60 * 60 * 1000) : null,
      }),
    [vacantes, festivos, ventana],
  );
  const hayTramosHistoricos = useMemo(
    () => tiemposPorEtapa(vacantes, festivos).some((t) => t.n > 0),
    [vacantes, festivos],
  );
  const maxTramo = Math.max(...tramos.map((t) => t.promedio), 1);

  const stats = useMemo(() => {
    const porCriticidad: Record<string, number> = {};
    const porEmpresa: Record<string, number> = {};
    for (const v of vacantes) {
      porCriticidad[v.criticidad] = (porCriticidad[v.criticidad] ?? 0) + 1;
      porEmpresa[v.empresa_codigo] = (porEmpresa[v.empresa_codigo] ?? 0) + 1;
    }
    // Activas = en proceso; las suspendidas van aparte (reu Karen 08-oct).
    const activas = vacantes.filter((v) => esVacanteActiva(v.estado)).length;
    const suspendidas = vacantes.filter((v) => esVacanteSuspendida(v.estado)).length;
    return { porCriticidad, porEmpresa, total: vacantes.length, activas, suspendidas };
  }, [vacantes]);

  // Fase real de cada vacante activa + personas en curso por fase.
  const pipe = useMemo(() => pipelineReal(vacantes, postulaciones), [vacantes, postulaciones]);

  const contratadasMes = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    let n = 0;
    for (const p of postulaciones) {
      if (p.estado !== 'contratado') continue;
      const d =
        fechaDe((p as { marcas?: { contratado_en?: unknown } }).marcas?.contratado_en) ??
        fechaDe((p as { ultima_transicion_estado?: unknown }).ultima_transicion_estado);
      if (d && d.getFullYear() === y && d.getMonth() === m) n += 1;
    }
    return n;
  }, [postulaciones]);
  // Histórico de contratados (todas las épocas), como el "de N históricas" del pipeline.
  const contratadasTotal = useMemo(
    () => postulaciones.filter((p) => p.estado === 'contratado').length,
    [postulaciones],
  );

  // Drill-down: al hundir una card, se abre el modal con esos ítems.
  const [drill, setDrill] = useState<DrillMode | null>(null);

  const drillView = useMemo(() => {
    if (!drill) return null;
    const semaf = (dias: number) => (
      <SemaforoANS dias={dias} umbralAmbar={10} umbralCritico={15} etiqueta="Días hábiles desde la apertura" />
    );
    const base = (v: VacanteDoc): DrillItem => ({
      id: v.id,
      to: `/vacantes/${v.id}`,
      titulo: v.cargo_nombre,
      sub: `${v.consecutivo} · ${v.empresa_codigo}/${v.sede_codigo}`,
    });

    if (drill === 'vencidas' || drill === 'en_riesgo') {
      const venc = drill === 'vencidas';
      const arr = activasFull.filter(({ dias }) => (venc ? dias > 15 : dias > 10 && dias <= 15));
      return {
        titulo: venc ? 'ANS vencidas' : 'ANS en riesgo',
        descripcion: venc ? 'más de 15 días hábiles a terna' : 'entre 10 y 15 días hábiles',
        tono: venc ? ('danger' as const) : ('warning' as const),
        icono: venc ? <AlertCircle size={20} strokeWidth={1.75} /> : <AlertTriangle size={20} strokeWidth={1.75} />,
        items: arr.map(({ v, dias }) => ({ ...base(v), right: semaf(dias) })),
      };
    }

    if (drill.startsWith('fase:')) {
      const fase = drill.slice(5) as FasePipeline;
      const label = etiquetaFasePipeline(fase);
      const arr = vacantes.filter((v) => pipe.porVacante.get(v.id) === fase);
      return {
        titulo: fase === 'suspendida' ? 'Suspendidas' : `Fase · ${label}`,
        descripcion:
          fase === 'aprobacion'
            ? 'esperando el visto bueno de GH o la corrección del líder'
            : fase === 'suspendida'
              ? 'detenidas · no suman en las activas ni en el ANS'
              : 'según el candidato más avanzado',
        tono: 'info' as const,
        icono: <Layers size={20} strokeWidth={1.75} />,
        items: arr.map((v) => {
          const it = base(v);
          // Aprobación: lo que importa es si la tiene GH o el líder (devuelta).
          if (fase === 'aprobacion' && (v.estado === 'devuelta' || v.estado === 'borrador')) {
            return {
              ...it,
              sub: v.estado === 'devuelta' && v.aval_rechazo_motivo
                ? `${it.sub} · ${v.aval_rechazo_motivo.replace(/\s+/g, ' ').slice(0, 90)}`
                : it.sub,
              right: (
                <Pill tono={v.estado === 'devuelta' ? 'danger' : 'warning'} dot>
                  {v.estado === 'devuelta'
                    ? 'Devuelta al líder'
                    : v.reenviada_en
                      ? 'Corregida · en GH'
                      : 'Por aprobar GH'}
                </Pill>
              ),
            };
          }
          // Quiénes están en esta fase: así se ve, p. ej., al repostulado que ya
          // va en contratación aunque la vacante siga "publicada".
          const personas = pipe.personasPorVacante.get(v.id)?.get(fase) ?? [];
          const nombres = personas.map((p) => p.candidato_nombre).filter(Boolean);
          const quienes =
            nombres.length > 2 ? `${nombres.slice(0, 2).join(', ')} +${nombres.length - 2}` : nombres.join(', ');
          return {
            ...it,
            sub: quienes ? `${it.sub} · ${quienes}` : it.sub,
            right: (
              <Pill tono={personas.length ? 'info' : 'neutral'} dot>
                {personas.length
                  ? `${personas.length} ${personas.length === 1 ? 'persona' : 'personas'}`
                  : 'Sin candidatos'}
              </Pill>
            ),
          };
        }),
      };
    }

    if (drill.startsWith('crit:') || drill.startsWith('emp:')) {
      const esCrit = drill.startsWith('crit:');
      const valor = drill.slice(esCrit ? 5 : 4);
      const arr = vacantes.filter((v) =>
        esCrit ? String(v.criticidad ?? '') === valor : v.empresa_codigo === valor,
      );
      return {
        titulo: esCrit ? `Criticidad · ${valor}` : `Empresa · ${valor}`,
        descripcion: 'todas las vacantes de este grupo',
        tono: esCrit ? ('danger' as const) : ('brand' as const),
        icono: esCrit ? (
          <BarChart3 size={20} strokeWidth={1.75} />
        ) : (
          <Building2 size={20} strokeWidth={1.75} />
        ),
        items: arr.map((v) => {
          // Activas: la fase real (candidato más avanzado); cerradas: su estado.
          const fase = pipe.porVacante.get(v.id);
          return {
            ...base(v),
            right: (
              <Pill tono={fase ? 'info' : (ESTADO_TONO[v.estado] ?? 'neutral')} dot>
                {fase ? etiquetaFasePipeline(fase) : v.estado.replace(/_/g, ' ')}
              </Pill>
            ),
          };
        }),
      };
    }

    const fechaContrato = (p: PostulacionDoc) =>
      fechaDe((p as { marcas?: { contratado_en?: unknown } }).marcas?.contratado_en) ??
      fechaDe((p as { ultima_transicion_estado?: unknown }).ultima_transicion_estado);

    if (drill === 'contratadas_total') {
      const arr = postulaciones
        .filter((p) => p.estado === 'contratado')
        .map((p) => ({ p, d: fechaContrato(p) }))
        .sort((a, b) => (b.d?.getTime() ?? 0) - (a.d?.getTime() ?? 0));
      return {
        titulo: 'Contratados · histórico',
        descripcion: `${arr.length} personas vinculadas desde que arrancó la plataforma`,
        tono: 'success' as const,
        icono: <UserCheck size={20} strokeWidth={1.75} />,
        items: arr.map(({ p, d }) => ({
          id: p.id,
          to: `/postulaciones/${p.id}`,
          titulo: String((p as { candidato_nombre?: string }).candidato_nombre ?? 'Candidato'),
          sub: [
            (p as { cargo_nombre?: string }).cargo_nombre,
            (p as { vacante_consecutivo?: string }).vacante_consecutivo,
          ]
            .filter(Boolean)
            .join(' · '),
          right: d ? (
            <span className="text-[12px] text-text-muted tabular-nums">
              {d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          ) : undefined,
        })),
      };
    }

    // contratadas del mes
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const arr = postulaciones.filter((p) => {
      if (p.estado !== 'contratado') return false;
      const d =
        fechaDe((p as { marcas?: { contratado_en?: unknown } }).marcas?.contratado_en) ??
        fechaDe((p as { ultima_transicion_estado?: unknown }).ultima_transicion_estado);
      return !!d && d.getFullYear() === y && d.getMonth() === m;
    });
    return {
      titulo: 'Contratadas este mes',
      descripcion: 'cerradas con contratación',
      tono: 'success' as const,
      icono: <UserCheck size={20} strokeWidth={1.75} />,
      items: arr.map((p) => ({
        id: p.id,
        to: `/postulaciones/${p.id}`,
        titulo: String((p as { candidato_nombre?: string }).candidato_nombre ?? 'Candidato'),
        sub: String((p as { cargo_nombre?: string }).cargo_nombre ?? ''),
      })),
    };
  }, [drill, activasFull, vacantes, postulaciones, pipe]);

  // Primera carga (caché fría): esqueleto en vez de números en 0.
  if (cargando && vacantes.length === 0) return <CargandoPagina />;

  return (
    <div className="max-w-7xl mx-auto px-6 py-12 space-y-12">
      <SaludoInicio />

      {/* ── ROW 1 · Pipeline (oscuro) + 3 KPIs ─────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6">
        <PipelineHeroCard
          activas={stats.activas}
          suspendidas={stats.suspendidas}
          total={stats.total}
          pipe={pipe}
          onFase={(f) => setDrill(`fase:${f}`)}
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          <KpiCard
            eyebrow="ANS vencidas"
            valor={ansCounts.vencidas}
            caption={ansCounts.vencidas ? 'Toca para ver el detalle' : 'Todo en tiempo'}
            icono={<AlertCircle size={18} strokeWidth={1.75} />}
            tono="danger"
            progreso={{ valor: ansCounts.vencidas, total: Math.max(1, stats.activas) }}
            onClick={ansCounts.vencidas ? () => setDrill('vencidas') : undefined}
          />
          <KpiCard
            eyebrow="En riesgo"
            valor={ansCounts.enRiesgo}
            caption={ansCounts.enRiesgo ? 'Toca para ver el detalle' : 'Sin riesgo cercano'}
            icono={<AlertTriangle size={18} strokeWidth={1.75} />}
            tono="warning"
            progreso={{ valor: ansCounts.enRiesgo, total: Math.max(1, stats.activas) }}
            onClick={ansCounts.enRiesgo ? () => setDrill('en_riesgo') : undefined}
          />
          <KpiCard
            eyebrow="Contratadas · mes"
            valor={
              <span className="inline-flex items-baseline gap-3">
                {contratadasMes}
                {/* Histórico "abajito chiquito" (petición Andrea 25-sep); abre la lista completa. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrill('contratadas_total');
                  }}
                  disabled={contratadasTotal === 0}
                  className="text-[12px] font-medium tracking-normal text-text-subtle hover:text-success-700 hover:underline disabled:no-underline disabled:hover:text-text-subtle"
                >
                  de {contratadasTotal} en total
                </button>
              </span>
            }
            caption={contratadasMes ? 'Toca para ver quiénes' : 'Sin contrataciones este mes'}
            icono={<UserCheck size={18} strokeWidth={1.75} />}
            tono="success"
            onClick={contratadasMes ? () => setDrill('contratadas') : undefined}
          />
        </div>
      </div>

      {cargando && <p className="text-[13px] text-text-muted">Cargando…</p>}

      {/* ── ROW 2 · Distribución (donut por fase) + criticidad/empresa ─ */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6">
        <Card padding="lg">
          <SectionHeader
            dotClass="bg-info-500"
            eyebrow="Distribución"
            titulo="Pipeline por fase"
            sub="Vacantes activas por fase real · la marca el candidato más avanzado"
          />
          <div className="flex items-center justify-center gap-6 mt-6">
            <DonutFase pipe={pipe} />
            <div className="space-y-0.5 flex-1 min-w-0">
              {FASES_PIPELINE.map((f) => (
                <DonutLegend
                  key={f.clave}
                  colorClass={FASE_COLOR[f.clave].bg}
                  label={f.etiqueta}
                  value={pipe.vacantes[f.clave]}
                  total={stats.activas}
                  onClick={pipe.vacantes[f.clave] ? () => setDrill(`fase:${f.clave}`) : undefined}
                />
              ))}
              {/* Suspendidas: aparte, sin porcentaje (no son parte de las activas). */}
              {stats.suspendidas > 0 && (
                <div className="mt-1.5 pt-1.5 border-t border-slate-100">
                  <DonutLegend
                    colorClass={FASE_COLOR.suspendida.bg}
                    label={`${FASE_SUSPENDIDA.etiqueta}s · aparte`}
                    value={stats.suspendidas}
                    total={0}
                    sinPorcentaje
                    onClick={() => setDrill('fase:suspendida')}
                  />
                </div>
              )}
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <DistribCard
            titulo="Por criticidad"
            icono={<BarChart3 size={14} strokeWidth={1.75} />}
            datos={stats.porCriticidad}
            getTono={(k) => CRITICIDAD_TONO[k] ?? 'neutral'}
            onRowClick={(k) => setDrill(`crit:${k}`)}
          />
          <DistribCard
            titulo="Por empresa"
            icono={<Building2 size={14} strokeWidth={1.75} />}
            datos={stats.porEmpresa}
            getTono={() => 'brand'}
            monoLabel
            onRowClick={(k) => setDrill(`emp:${k}`)}
          />
        </div>
      </div>

      {/* ── Tiempos promedio por etapa (cuellos de botella) ────────── */}
      {hayTramosHistoricos && (
        <Card padding="lg">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <SectionHeader
              dotClass="bg-warning-500"
              eyebrow="Tiempos"
              titulo="Días hábiles por etapa"
              sub={
                ventana
                  ? `Etapas terminadas en los últimos ${ventana} días · ordenado por cuello de botella`
                  : 'Toda la historia · ordenado por cuello de botella'
              }
            />
            <div className="inline-flex rounded-md border border-slate-200 bg-white overflow-hidden shrink-0">
              {VENTANAS.map((w) => (
                <button
                  key={w.valor}
                  type="button"
                  onClick={() => setVentana(w.valor)}
                  className={cn(
                    'px-3 py-1.5 text-[12px] font-medium transition-colors',
                    ventana === w.valor
                      ? 'bg-slate-900 text-white'
                      : 'text-text-muted hover:text-text-strong hover:bg-slate-50',
                  )}
                >
                  {w.etiqueta}
                </button>
              ))}
            </div>
          </div>
          <ul className="space-y-3.5 mt-6">
            {tramos.map((t) => {
              const barPct = t.n ? Math.round((t.promedio / maxTramo) * 100) : 0;
              return (
                <li key={t.etiqueta}>
                  <div className="flex items-center justify-between text-[12px] mb-1 gap-3">
                    <span className="text-text-body truncate">
                      {t.etiqueta} <span className="text-text-subtle">· {t.actor}</span>
                    </span>
                    <span className="text-text-subtle tabular-nums shrink-0">
                      {t.n ? (
                        <>
                          <span className="font-semibold text-text-strong">{t.promedio}</span> días · n=
                          {t.n}
                        </>
                      ) : (
                        'sin datos en el periodo'
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-warning-500 transition-all duration-300 ease-cult"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-text-subtle mt-4 leading-[1.55]">
            Cada tramo promedia las vacantes que terminaron esa etapa en el periodo (n).
            "Asignación de analista" va de la aprobación de GH (o, si no pasó por ella, de la llegada
            de la solicitud) a la PRIMERA analista asignada: los traslados entre analistas ya no suman.
            Los procesos migrados de la base anterior no cuentan en aprobación, asignación ni
            reclutamiento.
          </p>
        </Card>
      )}

      {/* ── ROW 3 · Vacantes con ANS crítico ──────────────────────── */}
      <Card padding="lg">
        <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="h-1.5 w-1.5 rounded-full bg-danger-500" />
              <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-danger-700">
                Acción requerida
              </p>
            </div>
            <div className="flex items-center gap-3 flex-wrap mt-1">
              <h3 className="text-[18px] font-semibold text-text-strong tracking-[-0.01em]">
                Vacantes con ANS crítico
              </h3>
              {ansCounts.vencidas > 0 && <Pill tono="danger" dot>{ansCounts.vencidas} vencidas</Pill>}
              {ansCounts.enRiesgo > 0 && <Pill tono="warning" dot>{ansCounts.enRiesgo} en riesgo</Pill>}
            </div>
            <p className="text-[12.5px] text-text-muted mt-1">
              Días hábiles desde la apertura · ordenadas por urgencia (semáforo terna 15/10).
            </p>
          </div>
          <Link
            to="/seguimiento"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-700 hover:text-brand-800 hover:underline shrink-0"
          >
            Ver todas
            <ArrowRight size={13} strokeWidth={1.75} />
          </Link>
        </div>

        {criticas.length === 0 ? (
          <div className="flex flex-col items-center text-center py-10">
            <div className="w-11 h-11 rounded-full bg-success-50 text-success-600 flex items-center justify-center mb-3">
              <CheckCircle2 size={22} strokeWidth={1.75} />
            </div>
            <p className="text-[14px] font-medium text-text-strong">Todo en tiempo</p>
            <p className="text-[12.5px] text-text-muted mt-1">
              Ninguna vacante activa supera los 10 días hábiles a terna.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {criticas.map(({ v, dias }) => (
              <li
                key={v.id}
                className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50/40 -mx-2 px-2 rounded-md transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/vacantes/${v.id}`}
                    className="text-[14px] font-medium text-text-strong hover:text-brand-700 transition-colors"
                  >
                    {v.cargo_nombre}
                  </Link>
                  <p className="text-[11px] text-text-subtle mt-0.5">
                    <span className="font-mono">{v.consecutivo}</span> · {v.empresa_codigo}/{v.sede_codigo}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <SemaforoANS
                    dias={dias}
                    umbralAmbar={10}
                    umbralCritico={15}
                    etiqueta="Días hábiles desde la apertura"
                  />
                  {(() => {
                    // Fase real (candidato más avanzado), no el estado crudo de la vacante.
                    const fase = pipe.porVacante.get(v.id);
                    return (
                      <Pill tono={fase ? 'info' : (ESTADO_TONO[v.estado] ?? 'neutral')} dot>
                        {fase ? etiquetaFasePipeline(fase) : v.estado.replace(/_/g, ' ')}
                      </Pill>
                    );
                  })()}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* ── Reportes (colapsable) ──────────────────────────────────── */}
      <ReportesDescarga vacantes={vacantes} postulaciones={postulaciones} festivos={festivos} />

      {drillView && <DrillDownVacantes {...drillView} onClose={() => setDrill(null)} />}
    </div>
  );
}

// ─── Sub-componentes ────────────────────────────────────────────────────

function SectionHeader({
  dotClass,
  eyebrow,
  titulo,
  sub,
}: {
  dotClass: string;
  eyebrow: string;
  titulo: string;
  sub?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
        <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">{eyebrow}</p>
      </div>
      <h3 className="text-[18px] font-semibold text-text-strong tracking-[-0.01em]">{titulo}</h3>
      {sub && <p className="text-[12.5px] text-text-muted mt-0.5">{sub}</p>}
    </div>
  );
}

/**
 * Card oscura del pipeline activo — número gigante + sub-celdas por fase real.
 * Las 6 celdas suman exactamente las activas; las suspendidas van debajo, aparte.
 */
function PipelineHeroCard({
  activas,
  suspendidas,
  total,
  pipe,
  onFase,
}: {
  activas: number;
  suspendidas: number;
  total: number;
  pipe: PipelineReal;
  onFase?: (f: FasePipeline) => void;
}) {
  return (
    <div className="relative overflow-hidden rounded-md bg-slate-900 p-8 text-white shadow-brand-card">
      <div
        className="pointer-events-none absolute -top-24 -right-16 h-72 w-72 rounded-full"
        style={{ background: 'rgba(190,30,13,0.28)', filter: 'blur(90px)' }}
      />
      <div className="relative z-10">
        <div className="flex items-center justify-between mb-7">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-brand-500" />
            <span className="text-[10px] font-bold uppercase tracking-[0.10em] text-white/60">
              Pipeline activo
            </span>
          </div>
          <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-white/40">
            Tiempo real
          </span>
        </div>

        <div className="mb-8 flex items-baseline gap-4">
          <span className="text-[88px] font-extralight leading-[0.85] tracking-[-0.06em] tabular-nums">
            {activas}
          </span>
          <div className="pb-2 leading-none">
            <span className="block text-[11px] font-bold uppercase tracking-[0.10em] text-white/60">
              Vacantes activas
            </span>
            <span className="mt-1 block text-[11px] font-medium text-white/40">de {total} históricas</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {FASES_PIPELINE.map((f) => (
            <PipeCell
              key={f.clave}
              label={f.etiqueta}
              value={pipe.vacantes[f.clave]}
              personas={pipe.personas[f.clave]}
              dotClass={FASE_COLOR[f.clave].bg}
              onClick={onFase ? () => onFase(f.clave) : undefined}
            />
          ))}
        </div>
        {suspendidas > 0 && (
          <button
            type="button"
            onClick={onFase ? () => onFase('suspendida') : undefined}
            className="mt-4 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-white/50 hover:text-white/80 hover:underline"
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', FASE_COLOR.suspendida.bg)} />
            + {suspendidas} {suspendidas === 1 ? 'suspendida' : 'suspendidas'} · no suman en las activas
          </button>
        )}
      </div>
    </div>
  );
}

function PipeCell({
  label,
  value,
  personas,
  dotClass,
  onClick,
}: {
  label: string;
  value: number;
  personas: number;
  dotClass: string;
  onClick?: () => void;
}) {
  const clicable = !!onClick && value > 0;
  return (
    <div
      onClick={clicable ? onClick : undefined}
      role={clicable ? 'button' : undefined}
      tabIndex={clicable ? 0 : undefined}
      onKeyDown={
        clicable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(
        'rounded-lg px-3.5 py-3 transition-all duration-200',
        clicable &&
          'cursor-pointer hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40',
      )}
      style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.09)' }}
    >
      {/* Etiqueta en caja alta/baja y sin tracking: las mayúsculas espaciadas no
          cabían en 3 columnas ("Reclutamiento" pisaba el punto y "Entrevista
          líder" partía raro). Alto fijo de 2 líneas para no desalinear los números. */}
      <div className="flex items-start gap-1.5 mb-2 min-h-[28px]">
        <span className={cn('mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full', dotClass)} />
        <p className="text-[11.5px] font-semibold text-white/60 leading-[1.2] tracking-[-0.01em]">
          {label}
        </p>
      </div>
      <p className="text-[30px] font-light leading-none tabular-nums tracking-[-0.03em] text-white">
        {value}
      </p>
      <p className="mt-1.5 text-[10.5px] font-medium text-white/40 tabular-nums">
        {personas} {personas === 1 ? 'persona' : 'personas'}
      </p>
    </div>
  );
}

const DONUT_C = 238.76; // 2π·38

/** Donut de las ACTIVAS por fase (las suspendidas no entran). */
function DonutFase({ pipe }: { pipe: PipelineReal }) {
  const totalPipe = FASES_PIPELINE.reduce((s, f) => s + pipe.vacantes[f.clave], 0);
  const total = Math.max(1, totalPipe);
  const segs = FASES_PIPELINE.map((f) => ({ val: pipe.vacantes[f.clave], cls: FASE_COLOR[f.clave].text }));
  let offset = 0;
  return (
    <div className="relative shrink-0">
      <svg width="164" height="164" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" strokeWidth="10" className="text-slate-100" />
        {segs.map((s, i) => {
          const len = (s.val / total) * DONUT_C;
          const el = (
            <circle
              key={i}
              cx="50"
              cy="50"
              r="38"
              fill="none"
              stroke="currentColor"
              strokeWidth="10"
              strokeDasharray={`${len} ${DONUT_C}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 50 50)"
              className={cn('transition-all duration-700 ease-cult', s.cls)}
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[27px] font-light text-text-strong tabular-nums leading-none">{totalPipe}</span>
        <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.12em] text-text-subtle">
          activas
        </span>
      </div>
    </div>
  );
}

function DonutLegend({
  colorClass,
  label,
  value,
  total,
  onClick,
  sinPorcentaje,
}: {
  colorClass: string;
  label: string;
  value: number;
  total: number;
  onClick?: () => void;
  /** Filas aparte (suspendidas): solo el número. */
  sinPorcentaje?: boolean;
}) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cn(
        'w-full flex items-center justify-between -mx-2 px-2 py-1.5 rounded-lg text-left transition-colors',
        onClick ? 'hover:bg-slate-50 cursor-pointer' : 'cursor-default',
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={cn('h-2.5 w-2.5 rounded-[3px] inline-block shrink-0', colorClass)} />
        <span className="text-[13px] text-text-body font-medium truncate">{label}</span>
      </div>
      <div className="flex items-baseline gap-2 shrink-0">
        {!sinPorcentaje && (
          <span className="text-[11px] font-medium text-text-subtle tabular-nums">{pct}%</span>
        )}
        <span className="text-[15px] font-semibold text-text-strong tabular-nums w-6 text-right">{value}</span>
      </div>
    </button>
  );
}

function DistribCard({
  titulo,
  icono,
  datos,
  getTono,
  monoLabel = false,
  onRowClick,
}: {
  titulo: string;
  icono: React.ReactNode;
  datos: Record<string, number>;
  getTono: (k: string) => PillTono;
  monoLabel?: boolean;
  onRowClick?: (k: string) => void;
}) {
  const entries = Object.entries(datos).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, n]) => s + n, 0);

  const barClass = (tono: PillTono) => {
    switch (tono) {
      case 'brand':
        return 'bg-brand-600';
      case 'success':
        return 'bg-success-500';
      case 'warning':
        return 'bg-warning-500';
      case 'danger':
        return 'bg-danger-500';
      case 'info':
        return 'bg-info-500';
      default:
        return 'bg-slate-400';
    }
  };

  return (
    <Card padding="md">
      <div className="flex items-center gap-2 mb-4 text-text-muted">
        {icono}
        <p className="text-[10px] font-bold tracking-[0.10em] uppercase">{titulo}</p>
      </div>
      {entries.length === 0 && <p className="text-[12px] text-text-subtle italic">Sin datos.</p>}
      <ul className="space-y-3">
        {entries.map(([k, v]) => {
          const pct = total > 0 ? Math.round((v / total) * 100) : 0;
          const tono = getTono(k);
          return (
            <li key={k}>
              <button
                type="button"
                onClick={onRowClick ? () => onRowClick(k) : undefined}
                disabled={!onRowClick}
                className={cn(
                  'block w-full text-left',
                  onRowClick && 'cursor-pointer hover:opacity-80 transition-opacity',
                )}
              >
                <div className="flex items-center justify-between text-[12px] mb-1">
                  <span
                    className={cn(
                      'text-text-body',
                      monoLabel ? 'font-mono uppercase tracking-wide' : 'capitalize',
                    )}
                  >
                    {k.replace(/_/g, ' ')}
                  </span>
                  <span className="text-text-subtle tabular-nums">
                    <span className="font-semibold text-text-strong">{v}</span> · {pct}%
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={cn('h-full transition-all duration-300 ease-cult', barClass(tono))}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
