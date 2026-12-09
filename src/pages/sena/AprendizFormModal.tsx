import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from '../../hooks/useAuth';
import { useEmpresas, useSedesDeEmpresa, useUnidadesDeSede } from '../../hooks/useCatalogos';
import { useColeccion } from '../../hooks/useColeccion';
import { useMutacion } from '../../hooks/useMutacion';
import type { AprendizDoc, ContactoSena, InstitucionDoc } from '../../schemas/senaSchema';
import { NIVEL_FORMACION_LABEL } from '../../schemas/senaSchema';
import { esIso, fechaFinContratoIso } from '../../utils/sena';
import { Aviso, Campo, agregarHistorial, inputCls, useLideresSena } from './comunSena';

interface Props {
  open: boolean;
  onClose: () => void;
  /** null = registrar uno nuevo. */
  aprendiz: AprendizDoc | null;
  onGuardado?: (id: string) => void;
}

type Form = {
  nombre_completo: string;
  documento_tipo: string;
  documento_numero: string;
  email: string;
  telefono: string;
  tipo_aprendiz: 'sena' | 'universitario';
  empresa_codigo: string;
  empresa_servicio_codigo: string;
  sede_codigo: string;
  unidad_id: string;
  lider_uid: string;
  lider_nombre: string;
  institucion_id: string;
  institucion_nombre: string;
  programa: string;
  ficha: string;
  nivel_formacion: string;
  etapa_actual: '' | 'lectiva' | 'productiva';
  fecha_inicio_lectiva: string;
  fecha_fin_lectiva: string;
  fecha_inicio_productiva: string;
  fecha_fin_productiva: string;
  fecha_ingreso: string;
  meses_contrato: string;
  fecha_fin_contrato: string;
  fin_manual: boolean;
  reemplaza_a_nombre: string;
  cupo_cubre: string;
  tutor_nombre: string;
  tutor_telefono: string;
  tutor_correo: string;
  salario: string;
  observaciones: string;
};

function formDesde(a: AprendizDoc | null): Form {
  return {
    nombre_completo: a?.nombre_completo ?? '',
    documento_tipo: a?.documento_tipo ?? 'CC',
    documento_numero: a?.documento_numero ?? '',
    email: a?.email ?? '',
    telefono: a?.telefono ?? '',
    tipo_aprendiz: a?.tipo_aprendiz ?? 'sena',
    empresa_codigo: a?.empresa_codigo ?? '',
    empresa_servicio_codigo: a?.empresa_servicio_codigo ?? '',
    sede_codigo: a?.sede_codigo ?? '',
    unidad_id: a?.unidad_id ?? '',
    lider_uid: a?.lider_uid ?? '',
    lider_nombre: a?.lider_nombre ?? '',
    institucion_id: a?.institucion_id ?? '',
    institucion_nombre: a?.institucion_nombre ?? '',
    programa: a?.programa ?? '',
    ficha: a?.ficha ?? '',
    nivel_formacion: a?.nivel_formacion ?? '',
    etapa_actual: a?.etapa_actual ?? '',
    fecha_inicio_lectiva: a?.fecha_inicio_lectiva ?? '',
    fecha_fin_lectiva: a?.fecha_fin_lectiva ?? '',
    fecha_inicio_productiva: a?.fecha_inicio_productiva ?? '',
    fecha_fin_productiva: a?.fecha_fin_productiva ?? '',
    fecha_ingreso: a?.fecha_ingreso ?? '',
    meses_contrato: a?.meses_contrato != null ? String(a.meses_contrato) : '',
    fecha_fin_contrato: a?.fecha_fin_contrato ?? '',
    fin_manual: a?.fecha_fin_origen === 'manual',
    reemplaza_a_nombre: a?.reemplaza_a_nombre ?? '',
    cupo_cubre: a?.cupo_cubre ?? '',
    tutor_nombre: a?.tutor?.nombre ?? '',
    tutor_telefono: a?.tutor?.telefono ?? '',
    tutor_correo: a?.tutor?.correo ?? '',
    salario: a?.salario != null ? String(a.salario) : '',
    observaciones: a?.observaciones ?? '',
  };
}

