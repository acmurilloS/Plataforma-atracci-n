import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { Copy, Pencil, Plus } from 'lucide-react';
import { Button, Pill, type PillTono } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { functions } from '../../lib/firebase';
import { useColeccion } from '../../hooks/useColeccion';
import { useEmpresas, useSedesDeEmpresa, useUnidadesDeSede } from '../../hooks/useCatalogos';
import { mensajeErrorFuncion } from '../../utils/errores';
import { formatearCOP } from '../../utils/moneda';
import type { VacanteDoc } from '../../schemas';
import { ETAPA_LABEL, MOTIVO_SOLICITUD_LABEL, NIVEL_FORMACION_LABEL, TIPO_APRENDIZ_LABEL, type AprendizDoc } from '../../schemas/senaSchema';
import { normalizar } from '../../utils/sena';
import { Aviso, Campo, Tabla, inputCls, nombreEmpresaCorto, tdCls, thCls, useLideresSena } from './comunSena';

const ESTADO_TONO: Record<string, PillTono> = {
  aprobada: 'brand',
  lista_para_publicar: 'brand',
  publicada: 'warning',
  en_proceso: 'info',
  terna_enviada: 'info',
  seleccionado: 'success',
  en_contratacion: 'success',
  cerrada: 'neutral',
  desierta: 'neutral',
  cancelada: 'neutral',
  pausada: 'neutral',
};
const ABIERTAS = ['aprobada', 'lista_para_publicar', 'publicada', 'en_proceso', 'terna_enviada', 'seleccionado', 'en_contratacion', 'pausada'];

export function linkRegistroAprendiz(vacanteId?: string): string {
  return `${window.location.origin}/aprendices/registro${vacanteId ? `?vacante=${vacanteId}` : ''}`;
}

export function useSolicitudesAprendiz(habilitado = true) {
  return useColeccion<VacanteDoc>('vacantes', {
    filtros: [['es_aprendiz', '==', true]],
    limit: 1000,
    habilitado,
  });
}

