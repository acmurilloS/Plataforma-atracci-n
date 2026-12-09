import { db } from '../utils/admin';
import { envolverMarca, escapeHtml } from '../notificaciones/plantillasMensajes';

/**
 * Módulo SENA · utilidades compartidas por las Cloud Functions del módulo.
 *
 * Guía Karen (dic-2026) + reunión 09-nov: las empresas deben cumplir una cuota
 * de aprendices (SENA y universitarios). El control es 100% de las analistas de
 * Atracción; Gestión Humana no revisa condiciones.
 */

export const APP_URL = 'https://ptm-atraccion.web.app';
export const FROM_SENA = 'Plataforma de Atracción Equitel <Steve-noresponder@equitel.com.co>';

/** Roles con control total del módulo (las analistas de Atracción + coordinación). */
export const ROLES_SENA = ['analista', 'coordinador', 'admin'];

/**
 * Prefijo del consecutivo de aprendices por empresa: AP-ET-n, AP-CU-n, AP-IG-n,
 * AP-LT-n (hoja "Consecutivos" del indicador). LAP aparece como LAP o SLP según
 * el catálogo, por eso van los dos.
 */
export const PREFIJO_EMPRESA_AP: Record<string, string> = {
  EQT: 'ET',
  CUM: 'CU',
  ING: 'IG',
  LAP: 'LT',
  SLP: 'LT',
};

/** El número es GLOBAL (no por empresa), como en la hoja: AP-CU-202 → 203 sigue. */
export function formatearConsecutivoAprendiz(empresaCodigo: string, numero: number): string {
  const pref = PREFIJO_EMPRESA_AP[empresaCodigo] ?? empresaCodigo.slice(0, 2);
  return `AP-${pref}-${numero}`;
}