const ETIQUETAS: Record<string, string> = {
  nombre_completo: 'nombre',
  documento_numero: 'documento',
  email: 'correo',
  telefono: 'celular',
  tipo_aprendiz: 'tipo',
  empresa_codigo: 'empresa que contrata',
  empresa_servicio_codigo: 'empresa de servicio',
  sede_codigo: 'sede',
  unidad_id: 'unidad',
  lider_uid: 'líder',
  institucion_nombre: 'institución',
  programa: 'programa',
  ficha: 'ficha',
  etapa_actual: 'etapa',
  fecha_inicio_lectiva: 'inicio lectiva',
  fecha_fin_lectiva: 'fin lectiva',
  fecha_inicio_productiva: 'inicio productiva',
  fecha_fin_productiva: 'fin productiva',
  fecha_ingreso: 'fecha de ingreso',
  meses_contrato: 'meses de contrato',
  fecha_fin_contrato: 'fin de contrato',
  cupo_cubre: 'cupo que cubre (Tetris)',
  reemplaza_a_nombre: 'reemplaza a',
  tutor: 'tutor',
};

export function AprendizFormModal({ open, onClose, aprendiz, onGuardado }: Props) {
  const { perfil } = useAuth();
  const { crear, actualizar } = useMutacion();
  const { empresas } = useEmpresas();
  const [f, setF] = useState<Form>(() => formDesde(aprendiz));
  const { sedes } = useSedesDeEmpresa(f.empresa_codigo || null);
  const { unidades } = useUnidadesDeSede();
  const { lideres } = useLideresSena(open);
  const { docs: instituciones } = useColeccion<InstitucionDoc>('instituciones', { limit: 500, habilitado: open });
  const [observacion, setObservacion] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setF(formDesde(aprendiz));
      setObservacion('');
      setErr(null);
    }
  }, [open, aprendiz]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));

  // Fin de contrato calculado (ingreso + meses) salvo que la analista lo fije.
  const finCalculado = useMemo(() => {
    const m = Number(f.meses_contrato);
    return esIso(f.fecha_ingreso) && m > 0 ? fechaFinContratoIso(f.fecha_ingreso, m) : '';
  }, [f.fecha_ingreso, f.meses_contrato]);
  const finEfectivo = f.fin_manual ? f.fecha_fin_contrato : finCalculado || f.fecha_fin_contrato;

  const unidadesOrden = useMemo(() => {
    const emp = f.empresa_servicio_codigo || f.empresa_codigo;
    return [...unidades].sort((a, b) => {
      const ea = a.empresa_codigo === emp ? 0 : 1;
      const eb = b.empresa_codigo === emp ? 0 : 1;
      return ea - eb || a.nombre.localeCompare(b.nombre, 'es');
    });
  }, [unidades, f.empresa_codigo, f.empresa_servicio_codigo]);

  async function guardar() {
    setErr(null);
    if (f.nombre_completo.trim().length < 3) return setErr('Escribe el nombre del aprendiz.');
    if (!f.empresa_codigo) return setErr('Selecciona la empresa que contrata.');
    if (!f.unidad_id) return setErr('Selecciona la unidad.');
    if (aprendiz && observacion.trim().length < 5) return setErr('Escribe una observación del cambio (queda en el historial).');

    const emp = empresas.find((e) => e.codigo === f.empresa_codigo);
    const empServ = empresas.find((e) => e.codigo === (f.empresa_servicio_codigo || f.empresa_codigo));
    const sede = sedes.find((s) => s.codigo === f.sede_codigo);
    const unidad = unidades.find((u) => u.id === f.unidad_id);
    const inst = instituciones.find((i) => i.id === f.institucion_id);
    const lider = lideres.find((l) => l.uid === f.lider_uid);
    const tutor: ContactoSena | null =
      f.tutor_nombre || f.tutor_telefono || f.tutor_correo
        ? { nombre: f.tutor_nombre.trim(), telefono: f.tutor_telefono.trim(), correo: f.tutor_correo.trim() }
        : null;
    const meses = Number(f.meses_contrato);

    const datos: Record<string, unknown> = {
      nombre_completo: f.nombre_completo.trim(),
      documento_tipo: f.documento_tipo || null,
      documento_numero: f.documento_numero.replace(/\D/g, '') || null,
      email: f.email.trim(),
      telefono: f.telefono.trim(),
      tipo_aprendiz: f.tipo_aprendiz,
      empresa_codigo: f.empresa_codigo,
      empresa_nombre: emp?.nombre ?? aprendiz?.empresa_nombre ?? f.empresa_codigo,
      empresa_servicio_codigo: f.empresa_servicio_codigo || f.empresa_codigo,
      empresa_servicio_nombre: empServ?.nombre ?? emp?.nombre ?? '',
      sede_codigo: f.sede_codigo,
      sede_nombre: sede ? sede.ciudad || sede.nombre : aprendiz?.sede_nombre ?? '',
      unidad_id: f.unidad_id,
      unidad_nombre: unidad?.nombre ?? aprendiz?.unidad_nombre ?? '',
      lider_uid: f.lider_uid,
      lider_nombre: lider?.nombre ?? f.lider_nombre,
      institucion_id: f.institucion_id || null,
      institucion_nombre: inst?.nombre ?? f.institucion_nombre.trim(),
      programa: f.programa.trim(),
      ficha: f.ficha.trim(),
      nivel_formacion: f.nivel_formacion,
      etapa_actual: f.etapa_actual || null,
      fecha_inicio_lectiva: f.fecha_inicio_lectiva || null,
      fecha_fin_lectiva: f.fecha_fin_lectiva || null,
      fecha_inicio_productiva: f.fecha_inicio_productiva || null,
      fecha_fin_productiva: f.fecha_fin_productiva || null,
      fecha_ingreso: f.fecha_ingreso || null,
      fecha_ingreso_origen: f.fecha_ingreso ? (aprendiz?.fecha_ingreso === f.fecha_ingreso ? aprendiz?.fecha_ingreso_origen ?? 'manual' : 'manual') : null,
      meses_contrato: Number.isFinite(meses) && meses > 0 ? meses : null,
      fecha_fin_contrato: finEfectivo || null,
      fecha_fin_origen: finEfectivo ? (f.fin_manual ? 'manual' : 'calculada') : null,
      reemplaza_a_nombre: f.reemplaza_a_nombre.trim(),
      cupo_cubre: f.cupo_cubre.trim(),
      tutor,
      salario: Number(f.salario.replace(/\D/g, '')) || null,
      observaciones: f.observaciones.trim(),
    };

    setGuardando(true);
    try {
      const autor = `${perfil?.nombre ?? ''} ${perfil?.apellido ?? ''}`.trim();
      if (!aprendiz) {
        const id = await crear('aprendices', {
          ...datos,
          origen: 'manual',
          estado: 'activo',
          analista_uid: perfil?.id ?? null,
          analista_nombre: autor || null,
          fecha_retiro: null,
          motivo_retiro: null,
          observacion_retiro: '',
          reemplazo: null,
          reemplaza_aprendiz_id: null,
          contacto_aval: null,
          instructor: null,
          vacante_id: null,
          vacante_consecutivo: '',
          postulacion_id: null,
          candidato_id: null,
          ultima_bitacora: null,
          recordatorio_reemplazo_enviado_en: null,
        });
        await agregarHistorial(id, 'ingreso', `Registrado manualmente en el panel SENA.${datos.cupo_cubre ? `\nCupo que cubre: ${String(datos.cupo_cubre)}` : ''}`, autor);
        onGuardado?.(id);
      } else {
        const antes = aprendiz as unknown as Record<string, unknown>;
        const cambiados = Object.keys(datos).filter(
          (k) => JSON.stringify(datos[k] ?? null) !== JSON.stringify(antes[k] ?? null) && !k.endsWith('_origen') && !k.endsWith('_nombre'),
        );
        await actualizar('aprendices', aprendiz.id, datos);
        const lista = cambiados.map((k) => ETIQUETAS[k] ?? k.replace(/_/g, ' '));
        const etapaCambio = datos.etapa_actual !== aprendiz.etapa_actual;
        await agregarHistorial(
          aprendiz.id,
          etapaCambio ? 'cambio_etapa' : 'cambio',
          `${observacion.trim()}${lista.length ? `\nCambios: ${lista.join(', ')}` : ''}`,
          autor,
        );
        onGuardado?.(aprendiz.id);
      }
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={aprendiz ? `Editar · ${aprendiz.nombre_completo}` : 'Registrar aprendiz'}
      description={
        aprendiz
          ? 'Puedes cambiar empresa, unidad, etapa y fechas sin bloqueos. El cambio queda en el historial.'
          : 'Para aprendices que no entraron por la plataforma (los que llegan por solicitud se crean solos al contratarlos).'
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="neutral-secondary" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button variant="brand-primary" onClick={guardar} loading={guardando}>
            Guardar
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {err && <Aviso tono="error">{err}</Aviso>}

        <Grupo titulo="Datos personales">
          <Campo label="Nombre completo" requerido className="md:col-span-2">
            <input className={inputCls} value={f.nombre_completo} onChange={(e) => set('nombre_completo', e.target.value)} />
          </Campo>
          <Campo label="Tipo de documento">
            <select className={inputCls} value={f.documento_tipo} onChange={(e) => set('documento_tipo', e.target.value)}>
              {['CC', 'TI', 'CE', 'PA', 'PEP', 'PPT'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Campo>
          <Campo label="Número de documento">
            <input className={inputCls} value={f.documento_numero} onChange={(e) => set('documento_numero', e.target.value)} />
          </Campo>
          <Campo label="Correo">
            <input className={inputCls} type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
          </Campo>
          <Campo label="Celular">
            <input className={inputCls} value={f.telefono} onChange={(e) => set('telefono', e.target.value)} />
          </Campo>
        </Grupo>

        <Grupo titulo="Contratación y servicio (Tetris)">
          <Campo label="Tipo" requerido>
            <select className={inputCls} value={f.tipo_aprendiz} onChange={(e) => set('tipo_aprendiz', e.target.value as Form['tipo_aprendiz'])}>
              <option value="sena">Aprendiz SENA</option>
              <option value="universitario">Universitario</option>
            </select>
          </Campo>
          <Campo label="Empresa que contrata" requerido>
            <select className={inputCls} value={f.empresa_codigo} onChange={(e) => set('empresa_codigo', e.target.value)}>
              <option value="">Selecciona…</option>
              {empresas.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Empresa donde presta el servicio" hint="Déjala vacía si es la misma que contrata.">
            <select className={inputCls} value={f.empresa_servicio_codigo} onChange={(e) => set('empresa_servicio_codigo', e.target.value)}>
              <option value="">La misma</option>
              {empresas.map((e) => (
                <option key={e.codigo} value={e.codigo}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Sede">
            <select className={inputCls} value={f.sede_codigo} onChange={(e) => set('sede_codigo', e.target.value)}>
              <option value="">{aprendiz?.sede_nombre || 'Selecciona…'}</option>
              {sedes.map((s) => (
                <option key={s.codigo} value={s.codigo}>
                  {s.ciudad || s.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Unidad de servicio" requerido>
            <select className={inputCls} value={f.unidad_id} onChange={(e) => set('unidad_id', e.target.value)}>
              <option value="">{aprendiz?.unidad_nombre && !f.unidad_id ? aprendiz.unidad_nombre : 'Selecciona…'}</option>
              {unidadesOrden.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre} · {u.empresa_codigo}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Líder del aprendiz">
            <select
              className={inputCls}
              value={f.lider_uid}
              onChange={(e) => {
                const l = lideres.find((x) => x.uid === e.target.value);
                setF((p) => ({ ...p, lider_uid: e.target.value, lider_nombre: l?.nombre ?? p.lider_nombre }));
              }}
            >
              <option value="">{f.lider_nombre ? `${f.lider_nombre} (sin usuario)` : 'Selecciona…'}</option>
              {lideres.map((l) => (
                <option key={l.uid} value={l.uid}>
                  {l.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Reemplaza a">
            <input className={inputCls} value={f.reemplaza_a_nombre} onChange={(e) => set('reemplaza_a_nombre', e.target.value)} />
          </Campo>
          <Campo label="Cubre el cupo de (Tetris)" hint='Ej.: "Se realiza cambio de empresa para cubrir cupo de posventa".' className="md:col-span-2">
            <input className={inputCls} value={f.cupo_cubre} onChange={(e) => set('cupo_cubre', e.target.value)} />
          </Campo>
        </Grupo>

        <Grupo titulo="Formación">
          <Campo label="Institución">
            <select
              className={inputCls}
              value={f.institucion_id}
              onChange={(e) => {
                const i = instituciones.find((x) => x.id === e.target.value);
                setF((p) => ({ ...p, institucion_id: e.target.value, institucion_nombre: i?.nombre ?? p.institucion_nombre }));
              }}
            >
              <option value="">{f.institucion_nombre ? `${f.institucion_nombre} (texto)` : 'Selecciona…'}</option>
              {instituciones.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.nombre}
                </option>
              ))}
            </select>
          </Campo>
          {!f.institucion_id && (
            <Campo label="Institución (si no está en la base)">
              <input className={inputCls} value={f.institucion_nombre} onChange={(e) => set('institucion_nombre', e.target.value)} />
            </Campo>
          )}
          <Campo label="Programa">
            <input className={inputCls} value={f.programa} onChange={(e) => set('programa', e.target.value)} />
          </Campo>
          <Campo label="Ficha">
            <input className={inputCls} value={f.ficha} onChange={(e) => set('ficha', e.target.value)} />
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
          <Campo label="Etapa actual">
            <select className={inputCls} value={f.etapa_actual} onChange={(e) => set('etapa_actual', e.target.value as Form['etapa_actual'])}>
              <option value="">—</option>
              <option value="lectiva">Lectiva</option>
              <option value="productiva">Productiva</option>
            </select>
          </Campo>
          <Campo label="Inicio etapa lectiva">
            <input type="date" className={inputCls} value={f.fecha_inicio_lectiva} onChange={(e) => set('fecha_inicio_lectiva', e.target.value)} />
          </Campo>
          <Campo label="Fin etapa lectiva">
            <input type="date" className={inputCls} value={f.fecha_fin_lectiva} onChange={(e) => set('fecha_fin_lectiva', e.target.value)} />
          </Campo>
          <Campo label="Inicio etapa productiva">
            <input type="date" className={inputCls} value={f.fecha_inicio_productiva} onChange={(e) => set('fecha_inicio_productiva', e.target.value)} />
          </Campo>
          <Campo label="Fin etapa productiva">
            <input type="date" className={inputCls} value={f.fecha_fin_productiva} onChange={(e) => set('fecha_fin_productiva', e.target.value)} />
          </Campo>
        </Grupo>

        <Grupo titulo="Contrato">
          <Campo label="Fecha de ingreso">
            <input type="date" className={inputCls} value={f.fecha_ingreso} onChange={(e) => set('fecha_ingreso', e.target.value)} />
          </Campo>
          <Campo label="Meses de contrato" hint="6, 12, 15…">
            <input type="number" min={1} max={36} className={inputCls} value={f.meses_contrato} onChange={(e) => set('meses_contrato', e.target.value)} />
          </Campo>
          <Campo label="Fin de contrato" hint={f.fin_manual ? 'Fijada a mano.' : finCalculado ? 'Calculada: ingreso + meses.' : undefined}>
            <input
              type="date"
              className={inputCls}
              value={finEfectivo}
              onChange={(e) => setF((p) => ({ ...p, fecha_fin_contrato: e.target.value, fin_manual: true }))}
            />
          </Campo>
          <Campo label="Salario (COP)">
            <input className={inputCls} inputMode="numeric" value={f.salario} onChange={(e) => set('salario', e.target.value)} />
          </Campo>
        </Grupo>

        <Grupo titulo="Tutor (contacto en la institución)">
          <Campo label="Nombre">
            <input className={inputCls} value={f.tutor_nombre} onChange={(e) => set('tutor_nombre', e.target.value)} />
          </Campo>
          <Campo label="Teléfono">
            <input className={inputCls} value={f.tutor_telefono} onChange={(e) => set('tutor_telefono', e.target.value)} />
          </Campo>
          <Campo label="Correo">
            <input className={inputCls} type="email" value={f.tutor_correo} onChange={(e) => set('tutor_correo', e.target.value)} />
          </Campo>
        </Grupo>

        <Campo label="Observaciones generales">
          <textarea className={inputCls} rows={2} value={f.observaciones} onChange={(e) => set('observaciones', e.target.value)} />
        </Campo>

        {aprendiz && (
          <Campo label="Observación del cambio" requerido hint="Queda en el historial del aprendiz.">
            <textarea className={inputCls} rows={2} value={observacion} onChange={(e) => setObservacion(e.target.value)} />
          </Campo>
        )}
      </div>
    </Modal>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-[12px] font-semibold uppercase tracking-wide text-text-muted">{titulo}</legend>
      <div className="grid gap-3 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}
