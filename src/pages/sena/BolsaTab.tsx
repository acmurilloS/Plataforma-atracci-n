import { useMemo, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import { Copy, Download, ExternalLink } from 'lucide-react';
import { Button, Pill, type PillTono } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import { useMutacion } from '../../hooks/useMutacion';
import { exportarHoja } from '../../utils/exportarExcel';
import type { CandidatoDoc } from '../../schemas';
import {
  ESTADO_BOLSA_LABEL,
  ESTADO_FORMACION_LABEL,
  MODALIDAD_LABEL,
  TIPO_APRENDIZ_LABEL,
  type BolsaAprendiz,
  type ConfigSenaDoc,
  type EstadoBolsaAprendiz,
  type PerfilAprendiz,
} from '../../schemas/senaSchema';
import { fechaCorta, normalizar, sumarMesesIso } from '../../utils/sena';
import { Aviso, Campo, Tabla, inputCls, tdCls, thCls } from './comunSena';
import { linkRegistroAprendiz, useSolicitudesAprendiz } from './SolicitudesTab';

type CandAprendiz = CandidatoDoc & {
  es_aprendiz?: boolean;
  perfil_aprendiz?: PerfilAprendiz;
  bolsa_aprendiz?: BolsaAprendiz;
};

const TONO: Record<EstadoBolsaAprendiz, PillTono> = {
  disponible: 'success',
  futuro: 'info',
  en_proceso: 'brand',
  no_viable: 'neutral',
  vinculado: 'neutral',
  descartado: 'neutral',
};
const ABIERTAS = ['aprobada', 'lista_para_publicar', 'publicada', 'en_proceso', 'terna_enviada'];

/**
 * Bolsa de hojas de vida de aprendices (Guía, paso 2): quienes se inscribieron
 * por el formulario público. Los que no pueden iniciar pronto quedan "más
 * adelante" y se avisa a las analistas cada N meses para recontactarlos.
 */
export function BolsaTab({ cfg, hoy }: { cfg: ConfigSenaDoc; hoy: string }) {
  const { docs, cargando } = useColeccion<CandAprendiz>('candidatos', {
    filtros: [['es_aprendiz', '==', true]],
    limit: 2000,
  });
  const [estado, setEstado] = useState<'utiles' | EstadoBolsaAprendiz | 'todos'>('utiles');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<CandAprendiz | null>(null);
  const [copiado, setCopiado] = useState(false);

  const visibles = useMemo(() => {
    const t = normalizar(q);
    return docs
      .filter((c) => !c.duplicado_de)
      .filter((c) => {
        const e = c.bolsa_aprendiz?.estado ?? 'disponible';
        if (estado === 'utiles') return e === 'disponible' || e === 'futuro';
        return estado === 'todos' || e === estado;
      })
      .filter((c) => {
        if (!t) return true;
        const p = c.perfil_aprendiz;
        return normalizar(`${c.nombres} ${c.apellidos} ${c.documento_numero ?? ''} ${p?.programa ?? ''} ${p?.institucion_nombre ?? ''}`).includes(t);
      })
      .sort((a, b) => (a.bolsa_aprendiz?.proximo_recontacto ?? '9').localeCompare(b.bolsa_aprendiz?.proximo_recontacto ?? '9'));
  }, [docs, estado, q]);

  function descargar() {
    void exportarHoja(
      visibles.map((c) => {
        const p = c.perfil_aprendiz;
        const b = c.bolsa_aprendiz;
        return {
          Nombre: `${c.nombres} ${c.apellidos}`.trim(),
          Documento: c.documento_numero ?? '',
          Correo: c.email,
          Celular: c.telefono,
          Tipo: p ? TIPO_APRENDIZ_LABEL[p.tipo] : '',
          Institución: p?.institucion_nombre ?? '',
          Programa: p?.programa ?? '',
          Ficha: p?.ficha ?? '',
          'Estado formación': p ? ESTADO_FORMACION_LABEL[p.estado_formacion] ?? p.estado_formacion : '',
          Modalidad: p ? MODALIDAD_LABEL[p.modalidad] ?? p.modalidad : '',
          'Disponible desde': fechaCorta(p?.fecha_disponibilidad),
          'Estado bolsa': b ? ESTADO_BOLSA_LABEL[b.estado] : '',
          Motivo: b?.motivo ?? '',
          'Próximo recontacto': fechaCorta(b?.proximo_recontacto),
          'Hoja de vida': c.fuente_hv_url ?? '',
        };
      }),
      'Bolsa HV',
      'Bolsa_HV_Aprendices',
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <select className={`${inputCls} w-auto`} value={estado} onChange={(e) => setEstado(e.target.value as typeof estado)}>
            <option value="utiles">Disponibles y más adelante</option>
            {Object.entries(ESTADO_BOLSA_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="todos">Todos</option>
          </select>
          <input className={`${inputCls} w-64`} placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button
            size="small"
            variant="neutral-secondary"
            icon={<Copy size={14} />}
            onClick={() => {
              void navigator.clipboard.writeText(linkRegistroAprendiz());
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2000);
            }}
          >
            {copiado ? '¡Copiado!' : 'Link de inscripción'}
          </Button>
          <Button size="small" variant="neutral-secondary" icon={<Download size={14} />} onClick={descargar} disabled={!visibles.length}>
            Descargar Excel
          </Button>
        </div>
      </div>
      <p className="text-[12px] text-text-muted">
        Solo es viable el contrato de aprendizaje estando en formación; a los demás les llegó un correo de agradecimiento automático. Quienes no pueden
        iniciar en los próximos {cfg.dias_inicio_pronto} días quedan "más adelante": te avisamos cuando les falten {cfg.dias_aviso_inicio} y{' '}
        {cfg.dias_inicio_pronto} días para poder iniciar, y cada {cfg.meses_recontacto_bolsa} meses para recontactarlos.
      </p>

      <Tabla>
        <thead>
          <tr>
            <th className={thCls}>Postulante</th>
            <th className={thCls}>Institución / programa</th>
            <th className={thCls}>Formación</th>
            <th className={thCls}>Disponible desde</th>
            <th className={thCls}>Estado</th>
            <th className={thCls}>Recontactar</th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((c) => {
            const p = c.perfil_aprendiz;
            const b = c.bolsa_aprendiz;
            const e = b?.estado ?? 'disponible';
            return (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSel(c)}>
                <td className={tdCls}>
                  <span className="font-medium text-text-strong">
                    {c.nombres} {c.apellidos}
                  </span>
                  <span className="block text-[11px] text-text-muted">{[c.email, c.telefono].filter(Boolean).join(' · ')}</span>
                </td>
                <td className={tdCls}>
                  {p?.institucion_nombre ?? '—'}
                  <span className="block text-[11px] text-text-muted">{p?.programa}</span>
                </td>
                <td className={tdCls}>
                  {p ? ESTADO_FORMACION_LABEL[p.estado_formacion] ?? p.estado_formacion : '—'}
                  <span className="block text-[11px] text-text-muted">{p ? MODALIDAD_LABEL[p.modalidad] ?? p.modalidad : ''}</span>
                </td>
                <td className={tdCls}>{fechaCorta(p?.fecha_disponibilidad)}</td>
                <td className={tdCls}>
                  <Pill tono={TONO[e]}>{ESTADO_BOLSA_LABEL[e]}</Pill>
                  {b?.motivo && <span className="block text-[11px] text-text-muted">{b.motivo}</span>}
                </td>
                <td className={tdCls}>
                  {b?.proximo_recontacto ? (
                    <span className={b.proximo_recontacto <= hoy ? 'font-medium text-warning-700' : ''}>{fechaCorta(b.proximo_recontacto)}</span>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
          {!cargando && visibles.length === 0 && (
            <tr>
              <td className={tdCls} colSpan={6}>
                No hay postulantes en la bolsa con ese filtro.
              </td>
            </tr>
          )}
        </tbody>
      </Tabla>

      <BolsaDetalleModal cand={sel} onClose={() => setSel(null)} cfg={cfg} hoy={hoy} />
    </div>
  );
}

function BolsaDetalleModal({ cand, onClose, cfg, hoy }: { cand: CandAprendiz | null; onClose: () => void; cfg: ConfigSenaDoc; hoy: string }) {
  const { perfil } = useAuth();
  const { actualizar, crear } = useMutacion();
  const { docs: solicitudes } = useSolicitudesAprendiz(!!cand);
  const abiertas = solicitudes.filter((v) => ABIERTAS.includes(v.estado));
  const [vac, setVac] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ tono: 'ok' | 'error'; t: string } | null>(null);

  if (!cand) return null;
  const p = cand.perfil_aprendiz;
  const b = cand.bolsa_aprendiz;

  async function correr(fn: () => Promise<string>) {
    setOcupado(true);
    setMsg(null);
    try {
      setMsg({ tono: 'ok', t: await fn() });
    } catch (e) {
      setMsg({ tono: 'error', t: e instanceof Error ? e.message : 'No se pudo completar.' });
    } finally {
      setOcupado(false);
    }
  }

  const cambiarEstado = (estado: EstadoBolsaAprendiz, extra: Partial<BolsaAprendiz> = {}) =>
    correr(async () => {
      await actualizar('candidatos', cand.id, {
        bolsa_aprendiz: { ...(b ?? {}), estado, ...extra, actualizado_en: Timestamp.now() },
      });
      return `Estado: ${ESTADO_BOLSA_LABEL[estado]}.`;
    });

  const postular = () =>
    correr(async () => {
      const v = abiertas.find((x) => x.id === vac);
      if (!v) throw new Error('Elige la solicitud.');
      const ahora = Timestamp.now();
      await crear('postulaciones', {
        candidato_id: cand.id,
        proceso_id: v.proceso_activo_id,
        vacante_id: v.id,
        vacante_consecutivo: v.consecutivo,
        cargo_nombre: v.cargo_nombre,
        candidato_nombre: `${cand.nombres} ${cand.apellidos}`.trim(),
        candidato_email: cand.email || '',
        candidato_telefono: cand.telefono || '',
        candidato_cv_url: cand.fuente_hv_url || null,
        estado: 'postulado',
        cumple_criterios: null,
        fuente: 'base_interna',
        marcas: { postulado_en: ahora, sugerido_desde_pool_en: ahora },
        fecha_postulacion: ahora,
        ultima_transicion_estado: ahora,
        origen_publicacion_id: null,
        motivo_descarte: null,
        razon_descarte: null,
        descarte_etapa: null,
        analista_uid: v.analista_uid ?? perfil?.id ?? null,
        es_aprendiz: true,
      });
      await actualizar('candidatos', cand.id, {
        bolsa_aprendiz: { ...(b ?? {}), estado: 'en_proceso', motivo: `Postulado a ${v.consecutivo}`, actualizado_en: ahora },
      });
      return `Postulado a ${v.consecutivo}.`;
    });

  return (
    <Modal open onClose={onClose} size="lg" title={`${cand.nombres} ${cand.apellidos}`} description={p ? `${TIPO_APRENDIZ_LABEL[p.tipo]} · ${p.programa}` : undefined}>
      <div className="space-y-4 text-[12.5px]">
        {msg && <Aviso tono={msg.tono}>{msg.t}</Aviso>}
        <div className="grid gap-3 md:grid-cols-2">
          <Dato t="Documento" v={`${cand.documento_tipo ?? ''} ${cand.documento_numero ?? ''}`} />
          <Dato t="Contacto" v={[cand.email, cand.telefono].filter(Boolean).join(' · ')} />
          <Dato t="Institución" v={`${p?.institucion_nombre ?? '—'}${p?.ficha ? ` · ficha ${p.ficha}` : ''}`} />
          <Dato t="Estado de formación / etapa" v={`${p ? ESTADO_FORMACION_LABEL[p.estado_formacion] ?? '' : ''}${p?.etapa ? ` · etapa ${p.etapa}` : ''}`} />
          <Dato t="Modalidad" v={p ? MODALIDAD_LABEL[p.modalidad] ?? p.modalidad : '—'} />
          <Dato t="Disponible desde" v={fechaCorta(p?.fecha_disponibilidad)} />
          <Dato t="Instructor" v={p?.instructor ? `${p.instructor.nombre} · ${p.instructor.telefono} · ${p.instructor.correo}` : '—'} />
          <Dato t="Carta de aval: a quién pedirla" v={p?.contacto_aval ? `${p.contacto_aval.nombre}${p.contacto_aval.cargo ? ` (${p.contacto_aval.cargo})` : ''} · ${p.contacto_aval.telefono} · ${p.contacto_aval.correo}` : '—'} />
          <Dato t="Bolsa" v={`${b ? ESTADO_BOLSA_LABEL[b.estado] : '—'}${b?.motivo ? ` · ${b.motivo}` : ''}`} />
          <Dato t="Próximo recontacto" v={fechaCorta(b?.proximo_recontacto)} />
        </div>
        {cand.fuente_hv_url && (
          <a href={cand.fuente_hv_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
            <ExternalLink size={13} /> Ver hoja de vida
          </a>
        )}

        <div className="space-y-2 border-t border-slate-200 pt-3">
          <Campo label="Postular a una solicitud abierta">
            <div className="flex gap-2">
              <select className={inputCls} value={vac} onChange={(e) => setVac(e.target.value)}>
                <option value="">Selecciona…</option>
                {abiertas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.consecutivo} · {v.cargo_nombre} · {v.unidad_nombre}
                  </option>
                ))}
              </select>
              <Button size="small" variant="brand-primary" onClick={postular} loading={ocupado} disabled={!vac}>
                Postular
              </Button>
            </div>
          </Campo>
          <div className="flex flex-wrap gap-2">
            <Button size="small" variant="neutral-secondary" disabled={ocupado} onClick={() => cambiarEstado('disponible', { proximo_recontacto: sumarMesesIso(hoy, cfg.meses_recontacto_bolsa) })}>
              Marcar disponible
            </Button>
            <Button size="small" variant="neutral-secondary" disabled={ocupado} onClick={() => cambiarEstado(b?.estado ?? 'disponible', { proximo_recontacto: sumarMesesIso(hoy, cfg.meses_recontacto_bolsa), ultimo_aviso: hoy })}>
              Recontactado: posponer {cfg.meses_recontacto_bolsa} meses
            </Button>
            <Button size="small" variant="destructive-secondary" disabled={ocupado} onClick={() => cambiarEstado('descartado', { proximo_recontacto: null })}>
              Descartar
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Dato({ t, v }: { t: string; v: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-text-muted">{t}</p>
      <p className="text-text-strong">{v || '—'}</p>
    </div>
  );
}