export function SolicitudesTab({ onNueva, aprendices }: { onNueva: () => void; aprendices: AprendizDoc[] }) {
  const { docs, cargando } = useSolicitudesAprendiz();
  const [ver, setVer] = useState<'abiertas' | 'todas'>('abiertas');
  const [q, setQ] = useState('');
  const [editar, setEditar] = useState<VacanteDoc | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);

  const visibles = useMemo(() => {
    const t = normalizar(q);
    return docs
      .filter((v) => (ver === 'abiertas' ? ABIERTAS.includes(v.estado) : true))
      .filter((v) => !t || normalizar(`${v.consecutivo} ${v.cargo_nombre} ${v.unidad_nombre} ${v.lider_nombre} ${v.reemplaza_a_nombre ?? ''}`).includes(t))
      .sort((a, b) => (b.creado_en?.toMillis?.() ?? 0) - (a.creado_en?.toMillis?.() ?? 0));
  }, [docs, ver, q]);

  async function copiar(id?: string) {
    await navigator.clipboard.writeText(linkRegistroAprendiz(id));
    setCopiado(id ?? 'general');
    setTimeout(() => setCopiado(null), 2000);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <select className={`${inputCls} w-auto`} value={ver} onChange={(e) => setVer(e.target.value as typeof ver)}>
            <option value="abiertas">Abiertas</option>
            <option value="todas">Todas</option>
          </select>
          <input className={`${inputCls} w-64`} placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="small" variant="neutral-secondary" icon={<Copy size={14} />} onClick={() => void copiar()}>
            {copiado === 'general' ? '¡Copiado!' : 'Link de inscripción (bolsa)'}
          </Button>
          <Button size="small" variant="brand-primary" icon={<Plus size={14} />} onClick={onNueva}>
            Nueva solicitud
          </Button>
        </div>
      </div>
      <p className="text-[12px] text-text-muted">
        Las solicitudes de aprendiz no pasan por GH. Ábrelas para asignar analista, perfilar, publicar y llevar el proceso como cualquier vacante; desde
        aquí puedes cambiar empresa, unidad o programa sin bloqueos (cada cambio pide una observación).
      </p>

      <Tabla>
        <thead>
          <tr>
            <th className={thCls}>Solicitud</th>
            <th className={thCls}>Tipo</th>
            <th className={thCls}>Contrata</th>
            <th className={thCls}>Unidad</th>
            <th className={thCls}>Motivo</th>
            <th className={thCls}>Líder / analista</th>
            <th className={thCls}>Estado</th>
            <th className={thCls}></th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((v) => (
            <tr key={v.id}>
              <td className={tdCls}>
                <Link to={`/vacantes/${v.id}`} className="font-medium text-brand-700 hover:underline">
                  {v.consecutivo || '—'}
                </Link>
                <span className="block text-[11px] text-text-muted">{v.programa_aprendiz}</span>
              </td>
              <td className={tdCls}>
                {TIPO_APRENDIZ_LABEL[v.tipo_aprendiz ?? 'sena']}
                <span className="block text-[11px] text-text-muted">{ETAPA_LABEL[v.etapa_aprendiz ?? ''] ?? ''}</span>
              </td>
              <td className={tdCls}>{nombreEmpresaCorto(v.empresa_codigo, v.empresa_nombre)}</td>
              <td className={tdCls}>
                {v.unidad_nombre}
                {v.empresa_servicio_codigo && (
                  <span className="block text-[11px] text-info-700">Servicio en {nombreEmpresaCorto(v.empresa_servicio_codigo, v.empresa_servicio_nombre)}</span>
                )}
              </td>
              <td className={tdCls}>
                {MOTIVO_SOLICITUD_LABEL[v.motivo_aprendiz ?? ''] ?? '—'}
                {v.reemplaza_a_nombre && <span className="block text-[11px] text-text-muted">{v.reemplaza_a_nombre}</span>}
                {v.cupo_cubre && <span className="block text-[11px] text-info-700">{v.cupo_cubre}</span>}
              </td>
              <td className={tdCls}>
                {v.lider_nombre}
                <span className="block text-[11px] text-text-muted">{v.analista_nombre ?? 'Sin analista'}</span>
              </td>
              <td className={tdCls}>
                <Pill tono={ESTADO_TONO[v.estado] ?? 'neutral'}>{v.estado.replace(/_/g, ' ')}</Pill>
              </td>
              <td className={tdCls}>
                <div className="flex gap-1">
                  <button type="button" title="Editar" className="rounded p-1 text-text-muted hover:bg-slate-100 hover:text-brand-700" onClick={() => setEditar(v)}>
                    <Pencil size={14} />
                  </button>
                  {ABIERTAS.includes(v.estado) && (
                    <button type="button" title="Copiar link de inscripción a esta solicitud" className="rounded p-1 text-text-muted hover:bg-slate-100 hover:text-brand-700" onClick={() => void copiar(v.id)}>
                      {copiado === v.id ? <span className="text-[11px] text-success-700">¡Copiado!</span> : <Copy size={14} />}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {!cargando && visibles.length === 0 && (
            <tr>
              <td className={tdCls} colSpan={8}>
                No hay solicitudes {ver === 'abiertas' ? 'abiertas' : ''}.
              </td>
            </tr>
          )}
        </tbody>
      </Tabla>

      <EditarSolicitudModal vacante={editar} onClose={() => setEditar(null)} aprendices={aprendices} />
    </div>
  );
}

export function EditarSolicitudModal({ vacante, onClose, aprendices }: { vacante: VacanteDoc | null; onClose: () => void; aprendices: AprendizDoc[] }) {
  const { empresas } = useEmpresas();
  const [c, setC] = useState<Record<string, string>>({});
  const { sedes } = useSedesDeEmpresa(c.empresa_codigo || null);
  const { unidades } = useUnidadesDeSede();
  const { lideres } = useLideresSena(!!vacante);
  const [obs, setObs] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!vacante) return;
    setC({
      empresa_codigo: vacante.empresa_codigo,
      sede_codigo: vacante.sede_codigo,
      unidad_id: vacante.unidad_id,
      empresa_servicio_codigo: vacante.empresa_servicio_codigo ?? '',
      tipo_aprendiz: vacante.tipo_aprendiz ?? 'sena',
      etapa_aprendiz: vacante.etapa_aprendiz ?? 'productiva',
      programa_aprendiz: vacante.programa_aprendiz ?? '',
      nivel_formacion: vacante.nivel_formacion ?? '',
      duracion_meses_aprendiz: vacante.duracion_meses_aprendiz ? String(vacante.duracion_meses_aprendiz) : '',
      motivo_aprendiz: vacante.motivo_aprendiz ?? 'cupo_nuevo',
      reemplaza_aprendiz_id: vacante.reemplaza_aprendiz_id ?? '',
      reemplaza_a_nombre: vacante.reemplaza_a_nombre ?? '',
      cupo_cubre: vacante.cupo_cubre ?? '',
      lider_uid: vacante.lider_uid,
      justificacion: vacante.justificacion ?? '',
      funciones_aprendiz: vacante.funciones_aprendiz ?? '',
    });
    setObs('');
    setErr(null);
  }, [vacante]);

  if (!vacante) return null;
  const set = (k: string, v: string) => setC((p) => ({ ...p, [k]: v }));

  async function guardar() {
    if (!vacante) return;
    setErr(null);
    if (obs.trim().length < 5) return setErr('Escribe la observación del cambio.');
    const emp = empresas.find((e) => e.codigo === c.empresa_codigo);
    const empServ = empresas.find((e) => e.codigo === c.empresa_servicio_codigo);
    const sede = sedes.find((s) => s.codigo === c.sede_codigo);
    const unidad = unidades.find((u) => u.id === c.unidad_id);
    const rem = aprendices.find((a) => a.id === c.reemplaza_aprendiz_id);
    setGuardando(true);
    try {
      await httpsCallable(functions, 'editarSolicitudAprendiz')({
        vacante_id: vacante.id,
        observacion: obs.trim(),
        cambios: {
          ...c,
          empresa_nombre: emp?.nombre ?? vacante.empresa_nombre,
          sede_nombre: sede ? sede.ciudad || sede.nombre : vacante.sede_nombre,
          unidad_nombre: unidad?.nombre ?? vacante.unidad_nombre,
          empresa_servicio_nombre: empServ?.nombre ?? '',
          duracion_meses_aprendiz: Number(c.duracion_meses_aprendiz) || null,
          reemplaza_a_nombre: rem?.nombre_completo ?? c.reemplaza_a_nombre,
        },
      });
      onClose();
    } catch (e) {
      setErr(mensajeErrorFuncion(e, 'No se pudo guardar.'));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`Editar solicitud ${vacante.consecutivo}`}
      description="Si cambias la empresa que contrata, el consecutivo cambia de prefijo y conserva el número."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="neutral-secondary" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button variant="brand-primary" onClick={guardar} loading={guardando}>
            Guardar cambios
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {err && <Aviso tono="error">{err}</Aviso>}
        <div className="grid gap-3 md:grid-cols-2">
          <Campo label="Empresa que contrata">
            <select className={inputCls} value={c.empresa_codigo} onChange={(e) => set('empresa_codigo', e.target.value)}>
              {empresas.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Sede">
            <select className={inputCls} value={c.sede_codigo} onChange={(e) => set('sede_codigo', e.target.value)}>
              {!sedes.some((s) => s.codigo === c.sede_codigo) && <option value={c.sede_codigo}>{vacante.sede_nombre}</option>}
              {sedes.map((s) => (
                <option key={s.codigo} value={s.codigo}>
                  {s.ciudad || s.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Unidad">
            <select className={inputCls} value={c.unidad_id} onChange={(e) => set('unidad_id', e.target.value)}>
              {unidades.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre} · {u.empresa_codigo}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Empresa donde presta el servicio (Tetris)">
            <select className={inputCls} value={c.empresa_servicio_codigo} onChange={(e) => set('empresa_servicio_codigo', e.target.value)}>
              <option value="">La misma</option>
              {empresas.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Tipo">
            <select className={inputCls} value={c.tipo_aprendiz} onChange={(e) => set('tipo_aprendiz', e.target.value)}>
              <option value="sena">SENA</option>
              <option value="universitario">Universitario</option>
            </select>
          </Campo>
          <Campo label="Etapa">
            <select className={inputCls} value={c.etapa_aprendiz} onChange={(e) => set('etapa_aprendiz', e.target.value)}>
              <option value="lectiva">Lectiva</option>
              <option value="productiva">Productiva</option>
              <option value="cualquiera">Cualquiera</option>
            </select>
          </Campo>
          <Campo label="Programa">
            <input className={inputCls} value={c.programa_aprendiz} onChange={(e) => set('programa_aprendiz', e.target.value)} />
          </Campo>
          <Campo label="Nivel">
            <select className={inputCls} value={c.nivel_formacion} onChange={(e) => set('nivel_formacion', e.target.value)}>
              <option value="">—</option>
              {Object.entries(NIVEL_FORMACION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Duración (meses)">
            <input type="number" className={inputCls} value={c.duracion_meses_aprendiz} onChange={(e) => set('duracion_meses_aprendiz', e.target.value)} />
          </Campo>
          <Campo label="Motivo">
            <select className={inputCls} value={c.motivo_aprendiz} onChange={(e) => set('motivo_aprendiz', e.target.value)}>
              {Object.entries(MOTIVO_SOLICITUD_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Campo>
          {c.motivo_aprendiz === 'reemplazo' && (
            <>
              <Campo label="Reemplaza a (de la lista)">
                <select className={inputCls} value={c.reemplaza_aprendiz_id} onChange={(e) => set('reemplaza_aprendiz_id', e.target.value)}>
                  <option value="">— Escribirlo a mano —</option>
                  {aprendices
                    .filter((a) => a.empresa_codigo === c.empresa_codigo || a.id === c.reemplaza_aprendiz_id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.nombre_completo} · {a.unidad_nombre}
                      </option>
                    ))}
                </select>
              </Campo>
              {!c.reemplaza_aprendiz_id && (
                <Campo label="Reemplaza a (nombre)">
                  <input className={inputCls} value={c.reemplaza_a_nombre} onChange={(e) => set('reemplaza_a_nombre', e.target.value)} />
                </Campo>
              )}
            </>
          )}
          <Campo label="Líder">
            <select className={inputCls} value={c.lider_uid} onChange={(e) => set('lider_uid', e.target.value)}>
              {!lideres.some((l) => l.uid === c.lider_uid) && <option value={c.lider_uid}>{vacante.lider_nombre}</option>}
              {lideres.map((l) => (
                <option key={l.uid} value={l.uid}>
                  {l.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Cubre el cupo de (Tetris)" className="md:col-span-2">
            <input className={inputCls} value={c.cupo_cubre} onChange={(e) => set('cupo_cubre', e.target.value)} placeholder="Se realiza cambio de empresa para cubrir cupo de…" />
          </Campo>
          <Campo label="Funciones" className="md:col-span-2">
            <textarea className={inputCls} rows={2} value={c.funciones_aprendiz} onChange={(e) => set('funciones_aprendiz', e.target.value)} />
          </Campo>
          <Campo label="Observaciones del líder" className="md:col-span-2">
            <textarea className={inputCls} rows={2} value={c.justificacion} onChange={(e) => set('justificacion', e.target.value)} />
          </Campo>
        </div>
        <p className="text-[12px] text-text-muted">
          Salario actual: {formatearCOP(vacante.salario_base ?? 0)} ({ETAPA_LABEL[vacante.etapa_aprendiz ?? ''] ?? '—'}). Se recalcula con el SMMLV de la configuración.
        </p>
        <Campo label="Observación del cambio" requerido hint="Queda en la bitácora de la solicitud.">
          <textarea className={inputCls} rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
        </Campo>
      </div>
    </Modal>
  );
}
