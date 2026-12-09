import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Briefcase, GraduationCap, Plus, RotateCcw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import { useDoc } from '../../hooks/useDoc';
import { useResumenesVacantes } from '../../hooks/useResumenesVacantes';
import { formatearFecha } from '../../utils/fechas';
import { faseTarjeta } from '../../utils/reportesVacantes';
import { formatearCOP } from '../../utils/moneda';
import { validarRelojLider } from '../../schemas';
import type { ConfigRelojLiderDoc, VacanteDoc } from '../../schemas';
import { Button, Card, Pill, type PillTono } from '../../components/brand';
import { EncabezadoPagina } from '../../components/ui/EncabezadoPagina';
import { cn } from '../../utils/cn';

/**
 * MisVacantesPage · sistema brand.
 *
 * Vista líder: todas las vacantes que abrió + alertas urgentes de los procesos
 * con el reloj del líder corriendo (reu Karen 09-sep, punto 7): tras recibir el
 * Concepto de Atracción tiene un plazo para dar la fecha de la entrevista. La
 * alerta es el corazón de la pantalla: si hay plazo corriendo, ese bloque se ve
 * antes que nada. Sin la regla encendida no se muestra ninguna cuenta regresiva.
 *
 * Reu 08-oct: las solicitudes que GH DEVOLVIÓ para corregir salen arriba de todo,
 * con el motivo y el botón para corregirlas y reenviarlas (antes el rechazo la
 * cancelaba y el líder tenía que crear otra vacante).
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

export default function MisVacantesPage() {
  const { user, rol } = useAuth();
  const { docs: vacantesTodas, cargando } = useColeccion<VacanteDoc>('vacantes', {
    filtros: user ? [['lider_uid', '==', user.uid]] : [],
    orden: ['creado_en', 'desc'],
  });
  // Módulo SENA: las solicitudes de aprendiz se ven en "Mis aprendices", no aquí.
  // Filtro en cliente: un `!=` de Firestore descartaría las vacantes viejas sin el campo.
  const vacantes = useMemo(() => vacantesTodas.filter((v) => !v.es_aprendiz), [vacantesTodas]);
  const veAprendices = rol === 'lider' || rol === 'gh' || rol === 'admin';
  // Fase real (candidatos en curso) para el histórico: el estado de la vacante se
  // queda atrás cuando la analista avanza candidatos (reu Karen 10-sep).
  const ids = useMemo(() => vacantes.map((v) => v.id), [vacantes]);
  const { porVacante: resumenes } = useResumenesVacantes(ids);
  const { doc: configReloj } = useDoc<ConfigRelojLiderDoc>('configuracion_global', 'reloj_lider');
  const relojEfectivo = validarRelojLider(configReloj).efectivo;

  // Procesos con el plazo del líder corriendo (lo arma el servidor en reloj_lider).
  const plazosPendientes = relojEfectivo
    ? vacantes.filter((v) => v.reloj_lider?.estado === 'corriendo' && v.estado !== 'pausada')
    : [];
  // Devueltas por GH: el líder tiene que corregirlas y reenviarlas.
  const devueltas = vacantes.filter((v) => v.estado === 'devuelta');

  return (
    <div className="max-w-6xl mx-auto px-6 py-12 space-y-10">
      <div>
        <EncabezadoPagina
          icono={<Briefcase size={26} strokeWidth={1.6} />}
          tono="brand"
          eyebrow="Líder"
          titulo="Mis vacantes"
          descripcion={
            <>
              Todas las solicitudes que has abierto y su estado actual en el flujograma.
              {plazosPendientes.length > 0 && (
                <>
                  {' '}
                  Tienes{' '}
                  <span className="font-semibold text-danger-700">
                    {plazosPendientes.length}{' '}
                    {plazosPendientes.length === 1
                      ? 'proceso esperando la fecha de entrevista'
                      : 'procesos esperando la fecha de entrevista'}
                  </span>
                  .
                </>
              )}
            </>
          }
          accion={
            <Link to="/vacantes/nueva">
              <Button variant="brand-primary" icon={<Plus size={14} strokeWidth={1.75} />}>
                Nueva vacante
              </Button>
            </Link>
          }
        />

        {/* Módulo SENA: las solicitudes de aprendiz viven en "Mis aprendices". */}
        {veAprendices && (
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-text-muted">
            <GraduationCap size={13} strokeWidth={1.75} className="text-text-subtle shrink-0" />
            <span>
              ¿Buscas tus aprendices? Míralos en{' '}
              <Link
                to="/mis-aprendices"
                className="font-medium text-brand-700 hover:text-brand-800 hover:underline"
              >
                Mis aprendices
              </Link>
            </span>
          </p>
        )}
      </div>

      {/* Devueltas por GH para corregir (reu 08-oct) */}
      {devueltas.length > 0 && (
        <div className="space-y-3">
          {devueltas.map((v) => (
            <Card key={v.id} padding="md" className="border border-danger-500/30 bg-danger-50/60">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="w-11 h-11 rounded-md flex items-center justify-center shrink-0 bg-danger-500/10 text-danger-700">
                    <RotateCcw size={18} strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
                      Devuelta por GH para corregir
                    </p>
                    <p className="mt-1 text-[15px] font-semibold text-text-strong">
                      <span className="text-brand-700">{v.cargo_nombre}</span> ·{' '}
                      <span className="font-mono text-[13px]">{v.consecutivo}</span>
                    </p>
                    <p className="text-[12.5px] text-text-body mt-1 whitespace-pre-line">
                      <span className="font-semibold">Motivo:</span>{' '}
                      {v.aval_rechazo_motivo?.trim() || 'Sin motivo registrado.'}
                    </p>
                    <p className="text-[11px] text-text-subtle mt-1">
                      {v.devuelta_por_nombre ? `${v.devuelta_por_nombre} · ` : ''}
                      {v.devuelta_en ? formatearFecha(v.devuelta_en.toDate()) : ''} · Conserva el
                      mismo consecutivo: no hace falta crear otra vacante.
                    </p>
                  </div>
                </div>
                <Link to={`/vacantes/${v.id}?corregir=1`}>
                  <Button variant="brand-primary" size="medium">
                    Corregir y reenviar →
                  </Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Alertas del reloj del líder · fecha de entrevista pendiente */}
      {plazosPendientes.length > 0 && (
        <div className="space-y-3">
          {plazosPendientes.map((v) => {
            const venceMs = v.reloj_lider?.vence_en?.toMillis() ?? 0;
            const msRestantes = venceMs - Date.now();
            const horasRestantes = Math.max(0, Math.floor(msRestantes / (60 * 60 * 1000)));
            const vencido = msRestantes <= 0;
            const urgente = !vencido && !!v.reloj_lider?.recordatorio_enviado_en;

            const cajaCls = vencido
              ? 'border-2 border-danger-300 bg-danger-50/40'
              : urgente
                ? 'border-2 border-warning-300 bg-warning-50/40'
                : 'border-2 border-brand-200 bg-gradient-to-br from-brand-50/40 to-white';
            const iconoBg = vencido
              ? 'bg-danger-100 text-danger-700'
              : urgente
                ? 'bg-warning-100 text-warning-700'
                : 'bg-brand-100 text-brand-700';
            const heroCls = vencido
              ? 'text-danger-700'
              : urgente
                ? 'text-warning-700'
                : 'text-brand-700';

            return (
              <Card key={v.id} padding="md" className={cajaCls}>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={cn(
                        'w-11 h-11 rounded-md flex items-center justify-center shrink-0',
                        iconoBg,
                      )}
                    >
                      <AlertTriangle size={18} strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
                        Fecha de entrevista pendiente
                      </p>
                      <p className="mt-1 text-[15px] font-semibold text-text-strong">
                        Ya te conseguimos integrantes para{' '}
                        <span className="text-brand-700">{v.cargo_nombre}</span>
                      </p>
                      <p className="text-[12px] text-text-muted mt-0.5">
                        <span className="font-mono">{v.consecutivo}</span> · {v.empresa_nombre} ·{' '}
                        {v.sede_nombre}
                        {venceMs > 0 && (
                          <> · plazo hasta el {formatearFecha(new Date(venceMs), "dd/MM/yyyy h:mm a")}</>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p
                        className={cn(
                          'text-[28px] font-extralight leading-[0.95] tracking-[-0.045em] tabular-nums',
                          heroCls,
                        )}
                      >
                        {vencido ? 'Vencido' : `${horasRestantes}h`}
                      </p>
                      <p className="text-[10px] uppercase tracking-[0.08em] text-text-subtle font-bold">
                        {vencido ? 'Se suspenderá' : 'restantes'}
                      </p>
                    </div>
                    <Link to={`/vacantes/${v.id}/concepto-atraccion`}>
                      <Button
                        variant={vencido ? 'destructive-primary' : 'brand-primary'}
                        size="medium"
                      >
                        Ver concepto →
                      </Button>
                    </Link>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {cargando && <p className="text-[13px] text-text-muted">Cargando…</p>}

      {!cargando && vacantes.length === 0 && (
        <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/50 p-12 text-center">
          <div className="w-12 h-12 rounded-md bg-brand-50 text-brand-700 flex items-center justify-center mx-auto mb-3">
            <Briefcase size={20} strokeWidth={1.5} />
          </div>
          <p className="text-[15px] font-medium text-text-strong">
            Aún no has abierto vacantes
          </p>
          <p className="text-[12px] text-text-muted mt-1 max-w-sm mx-auto">
            Crea tu primera solicitud desde el botón "Nueva vacante" en la parte superior.
          </p>
          <Link to="/vacantes/nueva" className="inline-block mt-4">
            <Button variant="brand-primary" icon={<Plus size={14} strokeWidth={1.75} />}>
              Nueva vacante
            </Button>
          </Link>
        </div>
      )}

      {vacantes.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <Briefcase size={14} strokeWidth={1.75} className="text-text-muted" />
            <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-muted">
              Histórico · <span className="tabular-nums text-text-strong">{vacantes.length}</span>{' '}
              vacantes
            </p>
          </div>
          <Card padding="none" className="overflow-hidden">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-text-muted">
                <tr>
                  <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                    Consecutivo
                  </th>
                  <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                    Cargo
                  </th>
                  <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                    Salario
                  </th>
                  <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                    Estado
                  </th>
                  <th className="px-4 py-3 text-left font-bold text-[10px] uppercase tracking-[0.06em]">
                    Creada
                  </th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {vacantes.map((v) => (
                  <tr
                    key={v.id}
                    className="border-t border-slate-100 hover:bg-slate-50/30 transition-colors"
                  >
                    <td className="px-4 py-3 font-mono text-text-strong text-[12px]">
                      {v.consecutivo || (
                        <span className="text-text-subtle italic">pendiente</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-text-strong">{v.cargo_nombre}</td>
                    <td className="px-4 py-3 text-text-muted tabular-nums">
                      {formatearCOP(v.salario_base)}
                    </td>
                    <td className="px-4 py-3">
                      <Pill tono={ESTADO_TONO[v.estado] ?? 'neutral'} dot>
                        {v.estado === 'devuelta' ? 'devuelta por GH' : v.estado.replace(/_/g, ' ')}
                      </Pill>
                      {/* Fase real cuando los candidatos van por delante del estado. */}
                      {(() => {
                        const f = faseTarjeta(v, resumenes.get(v.id));
                        return f.secundario ? (
                          <p className="mt-1 text-[11px] text-text-muted">
                            {f.letra ? `Fase ${f.letra} · ` : ''}
                            {f.texto}
                          </p>
                        ) : null;
                      })()}
                    </td>
                    <td className="px-4 py-3 text-text-muted text-[12px] tabular-nums">
                      {v.creado_en ? formatearFecha(v.creado_en.toDate()) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        to={`/vacantes/${v.id}`}
                        className="text-[12px] font-medium text-brand-700 hover:text-brand-800 hover:underline"
                      >
                        Abrir →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}