/** Número de un consecutivo AP-XX-n (o null si no tiene ese formato). */
export function numeroDeConsecutivoAprendiz(consecutivo: string): number | null {
  const m = /^AP-[A-Z]{1,4}-(\d+)$/.exec(String(consecutivo ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** Último número usado en la hoja del indicador antes de la plataforma (AP-CU-202). */
export const CONSECUTIVO_AP_INICIAL = 202;

export interface CuotaEmpresaSena {
  cuota: number;
  compensacion: number;
  cupos_universitarios: number;
}

/** Analista que maneja el módulo SENA (Karen 09-dic: hoy Catalina y Camila; cambia). */
export interface AnalistaSena {
  uid: string;
  nombre: string;
  email: string;
}

export interface ConfigSena {
  /** Cuota por empresa; los cupos universitarios van POR EMPRESA (Karen 09-dic). */
  cuotas: Record<string, CuotaEmpresaSena>;
  smmlv: number;
  porcentaje_lectiva: number;
  meses_alerta_fin: number;
  /** Plazo en días HÁBILES (con festivos) para contratar el reemplazo. */
  dias_habiles_reemplazo: number;
  meses_bitacora: number;
  meses_recontacto_bolsa: number;
  /**
   * Aviso de inicio para la bolsa (Karen 09-dic: alertas a los 90 y a los 30
   * días). `dias_aviso_inicio` es el primer aviso; `dias_inicio_pronto` el
   * segundo, y además: quien puede iniciar dentro de ese plazo entra directo
   * al proceso; si inicia después, queda en la bolsa.
   */
  dias_aviso_inicio: number;
  dias_inicio_pronto: number;
  dias_alerta_convenio: number;
  /** Analistas que manejan SENA: reciben las alertas y se les reparten las solicitudes. */
  analistas_sena: AnalistaSena[];
  consecutivo_inicial: number;
  texto_no_viable: string;
}

export const TEXTO_NO_VIABLE_DEFAULT =
  'Gracias por tu interés en hacer tu práctica con la Organización Equitel. Por ahora solo ' +
  'vinculamos aprendices que estén en formación y bajo la modalidad de contrato de aprendizaje, por lo que en este momento ' +
  'no es viable continuar con tu postulación. Guardamos tus datos y podríamos tenerte en cuenta ' +
  'en el futuro para otros proyectos.';

/** Cuotas de la guía de Karen (total 37); universitarios: CUM 4, EQT 3, ING 1, LAP 0. */
export const CUOTAS_SENA_DEFAULT: Record<string, CuotaEmpresaSena> = {
  CUM: { cuota: 18, compensacion: 0, cupos_universitarios: 4 },
  EQT: { cuota: 13, compensacion: 0, cupos_universitarios: 3 },
  ING: { cuota: 4, compensacion: 0, cupos_universitarios: 1 },
  LAP: { cuota: 2, compensacion: 0, cupos_universitarios: 0 },
};

export const CONFIG_SENA_DEFAULT: ConfigSena = {
  cuotas: CUOTAS_SENA_DEFAULT,
  smmlv: 1_750_905,
  porcentaje_lectiva: 75,
  meses_alerta_fin: 3,
  dias_habiles_reemplazo: 20,
  meses_bitacora: 3,
  meses_recontacto_bolsa: 3,
  dias_aviso_inicio: 90,
  dias_inicio_pronto: 30,
  dias_alerta_convenio: 60,
  analistas_sena: [],
  consecutivo_inicial: CONSECUTIVO_AP_INICIAL,
  texto_no_viable: TEXTO_NO_VIABLE_DEFAULT,
};

/**
 * Lap Technologies aparece en el catálogo como SLP y en la guía/hoja como LAP:
 * para cuotas y conteos se tratan como la MISMA empresa (clave LAP).
 */
export function claveCuotaEmpresa(codigo: string): string {
  return codigo === 'SLP' ? 'LAP' : codigo;
}

const num = (v: unknown, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
};

export async function leerConfigSena(): Promise<ConfigSena> {
  const snap = await db.collection('sena_config').doc('general').get();
  const d = (snap.data() ?? {}) as Record<string, unknown>;
  const cuotasRaw = (d.cuotas ?? CUOTAS_SENA_DEFAULT) as Record<string, Record<string, unknown>>;
  const cuotas: Record<string, CuotaEmpresaSena> = {};
  for (const [k, v] of Object.entries(cuotasRaw)) {
    const clave = claveCuotaEmpresa(k);
    // Si quedaron las dos claves (LAP y SLP), gana la del catálogo (SLP).
    if (cuotas[clave] && k !== 'SLP') continue;
    cuotas[clave] = {
      cuota: num(v?.cuota, 0),
      compensacion: num(v?.compensacion, 0),
      cupos_universitarios: num(v?.cupos_universitarios, 0),
    };
  }
  const analistas = Array.isArray(d.analistas_sena)
    ? (d.analistas_sena as Record<string, unknown>[])
        .map((a) => ({
          uid: String(a?.uid ?? '').trim(),
          nombre: String(a?.nombre ?? '').trim(),
          email: String(a?.email ?? '').trim().toLowerCase(),
        }))
        .filter((a) => a.uid)
    : [];
  return {
    cuotas,
    smmlv: num(d.smmlv, CONFIG_SENA_DEFAULT.smmlv),
    porcentaje_lectiva: num(d.porcentaje_lectiva, CONFIG_SENA_DEFAULT.porcentaje_lectiva),
    meses_alerta_fin: num(d.meses_alerta_fin, CONFIG_SENA_DEFAULT.meses_alerta_fin),
    dias_habiles_reemplazo: num(d.dias_habiles_reemplazo, CONFIG_SENA_DEFAULT.dias_habiles_reemplazo),
    meses_bitacora: num(d.meses_bitacora, CONFIG_SENA_DEFAULT.meses_bitacora),
    meses_recontacto_bolsa: num(d.meses_recontacto_bolsa, CONFIG_SENA_DEFAULT.meses_recontacto_bolsa),
    dias_aviso_inicio: num(d.dias_aviso_inicio, CONFIG_SENA_DEFAULT.dias_aviso_inicio),
    dias_inicio_pronto: num(d.dias_inicio_pronto, CONFIG_SENA_DEFAULT.dias_inicio_pronto),
    dias_alerta_convenio: num(d.dias_alerta_convenio, CONFIG_SENA_DEFAULT.dias_alerta_convenio),
    analistas_sena: analistas,
    consecutivo_inicial: num(d.consecutivo_inicial, CONSECUTIVO_AP_INICIAL),
    texto_no_viable: String(d.texto_no_viable ?? '').trim() || TEXTO_NO_VIABLE_DEFAULT,
  };
}

/**
 * Destinatarios de las alertas del módulo: las analistas SENA configuradas en
 * el panel; si no hay, las coordinadoras activas (para no perder avisos).
 */
export async function correosAlertasSena(cfg?: ConfigSena): Promise<string[]> {
  const c = cfg ?? (await leerConfigSena());
  // El correo se toma del usuario (no del texto guardado en la config): así
  // sigue al día y la config no puede desviar alertas a correos ajenos.
  const usuarios = await Promise.all(c.analistas_sena.map((a) => db.collection('usuarios').doc(a.uid).get()));
  const propios = usuarios
    .map((u) => (u.data() ?? {}) as Record<string, unknown>)
    .filter((u) => u.activo !== false)
    .map((u) => String(u.email ?? '').trim())
    .filter((e) => /@/.test(e));
  if (propios.length) return [...new Set(propios)];
  const us = await db.collection('usuarios').where('rol', '==', 'coordinador').get();
  return us.docs
    .map((u) => u.data() as Record<string, unknown>)
    .filter((u) => u.activo !== false)
    .map((u) => String(u.email ?? '').trim())
    .filter((e) => /@/.test(e));
}

// ── Fechas (zona Bogotá) y días hábiles ──────────────────────────────────────

/** 'yyyy-MM-dd' de una fecha en hora de Bogotá (UTC-5, sin horario de verano). */
export function isoBogota(d: Date): string {
  const b = new Date(d.getTime() - 5 * 3600 * 1000);
  return b.toISOString().slice(0, 10);
}

/** Date a mediodía de Bogotá para un 'yyyy-MM-dd' (evita saltos de día). */
export function fechaDesdeIso(iso: string): Date {
  return new Date(`${iso}T12:00:00-05:00`);
}

export async function cargarFestivos(): Promise<Set<string>> {
  const s = await db.collection('festivos').get();
  return new Set(s.docs.map((d) => d.id));
}

function esHabil(iso: string, festivos: Set<string>): boolean {
  const dia = fechaDesdeIso(iso).getUTCDay();
  return dia !== 0 && dia !== 6 && !festivos.has(iso);
}

function sumarDiasIso(iso: string, n: number): string {
  const d = fechaDesdeIso(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoBogota(d);
}

/** Fecha que resulta de sumar `n` días hábiles (lun-vie, sin festivos) a `desde`. */
export function sumarDiasHabilesIso(desdeIso: string, n: number, festivos: Set<string>): string {
  let iso = desdeIso;
  let restantes = n;
  while (restantes > 0) {
    iso = sumarDiasIso(iso, 1);
    if (esHabil(iso, festivos)) restantes -= 1;
  }
  return iso;
}

/** Días hábiles en el intervalo (desde, hasta]. Negativo si hasta < desde. */
export function diasHabilesEntreIso(desdeIso: string, hastaIso: string, festivos: Set<string>): number {
  if (hastaIso === desdeIso) return 0;
  const signo = hastaIso > desdeIso ? 1 : -1;
  let iso = desdeIso;
  let c = 0;
  let guard = 0;
  while (iso !== hastaIso && guard < 4000) {
    iso = sumarDiasIso(iso, signo);
    if (esHabil(iso, festivos)) c += 1;
    guard += 1;
  }
  return c * signo;
}

/** Días calendario entre dos 'yyyy-MM-dd' (hasta − desde). */
export function diasCalendarioEntreIso(desdeIso: string, hastaIso: string): number {
  return Math.round(
    (fechaDesdeIso(hastaIso).getTime() - fechaDesdeIso(desdeIso).getTime()) / 86_400_000,
  );
}

export function tsAIso(v: unknown): string | null {
  const t = v as { toDate?: () => Date } | null | undefined;
  if (t && typeof t.toDate === 'function') return isoBogota(t.toDate());
  return null;
}

// ── Correos ─────────────────────────────────────────────────────────────────

/** Envuelve un cuerpo en la pieza de marca, con un saludo opcional. */
export function htmlSena(cuerpo: string, preheader?: string): string {
  return envolverMarca(cuerpo, { preheader });
}

export const esc = escapeHtml;

export function botonHtml(href: string, texto: string): string {
  return `<p style="margin:22px 0;"><a href="${esc(href)}" style="background:#be1e0d;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600;display:inline-block;">${esc(texto)}</a></p>`;
}

export function formatearCOP(v: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Math.round(v));
}

export function formatearFechaCorta(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** Nombre legible del usuario (usuarios/{uid}). */
export async function nombreUsuario(uid: string): Promise<{ nombre: string; email: string }> {
  if (!uid) return { nombre: '', email: '' };
  const u = await db.collection('usuarios').doc(uid).get();
  const d = (u.data() ?? {}) as Record<string, unknown>;
  const nombre = `${String(d.nombre ?? '').trim()} ${String(d.apellido ?? '').trim()}`.trim();
  return { nombre: nombre || String(d.email ?? ''), email: String(d.email ?? '').trim() };
}
