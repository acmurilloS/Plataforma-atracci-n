import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2,
  Calendar,
  ChevronDown,
  CircleDollarSign,
  FileCheck2,
} from 'lucide-react';
import {
  useEmpresas,
  useFestivosAnio,
  useSedesDeEmpresa,
  useUnidadesDeSede,
} from '../../hooks/useCatalogos';
import { useVacantes } from '../../hooks/useVacantes';
import { useAuth } from '../../hooks/useAuth';
import { RODAMIENTO_OPCIONES, RODAMIENTO_FIJOS } from '../../utils/rodamiento';
import { COMISION_TIPOS, COMISION_TIPO_LABEL } from '../../utils/comisiones';
import { motivosAval, textoMotivoAval } from '../../utils/avalSolicitud';
import { desgloseGarantizado } from '../../utils/garantizado';
import { formatearCOP, soloDigitos } from '../../utils/moneda';
import {
  vacanteInputSchema,
  type CargoDoc,
  type VacanteInput,
} from '../../schemas';
import { AvalUploader } from './AvalUploader';
import { SelectorCargo } from './SelectorCargo';
import { SelectorLider } from './SelectorLider';
import { ValidadorSalario } from './ValidadorSalario';
import { VacanteCreadaModal } from './VacanteCreadaModal';
import { Button } from '../brand';
import {
  fechaInputValue,
  parsearFechaInput,
  sumarDiasHabiles,
} from '../../utils/fechas';
import { cn } from '../../utils/cn';

/**
 * VacanteForm · sistema brand.
 *
 * 4 secciones expandibles (Card brand con header click) con eyebrow uppercase
 * y contenido en grid. Selects e inputs nativos estilizados con sunken
 * brand (bg-slate-50, focus brand-400). Submit en brand-primary.
 */

// Etiqueta amable por campo, para avisar al líder QUÉ le falta cuando el envío
// se bloquea (antes, si el campo obligatorio estaba en una sección colapsada,
// el error quedaba oculto y "no lo dejaba enviar" sin decir por qué).
const ETIQUETA_CAMPO: Record<string, string> = {
  empresa_codigo: 'Empresa',
  empresa_nombre: 'Empresa',
  sede_codigo: 'Sede',
  sede_nombre: 'Sede',
  unidad_id: 'Unidad',
  unidad_nombre: 'Unidad',
  cargo_id: 'Cargo',
  cargo_nombre: 'Cargo',
  criticidad: 'Criticidad',
  tipo_solicitud: 'Tipo de solicitud',
  reemplaza_a_nombre: 'A quién reemplaza',
  reemplaza_a_cargo_id: 'Cargo de la persona que sale',
  garantizado_total_mes: 'Garantizado total mensual',
  temporalidad_meses: 'Tiempo de temporalidad',
  justificacion: 'Justificación (mínimo 20 caracteres)',
  salario_base: 'Salario base mensual',
  comision_tipo: 'Tipo de comisión',
  comision_base: 'Presupuesto / indicadores de la comisión',
  comision_medicion: 'Cómo se mide la comisión',
  en_banda: 'Validación de banda salarial',
  fecha_entrevista_propuesta: 'Fecha de entrevista propuesta',
  lider_nombre: 'Líder solicitante',
};

function Seccion({
  titulo,
  eyebrow,
  icono,
  abierta,
  onToggle,
  children,
}: {
  titulo: string;
  eyebrow: string;
  icono: ReactNode;
  abierta: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="bg-white rounded-md border border-slate-200 shadow-brand-card">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-6 py-5 text-left hover:bg-slate-50/50 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-md bg-slate-100 text-text-muted flex items-center justify-center">
            {icono}
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-text-subtle">
              {eyebrow}
            </p>
            <p className="text-[16px] font-semibold tracking-[-0.012em] text-text-strong mt-0.5">
              {titulo}
            </p>
          </div>
        </div>
        <ChevronDown
          size={18}
          strokeWidth={1.5}
          className={cn(
            'text-text-muted transition-transform duration-200 ease-cult',
            abierta && 'rotate-180',
          )}
        />
      </button>
      {abierta && (
        <div className="border-t border-slate-100 px-6 py-6 space-y-5 animate-fade-in-up">
          {children}
        </div>
      )}
    </div>
  );
}

function Campo({
  label,
  requerido,
  error,
  ayuda,
  children,
}: {
  label: string;
  requerido?: boolean;
  error?: string;
  ayuda?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-[13px] font-medium text-text-strong mb-1.5">
        {label} {requerido && <span className="text-brand-600">*</span>}
      </span>
      {children}
      {ayuda && <span className="mt-1.5 block text-[11px] text-text-subtle">{ayuda}</span>}
      {error && <span className="mt-1.5 block text-[11px] text-danger-700">{error}</span>}
    </label>
  );
}

const selectClass =
  'w-full rounded-brand-input bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[13px] text-text-strong transition-colors duration-150 ease-out focus:bg-white focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40 disabled:bg-slate-100 disabled:text-text-subtle disabled:cursor-not-allowed';

const inputClass = selectClass; // mismas clases base que select
const textareaClass = selectClass + ' resize-none leading-relaxed';

