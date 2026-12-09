import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { httpsCallable } from 'firebase/functions';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db, functions } from '../../lib/firebase';
import { useColeccion } from '../../hooks/useColeccion';
import { useDoc } from '../../hooks/useDoc';
import { useFestivosTodos } from '../../hooks/useCatalogos';
import { cn } from '../../utils/cn';
import type { AprendizDoc, ConfigSenaDoc, TipoHistorialAprendiz } from '../../schemas/senaSchema';
import {
  configConDefaults,
  estadoReemplazo,
  etapaHoy,
  hoyIso,
  proximaBitacoraIso,
  sumarMesesIso,
  type EstadoReemplazoCalc,
} from '../../utils/sena';

/** Una fila del panel: el aprendiz + lo que se calcula de él hoy. */
export interface FilaAprendiz {
  ap: AprendizDoc;
  rem: EstadoReemplazoCalc;
  proximaBitacora: string | null;
  etapa: 'lectiva' | 'productiva' | null;
  /** Termina dentro de la ventana de aviso (3 meses por defecto). */
  terminaPronto: boolean;
}

/**
 * Datos del panel SENA: aprendices, configuración y festivos, con los cálculos
 * de plazo/mora/bitácora ya hechos para hoy.
 */
export function useDatosSena(habilitado = true) {
  const { docs: aprendices, cargando } = useColeccion<AprendizDoc>('aprendices', {
    limit: 3000,
    habilitado,
  });
  const { doc: cfgDoc, cargando: cargandoCfg } = useDoc<ConfigSenaDoc & { id: string }>(
    'sena_config',
    habilitado ? 'general' : null,
  );
  const festivos = useFestivosTodos();
  const cfg = useMemo(() => configConDefaults(cfgDoc), [cfgDoc]);
  const hoy = hoyIso();
  const limiteAviso = sumarMesesIso(hoy, cfg.meses_alerta_fin);

  const filas = useMemo<FilaAprendiz[]>(
    () =>
      aprendices.map((ap) => ({
        ap,
        rem: estadoReemplazo(ap, hoy, festivos, cfg),
        proximaBitacora: proximaBitacoraIso(ap, cfg.meses_bitacora),
        etapa: etapaHoy(ap, hoy),
        terminaPronto:
          ap.estado === 'activo' &&
          !!ap.fecha_fin_contrato &&
          ap.fecha_fin_contrato >= hoy &&
          ap.fecha_fin_contrato <= limiteAviso,
      })),
    [aprendices, festivos, cfg, hoy, limiteAviso],
  );

  return { filas, aprendices, cfg, cfgExiste: !!cfgDoc, festivos, hoy, cargando: cargando || cargandoCfg };
}

export interface LiderOpcion {
  uid: string;
  nombre: string;
  rol: string;
}

let cacheLideres: LiderOpcion[] | null = null;

/** Líderes para asignar (callable: las analistas no leen `usuarios`). */
export function useLideresSena(habilitado = true) {
  const [lideres, setLideres] = useState<LiderOpcion[]>(cacheLideres ?? []);
  const [cargando, setCargando] = useState(!cacheLideres && habilitado);
  useEffect(() => {
    if (!habilitado || cacheLideres) return;
    let vivo = true;
    httpsCallable<unknown, { lideres: LiderOpcion[] }>(functions, 'listarLideresSena')({})
      .then((r) => {
        cacheLideres = r.data.lideres;
        if (vivo) setLideres(r.data.lideres);
      })
      .catch(() => undefined)
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
  }, [habilitado]);
  return { lideres, cargando };
}

export interface AnalistaOpcion {
  uid: string;
  nombre: string;
  email: string;
}

let cacheAnalistas: AnalistaOpcion[] | null = null;

