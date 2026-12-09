import type { AprendizDoc, ConfigSenaDoc, CuotaEmpresaSena } from '../schemas/senaSchema';
import { CONFIG_SENA_DEFAULT } from '../schemas/senaSchema';

/**
 * Módulo SENA · cálculos del cliente (espejo de functions/src/sena/calculos.ts).
 * Fechas como 'yyyy-MM-dd' (día calendario de Bogotá).
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const esIso = (v: unknown): v is string => typeof v === 'string' && ISO.test(v);

/** Hoy en Bogotá como 'yyyy-MM-dd'. */
export function hoyIso(): string {
  return new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
}

function fechaDesdeIso(iso: string): Date {
  return new Date(`${iso}T12:00:00-05:00`);
}
function isoDe(d: Date): string {
  return new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}
function sumarDiasIso(iso: string, n: number): string {
  const d = fechaDesdeIso(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDe(d);
}
function esHabil(iso: string, festivos: Set<string>): boolean {
  const dia = fechaDesdeIso(iso).getUTCDay();
  return dia !== 0 && dia !== 6 && !festivos.has(iso);
}

export function sumarDiasHabilesIso(desde: string, n: number, festivos: Set<string>): string {
  let iso = desde;
  let r = n;
  while (r > 0) {
    iso = sumarDiasIso(iso, 1);
    if (esHabil(iso, festivos)) r -= 1;
  }
  return iso;
}

export function diasHabilesEntreIso(desde: string, hasta: string, festivos: Set<string>): number {
  if (desde === hasta) return 0;
  const signo = hasta > desde ? 1 : -1;
  let iso = desde;
  let c = 0;
  let guard = 0;
  while (iso !== hasta && guard < 4000) {
    iso = sumarDiasIso(iso, signo);
    if (esHabil(iso, festivos)) c += 1;
    guard += 1;
  }
  return c * signo;
}

export function diasCalendarioEntreIso(desde: string, hasta: string): number {
  return Math.round((fechaDesdeIso(hasta).getTime() - fechaDesdeIso(desde).getTime()) / 86_400_000);
}

export function sumarMesesIso(iso: string, meses: number): string {
  const d = fechaDesdeIso(iso);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + meses);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return isoDe(d);
}

/**
 * Fin de contrato: ingreso + meses − 1 día. Si el aniversario no existe en ese
 * mes (31-ago + 6 meses), termina el último día del mes. Igual que en functions.
 */
export function fechaFinContratoIso(ingreso: string, meses: number): string {
  const aniversario = sumarMesesIso(ingreso, meses);
  if (Number(aniversario.slice(8, 10)) < Number(ingreso.slice(8, 10))) return aniversario;
  return sumarDiasIso(aniversario, -1);
}

