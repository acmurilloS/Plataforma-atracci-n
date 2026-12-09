import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { BellRing, FileText, History, Pencil, Send, UserMinus, UserPlus } from 'lucide-react';
import { Button, Pill } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { functions } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import { useMutacion } from '../../hooks/useMutacion';
import { formatearCOP } from '../../utils/moneda';
import { mensajeErrorFuncion } from '../../utils/errores';
import type { VacanteDoc } from '../../schemas';
import {
  ESTADO_APRENDIZ_LABEL,
  ESTADO_REEMPLAZO_LABEL,
  MOTIVO_RETIRO_LABEL,
  NIVEL_FORMACION_LABEL,
  TIPO_APRENDIZ_LABEL,
  type AprendizDoc,
  type HistorialAprendizDoc,
  type MotivoRetiroAprendiz,
} from '../../schemas/senaSchema';
import { fechaCorta, hoyIso, mesesTranscurridos } from '../../utils/sena';
import { Aviso, Campo, agregarHistorial, inputCls, nombreEmpresaCorto, type FilaAprendiz } from './comunSena';

interface Props {
  fila: FilaAprendiz | null;
  onClose: () => void;
  onEditar: (ap: AprendizDoc) => void;
}

type Accion = null | 'nota' | 'terminar' | 'avisar' | 'enviar' | 'repostular' | 'reemplazo';

const TIPO_HIST: Record<string, string> = {
  ingreso: 'Ingreso',
  observacion: 'Observación',
  bitacora: 'Bitácora / seguimiento',
  cambio: 'Cambio',
  cambio_etapa: 'Cambio de etapa',
  terminacion: 'Terminación',
  recordatorio_lider: 'Aviso al líder',
  reemplazo_solicitado: 'Reemplazo solicitado',
  reemplazo_cubierto: 'Reemplazo contratado',
  envio_institucion: 'Envío a la institución',
  importacion: 'Importación',
};

const ESTADOS_ABIERTOS = ['aprobada', 'lista_para_publicar', 'publicada', 'en_proceso', 'terna_enviada', 'seleccionado'];

