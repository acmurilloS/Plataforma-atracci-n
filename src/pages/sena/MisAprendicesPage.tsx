import { useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, GraduationCap, Plus, Users } from 'lucide-react';
import { Button, KpiCard, Pill, type PillTono } from '../../components/brand';
import { EncabezadoPagina } from '../../components/ui/EncabezadoPagina';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import { useDoc } from '../../hooks/useDoc';
import type { VacanteDoc } from '../../schemas';
import {
  ESTADO_APRENDIZ_LABEL,
  MOTIVO_SOLICITUD_LABEL,
  TIPO_APRENDIZ_LABEL,
  type AprendizDoc,
  type ConfigSenaDoc,
  type ResumenPublicoSena,
} from '../../schemas/senaSchema';
import { configConDefaults, etapaHoy, fechaCorta, hoyIso, sumarMesesIso } from '../../utils/sena';
import { Aviso, Seccion, Tabla, nombreEmpresaCorto, tdCls, thCls } from './comunSena';

const ESTADO_SOLICITUD: Record<string, { txt: string; tono: PillTono }> = {
  aprobada: { txt: 'Recibida por Atracción', tono: 'brand' },
  lista_para_publicar: { txt: 'En preparación', tono: 'brand' },
  publicada: { txt: 'Publicada', tono: 'warning' },
  en_proceso: { txt: 'En selección', tono: 'info' },
  terna_enviada: { txt: 'Candidatos para revisar', tono: 'danger' },
  seleccionado: { txt: 'Seleccionado', tono: 'success' },
  en_contratacion: { txt: 'En contratación', tono: 'success' },
  cerrada: { txt: 'Contratado / cerrada', tono: 'neutral' },
  desierta: { txt: 'Desierta', tono: 'neutral' },
  cancelada: { txt: 'Cancelada', tono: 'neutral' },
  pausada: { txt: 'Suspendida', tono: 'neutral' },
};

/**
 * MisAprendicesPage · /mis-aprendices — vista del líder (Guía Karen, paso 5):
 * cuántos aprendices tiene su unidad, los cupos universitarios abiertos, el
 * estado de sus solicitudes y sus aprendices activos con las fechas de fin.
 */