/** 'yyyy-MM-dd' → 'dd/MM/yyyy'. */
export function fechaCorta(iso: string | null | undefined): string {
  if (!esIso(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export interface EstadoReemplazoCalc {
  aplica: boolean;
  fecha_base: string | null;
  fecha_limite: string | null;
  dias_habiles_restantes: number | null;
  en_mora: boolean;
  dias_mora: number;
  costo_mora: number;
  cubierto: boolean;
}

export function estadoReemplazo(
  ap: Pick<AprendizDoc, 'estado' | 'fecha_fin_contrato' | 'fecha_retiro' | 'reemplazo'>,
  hoy: string,
  festivos: Set<string>,
  cfg: Pick<ConfigSenaDoc, 'dias_habiles_reemplazo' | 'smmlv' | 'plazo_reemplazo_calendario'>,
): EstadoReemplazoCalc {
  const vacio: EstadoReemplazoCalc = {
    aplica: false,
    fecha_base: null,
    fecha_limite: null,
    dias_habiles_restantes: null,
    en_mora: false,
    dias_mora: 0,
    costo_mora: 0,
    cubierto: false,
  };
  const rem = ap.reemplazo;
  if (rem && (rem.requerido === false || rem.estado === 'no_requiere')) return vacio;
  const fin = esIso(ap.fecha_fin_contrato) ? ap.fecha_fin_contrato : null;
  const retiro = esIso(ap.fecha_retiro) ? ap.fecha_retiro : null;
  let base: string | null = null;
  if (ap.estado === 'finalizado' || ap.estado === 'retirado') base = retiro ?? fin;
  else if (ap.estado === 'activo' && fin && fin < hoy) base = fin;
  if (!base) return vacio;
  const limite = cfg.plazo_reemplazo_calendario
    ? sumarDiasIso(base, cfg.dias_habiles_reemplazo)
    : sumarDiasHabilesIso(base, cfg.dias_habiles_reemplazo, festivos);
  const cubierto = rem?.estado === 'cubierto';
  const corte = cubierto ? (esIso(rem?.cubierto_en) ? rem!.cubierto_en! : limite) : hoy;
  const diasMora = corte > limite ? diasCalendarioEntreIso(limite, corte) : 0;
  return {
    aplica: true,
    fecha_base: base,
    fecha_limite: limite,
    dias_habiles_restantes: cubierto ? null : diasHabilesEntreIso(hoy, limite, festivos),
    en_mora: !cubierto && diasMora > 0,
    dias_mora: diasMora,
    costo_mora: Math.round((diasMora * cfg.smmlv) / 30),
    cubierto,
  };
}

export function proximaBitacoraIso(
  ap: Pick<AprendizDoc, 'estado' | 'ultima_bitacora' | 'fecha_inicio_productiva' | 'fecha_ingreso'>,
  meses: number,
): string | null {
  if (ap.estado !== 'activo' || meses <= 0) return null;
  const base = (esIso(ap.ultima_bitacora) && ap.ultima_bitacora) ||
    (esIso(ap.fecha_inicio_productiva) && ap.fecha_inicio_productiva) ||
    (esIso(ap.fecha_ingreso) && ap.fecha_ingreso) ||
    null;
  return base ? sumarMesesIso(base, meses) : null;
}

/** Etapa vigente hoy según las fechas (si están), o la registrada. */
export function etapaHoy(
  ap: Pick<AprendizDoc, 'etapa_actual' | 'fecha_inicio_productiva' | 'fecha_fin_lectiva' | 'fecha_inicio_lectiva'>,
  hoy: string,
): 'lectiva' | 'productiva' | null {
  if (esIso(ap.fecha_inicio_productiva) && ap.fecha_inicio_productiva <= hoy) return 'productiva';
  if (esIso(ap.fecha_inicio_lectiva) && ap.fecha_inicio_lectiva <= hoy) {
    if (!esIso(ap.fecha_fin_lectiva) || ap.fecha_fin_lectiva >= hoy) return 'lectiva';
  }
  return ap.etapa_actual ?? null;
}

/** Meses (enteros) que lleva el aprendiz desde el ingreso. */
export function mesesTranscurridos(ingreso: string | null, hoy: string): number | null {
  if (!esIso(ingreso)) return null;
  const [y1, m1, d1] = ingreso.split('-').map(Number);
  const [y2, m2, d2] = hoy.split('-').map(Number);
  let m = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1) m -= 1;
  return Math.max(0, m);
}

/** Lee la config guardada completando los valores por defecto. */
export function configConDefaults(doc: Partial<ConfigSenaDoc> | null | undefined): ConfigSenaDoc {
  const d = doc ?? {};
  const num = (v: unknown, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : def;
  };
  const cuotasDoc = (d.cuotas ?? null) as Record<string, Partial<CuotaEmpresaSena>> | null;
  const cuotas: Record<string, CuotaEmpresaSena> = {};
  const fuente = cuotasDoc ?? CONFIG_SENA_DEFAULT.cuotas;
  for (const [k, v] of Object.entries(fuente)) {
    cuotas[k] = {
      cuota: num(v?.cuota, 0),
      compensacion: num(v?.compensacion, 0),
      cupos_universitarios: num(v?.cupos_universitarios, 0),
    };
  }
  return {
    ...CONFIG_SENA_DEFAULT,
    ...d,
    cuotas,
    cupos_universitarios_unidad: d.cupos_universitarios_unidad ?? {},
    smmlv: num(d.smmlv, CONFIG_SENA_DEFAULT.smmlv),
    porcentaje_lectiva: num(d.porcentaje_lectiva, CONFIG_SENA_DEFAULT.porcentaje_lectiva),
    meses_alerta_fin: num(d.meses_alerta_fin, CONFIG_SENA_DEFAULT.meses_alerta_fin),
    dias_habiles_reemplazo: num(d.dias_habiles_reemplazo, CONFIG_SENA_DEFAULT.dias_habiles_reemplazo),
    plazo_reemplazo_calendario: d.plazo_reemplazo_calendario === true,
    meses_bitacora: num(d.meses_bitacora, CONFIG_SENA_DEFAULT.meses_bitacora),
    meses_recontacto_bolsa: num(d.meses_recontacto_bolsa, CONFIG_SENA_DEFAULT.meses_recontacto_bolsa),
    dias_inicio_pronto: num(d.dias_inicio_pronto, CONFIG_SENA_DEFAULT.dias_inicio_pronto),
    dias_alerta_convenio: num(d.dias_alerta_convenio, CONFIG_SENA_DEFAULT.dias_alerta_convenio),
    correos_analistas: Array.isArray(d.correos_analistas) ? d.correos_analistas : [],
    texto_no_viable: String(d.texto_no_viable ?? '').trim() || CONFIG_SENA_DEFAULT.texto_no_viable,
  };
}

/** Cuota total (cuota + compensación) de una empresa; tolera LAP/SLP. */
export function cuotaDe(cfg: ConfigSenaDoc, empresa: string): CuotaEmpresaSena {
  const alias: Record<string, string> = { SLP: 'LAP', LAP: 'SLP' };
  return (
    cfg.cuotas[empresa] ??
    cfg.cuotas[alias[empresa] ?? ''] ?? { cuota: 0, compensacion: 0, cupos_universitarios: 0 }
  );
}

export function salariosAprendiz(cfg: Pick<ConfigSenaDoc, 'smmlv' | 'porcentaje_lectiva'>) {
  return {
    lectiva: Math.round((cfg.smmlv * cfg.porcentaje_lectiva) / 100),
    productiva: Math.round(cfg.smmlv),
  };
}

/** Normaliza texto para búsquedas (sin tildes, minúsculas). */
export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