export function AprendizDetalleModal({ fila, onClose, onEditar }: Props) {
  const { perfil } = useAuth();
  const { actualizar, crear } = useMutacion();
  const ap = fila?.ap ?? null;
  const [accion, setAccion] = useState<Accion>(null);
  const [ocupado, setOcupado] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  // Formularios de las acciones
  const [nota, setNota] = useState({ tipo: 'observacion' as 'observacion' | 'bitacora', texto: '', fecha: hoyIso() });
  const [term, setTerm] = useState({
    estado: 'retirado' as 'finalizado' | 'retirado',
    motivo: 'renuncia' as MotivoRetiroAprendiz,
    fecha: hoyIso(),
    observacion: '',
    requiere: true,
  });
  const [mensaje, setMensaje] = useState('');
  const [para, setPara] = useState('');
  const [vacDestino, setVacDestino] = useState('');
  const [remp, setRemp] = useState({ estado: 'cubierto' as 'cubierto' | 'no_requiere' | 'pendiente', nombre: '', fecha: hoyIso() });

  const { docs: historial } = useColeccion<HistorialAprendizDoc>(ap ? `aprendices/${ap.id}/historial` : 'aprendices/_/historial', {
    orden: ['creado_en', 'desc'],
    limit: 200,
    habilitado: !!ap,
  });
  const { docs: solicitudes } = useColeccion<VacanteDoc>('vacantes', {
    filtros: [['es_aprendiz', '==', true]],
    limit: 300,
    habilitado: accion === 'repostular',
  });
  const abiertas = useMemo(
    () => solicitudes.filter((v) => ESTADOS_ABIERTOS.includes(v.estado) && v.id !== ap?.vacante_id),
    [solicitudes, ap?.vacante_id],
  );

  if (!fila || !ap) return null;
  const autor = `${perfil?.nombre ?? ''} ${perfil?.apellido ?? ''}`.trim();
  const rem = fila.rem;
  const meses = mesesTranscurridos(ap.fecha_ingreso, hoyIso());

  function abrir(a: Accion) {
    setAccion(a);
    setErr(null);
    setOk(null);
    if (a === 'enviar') setPara(ap?.tutor?.correo ?? '');
    if (a === 'reemplazo') setRemp({ estado: 'cubierto', nombre: ap?.reemplazo?.aprendiz_nombre ?? '', fecha: hoyIso() });
  }

  async function correr(fn: () => Promise<string | void>) {
    setOcupado(true);
    setErr(null);
    setOk(null);
    try {
      const m = await fn();
      if (m) setOk(m);
      setAccion(null);
    } catch (e) {
      setErr(mensajeErrorFuncion(e));
    } finally {
      setOcupado(false);
    }
  }

  const guardarNota = () =>
    correr(async () => {
      if (nota.texto.trim().length < 3) throw new Error('Escribe la observación.');
      await agregarHistorial(ap.id, nota.tipo, nota.texto.trim(), autor, nota.tipo === 'bitacora' ? { fecha: nota.fecha } : {});
      if (nota.tipo === 'bitacora') await actualizar('aprendices', ap.id, { ultima_bitacora: nota.fecha });
      setNota({ tipo: 'observacion', texto: '', fecha: hoyIso() });
      return nota.tipo === 'bitacora' ? 'Bitácora registrada.' : 'Observación guardada.';
    });

  const guardarTerminacion = () =>
    correr(async () => {
      if (!term.fecha) throw new Error('Indica la fecha de retiro.');
      if (term.observacion.trim().length < 5) throw new Error('Escribe las observaciones de la terminación.');
      await actualizar('aprendices', ap.id, {
        estado: term.estado,
        fecha_retiro: term.fecha,
        motivo_retiro: term.motivo,
        observacion_retiro: term.observacion.trim(),
        // Si el reemplazo ya se contrató (pasa cuando entra antes de que este
        // termine), se conserva tal cual: reescribirlo crearía una mora falsa.
        ...(ap.reemplazo?.estado === 'cubierto'
          ? {}
          : {
              reemplazo: term.requiere
                ? { ...(ap.reemplazo ?? {}), requerido: true, estado: ap.reemplazo?.estado === 'en_proceso' ? 'en_proceso' : 'pendiente' }
                : { requerido: false, estado: 'no_requiere' },
            }),
      });
      await agregarHistorial(
        ap.id,
        'terminacion',
        `${MOTIVO_RETIRO_LABEL[term.motivo]} · ${fechaCorta(term.fecha)}\n${term.observacion.trim()}${term.requiere ? '' : '\nNo requiere reemplazo.'}`,
        autor,
        { motivo: term.motivo, fecha: term.fecha },
      );
      return 'Terminación registrada. Queda en el historial de terminaciones.';
    });

  const reactivar = () =>
    correr(async () => {
      await actualizar('aprendices', ap.id, {
        estado: 'activo',
        fecha_retiro: null,
        motivo_retiro: null,
        observacion_retiro: '',
        reemplazo: null,
      });
      await agregarHistorial(ap.id, 'cambio', 'Se reactivó el aprendiz (la terminación se registró por error).', autor);
      return 'Aprendiz reactivado.';
    });

  const avisarLider = () =>
    correr(async () => {
      const r = await httpsCallable<unknown, { a: string }>(functions, 'enviarRecordatorioReemplazoAprendiz')({
        aprendiz_id: ap.id,
        mensaje: mensaje.trim(),
      });
      setMensaje('');
      return `Aviso enviado a ${r.data.a}.`;
    });

  const enviarInstitucion = () =>
    correr(async () => {
      const r = await httpsCallable<unknown, { a: string; adjuntos: boolean }>(functions, 'enviarDocsInstitucion')({
        postulacion_id: ap.postulacion_id,
        para: para.trim(),
        mensaje: mensaje.trim(),
      });
      setMensaje('');
      return `Documentos enviados a ${r.data.a}${r.data.adjuntos ? ' (adjuntos)' : ' (como enlaces)'}.`;
    });

  const repostular = () =>
    correr(async () => {
      const v = abiertas.find((x) => x.id === vacDestino);
      if (!v) throw new Error('Elige la solicitud.');
      if (!ap.candidato_id) throw new Error('Este aprendiz no tiene hoja de vida en la plataforma.');
      const ahora = Timestamp.now();
      await crear('postulaciones', {
        candidato_id: ap.candidato_id,
        proceso_id: v.proceso_activo_id,
        vacante_id: v.id,
        vacante_consecutivo: v.consecutivo,
        cargo_nombre: v.cargo_nombre,
        candidato_nombre: ap.nombre_completo,
        candidato_email: ap.email || '',
        candidato_telefono: ap.telefono || '',
        candidato_cv_url: null,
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
      await agregarHistorial(ap.id, 'observacion', `Re-postulado a la solicitud ${v.consecutivo}.`, autor);
      return `Postulado a ${v.consecutivo}.`;
    });

  const guardarReemplazo = () =>
    correr(async () => {
      const r =
        remp.estado === 'no_requiere'
          ? { requerido: false, estado: 'no_requiere' }
          : {
              ...(ap.reemplazo ?? {}),
              requerido: true,
              estado: remp.estado,
              ...(remp.estado === 'cubierto' ? { cubierto_en: remp.fecha, aprendiz_nombre: remp.nombre.trim() || null } : {}),
            };
      await actualizar('aprendices', ap.id, { reemplazo: r });
      await agregarHistorial(
        ap.id,
        remp.estado === 'cubierto' ? 'reemplazo_cubierto' : 'cambio',
        remp.estado === 'cubierto'
          ? `Reemplazo contratado${remp.nombre ? `: ${remp.nombre}` : ''} (ingreso ${fechaCorta(remp.fecha)}).`
          : `Reemplazo: ${ESTADO_REEMPLAZO_LABEL[remp.estado]}.`,
        autor,
      );
      return 'Reemplazo actualizado.';
    });

  return (
    <Modal open onClose={onClose} size="xl" title={ap.nombre_completo} description={`${TIPO_APRENDIZ_LABEL[ap.tipo_aprendiz] ?? ''} · ${ap.programa || 'sin programa'}`}>
      <div className="space-y-6">
        {err && <Aviso tono="error">{err}</Aviso>}
        {ok && <Aviso tono="ok">{ok}</Aviso>}

        <div className="flex flex-wrap gap-2">
          <Pill tono={ap.estado === 'activo' ? 'success' : 'neutral'}>{ESTADO_APRENDIZ_LABEL[ap.estado]}</Pill>
          {fila.etapa && <Pill tono="info">Etapa {fila.etapa}</Pill>}
          {fila.terminaPronto && <Pill tono="warning">Termina pronto</Pill>}
          {rem.en_mora && (
            <Pill tono="danger">
              En mora · {rem.dias_mora} días ({rem.meses_mora} {rem.meses_mora === 1 ? 'mes' : 'meses'} de cobro) · {formatearCOP(rem.costo_mora)}
            </Pill>
          )}
          {rem.aplica && !rem.cubierto && !rem.en_mora && (
            <Pill tono="warning">Plazo de reemplazo: {fechaCorta(rem.fecha_limite)}</Pill>
          )}
          {ap.reemplazo && <Pill tono="neutral">{ESTADO_REEMPLAZO_LABEL[ap.reemplazo.estado]}</Pill>}
          {ap.recordatorio_reemplazo_enviado_en && <Pill tono="info">Líder avisado</Pill>}
        </div>

        <div className="grid gap-4 md:grid-cols-3 text-[12.5px]">
          <Dato t="Documento" v={[ap.documento_tipo, ap.documento_numero].filter(Boolean).join(' ') || '—'} />
          <Dato t="Contacto" v={[ap.email, ap.telefono].filter(Boolean).join(' · ') || '—'} />
          <Dato t="Empresa que contrata" v={nombreEmpresaCorto(ap.empresa_codigo, ap.empresa_nombre)} />
          <Dato
            t="Presta el servicio en"
            v={`${nombreEmpresaCorto(ap.empresa_servicio_codigo || ap.empresa_codigo, ap.empresa_servicio_nombre)} · ${ap.unidad_nombre}${ap.sede_nombre ? ` · ${ap.sede_nombre}` : ''}`}
          />
          <Dato t="Líder" v={ap.lider_nombre || '—'} />
          <Dato t="Analista" v={ap.analista_nombre || '—'} />
          <Dato t="Institución" v={`${ap.institucion_nombre || '—'}${ap.ficha ? ` · ficha ${ap.ficha}` : ''}`} />
          <Dato t="Nivel" v={NIVEL_FORMACION_LABEL[ap.nivel_formacion] ?? (ap.nivel_formacion || '—')} />
          <Dato t="Tutor" v={ap.tutor ? `${ap.tutor.nombre} · ${ap.tutor.telefono}${ap.tutor.correo ? ` · ${ap.tutor.correo}` : ''}` : 'Sin registrar'} />
          <Dato t="Etapa lectiva" v={`${fechaCorta(ap.fecha_inicio_lectiva)} → ${fechaCorta(ap.fecha_fin_lectiva)}`} />
          <Dato t="Etapa productiva" v={`${fechaCorta(ap.fecha_inicio_productiva)} → ${fechaCorta(ap.fecha_fin_productiva)}`} />
          <Dato
            t="Contrato"
            v={`${fechaCorta(ap.fecha_ingreso)} → ${fechaCorta(ap.fecha_fin_contrato)}${ap.meses_contrato ? ` · ${ap.meses_contrato} meses` : ''}${meses != null && ap.estado === 'activo' ? ` (lleva ${meses})` : ''}`}
          />
          <Dato t="Reemplaza a" v={ap.reemplaza_a_nombre || '—'} />
          <Dato t="Cubre el cupo de (Tetris)" v={ap.cupo_cubre || '—'} />
          <Dato t="Próxima bitácora" v={fechaCorta(fila.proximaBitacora)} />
          {ap.estado !== 'activo' && (
            <>
              <Dato t="Retiro" v={`${fechaCorta(ap.fecha_retiro)} · ${ap.motivo_retiro ? MOTIVO_RETIRO_LABEL[ap.motivo_retiro] : '—'}`} />
              <Dato t="Observación del retiro" v={ap.observacion_retiro || '—'} />
            </>
          )}
          {ap.salario ? <Dato t="Salario" v={formatearCOP(ap.salario)} /> : null}
        </div>

        <div className="flex flex-wrap gap-3 text-[12.5px]">
          {ap.vacante_id && (
            <Link to={`/vacantes/${ap.vacante_id}`} className="text-brand-700 hover:underline">
              Solicitud {ap.vacante_consecutivo}
            </Link>
          )}
          {ap.postulacion_id && (
            <Link to={`/postulaciones/${ap.postulacion_id}`} className="text-brand-700 hover:underline">
              Ver postulación y carpeta
            </Link>
          )}
          {ap.reemplazo?.vacante_id && (
            <Link to={`/vacantes/${ap.reemplazo.vacante_id}`} className="text-brand-700 hover:underline">
              Solicitud de reemplazo {ap.reemplazo.vacante_consecutivo ?? ''}
            </Link>
          )}
        </div>

        {/* Acciones */}
        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
          <Button size="small" variant="neutral-secondary" icon={<Pencil size={14} />} onClick={() => onEditar(ap)}>
            Editar
          </Button>
          <Button size="small" variant="neutral-secondary" icon={<FileText size={14} />} onClick={() => abrir('nota')}>
            Observación / bitácora
          </Button>
          {ap.estado === 'activo' && (
            <Button size="small" variant="neutral-secondary" icon={<BellRing size={14} />} onClick={() => abrir('avisar')}>
              Avisar al líder (reemplazo)
            </Button>
          )}
          {ap.postulacion_id && (
            <Button size="small" variant="neutral-secondary" icon={<Send size={14} />} onClick={() => abrir('enviar')}>
              Enviar docs a la institución
            </Button>
          )}
          {ap.candidato_id && (
            <Button size="small" variant="neutral-secondary" icon={<UserPlus size={14} />} onClick={() => abrir('repostular')}>
              Re-postular
            </Button>
          )}
          {ap.estado !== 'activo' && (
            <Button size="small" variant="neutral-secondary" onClick={() => abrir('reemplazo')}>
              Estado del reemplazo
            </Button>
          )}
          {ap.estado === 'activo' ? (
            <Button size="small" variant="destructive-secondary" icon={<UserMinus size={14} />} onClick={() => abrir('terminar')}>
              Registrar terminación
            </Button>
          ) : (
            <Button size="small" variant="neutral-tertiary" onClick={reactivar} loading={ocupado && accion === null}>
              Reactivar
            </Button>
          )}
        </div>

        {accion === 'nota' && (
          <Panel titulo="Nueva observación o bitácora" onCancelar={() => setAccion(null)} onGuardar={guardarNota} ocupado={ocupado}>
            <div className="grid gap-3 md:grid-cols-3">
              <Campo label="Tipo">
                <select className={inputCls} value={nota.tipo} onChange={(e) => setNota((n) => ({ ...n, tipo: e.target.value as 'observacion' | 'bitacora' }))}>
                  <option value="observacion">Observación</option>
                  <option value="bitacora">Bitácora / seguimiento (corte)</option>
                </select>
              </Campo>
              {nota.tipo === 'bitacora' && (
                <Campo label="Fecha del seguimiento">
                  <input type="date" className={inputCls} value={nota.fecha} onChange={(e) => setNota((n) => ({ ...n, fecha: e.target.value }))} />
                </Campo>
              )}
            </div>
            <textarea className={inputCls} rows={3} value={nota.texto} onChange={(e) => setNota((n) => ({ ...n, texto: e.target.value }))} placeholder="Escribe la observación…" />
          </Panel>
        )}

        {accion === 'terminar' && (
          <Panel titulo="Registrar terminación" onCancelar={() => setAccion(null)} onGuardar={guardarTerminacion} ocupado={ocupado} textoGuardar="Registrar terminación">
            <div className="grid gap-3 md:grid-cols-3">
              <Campo label="Tipo">
                <select className={inputCls} value={term.estado} onChange={(e) => setTerm((t) => ({ ...t, estado: e.target.value as 'finalizado' | 'retirado', motivo: e.target.value === 'finalizado' ? 'fin_contrato' : t.motivo }))}>
                  <option value="finalizado">Finalizó su contrato</option>
                  <option value="retirado">Retiro anticipado</option>
                </select>
              </Campo>
              <Campo label="Motivo">
                <select className={inputCls} value={term.motivo} onChange={(e) => setTerm((t) => ({ ...t, motivo: e.target.value as MotivoRetiroAprendiz }))}>
                  {Object.entries(MOTIVO_RETIRO_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo label="Fecha de retiro">
                <input type="date" className={inputCls} value={term.fecha} onChange={(e) => setTerm((t) => ({ ...t, fecha: e.target.value }))} />
              </Campo>
            </div>
            <textarea className={inputCls} rows={3} value={term.observacion} onChange={(e) => setTerm((t) => ({ ...t, observacion: e.target.value }))} placeholder="Observaciones (motivo detallado, quién lo reportó…)" />
            <label className="flex items-center gap-2 text-[12.5px] text-text-body">
              <input type="checkbox" checked={term.requiere} onChange={(e) => setTerm((t) => ({ ...t, requiere: e.target.checked }))} />
              Requiere reemplazo (corre el plazo para contratarlo; después hay mora con el SENA)
            </label>
          </Panel>
        )}

        {accion === 'avisar' && (
          <Panel titulo="Avisar al líder para crear el reemplazo" onCancelar={() => setAccion(null)} onGuardar={avisarLider} ocupado={ocupado} textoGuardar="Enviar aviso">
            <p className="text-[12.5px] text-text-muted">
              Se le envía a {ap.lider_nombre || 'el líder'} un correo con el enlace para crear la solicitud de reemplazo, ya diligenciada con los datos de este aprendiz.
              {ap.recordatorio_reemplazo_enviado_en ? ' Ya se le había avisado antes.' : ''}
            </p>
            <textarea className={inputCls} rows={2} value={mensaje} onChange={(e) => setMensaje(e.target.value)} placeholder="Mensaje adicional (opcional)" />
          </Panel>
        )}

        {accion === 'enviar' && (
          <Panel titulo="Enviar contrato, ARL y afiliaciones a la institución" onCancelar={() => setAccion(null)} onGuardar={enviarInstitucion} ocupado={ocupado} textoGuardar="Enviar">
            <Campo label="Correo de la institución / tutor">
              <input className={inputCls} type="email" value={para} onChange={(e) => setPara(e.target.value)} />
            </Campo>
            <textarea className={inputCls} rows={2} value={mensaje} onChange={(e) => setMensaje(e.target.value)} placeholder="Mensaje adicional (opcional)" />
          </Panel>
        )}

        {accion === 'repostular' && (
          <Panel titulo="Re-postular a otra solicitud" onCancelar={() => setAccion(null)} onGuardar={repostular} ocupado={ocupado} textoGuardar="Postular">
            <Campo label="Solicitud abierta">
              <select className={inputCls} value={vacDestino} onChange={(e) => setVacDestino(e.target.value)}>
                <option value="">Selecciona…</option>
                {abiertas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.consecutivo} · {v.cargo_nombre} · {v.unidad_nombre}
                  </option>
                ))}
              </select>
            </Campo>
          </Panel>
        )}

        {accion === 'reemplazo' && (
          <Panel titulo="Estado del reemplazo" onCancelar={() => setAccion(null)} onGuardar={guardarReemplazo} ocupado={ocupado}>
            <p className="text-[12px] text-text-muted">
              Si el reemplazo entró por una solicitud de la plataforma, se marca solo al contratarlo. Úsalo para los casos que se manejaron por fuera.
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <Campo label="Estado">
                <select className={inputCls} value={remp.estado} onChange={(e) => setRemp((r) => ({ ...r, estado: e.target.value as typeof r.estado }))}>
                  <option value="cubierto">Reemplazo contratado</option>
                  <option value="pendiente">Pendiente</option>
                  <option value="no_requiere">No requiere reemplazo</option>
                </select>
              </Campo>
              {remp.estado === 'cubierto' && (
                <>
                  <Campo label="¿Quién entró?">
                    <input className={inputCls} value={remp.nombre} onChange={(e) => setRemp((r) => ({ ...r, nombre: e.target.value }))} />
                  </Campo>
                  <Campo label="Fecha de ingreso del reemplazo">
                    <input type="date" className={inputCls} value={remp.fecha} onChange={(e) => setRemp((r) => ({ ...r, fecha: e.target.value }))} />
                  </Campo>
                </>
              )}
            </div>
          </Panel>
        )}

        {/* Historial */}
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-text-strong">
            <History size={15} /> Historial
          </p>
          {historial.length === 0 && <p className="text-[12.5px] text-text-muted">Sin registros todavía.</p>}
          <ul className="space-y-2">
            {historial.map((h) => (
              <li key={h.id} className="rounded-md border border-slate-200 bg-slate-50/60 px-3 py-2 text-[12.5px]">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
                  <span className="font-semibold text-text-body">{TIPO_HIST[h.tipo] ?? h.tipo}</span>
                  <span>·</span>
                  <span>{h.creado_en ? h.creado_en.toDate().toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : ''}</span>
                  {h.creado_por_nombre && <span>· {h.creado_por_nombre}</span>}
                </div>
                <p className="mt-0.5 whitespace-pre-line text-text-body">{h.texto}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
}

function Dato({ t, v }: { t: string; v: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-text-muted">{t}</p>
      <p className="text-text-strong">{v}</p>
    </div>
  );
}

function Panel({
  titulo,
  children,
  onCancelar,
  onGuardar,
  ocupado,
  textoGuardar = 'Guardar',
}: {
  titulo: string;
  children: ReactNode;
  onCancelar: () => void;
  onGuardar: () => void;
  ocupado: boolean;
  textoGuardar?: string;
}) {
  return (
    <div className="space-y-3 rounded-md border border-brand-500/20 bg-brand-50/30 p-4">
      <p className="text-[13px] font-semibold text-text-strong">{titulo}</p>
      {children}
      <div className="flex justify-end gap-2">
        <Button size="small" variant="neutral-secondary" onClick={onCancelar} disabled={ocupado}>
          Cancelar
        </Button>
        <Button size="small" variant="brand-primary" onClick={onGuardar} loading={ocupado}>
          {textoGuardar}
        </Button>
      </div>
    </div>
  );
}
