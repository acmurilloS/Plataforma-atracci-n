import { useState } from 'react';
import { Link } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { Copy, ExternalLink, GraduationCap, Pencil } from 'lucide-react';
import { Button, Card, Pill } from '../../components/brand';
import { functions } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import type { VacanteDoc } from '../../schemas';
import { ETAPA_LABEL, MOTIVO_SOLICITUD_LABEL, NIVEL_FORMACION_LABEL, TIPO_APRENDIZ_LABEL, type AprendizDoc } from '../../schemas/senaSchema';
import { ROLES_SENA } from '../../utils/accesoRutas';
import { mensajeErrorFuncion } from '../../utils/errores';
import { formatearCOP } from '../../utils/moneda';
import { fechaCorta } from '../../utils/sena';
import { EditarSolicitudModal, linkRegistroAprendiz } from './SolicitudesTab';
import { inputCls, useAnalistasSena } from './comunSena';

/**
 * Analista de la solicitud: en SENA la reasigna el propio equipo (no solo
 * coordinación), entre las usuarias habilitadas como analista.
 */
function AsignarAnalistaSena({ vacante }: { vacante: VacanteDoc }) {
  const { analistas, cargando } = useAnalistasSena();
  const [sel, setSel] = useState(vacante.analista_uid ?? '');
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  async function asignar() {
    if (!sel || sel === vacante.analista_uid) return;
    setGuardando(true);
    setMsg(null);
    try {
      const r = await httpsCallable<unknown, { analista_nombre: string }>(functions, 'asignarAnalistaSena')({
        vacante_id: vacante.id,
        analista_uid: sel,
      });
      setMsg({ ok: true, t: `Analista asignada: ${r.data.analista_nombre}.` });
    } catch (e) {
      setMsg({ ok: false, t: mensajeErrorFuncion(e, 'No se pudo asignar la analista.') });
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="mt-5 border-t border-slate-100 pt-4 flex flex-wrap items-end gap-2 print:hidden">
      <label className="block">
        <span className="block text-[10px] font-bold uppercase tracking-[0.10em] text-text-muted mb-1">Analista SENA</span>
        <select className={`${inputCls} w-64`} value={sel} onChange={(e) => setSel(e.target.value)} disabled={cargando}>
          <option value="">{cargando ? 'Cargando…' : 'Sin asignar'}</option>
          {vacante.analista_uid && !analistas.some((a) => a.uid === vacante.analista_uid) && (
            <option value={vacante.analista_uid}>{vacante.analista_nombre ?? 'Analista actual'}</option>
          )}
          {analistas.map((a) => (
            <option key={a.uid} value={a.uid}>
              {a.nombre}
            </option>
          ))}
        </select>
      </label>
      <Button size="small" variant="neutral-secondary" onClick={asignar} loading={guardando} disabled={!sel || sel === vacante.analista_uid}>
        {vacante.analista_uid ? 'Reasignar' : 'Asignar'}
      </Button>
      {msg && <span className={`text-[11px] ${msg.ok ? 'text-success-700' : 'text-danger-700'}`}>{msg.t}</span>}
    </div>
  );
}

function Dato({ label, valor }: { label: string; valor: string | null | undefined }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-[0.10em] text-text-muted mb-1">{label}</p>
      <p className="text-[13px] text-text-strong whitespace-pre-line">{valor || '—'}</p>
    </div>
  );
}

/**
 * Tarjeta del detalle de vacante cuando la vacante es una SOLICITUD DE APRENDIZ:
 * los datos propios del módulo SENA, el enlace del formulario de registro y la
 * edición (que en estas solicitudes se hace con `editarSolicitudAprendiz`, no
 * con la edición de identificación de las vacantes normales).
 */
