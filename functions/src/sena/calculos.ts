import {
  ConfigSena,
  diasCalendarioEntreIso,
  diasHabilesEntreIso,
  fechaDesdeIso,
  isoBogota,
  sumarDiasHabilesIso,
} from './comun';

/**
 * Meses de mora que cobra el SENA: el cobro es MENSUAL por cada aprendiz que
 * falte (Karen 09-dic), así que cada mes que empieza cuenta completo (día 1
 * de mora = 1 mes). Estimado conservador para prevenir la mora.
 */
export function mesesDeMora(diasMora: number): number {
  return diasMora > 0 ? Math.ceil(diasMora / 30) : 0;
}

/**
 * Módulo SENA · cálculos de reemplazo y mora (espejo de src/utils/sena.ts).
 *
 * Guía Karen, paso 9: cuando un aprendiz termina (fin de contrato, renuncia,
 * terminación) la empresa tiene N días hábiles (20 por defecto) para contratar
 * el reemplazo; después de ese plazo queda en MORA con el SENA y se muestran los
 * días y el costo: 1 SMMLV por cada mes de mora (cobro mensual por aprendiz).
 */

export interface EstadoReemplazo {
  /** El aprendiz ya salió (o su contrato venció) y su cupo necesita reemplazo. */
  aplica: boolean;
  /** Fecha desde la que corre el plazo (retiro o fin de contrato). */
  fecha_base: string | null;
  /** Último día hábil para contratar el reemplazo. */
  fecha_limite: string | null;
  /** Días hábiles que faltan hasta el límite (negativo si ya pasó). */
  dias_habiles_restantes: number | null;
  en_mora: boolean;
  /** Días calendario desde el día siguiente al límite. */
  dias_mora: number;
  /** Meses que se cobran (cada mes iniciado cuenta completo). */
  meses_mora: number;
  /** meses_mora × SMMLV. */
  costo_mora: number;
  cubierto: boolean;
}

export function sumarMesesIso(iso: string, meses: number): string {
  const d = fechaDesdeIso(iso);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + meses);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return isoBogota(d);
}

/**
 * Fin de contrato a partir del ingreso y los meses: el día anterior al
 * aniversario. Si el aniversario no existe en ese mes (ingreso 31-ago + 6 meses),
 * el contrato termina el último día del mes (28/29-feb), no un día antes.
 */
export function fechaFinContratoIso(ingresoIso: string, meses: number): string {
  const aniversario = sumarMesesIso(ingresoIso, meses);
  if (Number(aniversario.slice(8, 10)) < Number(ingresoIso.slice(8, 10))) return aniversario;
  const fin = fechaDesdeIso(aniversario);
  fin.setUTCDate(fin.getUTCDate() - 1);
  return isoBogota(fin);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (v: unknown): string | null => (typeof v === 'string' && ISO.test(v) ? v : null);

export function estadoReemplazo(
  ap: Record<string, unknown>,
  hoyIso: string,
  festivos: Set<string>,
  cfg: Pick<ConfigSena, 'dias_habiles_reemplazo' | 'smmlv'>,
): EstadoReemplazo {
  const vacio: EstadoReemplazo = {
    aplica: false,
    fecha_base: null,
    fecha_limite: null,
    dias_habiles_restantes: null,
    en_mora: false,
    dias_mora: 0,
    meses_mora: 0,
    costo_mora: 0,
    cubierto: false,
  };
  const rem = (ap.reemplazo ?? {}) as Record<string, unknown>;
  if (rem.requerido === false || rem.estado === 'no_requiere') return vacio;

  const estado = String(ap.estado ?? '');
  const fin = iso(ap.fecha_fin_contrato);
  const retiro = iso(ap.fecha_retiro);
  let base: string | null = null;
  if (estado === 'finalizado' || estado === 'retirado') base = retiro ?? fin;
  else if (estado === 'activo' && fin && fin < hoyIso) base = fin; // venció sin cerrarse
  if (!base) return vacio;

  const limite = sumarDiasHabilesIso(base, cfg.dias_habiles_reemplazo, festivos);
  const cubiertoEn = iso(rem.cubierto_en);
  const cubierto = rem.estado === 'cubierto';
  const corte = cubierto ? cubiertoEn ?? limite : hoyIso;
  const diasMora = corte > limite ? diasCalendarioEntreIso(limite, corte) : 0;
  return {
    aplica: true,
    fecha_base: base,
    fecha_limite: limite,
    dias_habiles_restantes: cubierto ? null : diasHabilesEntreIso(hoyIso, limite, festivos),
    en_mora: !cubierto && diasMora > 0,
    dias_mora: diasMora,
    meses_mora: mesesDeMora(diasMora),
    costo_mora: Math.round(mesesDeMora(diasMora) * cfg.smmlv),
    cubierto,
  };
}

/** Próxima bitácora / seguimiento: la última registrada (o el inicio de la etapa productiva) + N meses. */
export function proximaBitacoraIso(ap: Record<string, unknown>, mesesBitacora: number): string | null {
  if (String(ap.estado ?? '') !== 'activo') return null;
  const ultima = iso(ap.ultima_bitacora);
  const base = ultima ?? iso(ap.fecha_inicio_productiva) ?? iso(ap.fecha_ingreso);
  if (!base || mesesBitacora <= 0) return null;
  return sumarMesesIso(base, mesesBitacora);
}
