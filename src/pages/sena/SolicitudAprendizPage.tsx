import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { GraduationCap } from 'lucide-react';
import { Button, Card } from '../../components/brand';
import { EncabezadoPagina } from '../../components/ui/EncabezadoPagina';
import { functions } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useDoc } from '../../hooks/useDoc';
import { useColeccion } from '../../hooks/useColeccion';
import { useEmpresas, useSedesDeEmpresa, useUnidadesDeSede } from '../../hooks/useCatalogos';
import { mensajeErrorFuncion } from '../../utils/errores';
import { formatearCOP } from '../../utils/moneda';
import { claveCuotaEmpresa, configConDefaults, fechaCorta, salariosAprendiz } from '../../utils/sena';
import {
  NIVEL_FORMACION_LABEL,
  type AprendizDoc,
  type ConfigSenaDoc,
  type ResumenPublicoSena,
} from '../../schemas/senaSchema';
import { Aviso, Campo, inputCls, useLideresSena } from './comunSena';

const ROLES_SENA = ['analista', 'coordinador', 'admin'];

/**
 * SolicitudAprendizPage · /sena/solicitud — la plantilla de solicitud de
 * siempre, ajustada a aprendices (Guía Karen, paso 1): sin comisiones,
 * garantizado ni condiciones; salario básico según la etapa; tipo (SENA /
 * universitario), programa, a quién reemplaza y observaciones. No pasa por GH.
 *
 * `?reemplaza={aprendizId}` llega desde el aviso de fin de contrato: el
 * formulario sale diligenciado con los datos del aprendiz que termina.
 */