export function TarjetaSolicitudAprendiz({ vacante }: { vacante: VacanteDoc }) {
  const { rol } = useAuth();
  const esSena = !!rol && ROLES_SENA.includes(rol);
  const [editar, setEditar] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const { docs: aprendices } = useColeccion<AprendizDoc>('aprendices', { limit: 1000, habilitado: esSena && editar });
  const abierta = !['cerrada', 'desierta', 'cancelada'].includes(vacante.estado);

  async function copiar() {
    await navigator.clipboard.writeText(linkRegistroAprendiz(vacante.id));
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-text-muted">
          <GraduationCap size={12} strokeWidth={1.75} /> Solicitud de aprendiz
        </p>
        <div className="flex gap-2 flex-wrap print:hidden">
          {esSena && abierta && (
            <Button size="small" variant="neutral-secondary" icon={<Copy size={13} />} onClick={copiar}>
              {copiado ? 'Enlace copiado' : 'Copiar enlace de registro'}
            </Button>
          )}
          {esSena && abierta && (
            <Button size="small" variant="neutral-secondary" icon={<Pencil size={13} />} onClick={() => setEditar(true)}>
              Editar solicitud
            </Button>
          )}
          {esSena && (
            <Link
              to="/sena?tab=solicitudes"
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-medium text-text-strong hover:bg-slate-50"
            >
              <ExternalLink size={13} /> Panel SENA
            </Link>
          )}
        </div>
      </div>
      <Card padding="lg" className="mt-3">
        <div className="flex gap-2 flex-wrap mb-4">
          <Pill tono="brand">{TIPO_APRENDIZ_LABEL[vacante.tipo_aprendiz ?? 'sena']}</Pill>
          {vacante.motivo_aprendiz && <Pill tono="neutral">{MOTIVO_SOLICITUD_LABEL[vacante.motivo_aprendiz]}</Pill>}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-5">
          <Dato label="Programa" valor={vacante.programa_aprendiz} />
          <Dato label="Nivel" valor={vacante.nivel_formacion ? NIVEL_FORMACION_LABEL[vacante.nivel_formacion] ?? vacante.nivel_formacion : ''} />
          <Dato label="Etapa requerida" valor={ETAPA_LABEL[vacante.etapa_aprendiz ?? ''] ?? vacante.etapa_aprendiz} />
          {vacante.motivo_aprendiz === 'reemplazo' && <Dato label="Reemplaza a" valor={vacante.reemplaza_a_nombre} />}
          {vacante.duracion_meses_aprendiz ? <Dato label="Duración" valor={`${vacante.duracion_meses_aprendiz} meses`} /> : null}
          <Dato label="Inicio deseado" valor={vacante.fecha_inicio_deseada ? fechaCorta(vacante.fecha_inicio_deseada) : ''} />
          <Dato label="Apoyo etapa lectiva" valor={vacante.salario_lectiva ? formatearCOP(vacante.salario_lectiva) : ''} />
          <Dato label="Apoyo etapa productiva" valor={vacante.salario_productiva ? formatearCOP(vacante.salario_productiva) : ''} />
          {vacante.empresa_servicio_nombre && <Dato label="Presta servicio a" valor={vacante.empresa_servicio_nombre} />}
          {vacante.cupo_cubre && <Dato label="Cupo que cubre" valor={vacante.cupo_cubre} />}
        </div>
        {vacante.funciones_aprendiz && (
          <div className="mt-5">
            <Dato label="Funciones" valor={vacante.funciones_aprendiz} />
          </div>
        )}
        {esSena && abierta && <AsignarAnalistaSena vacante={vacante} />}
        <p className="mt-5 text-[12px] text-text-muted leading-[1.5]">
          Las solicitudes de aprendiz no pasan por la revisión de GH. Los postulantes llegan por el formulario de
          registro de aprendices o desde la bolsa del Panel SENA; al contratar, el aprendiz se crea solo en el panel.
        </p>
      </Card>
      {editar && <EditarSolicitudModal vacante={vacante} onClose={() => setEditar(false)} aprendices={aprendices} />}
    </section>
  );
}