/** Usuarios que pueden ser analista responsable (callable: las analistas no leen `usuarios`). */
export function useAnalistasSena(habilitado = true) {
  const [analistas, setAnalistas] = useState<AnalistaOpcion[]>(cacheAnalistas ?? []);
  const [cargando, setCargando] = useState(!cacheAnalistas && habilitado);
  useEffect(() => {
    if (!habilitado || cacheAnalistas) return;
    let vivo = true;
    httpsCallable<unknown, { analistas: AnalistaOpcion[] }>(functions, 'listarAnalistasSena')({})
      .then((r) => {
        cacheAnalistas = r.data.analistas;
        if (vivo) setAnalistas(r.data.analistas);
      })
      .catch(() => undefined)
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
  }, [habilitado]);
  return { analistas, cargando };
}

export function TabBtn({
  label,
  count,
  activo,
  onClick,
  alerta,
}: {
  label: string;
  count?: number;
  activo: boolean;
  onClick: () => void;
  alerta?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'relative pb-3 text-[13px] font-medium transition-colors whitespace-nowrap',
        activo ? 'text-brand-700' : 'text-text-muted hover:text-text-body',
      )}
    >
      {label}
      {count != null && (
        <span
          className={cn(
            'ml-1.5 inline-flex min-w-[20px] justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold',
            alerta ? 'bg-danger-50 text-danger-700' : 'bg-slate-100 text-slate-700',
          )}
        >
          {count}
        </span>
      )}
      {activo && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-brand-600" />}
    </button>
  );
}

export function Seccion({
  titulo,
  descripcion,
  accion,
  children,
}: {
  titulo: string;
  descripcion?: ReactNode;
  accion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-text-strong">{titulo}</h2>
          {descripcion && <p className="mt-0.5 text-[12px] text-text-muted max-w-3xl">{descripcion}</p>}
        </div>
        {accion}
      </div>
      {children}
    </section>
  );
}

/** Tabla simple con el estilo del sistema. */
export function Tabla({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto rounded-md border border-slate-200 bg-white', className)}>
      <table className="w-full text-[12.5px]">{children}</table>
    </div>
  );
}
export const thCls = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted bg-slate-50 border-b border-slate-200 whitespace-nowrap';
export const tdCls = 'px-3 py-2 align-top border-b border-slate-100 text-text-body';

export function Aviso({ tono, children }: { tono: 'error' | 'ok' | 'info'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-md border px-3.5 py-2.5 text-[13px]',
        tono === 'error' && 'border-danger-500/20 bg-danger-50 text-danger-700',
        tono === 'ok' && 'border-success-500/20 bg-success-50 text-success-700',
        tono === 'info' && 'border-info-500/20 bg-info-50 text-info-700',
      )}
    >
      {children}
    </div>
  );
}

/** Campo de formulario compacto (label + control). */
export function Campo({
  label,
  children,
  hint,
  className,
  requerido,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  className?: string;
  requerido?: boolean;
}) {
  return (
    <label className={cn('block', className)}>
      <span className="block text-[12px] font-medium text-text-body mb-1">
        {label}
        {requerido && <span className="text-brand-600 ml-0.5">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'w-full rounded-brand-input border border-slate-300 bg-white px-3 py-2 text-[13px] text-text-strong focus:outline-none focus:border-brand-500 disabled:opacity-60';

export function nombreEmpresaCorto(codigo: string, nombre?: string): string {
  const m: Record<string, string> = {
    EQT: 'Equitel',
    CUM: 'Cumandes',
    ING: 'Ingenergía',
    LAP: 'Lap Technologies',
    SLP: 'Lap Technologies',
  };
  return m[codigo] ?? nombre ?? codigo;
}

// ── Bitácora del aprendiz ───────────────────────────────────────────────────


export async function agregarHistorial(
  aprendizId: string,
  tipo: TipoHistorialAprendiz,
  texto: string,
  autorNombre: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('No hay sesión activa.');
  await addDoc(collection(db, 'aprendices', aprendizId, 'historial'), {
    tipo,
    texto,
    ...extra,
    creado_en: serverTimestamp(),
    creado_por: uid,
    creado_por_nombre: autorNombre,
  });
}