export default function MisAprendicesPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const creada = params.get('creada');
  const { user, perfil } = useAuth();
  const uid = user?.uid ?? '_';
  const hoy = hoyIso();

  const { docs: aprendices, cargando } = useColeccion<AprendizDoc>('aprendices', {
    filtros: [['lider_uid', '==', uid]],
    limit: 300,
    habilitado: !!user,
  });
  const { docs: vacantes } = useColeccion<VacanteDoc>('vacantes', {
    filtros: [['lider_uid', '==', uid]],
    limit: 500,
    habilitado: !!user,
  });
  const { doc: resumen } = useDoc<ResumenPublicoSena & { id: string }>('sena_config', 'resumen_publico');
  const { doc: cfgDoc } = useDoc<ConfigSenaDoc & { id: string }>('sena_config', 'general');
  const cfg = useMemo(() => configConDefaults(cfgDoc), [cfgDoc]);
  const limiteAviso = sumarMesesIso(hoy, cfg.meses_alerta_fin);

  const solicitudes = vacantes
    .filter((v) => v.es_aprendiz)
    .sort((a, b) => (b.creado_en?.toMillis?.() ?? 0) - (a.creado_en?.toMillis?.() ?? 0));
  const activos = aprendices.filter((a) => a.estado === 'activo');
  const terminan = activos.filter((a) => a.fecha_fin_contrato && a.fecha_fin_contrato <= limiteAviso);

  // Unidades del líder: la de su perfil + las de sus aprendices.
  const misUnidades = useMemo(() => {
    const s = new Set<string>();
    if (perfil?.unidad_id) s.add(perfil.unidad_id);
    for (const a of aprendices) if (a.unidad_id) s.add(a.unidad_id);
    return [...s];
  }, [perfil?.unidad_id, aprendices]);
  const enUnidades = misUnidades.reduce((n, u) => n + (resumen?.unidades?.[u]?.activos ?? 0), 0);
  // Cupos universitarios: son POR EMPRESA (Karen 09-dic). El líder ve todas,
  // porque Atracción puede contratar por una empresa y asignar a otra unidad.
  const cuposUniv = Object.entries(resumen?.empresas ?? {})
    .map(([cod, e]) => ({ cod, nombre: nombreEmpresaCorto(cod), cupos: e.cupos_universitarios, abiertos: e.cupos_universitarios_abiertos }))
    .sort((a, b) => b.cupos - a.cupos || a.nombre.localeCompare(b.nombre, 'es'));
  const conCupo = cuposUniv.filter((c) => c.cupos > 0);
  const cuposAbiertos = conCupo.reduce((n, c) => n + c.abiertos, 0);

  return (
    <div className="max-w-6xl mx-auto px-6 py-12 space-y-10">
      <EncabezadoPagina
        icono={<GraduationCap size={26} strokeWidth={1.6} />}
        tono="brand"
        eyebrow="Módulo SENA"
        titulo="Mis aprendices"
        descripcion="Tus aprendices SENA y universitarios, sus fechas de fin y el estado de tus solicitudes."
        accion={
          <Button variant="brand-primary" icon={<Plus size={15} />} onClick={() => navigate('/sena/solicitud')}>
            Solicitar aprendiz
          </Button>
        }
      />

      {creada && <Aviso tono="ok">Tu solicitud {creada} quedó creada. El equipo de Atracción ya la recibió.</Aviso>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard eyebrow="Mis aprendices activos" valor={activos.length} icono={<Users size={18} />} tono="brand" />
        <KpiCard eyebrow="Aprendices en mi unidad" valor={enUnidades || activos.length} caption="Incluye los de otros líderes de la unidad" icono={<GraduationCap size={18} />} tono="neutral" />
        <KpiCard
          eyebrow="Cupos universitarios abiertos"
          valor={conCupo.length ? cuposAbiertos : '—'}
          caption={
            conCupo.length
              ? cuposUniv.map((c) => (c.cupos ? `${c.nombre}: ${c.abiertos} de ${c.cupos}` : `${c.nombre}: no tiene`)).join(' · ')
              : 'Aún no hay cupos universitarios configurados'
          }
          icono={<GraduationCap size={18} />}
          tono={cuposAbiertos ? 'success' : 'neutral'}
        />
        <KpiCard
          eyebrow={`Terminan en ≤ ${cfg.meses_alerta_fin} meses`}
          valor={terminan.length}
          caption={terminan.length ? 'Crea su reemplazo a tiempo' : 'Nada por ahora'}
          icono={<CalendarClock size={18} />}
          tono={terminan.length ? 'warning' : 'neutral'}
        />
      </div>

      <Seccion titulo="Mis solicitudes de aprendiz">
        <Tabla>
          <thead>
            <tr>
              <th className={thCls}>Solicitud</th>
              <th className={thCls}>Tipo / programa</th>
              <th className={thCls}>Unidad</th>
              <th className={thCls}>Motivo</th>
              <th className={thCls}>Estado</th>
            </tr>
          </thead>
          <tbody>
            {solicitudes.map((v) => {
              const e = ESTADO_SOLICITUD[v.estado] ?? { txt: v.estado, tono: 'neutral' as PillTono };
              return (
                <tr key={v.id}>
                  <td className={tdCls}>
                    <Link to={`/vacantes/${v.id}`} className="font-medium text-brand-700 hover:underline">
                      {v.consecutivo}
                    </Link>
                    <span className="block text-[11px] text-text-muted">{v.creado_en ? fechaCorta(new Date(v.creado_en.toMillis() - 5 * 3600_000).toISOString().slice(0, 10)) : ''}</span>
                  </td>
                  <td className={tdCls}>
                    {TIPO_APRENDIZ_LABEL[v.tipo_aprendiz ?? 'sena']}
                    <span className="block text-[11px] text-text-muted">{v.programa_aprendiz}</span>
                  </td>
                  <td className={tdCls}>{v.unidad_nombre}</td>
                  <td className={tdCls}>
                    {MOTIVO_SOLICITUD_LABEL[v.motivo_aprendiz ?? ''] ?? '—'}
                    {v.reemplaza_a_nombre && <span className="block text-[11px] text-text-muted">{v.reemplaza_a_nombre}</span>}
                  </td>
                  <td className={tdCls}>
                    <Pill tono={e.tono}>{e.txt}</Pill>
                  </td>
                </tr>
              );
            })}
            {solicitudes.length === 0 && (
              <tr>
                <td className={tdCls} colSpan={5}>
                  Aún no has pedido aprendices.
                </td>
              </tr>
            )}
          </tbody>
        </Tabla>
      </Seccion>

      <Seccion titulo="Mis aprendices">
        <Tabla>
          <thead>
            <tr>
              <th className={thCls}>Aprendiz</th>
              <th className={thCls}>Tipo / programa</th>
              <th className={thCls}>Etapa</th>
              <th className={thCls}>Contrato</th>
              <th className={thCls}>Estado</th>
              <th className={thCls}></th>
            </tr>
          </thead>
          <tbody>
            {aprendices
              .slice()
              .sort((a, b) => (a.estado === 'activo' ? 0 : 1) - (b.estado === 'activo' ? 0 : 1) || (a.fecha_fin_contrato ?? '9').localeCompare(b.fecha_fin_contrato ?? '9'))
              .map((a) => {
                const pronto = a.estado === 'activo' && !!a.fecha_fin_contrato && a.fecha_fin_contrato <= limiteAviso;
                const tieneReemplazo = a.reemplazo?.estado === 'en_proceso' || a.reemplazo?.estado === 'cubierto';
                const et = etapaHoy(a, hoy);
                return (
                  <tr key={a.id}>
                    <td className={tdCls}>
                      <span className="font-medium text-text-strong">{a.nombre_completo}</span>
                      <span className="block text-[11px] text-text-muted">{a.unidad_nombre}</span>
                    </td>
                    <td className={tdCls}>
                      {TIPO_APRENDIZ_LABEL[a.tipo_aprendiz]}
                      <span className="block text-[11px] text-text-muted">{a.programa}</span>
                    </td>
                    <td className={tdCls}>{et ? (et === 'lectiva' ? 'Lectiva' : 'Productiva') : '—'}</td>
                    <td className={tdCls}>
                      {fechaCorta(a.fecha_ingreso)} → <span className={pronto ? 'font-medium text-warning-700' : ''}>{fechaCorta(a.fecha_fin_contrato)}</span>
                    </td>
                    <td className={tdCls}>
                      <Pill tono={a.estado === 'activo' ? 'success' : 'neutral'}>{ESTADO_APRENDIZ_LABEL[a.estado]}</Pill>
                      {tieneReemplazo && <span className="block text-[11px] text-text-muted">Reemplazo {a.reemplazo?.estado === 'cubierto' ? 'contratado' : 'en proceso'}</span>}
                    </td>
                    <td className={tdCls}>
                      {(pronto || (a.estado !== 'activo' && a.reemplazo?.estado === 'pendiente')) && !tieneReemplazo && (
                        <Button size="small" variant="brand-secondary" onClick={() => navigate(`/sena/solicitud?reemplaza=${a.id}`)}>
                          Crear reemplazo
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            {!cargando && aprendices.length === 0 && (
              <tr>
                <td className={tdCls} colSpan={6}>
                  No tienes aprendices a cargo registrados.
                </td>
              </tr>
            )}
          </tbody>
        </Tabla>
      </Seccion>
    </div>
  );
}