export function VacanteForm() {
  const { user, perfil, rol } = useAuth();
  const { empresas } = useEmpresas();
  const { crearVacante } = useVacantes();

  const [abiertas, setAbiertas] = useState<Record<string, boolean>>({
    empresa: true,
    condiciones: true, // tiene el salario obligatorio → visible desde el inicio
    aval: false, // opcional
    agendamiento: true, // tiene la fecha de entrevista obligatoria → visible
  });
  const [cargoSel, setCargoSel] = useState<CargoDoc | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [errorSubmit, setErrorSubmit] = useState<string | null>(null);
  // Rodamiento: true cuando el valor elegido no es de la lista (modo "Otro valor").
  const [rodOtro, setRodOtro] = useState(false);
  const [creadaId, setCreadaId] = useState<string | null>(null);

  const anioActual = useMemo(() => new Date().getFullYear(), []);
  const festivos = useFestivosAnio(anioActual);

  const minFecha = useMemo(() => sumarDiasHabiles(new Date(), 3, festivos), [festivos]);
  const maxFecha = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d;
  }, []);

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<VacanteInput>({
    resolver: zodResolver(vacanteInputSchema),
    defaultValues: {
      empresa_codigo: '',
      empresa_nombre: '',
      sede_codigo: '',
      sede_nombre: '',
      unidad_id: '',
      unidad_nombre: '',
      cargo_id: '',
      cargo_nombre: '',
      cargo_criticidad_al_crear: 'Media',
      criticidad: 'Media',
      tipo_solicitud: 'reemplazo_indefinido',
      es_movimiento_interno: false,
      tipo_movimiento: null,
      fecha_entrevista_propuesta: null,
      reemplaza_a_nombre: '',
      reemplaza_a_cargo_id: '',
      reemplaza_a_cargo_nombre: '',
      reemplazo_mismas_condiciones: null,
      temporalidad_meses: null,
      temporalidad_descripcion: '',
      justificacion: '',
      salario_base: undefined as unknown as number,
      comisiones_texto: '',
      comision_tipo: 'ninguna',
      comision_base: '',
      comision_medicion: '',
      comision_aplica_bolsa: false,
      comision_bolsa_detalle: '',
      rodamiento: false,
      rodamiento_valor: '',
      horario_laboral: '',
      tipo_contrato: 'indefinido',
      tiempo_contrato: '',
      garantizado_total_mes: null,
      garantizado_duracion: '',
      garantizado_texto: '',
      en_banda: null,
      sin_banda_validada: false,
      requiere_validacion_gh: false,
      aval_url: '',
      aval_drive_file_id: '',
      aval_pendiente: false,
      aval_no_requiere: false,
      lider_uid: '',
      lider_nombre: '',
      lider_cargo: '',
    },
  });

  const empresaCodigo = watch('empresa_codigo');
  const rodamientoValor = watch('rodamiento_valor');
  const comisionTipo = watch('comision_tipo');
  const comisionAplicaBolsa = watch('comision_aplica_bolsa');
  const sedeCodigo = watch('sede_codigo');
  const unidadId = watch('unidad_id');
  const salario = watch('salario_base');
  const avalUrl = watch('aval_url');
  const noRequiereAval = watch('aval_no_requiere');
  const tipoSolicitudActual = watch('tipo_solicitud');
  const esMovimientoInterno = watch('es_movimiento_interno');
  const liderUidActual = watch('lider_uid');
  const cargoIdActual = watch('cargo_id');
  const reemplazaCargoId = watch('reemplaza_a_cargo_id');
  const mismasCondiciones = watch('reemplazo_mismas_condiciones');
  const garantizadoTotal = watch('garantizado_total_mes');
  // Aval obligatorio (reu Karen + Diego 08-oct): aumento de planta, o reemplazo en
  // el que cambia el cargo o las condiciones respecto a la persona que sale.
  const motivos = motivosAval({
    tipo_solicitud: tipoSolicitudActual,
    cargo_id: cargoIdActual,
    reemplaza_a_cargo_id: reemplazaCargoId,
    reemplazo_mismas_condiciones: mismasCondiciones,
  });
  const avalObligatorio = motivos.length > 0;
  // Garantizado desglosado (reu 08-oct): el total mensual incluye el básico.
  const [aplicaGarantizado, setAplicaGarantizado] = useState(false);
  const desglose = desgloseGarantizado({
    salario_base: typeof salario === 'number' ? salario : null,
    garantizado_total_mes: garantizadoTotal,
  });
  // Solo staff (admin/coord/gh) puede reasignar la vacante a otro líder: es quien
  // crea "en nombre de" y quien puede leer la colección `usuarios` (SelectorLider).
  const esStaffCreador = rol === 'admin' || rol === 'coordinador' || rol === 'gh';

  const { sedes } = useSedesDeEmpresa(empresaCodigo || null);
  const { unidades } = useUnidadesDeSede(sedeCodigo || null);

  useEffect(() => {
    if (user && perfil) {
      setValue('lider_uid', user.uid);
      setValue('lider_nombre', `${perfil.nombre} ${perfil.apellido}`);
    }
  }, [user, perfil, setValue]);

  useEffect(() => {
    const emp = empresas.find((e) => e.codigo === empresaCodigo);
    setValue('empresa_nombre', emp?.nombre ?? '');
    setValue('sede_codigo', '');
    setValue('sede_nombre', '');
    setValue('unidad_id', '');
    setValue('unidad_nombre', '');
  }, [empresaCodigo, empresas, setValue]);

  useEffect(() => {
    const s = sedes.find((x) => x.codigo === sedeCodigo);
    setValue('sede_nombre', s?.nombre ?? '');
    setValue('unidad_id', '');
    setValue('unidad_nombre', '');
  }, [sedeCodigo, sedes, setValue]);

  useEffect(() => {
    const u = unidades.find((x) => x.id === unidadId);
    setValue('unidad_nombre', u?.nombre ?? '');
  }, [unidadId, unidades, setValue]);

  useEffect(() => {
    const bandaMin = cargoSel?.banda_min;
    const bandaMax = cargoSel?.banda_max;
    const tieneBanda = bandaMin != null && bandaMax != null;
    let enBanda: boolean | null = null;
    let requiereGH = false;
    if (typeof salario === 'number' && tieneBanda) {
      enBanda = salario >= (bandaMin as number) && salario <= (bandaMax as number);
      requiereGH = !enBanda;
    }
    setValue('en_banda', enBanda);
    setValue('sin_banda_validada', !tieneBanda);
    setValue('requiere_validacion_gh', requiereGH);
  }, [salario, cargoSel, setValue]);

  useEffect(() => {
    if (!avalObligatorio) return;
    setValue('aval_no_requiere', false);
    setAbiertas((prev) => (prev.aval ? prev : { ...prev, aval: true }));
  }, [avalObligatorio, setValue]);

  function toggle(key: string) {
    setAbiertas((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function onPickCargo(c: CargoDoc | null) {
    setCargoSel(c);
    setValue('cargo_id', c?.id ?? '', { shouldValidate: true });
    setValue('cargo_nombre', c?.nombre ?? '');
    if (c) {
      setValue('cargo_criticidad_al_crear', c.criticidad_sugerida);
      setValue('criticidad', c.criticidad_sugerida);
    }
  }

  async function onSubmit(data: VacanteInput) {
    setEnviando(true);
    setErrorSubmit(null);

    // Validación cruzada según tipo de solicitud.
    if (
      data.tipo_solicitud === 'reemplazo_indefinido' &&
      !data.reemplaza_a_nombre.trim()
    ) {
      setEnviando(false);
      setErrorSubmit('Indica el nombre de la persona que se reemplaza.');
      return;
    }
    // Reemplazo (reu 08-oct): GH necesita el cargo que tenía la persona que sale y
    // saber si el nuevo entra con sus mismas condiciones.
    if (data.tipo_solicitud === 'reemplazo_indefinido' && !data.reemplaza_a_cargo_id) {
      setEnviando(false);
      setErrorSubmit('Indica el cargo que tenía la persona que se reemplaza.');
      return;
    }
    if (data.tipo_solicitud === 'reemplazo_indefinido' && data.reemplazo_mismas_condiciones === null) {
      setEnviando(false);
      setErrorSubmit(
        'Indica si el nuevo integrante entra con las mismas condiciones de la persona que sale.',
      );
      return;
    }
    if (
      data.tipo_solicitud === 'necesidad_temporal' &&
      (data.temporalidad_meses == null || data.temporalidad_meses < 1)
    ) {
      setEnviando(false);
      setErrorSubmit('Indica la duración estimada en meses (1–36).');
      return;
    }

    if (data.es_movimiento_interno && !data.tipo_movimiento) {
      setEnviando(false);
      setErrorSubmit('Indica el tipo de movimiento (vertical, horizontal o transversal).');
      return;
    }
    if (!data.es_movimiento_interno && !data.fecha_entrevista_propuesta) {
      setEnviando(false);
      setErrorSubmit('Propón una fecha de entrevista con el líder.');
      return;
    }
    // Garantizado desglosado: el total incluye el básico, así que debe ser mayor.
    if (aplicaGarantizado) {
      const total = data.garantizado_total_mes;
      if (total == null || total <= data.salario_base) {
        setEnviando(false);
        setErrorSubmit(
          'El garantizado total mensual debe ser MAYOR que el salario básico (es básico + lo que se garantiza). Si no hay diferencia, desmarca «Aplica garantizado».',
        );
        return;
      }
      if (!data.garantizado_duracion.trim()) {
        setEnviando(false);
        setErrorSubmit('Indica por cuánto tiempo aplica el garantizado (ej. 3 meses).');
        return;
      }
    }
    // Aval obligatorio (reu 08-oct): sin el PDF firmado no se envía la solicitud.
    const motivosEnvio = motivosAval(data);
    if (motivosEnvio.length > 0 && !data.aval_url) {
      setEnviando(false);
      setAbiertas((prev) => ({ ...prev, aval: true }));
      setErrorSubmit(
        `${textoMotivoAval(motivosEnvio)}: adjunta el aval firmado antes de enviar la solicitud.`,
      );
      return;
    }
    // Contrato temporal sin duración: Cultura y Desarrollo no puede validarlo
    // (reu 08-oct, Diego revisando "indefinido o temporal").
    if (data.tipo_contrato === 'temporal' && !data.tiempo_contrato.trim()) {
      setEnviando(false);
      setErrorSubmit('Indica el tiempo del contrato temporal (ej. 6 meses).');
      return;
    }
    // Comisiones (reu Karen 16-sep): si hay comisión, Cultura y Desarrollo
    // necesita saber cuál presupuesto/indicadores y cómo se mide. Sin eso no
    // se puede armar el contrato.
    const hayComision = !!data.comision_tipo && data.comision_tipo !== 'ninguna';
    if (hayComision && (!data.comision_base.trim() || !data.comision_medicion.trim())) {
      setEnviando(false);
      setErrorSubmit(
        'Para la comisión indica cuál presupuesto o indicadores aplican y cómo se mide.',
      );
      return;
    }

    try {
      const payload: VacanteInput = {
        ...data,
        // Sin comisión: no arrastrar detalle ni concepto viejo.
        comision_tipo: data.comision_tipo ?? 'ninguna',
        comision_base: hayComision ? data.comision_base.trim() : '',
        comision_medicion: hayComision ? data.comision_medicion.trim() : '',
        comision_aplica_bolsa: hayComision ? data.comision_aplica_bolsa : false,
        comision_bolsa_detalle:
          hayComision && data.comision_aplica_bolsa ? data.comision_bolsa_detalle.trim() : '',
        comisiones_texto: hayComision ? data.comisiones_texto.trim() : '',
        // Movimiento interno: sin entrevista; si no lo es, sin tipo de movimiento.
        tipo_movimiento: data.es_movimiento_interno ? data.tipo_movimiento : null,
        fecha_entrevista_propuesta: data.es_movimiento_interno ? null : data.fecha_entrevista_propuesta,
        // El boolean `rodamiento` se deriva del valor elegido en el desplegable:
        // vacío o "No aplica" = sin rodamiento; cualquier otro valor = sí.
        rodamiento: data.rodamiento_valor.trim() !== '' && data.rodamiento_valor.trim() !== 'No aplica',
        // Aval pendiente solo si NO se adjuntó PDF y NO se marcó "no requiere".
        // Si el aval es obligatorio, "no requiere" no aplica (y ya se exigió el PDF).
        aval_no_requiere: motivosEnvio.length > 0 ? false : data.aval_no_requiere,
        aval_pendiente:
          (!data.aval_url || data.aval_url.length === 0) &&
          (motivosEnvio.length > 0 || !data.aval_no_requiere),
        // Si no requiere aval, no arrastramos URL/archivo.
        aval_url: data.aval_no_requiere && motivosEnvio.length === 0 ? '' : data.aval_url,
        aval_drive_file_id:
          data.aval_no_requiere && motivosEnvio.length === 0 ? '' : data.aval_drive_file_id,
        // Garantizado: si no aplica, sin total ni duración.
        garantizado_total_mes: aplicaGarantizado ? data.garantizado_total_mes : null,
        garantizado_duracion: aplicaGarantizado ? data.garantizado_duracion.trim() : '',
        // El tiempo solo aplica al contrato temporal.
        tiempo_contrato: data.tipo_contrato === 'temporal' ? data.tiempo_contrato.trim() : '',
        // Limpia campos que no aplican al tipo elegido (evita "basura" en Firestore).
        reemplaza_a_nombre:
          data.tipo_solicitud === 'reemplazo_indefinido' ? data.reemplaza_a_nombre.trim() : '',
        reemplaza_a_cargo_id:
          data.tipo_solicitud === 'reemplazo_indefinido' ? data.reemplaza_a_cargo_id : '',
        reemplaza_a_cargo_nombre:
          data.tipo_solicitud === 'reemplazo_indefinido' ? data.reemplaza_a_cargo_nombre : '',
        reemplazo_mismas_condiciones:
          data.tipo_solicitud === 'reemplazo_indefinido' ? data.reemplazo_mismas_condiciones : null,
        temporalidad_meses:
          data.tipo_solicitud === 'necesidad_temporal' ? data.temporalidad_meses : null,
        temporalidad_descripcion:
          data.tipo_solicitud === 'necesidad_temporal'
            ? data.temporalidad_descripcion.trim()
            : '',
      };
      const res = await crearVacante(payload);
      setCreadaId(res.id);
    } catch (e) {
      setErrorSubmit(e instanceof Error ? e.message : 'No pudimos enviar la solicitud.');
    } finally {
      setEnviando(false);
    }
  }

  function onModalClose() {
    setCreadaId(null);
    setCargoSel(null);
    setAplicaGarantizado(false);
    reset();
  }

  return (
    <>
      <form
        onSubmit={handleSubmit(onSubmit, (errs) => {
          // Envío bloqueado por validación: abrir TODAS las secciones para que se
          // vean los campos en rojo (uno puede estar en una sección colapsada) y
          // decirle al líder exactamente qué falta.
          setAbiertas({ empresa: true, condiciones: true, aval: true, agendamiento: true });
          const faltan = [...new Set(Object.keys(errs).map((k) => ETIQUETA_CAMPO[k] ?? k))];
          setErrorSubmit(
            `Faltan campos por completar antes de enviar: ${faltan.join(
              ', ',
            )}. Revisa lo marcado en rojo.`,
          );
        })}
        className="space-y-6"
      >
        {/* ─── Empresa y cargo ──────────────────────────────────── */}
        <Seccion
          eyebrow="Identificación"
          titulo="Empresa y cargo"
          icono={<Building2 size={18} strokeWidth={1.75} />}
          abierta={abiertas.empresa}
          onToggle={() => toggle('empresa')}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Campo label="Empresa" requerido error={errors.empresa_codigo?.message}>
              <select {...register('empresa_codigo')} className={selectClass}>
                <option value="">Selecciona…</option>
                {empresas.map((e) => (
                  <option key={e.codigo} value={e.codigo}>
                    {e.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Sede" requerido error={errors.sede_codigo?.message}>
              <select
                {...register('sede_codigo')}
                disabled={!empresaCodigo}
                className={selectClass}
              >
                <option value="">
                  {empresaCodigo ? 'Selecciona…' : 'Selecciona una empresa primero'}
                </option>
                {sedes.map((s) => (
                  <option key={s.codigo} value={s.codigo}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Unidad" requerido error={errors.unidad_id?.message}>
              <select
                {...register('unidad_id')}
                disabled={!sedeCodigo}
                className={selectClass}
              >
                <option value="">
                  {sedeCodigo ? 'Selecciona…' : 'Selecciona una sede primero'}
                </option>
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo label="Cargo" requerido error={errors.cargo_id?.message}>
              <Controller
                control={control}
                name="cargo_id"
                render={({ field }) => (
                  <SelectorCargo
                    value={field.value}
                    onChange={onPickCargo}
                    error={errors.cargo_id?.message}
                  />
                )}
              />
            </Campo>
            <Campo label="Criticidad" requerido error={errors.criticidad?.message}>
              <select {...register('criticidad')} className={selectClass}>
                <option value="Alta">Alta · crítico</option>
                <option value="Media">Media · intermedio</option>
                <option value="Baja">Baja · simplificado</option>
              </select>
            </Campo>
            <Campo label="Tipo de solicitud" requerido error={errors.tipo_solicitud?.message}>
              <select {...register('tipo_solicitud')} className={selectClass}>
                <option value="reemplazo_indefinido">Reemplazo indefinido</option>
                <option value="aumento_planta">Aumento de planta</option>
                <option value="necesidad_temporal">Necesidad temporal</option>
              </select>
            </Campo>
          </div>

          {/* ─── Movimiento interno (reu Karen sep-2026) ─────────── */}
          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/60 p-4 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                {...register('es_movimiento_interno')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-300"
              />
              <span>
                <span className="block text-[13px] font-medium text-text-strong">
                  Es un movimiento interno
                </span>
                <span className="block text-[11px] text-text-muted leading-[1.5]">
                  La persona ya es empleada y solo cambia de cargo. Se saltan reclutamiento, pruebas
                  y terna: solo se pedirá el reporte de novedad y la aceptación de condiciones (los
                  exámenes quedan opcionales). Si es un aumento de planta o cambia el cargo, el aval
                  sigue siendo obligatorio.
                </span>
              </span>
            </label>
            {esMovimientoInterno && (
              <Campo label="Tipo de movimiento" requerido error={errors.tipo_movimiento?.message}>
                <select
                  {...register('tipo_movimiento', { setValueAs: (v) => (v === '' ? null : v) })}
                  className={selectClass}
                >
                  <option value="">Selecciona…</option>
                  <option value="vertical">Vertical (ascenso)</option>
                  <option value="horizontal">Horizontal (mismo nivel)</option>
                  <option value="transversal">Transversal (otra área)</option>
                </select>
              </Campo>
            )}
          </div>

          {/* ─── Campos condicionales por tipo de solicitud ──────── */}
          {tipoSolicitudActual === 'reemplazo_indefinido' && (
            <div className="mt-4 rounded-md border border-info-500/30 bg-info-50/40 p-4">
              <Campo
                label="¿A quién reemplaza?"
                requerido
                error={errors.reemplaza_a_nombre?.message}
              >
                <input
                  {...register('reemplaza_a_nombre')}
                  className={inputClass}
                  placeholder="Nombre completo de la persona que sale"
                />
              </Campo>
              <p className="mt-2 text-[11px] text-text-muted leading-[1.5]">
                Este dato permite a GH cruzar contra el control de planta y validar la baja.
              </p>
              <div className="mt-4">
                <Campo
                  label="Cargo que tenía la persona que sale"
                  requerido
                  error={errors.reemplaza_a_cargo_id?.message}
                >
                  <SelectorCargo
                    value={reemplazaCargoId || undefined}
                    onChange={(c) => {
                      setValue('reemplaza_a_cargo_id', c?.id ?? '');
                      setValue('reemplaza_a_cargo_nombre', c?.nombre ?? '');
                    }}
                  />
                </Campo>
              </div>
              <div className="mt-4">
                <span className="block text-[13px] font-medium text-text-strong mb-1.5">
                  ¿Entra con las mismas condiciones que tenía esa persona?{' '}
                  <span className="text-brand-600">*</span>
                </span>
                <div className="flex flex-col sm:flex-row gap-2">
                  {[
                    { valor: true, texto: 'Sí, mismas condiciones' },
                    { valor: false, texto: 'No, cambian (salario, comisiones u otras)' },
                  ].map((op) => (
                    <button
                      key={String(op.valor)}
                      type="button"
                      onClick={() => setValue('reemplazo_mismas_condiciones', op.valor)}
                      className={cn(
                        'rounded-md border px-3.5 py-2 text-[13px] text-left transition-colors',
                        mismasCondiciones === op.valor
                          ? 'border-brand-600 bg-brand-50 text-brand-800 font-medium'
                          : 'border-slate-200 bg-white text-text-body hover:border-slate-300',
                      )}
                    >
                      {op.texto}
                    </button>
                  ))}
                </div>
              </div>
              {motivos.length > 0 && (
                <div className="mt-4 rounded-md border border-danger-500/30 bg-danger-50/60 px-3.5 py-2.5">
                  <p className="text-[12px] text-danger-700 leading-[1.55]">
                    <span className="font-semibold">{textoMotivoAval(motivos)}:</span> para
                    Cultura y Desarrollo es un cambio en la planta, así que debes adjuntar el aval
                    firmado (sección «Aval firmado») antes de enviar.
                  </p>
                </div>
              )}
            </div>
          )}

          {tipoSolicitudActual === 'aumento_planta' && (
            <div className="mt-4 rounded-md border border-danger-500/30 bg-danger-50/60 px-3.5 py-2.5">
              <p className="text-[12px] text-danger-700 leading-[1.55]">
                <span className="font-semibold">Aumento de planta:</span> el aval firmado es
                obligatorio. Adjúntalo en la sección «Aval firmado» antes de enviar la solicitud.
              </p>
            </div>
          )}

          {tipoSolicitudActual === 'necesidad_temporal' && (
            <div className="mt-4 rounded-md border border-warning-500/30 bg-warning-50/40 p-4 space-y-3">
              <Campo
                label="Duración estimada (meses)"
                requerido
                error={errors.temporalidad_meses?.message}
              >
                <input
                  type="number"
                  min={1}
                  max={36}
                  {...register('temporalidad_meses', {
                    setValueAs: (v) =>
                      v === '' || v == null ? null : Number(v),
                  })}
                  className={cn(inputClass, 'tabular-nums max-w-[180px]')}
                  placeholder="Ej. 6"
                />
              </Campo>
              <Campo
                label="Contexto de la temporalidad (opcional)"
                error={errors.temporalidad_descripcion?.message}
              >
                <textarea
                  {...register('temporalidad_descripcion')}
                  rows={2}
                  className={textareaClass}
                  placeholder="Ej. cobertura por proyecto X, pico de fin de año, reemplazo por licencia de maternidad…"
                />
              </Campo>
              <p className="text-[11px] text-text-muted leading-[1.5]">
                Después de la fecha estimada GH/coordinación revisa si la posición se vuelve
                permanente o se cierra.
              </p>
            </div>
          )}
        </Seccion>

        {/* ─── Condiciones ──────────────────────────────────────── */}
        <Seccion
          eyebrow="Compensación"
          titulo="Condiciones"
          icono={<CircleDollarSign size={18} strokeWidth={1.75} />}
          abierta={abiertas.condiciones}
          onToggle={() => toggle('condiciones')}
        >
          <Campo
            label="Salario base mensual (COP)"
            requerido
            error={errors.salario_base?.message}
          >
            <Controller
              control={control}
              name="salario_base"
              render={({ field }) => (
                <ValidadorSalario
                  value={(field.value as number | undefined) ?? ''}
                  onChange={(v) => field.onChange(v === '' ? undefined : v)}
                  bandaMin={cargoSel?.banda_min ?? null}
                  bandaMax={cargoSel?.banda_max ?? null}
                  error={errors.salario_base?.message}
                />
              )}
            />
          </Campo>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Campo label="Comisiones" requerido error={errors.comision_tipo?.message}>
              <select {...register('comision_tipo')} className={selectClass}>
                {COMISION_TIPOS.map((t) => (
                  <option key={t} value={t}>
                    {COMISION_TIPO_LABEL[t]}
                  </option>
                ))}
              </select>
            </Campo>
            <div className="space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={aplicaGarantizado}
                  onChange={(e) => {
                    setAplicaGarantizado(e.target.checked);
                    if (!e.target.checked) {
                      setValue('garantizado_total_mes', null);
                      setValue('garantizado_duracion', '');
                    }
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-300"
                />
                <span className="text-[13px] text-text-strong">
                  Aplica garantizado{' '}
                  <span className="text-text-muted">(un total mensual asegurado por un tiempo)</span>
                </span>
              </label>
              {aplicaGarantizado && (
                <>
                  <Campo label="Garantizado total mensual (incluye el básico)" requerido>
                    <input
                      inputMode="numeric"
                      value={garantizadoTotal ? formatearCOP(garantizadoTotal) : ''}
                      onChange={(e) => {
                        const d = soloDigitos(e.target.value);
                        setValue('garantizado_total_mes', d ? Number(d) : null);
                      }}
                      placeholder="$ 0"
                      className={inputClass}
                    />
                  </Campo>
                  {desglose && (
                    <p
                      className={cn(
                        'text-[12px] leading-[1.5]',
                        desglose.diferencia > 0 ? 'text-text-muted' : 'text-danger-700',
                      )}
                    >
                      {desglose.diferencia > 0
                        ? `Básico ${formatearCOP(desglose.basico)} + ${formatearCOP(desglose.diferencia)} no prestacional (la diferencia).`
                        : 'El total debe ser mayor que el salario básico.'}
                    </p>
                  )}
                  <Campo label="¿Por cuánto tiempo?" requerido>
                    <input
                      {...register('garantizado_duracion')}
                      placeholder="Ej.: 3 meses"
                      className={inputClass}
                    />
                  </Campo>
                </>
              )}
              <Campo label={aplicaGarantizado ? 'Observaciones del garantizado' : 'Observaciones (opcional)'}>
                <textarea
                  {...register('garantizado_texto')}
                  rows={2}
                  placeholder="Condiciones adicionales del garantizado (sin el rodamiento: ese va aparte)"
                  className={textareaClass}
                />
              </Campo>
            </div>
          </div>
          {/* Detalle de la comisión (reu Karen 16-sep): Cultura y Desarrollo
              necesita saber exactamente cómo se gana para armar el contrato;
              una tabla pegada sin contexto no alcanza. */}
          {comisionTipo && comisionTipo !== 'ninguna' && (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-4 space-y-4">
              <p className="text-[12px] text-text-muted leading-[1.5]">
                Cultura y Desarrollo revisa estas condiciones antes de la contratación: describe
                con qué se gana la comisión y cómo se liquida, sin dejarlo solo en una tabla.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <Campo
                  label={`¿${
                    comisionTipo === 'presupuesto'
                      ? 'Cuál presupuesto'
                      : comisionTipo === 'indicadores'
                        ? 'Cuáles indicadores'
                        : 'Cuál presupuesto y cuáles indicadores'
                  }?`}
                  requerido
                  error={errors.comision_base?.message}
                >
                  <textarea
                    {...register('comision_base')}
                    rows={3}
                    placeholder={
                      comisionTipo === 'indicadores'
                        ? 'Ej.: cumplimiento de mantenimientos programados del mes; NPS del cliente'
                        : 'Ej.: presupuesto mensual de ventas de la unidad'
                    }
                    className={textareaClass}
                  />
                </Campo>
                <Campo label="¿Cómo se mide y se paga?" requerido error={errors.comision_medicion?.message}>
                  <textarea
                    {...register('comision_medicion')}
                    rows={3}
                    placeholder="Ej.: % sobre lo vendido, liquidación mensual; o tabla por rangos de cumplimiento (60% → 0,8%, 80% → 1%…)"
                    className={textareaClass}
                  />
                </Campo>
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  {...register('comision_aplica_bolsa')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-300"
                />
                <span className="text-[13px] text-text-strong">
                  Aplica bolsa{' '}
                  <span className="text-text-muted">
                    (p. ej. técnicos: el valor que pones más la bolsa)
                  </span>
                </span>
              </label>
              {comisionAplicaBolsa && (
                <Campo label="Detalle de la bolsa">
                  <input
                    {...register('comision_bolsa_detalle')}
                    placeholder="Ej.: bolsa mensual de $300.000 repartida según cumplimiento"
                    className={inputClass}
                  />
                </Campo>
              )}
              <Campo label="Concepto para el candidato (resumen)">
                <textarea
                  {...register('comisiones_texto')}
                  rows={2}
                  placeholder="Cómo se le explica la comisión al candidato en una o dos frases"
                  className={textareaClass}
                />
              </Campo>
            </div>
          )}
          <Campo label="Auxilio de rodamiento">
            <select
              value={rodOtro ? '__otro__' : RODAMIENTO_FIJOS.has(rodamientoValor ?? '') ? rodamientoValor : ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '__otro__') {
                  setRodOtro(true);
                  setValue('rodamiento_valor', '');
                } else {
                  setRodOtro(false);
                  setValue('rodamiento_valor', v);
                }
              }}
              className={selectClass}
            >
              <option value="">Selecciona…</option>
              {RODAMIENTO_OPCIONES.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.label}
                </option>
              ))}
              <option value="__otro__">Otro valor…</option>
            </select>
            {rodOtro && (
              <input
                {...register('rodamiento_valor')}
                placeholder="Escribe el valor del rodamiento"
                className={inputClass + ' mt-2'}
              />
            )}
          </Campo>
          {/* Horario y tipo de contrato: se prellenan (bloqueados) en el panel de
              condiciones laborales al candidato, para que la analista no los edite
              (reu 18-ago). */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Campo label="Horario laboral">
              <input
                {...register('horario_laboral')}
                placeholder="L–V 8:00–17:00"
                className={inputClass}
              />
            </Campo>
            <Campo label="Tipo de contrato">
              <select {...register('tipo_contrato')} className={selectClass}>
                <option value="indefinido">Indefinido</option>
                <option value="temporal">Temporal</option>
              </select>
            </Campo>
          </div>
          {watch('tipo_contrato') === 'temporal' && (
            <Campo label="Tiempo del contrato" requerido>
              <input
                {...register('tiempo_contrato')}
                placeholder="6 meses / 1 año"
                className={inputClass}
              />
            </Campo>
          )}
          <Campo label="Justificación" requerido error={errors.justificacion?.message}>
            <textarea
              {...register('justificacion')}
              rows={4}
              placeholder="Explica la necesidad de esta vacante: contexto, urgencia, impacto."
              className={textareaClass}
            />
          </Campo>
          {/* Líder responsable (Opción A, reu 18-ago): staff puede reasignar la
              vacante al líder real, que la verá en "Mis vacantes", recibirá las
              notificaciones y decidirá la terna. Un líder que crea la suya no ve
              esto (queda como responsable por defecto = él mismo). */}
          {esStaffCreador && (
            <Campo label="Líder responsable" error={errors.lider_uid?.message}>
              <SelectorLider
                value={liderUidActual || null}
                creador={
                  user && perfil
                    ? { uid: user.uid, nombre: `${perfil.nombre} ${perfil.apellido}`.trim() }
                    : null
                }
                onChange={(uid, nombre) => {
                  setValue('lider_uid', uid);
                  setValue('lider_nombre', nombre);
                }}
              />
              <p className="mt-1.5 text-[11px] text-text-subtle">
                Quien verá la vacante, recibirá las notificaciones y decidirá la terna. Si la
                creas para otro líder, selecciónalo aquí.
              </p>
            </Campo>
          )}
          {/* Cargo del solicitante (líder). Se guarda en la vacante y prellena el
              "cargo del solicitante" del formato oficial de Solicitud de Integrante. */}
          <Campo label="Cargo del solicitante" error={errors.lider_cargo?.message}>
            <input
              {...register('lider_cargo')}
              placeholder="Tu cargo como solicitante (aparece en el formato de Solicitud de Integrante)."
              className={inputClass}
            />
          </Campo>
        </Seccion>

        {/* ─── Aval ─────────────────────────────────────────────── */}
        <Seccion
          eyebrow="Aprobación"
          titulo="Aval firmado"
          icono={<FileCheck2 size={18} strokeWidth={1.75} />}
          abierta={abiertas.aval}
          onToggle={() => toggle('aval')}
        >
          {avalObligatorio && (
            <div className="mb-3 rounded-md border border-danger-500/30 bg-danger-50/60 px-3.5 py-2.5">
              <p className="text-[12px] text-danger-700 leading-[1.55]">
                <span className="font-semibold">Aval obligatorio.</span> {textoMotivoAval(motivos)}:
                sin el aval firmado no se puede enviar la solicitud.
              </p>
            </div>
          )}
          {/* "No requiere aval" (ej. reemplazo): no quedará pendiente en Aprobaciones.
              No se ofrece cuando el aval es obligatorio (reu 08-oct). */}
          {!avalObligatorio && (
          <label className="flex items-start gap-2.5 cursor-pointer mb-3">
            <Controller
              control={control}
              name="aval_no_requiere"
              render={({ field }) => (
                <input
                  type="checkbox"
                  checked={!!field.value}
                  onChange={(e) => {
                    field.onChange(e.target.checked);
                    if (e.target.checked) {
                      setValue('aval_url', '');
                      setValue('aval_drive_file_id', '');
                    }
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
              )}
            />
            <span className="text-[13px] text-text-body leading-[1.5]">
              <strong>Este cargo no requiere aval</strong> (p. ej. un reemplazo en las mismas
              condiciones). No quedará marcado como pendiente de aval.
            </span>
          </label>
          )}

          {!noRequiereAval && (
            <>
              <Controller
                control={control}
                name="aval_url"
                render={({ field }) => (
                  <AvalUploader
                    empresaCodigo={empresaCodigo}
                    value={field.value || undefined}
                    driveFileId={watch('aval_drive_file_id') || undefined}
                    onChange={(info) => {
                      field.onChange(info?.url ?? '');
                      setValue('aval_drive_file_id', info?.driveFileId ?? '');
                    }}
                  />
                )}
              />
              {errors.aval_url && (
                <p className="text-[11px] text-danger-700">{errors.aval_url.message}</p>
              )}
              {/* Aval opcional al crear: si no lo tiene, igual puede enviar (aval_pendiente). */}
              {!avalUrl && !avalObligatorio && (
                <div className="mt-3 rounded-md border border-warning-500/30 bg-warning-50/40 px-3.5 py-2.5">
                  <p className="text-[12px] text-warning-700 leading-[1.55]">
                    <span className="font-semibold">Aval pendiente.</span> Si aún no tienes el aval
                    firmado, puedes enviar la solicitud igual — quedará marcada como{' '}
                    <span className="font-medium">pendiente de aval</span> y GH/coordinación lo
                    gestiona en el paso 2. Tu vacante no se bloquea por esto.
                  </p>
                </div>
              )}
            </>
          )}
        </Seccion>

        {/* ─── Agendamiento (no aplica a movimientos internos) ──── */}
        {!esMovimientoInterno && (
        <Seccion
          eyebrow="Entrevista con líder"
          titulo="Agendamiento"
          icono={<Calendar size={18} strokeWidth={1.75} />}
          abierta={abiertas.agendamiento}
          onToggle={() => toggle('agendamiento')}
        >
          <Campo
            label="Fecha propuesta para entrevista con el líder"
            requerido
            error={errors.fecha_entrevista_propuesta?.message as string | undefined}
            ayuda={`Mínimo ${fechaInputValue(minFecha)} · Máximo ${fechaInputValue(maxFecha)} (hoy + 3 hábiles hasta hoy + 30 días)`}
          >
            <Controller
              control={control}
              name="fecha_entrevista_propuesta"
              render={({ field }) => (
                <input
                  type="date"
                  min={fechaInputValue(minFecha)}
                  max={fechaInputValue(maxFecha)}
                  value={field.value instanceof Date ? fechaInputValue(field.value) : ''}
                  onChange={(e) => field.onChange(parsearFechaInput(e.target.value))}
                  className={selectClass}
                />
              )}
            />
          </Campo>
        </Seccion>
        )}

        {errorSubmit && (
          <div className="rounded-md border border-danger-500/20 bg-danger-50 px-4 py-3 text-[13px] text-danger-700">
            {errorSubmit}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            variant="brand-primary"
            size="large"
            disabled={enviando}
            loading={enviando}
          >
            {enviando ? 'Enviando…' : 'Enviar solicitud'}
          </Button>
        </div>
      </form>

      {creadaId && <VacanteCreadaModal vacanteId={creadaId} onClose={onModalClose} />}
    </>
  );
}