export default function SolicitudAprendizPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const reemplazaId = params.get('reemplaza') ?? '';
  const { perfil, rol, user } = useAuth();
  const esSena = ROLES_SENA.includes(rol ?? '');

  const { empresas } = useEmpresas();
  const { unidades } = useUnidadesDeSede();
  const { doc: cfgDoc } = useDoc<ConfigSenaDoc & { id: string }>('sena_config', 'general');
  const { doc: resumen } = useDoc<ResumenPublicoSena & { id: string }>('sena_config', 'resumen_publico');
  const cfg = useMemo(() => configConDefaults(cfgDoc), [cfgDoc]);
  const sal = salariosAprendiz(cfg);
  const { lideres } = useLideresSena(esSena);

  // Aprendices que el usuario puede elegir como "reemplaza a".
  const { docs: misAprendices } = useColeccion<AprendizDoc>('aprendices', {
    filtros: esSena ? [] : [['lider_uid', '==', user?.uid ?? '_']],
    limit: esSena ? 3000 : 200,
    habilitado: !!user,
  });
  const { doc: apReemplazo } = useDoc<AprendizDoc>('aprendices', reemplazaId || null);

  const [f, setF] = useState({
    tipo_aprendiz: 'sena',
    empresa_codigo: '',
    sede_codigo: '',
    unidad_id: '',
    empresa_servicio_codigo: '',
    etapa_aprendiz: 'productiva',
    programa_aprendiz: '',
    nivel_formacion: '',
    duracion_meses_aprendiz: '6',
    motivo_aprendiz: 'cupo_nuevo',
    reemplaza_aprendiz_id: '',
    reemplaza_a_nombre: '',
    funciones_aprendiz: '',
    horario_laboral: '',
    fecha_inicio_deseada: '',
    justificacion: '',
    cupo_cubre: '',
    lider_uid: '',
  });
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const { sedes } = useSedesDeEmpresa(f.empresa_codigo || null);
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Valores por defecto: la ubicación del líder.
  useEffect(() => {
    if (!perfil || f.empresa_codigo) return;
    setF((p) => ({
      ...p,
      empresa_codigo: perfil.empresa_codigo ?? '',
      sede_codigo: perfil.sede_codigo ?? '',
      unidad_id: perfil.unidad_id ?? '',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perfil]);

  // Reemplazo desde el aviso: precarga con los datos del aprendiz que sale.
  useEffect(() => {
    if (!apReemplazo) return;
    setF((p) => ({
      ...p,
      motivo_aprendiz: 'reemplazo',
      reemplaza_aprendiz_id: apReemplazo.id,
      reemplaza_a_nombre: apReemplazo.nombre_completo,
      tipo_aprendiz: apReemplazo.tipo_aprendiz,
      empresa_codigo: apReemplazo.empresa_codigo || p.empresa_codigo,
      sede_codigo: apReemplazo.sede_codigo || p.sede_codigo,
      unidad_id: apReemplazo.unidad_id || p.unidad_id,
      empresa_servicio_codigo:
        apReemplazo.empresa_servicio_codigo && apReemplazo.empresa_servicio_codigo !== apReemplazo.empresa_codigo
          ? apReemplazo.empresa_servicio_codigo
          : '',
      programa_aprendiz: apReemplazo.programa || p.programa_aprendiz,
      nivel_formacion: apReemplazo.nivel_formacion || p.nivel_formacion,
      duracion_meses_aprendiz: apReemplazo.meses_contrato ? String(apReemplazo.meses_contrato) : p.duracion_meses_aprendiz,
      fecha_inicio_deseada: apReemplazo.fecha_fin_contrato ?? p.fecha_inicio_deseada,
      lider_uid: apReemplazo.lider_uid || p.lider_uid,
    }));
  }, [apReemplazo]);

  const unidad = unidades.find((u) => u.id === f.unidad_id);
  const infoUnidad = resumen?.unidades?.[f.unidad_id];
  // Cupos universitarios: por EMPRESA (Karen 09-dic). El resumen usa la clave LAP para Lap Technologies.
  const infoEmpresa = resumen?.empresas?.[claveCuotaEmpresa(f.empresa_codigo)];

  async function enviar() {
    setErr(null);
    const emp = empresas.find((e) => e.codigo === f.empresa_codigo);
    const empServ = empresas.find((e) => e.codigo === f.empresa_servicio_codigo);
    const sede = sedes.find((s) => s.codigo === f.sede_codigo);
    if (!emp || !sede || !unidad) return setErr('Completa empresa, sede y unidad.');
    if (!f.programa_aprendiz.trim()) return setErr('Escribe el programa de formación que buscas.');
    if (f.motivo_aprendiz === 'reemplazo' && !f.reemplaza_aprendiz_id && !f.reemplaza_a_nombre.trim()) {
      return setErr('Indica a qué aprendiz reemplaza.');
    }
    setEnviando(true);
    try {
      const r = await httpsCallable<unknown, { vacante_id: string; consecutivo: string }>(functions, 'crearSolicitudAprendiz')({
        ...f,
        empresa_nombre: emp.nombre,
        sede_nombre: sede.ciudad || sede.nombre,
        unidad_nombre: unidad.nombre,
        empresa_servicio_nombre: empServ?.nombre ?? '',
        duracion_meses_aprendiz: Number(f.duracion_meses_aprendiz) || null,
      });
      navigate(esSena ? `/vacantes/${r.data.vacante_id}` : `/mis-aprendices?creada=${encodeURIComponent(r.data.consecutivo)}`);
    } catch (e) {
      setErr(mensajeErrorFuncion(e, 'No se pudo crear la solicitud.'));
    } finally {
      setEnviando(false);
    }
  }

  const reemplazables = misAprendices
    .filter((a) => a.estado === 'activo' || a.reemplazo?.estado === 'pendiente')
    .sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, 'es'));

  return (
    <div className="max-w-4xl mx-auto px-6 py-12 space-y-8">
      <EncabezadoPagina
        icono={<GraduationCap size={26} strokeWidth={1.6} />}
        tono="brand"
        eyebrow="Módulo SENA"
        titulo="Solicitud de aprendiz"
        descripcion="Pide un aprendiz SENA o un practicante universitario. No requiere aval ni revisión de GH: llega directo al equipo de Atracción."
      />

      {apReemplazo && (
        <Aviso tono="info">
          Reemplazo de <strong>{apReemplazo.nombre_completo}</strong> ({apReemplazo.programa}), cuyo contrato termina el{' '}
          {fechaCorta(apReemplazo.fecha_fin_contrato)}.
        </Aviso>
      )}
      {err && <Aviso tono="error">{err}</Aviso>}

      <Card padding="lg">
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <Campo label="Tipo de aprendiz" requerido>
              <select className={inputCls} value={f.tipo_aprendiz} onChange={(e) => set('tipo_aprendiz', e.target.value)}>
                <option value="sena">Aprendiz SENA (técnico / tecnólogo)</option>
                <option value="universitario">Practicante universitario</option>
              </select>
            </Campo>
            <Campo label="Motivo" requerido>
              <select className={inputCls} value={f.motivo_aprendiz} onChange={(e) => set('motivo_aprendiz', e.target.value)}>
                <option value="reemplazo">Reemplazo de un aprendiz</option>
                <option value="cupo_nuevo">Cupo nuevo</option>
                {esSena && <option value="compensacion">Compensación de cuota (mora)</option>}
              </select>
            </Campo>
            {f.motivo_aprendiz === 'reemplazo' && (
              <>
                <Campo label="¿A quién reemplaza?">
                  <select className={inputCls} value={f.reemplaza_aprendiz_id} onChange={(e) => {
                    const a = reemplazables.find((x) => x.id === e.target.value);
                    setF((p) => ({ ...p, reemplaza_aprendiz_id: e.target.value, reemplaza_a_nombre: a?.nombre_completo ?? p.reemplaza_a_nombre }));
                  }}>
                    <option value="">— No está en la lista —</option>
                    {apReemplazo && !reemplazables.some((a) => a.id === apReemplazo.id) && (
                      <option value={apReemplazo.id}>{apReemplazo.nombre_completo}</option>
                    )}
                    {reemplazables.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.nombre_completo} · termina {fechaCorta(a.fecha_fin_contrato)}
                      </option>
                    ))}
                  </select>
                </Campo>
                {!f.reemplaza_aprendiz_id && (
                  <Campo label="Nombre del aprendiz que reemplaza" requerido>
                    <input className={inputCls} value={f.reemplaza_a_nombre} onChange={(e) => set('reemplaza_a_nombre', e.target.value)} />
                  </Campo>
                )}
              </>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Campo label="Empresa que contrata" requerido>
              <select className={inputCls} value={f.empresa_codigo} onChange={(e) => setF((p) => ({ ...p, empresa_codigo: e.target.value, sede_codigo: '' }))}>
                <option value="">Selecciona…</option>
                {empresas.map((e) => (
                  <option key={e.codigo} value={e.codigo}>
                    {e.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Sede" requerido>
              <select className={inputCls} value={f.sede_codigo} onChange={(e) => set('sede_codigo', e.target.value)}>
                <option value="">Selecciona…</option>
                {sedes.map((s) => (
                  <option key={s.codigo} value={s.codigo}>
                    {s.ciudad || s.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Unidad" requerido>
              <select className={inputCls} value={f.unidad_id} onChange={(e) => set('unidad_id', e.target.value)}>
                <option value="">Selecciona…</option>
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre} · {u.empresa_codigo}
                  </option>
                ))}
              </select>
            </Campo>
          </div>

          {(infoUnidad || infoEmpresa) && (
            <p className="text-[12px] text-text-muted">
              {infoUnidad ? `Tu unidad tiene ${infoUnidad.activos} aprendiz(ces) activo(s). ` : ''}
              {infoEmpresa ? `La empresa tiene ${infoEmpresa.activos} de ${infoEmpresa.cuota} aprendices de su cuota. ` : ''}
              {infoEmpresa
                ? infoEmpresa.cupos_universitarios
                  ? `Cupos universitarios de la empresa: ${infoEmpresa.cupos_universitarios_abiertos} abierto(s) de ${infoEmpresa.cupos_universitarios}.`
                  : 'Esta empresa no tiene cupos universitarios.'
                : ''}
            </p>
          )}
          {f.tipo_aprendiz === 'universitario' && infoEmpresa && infoEmpresa.cupos_universitarios_abiertos === 0 && (
            <Aviso tono="info">
              {infoEmpresa.cupos_universitarios
                ? 'Los cupos universitarios de esta empresa están completos.'
                : 'Esta empresa no tiene cupos universitarios.'}{' '}
              Puedes enviar la solicitud; el equipo de Atracción revisa si se cubre con otra empresa o como aprendiz SENA.
            </Aviso>
          )}

          {esSena && (
            <div className="grid gap-4 md:grid-cols-2 rounded-md border border-slate-200 p-4">
              <Campo label="Líder (si la creas a nombre de alguien)">
                <select className={inputCls} value={f.lider_uid} onChange={(e) => set('lider_uid', e.target.value)}>
                  <option value="">Yo</option>
                  {lideres.map((l) => (
                    <option key={l.uid} value={l.uid}>
                      {l.nombre}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo label="Presta el servicio en otra empresa (Tetris)">
                <select className={inputCls} value={f.empresa_servicio_codigo} onChange={(e) => set('empresa_servicio_codigo', e.target.value)}>
                  <option value="">La misma que contrata</option>
                  {empresas.map((e) => (
                    <option key={e.codigo} value={e.codigo}>
                      {e.nombre}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo label="Cubre el cupo de (Tetris)" className="md:col-span-2">
                <input className={inputCls} value={f.cupo_cubre} onChange={(e) => set('cupo_cubre', e.target.value)} placeholder="Se realiza cambio de empresa para cubrir cupo de…" />
              </Campo>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <Campo label="Programa de formación" requerido className="md:col-span-2">
              <input className={inputCls} value={f.programa_aprendiz} onChange={(e) => set('programa_aprendiz', e.target.value)} placeholder="Ej.: Tecnólogo en mantenimiento electromecánico" />
            </Campo>
            <Campo label="Nivel">
              <select className={inputCls} value={f.nivel_formacion} onChange={(e) => set('nivel_formacion', e.target.value)}>
                <option value="">—</option>
                {Object.entries(NIVEL_FORMACION_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Etapa" requerido>
              <select className={inputCls} value={f.etapa_aprendiz} onChange={(e) => set('etapa_aprendiz', e.target.value)}>
                <option value="productiva">Productiva · {formatearCOP(sal.productiva)}</option>
                <option value="lectiva">Lectiva · {formatearCOP(sal.lectiva)}</option>
                <option value="cualquiera">Cualquiera de las dos</option>
              </select>
            </Campo>
            <Campo label="Duración del contrato (meses)">
              <select className={inputCls} value={f.duracion_meses_aprendiz} onChange={(e) => set('duracion_meses_aprendiz', e.target.value)}>
                {['6', '12', '15', '18', '24'].map((m) => (
                  <option key={m} value={m}>
                    {m} meses
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="¿Desde cuándo lo necesitas?">
              <input type="date" className={inputCls} value={f.fecha_inicio_deseada} onChange={(e) => set('fecha_inicio_deseada', e.target.value)} />
            </Campo>
          </div>
          <p className="text-[12px] text-text-muted">
            Salario básico: etapa lectiva {cfg.porcentaje_lectiva}% del SMMLV ({formatearCOP(sal.lectiva)}), etapa productiva 100% ({formatearCOP(sal.productiva)}). Sin comisiones ni garantizado.
          </p>

          <Campo label="Funciones principales">
            <textarea className={inputCls} rows={3} value={f.funciones_aprendiz} onChange={(e) => set('funciones_aprendiz', e.target.value)} />
          </Campo>
          <Campo label="Horario">
            <input className={inputCls} value={f.horario_laboral} onChange={(e) => set('horario_laboral', e.target.value)} placeholder="Lunes a viernes 7:00 a. m. – 5:00 p. m." />
          </Campo>
          <Campo label="Observaciones">
            <textarea className={inputCls} rows={3} value={f.justificacion} onChange={(e) => set('justificacion', e.target.value)} />
          </Campo>

          <div className="flex justify-end gap-2">
            <Button variant="neutral-secondary" onClick={() => navigate(-1)} disabled={enviando}>
              Cancelar
            </Button>
            <Button variant="brand-primary" onClick={enviar} loading={enviando}>
              Enviar solicitud
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
