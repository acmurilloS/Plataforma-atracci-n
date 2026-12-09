import type { Timestamp } from 'firebase/firestore';

/**
 * Módulo SENA · tipos de las colecciones del módulo (docs/modulo-sena.md).
 *
 *  - `aprendices/{id}`: seguimiento del contrato de cada aprendiz (SENA o
 *    universitario). Nace al contratar desde una solicitud de aprendiz
 *    (`post_{postulacionId}`) o lo registran / importan las analistas.
 *    Subcolección `historial` (solo se agrega).
 *  - `instituciones/{id}`: base de instituciones con convenio, programas
 *    avalados y contacto para avales.
 *  - `sena_config/general`: cuotas por empresa, SMMLV y plazos (editable por
 *    las analistas). `sena_config/resumen_publico`: totales sin PII (servidor).
 *
 * Las FECHAS de estas colecciones se guardan como texto 'yyyy-MM-dd' (día
 * calendario en Bogotá): así el cálculo de etapas, plazos y mora no depende de
 * zonas horarias y la importación del Excel del indicador es directa.
 */

export type TipoAprendiz = 'sena' | 'universitario';
export type EtapaAprendiz = 'lectiva' | 'productiva';
export type EstadoAprendiz = 'activo' | 'finalizado' | 'retirado';
export type MotivoRetiroAprendiz =
  | 'fin_contrato'
  | 'renuncia'
  | 'mal_desempeno'
  | 'incumplimiento'
  | 'otro';
export type EstadoReemplazo = 'pendiente' | 'en_proceso' | 'cubierto' | 'no_requiere';

export const TIPO_APRENDIZ_LABEL: Record<TipoAprendiz, string> = {
  sena: 'SENA',
  universitario: 'Universitario',
};
export const ETAPA_LABEL: Record<string, string> = {
  lectiva: 'Lectiva',
  productiva: 'Productiva',
  cualquiera: 'Lectiva o productiva',
};
export const ESTADO_APRENDIZ_LABEL: Record<EstadoAprendiz, string> = {
  activo: 'Activo',
  finalizado: 'Finalizado',
  retirado: 'Retirado',
};
export const MOTIVO_RETIRO_LABEL: Record<MotivoRetiroAprendiz, string> = {
  fin_contrato: 'Fin de contrato',
  renuncia: 'Renuncia',
  mal_desempeno: 'Terminación por mal desempeño',
  incumplimiento: 'Terminación por incumplimiento',
  otro: 'Otro',
};
export const ESTADO_REEMPLAZO_LABEL: Record<EstadoReemplazo, string> = {
  pendiente: 'Reemplazo pendiente',
  en_proceso: 'Reemplazo en proceso',
  cubierto: 'Reemplazo contratado',
  no_requiere: 'No requiere reemplazo',
};
export const MOTIVO_SOLICITUD_LABEL: Record<string, string> = {
  reemplazo: 'Reemplazo',
  cupo_nuevo: 'Cupo nuevo',
  compensacion: 'Compensación de cuota',
};
export const MODALIDAD_LABEL: Record<string, string> = {
  contrato_aprendizaje: 'Contrato de aprendizaje',
  pasantia: 'Pasantía',
  proyecto_productivo: 'Proyecto productivo',
  vinculacion_laboral: 'Vinculación laboral',
};
export const ESTADO_FORMACION_LABEL: Record<string, string> = {
  estudiando: 'Estudiando',
  terminado: 'Ya terminó la formación',
};
export const NIVEL_FORMACION_LABEL: Record<string, string> = {
  tecnico: 'Técnico',
  tecnologo: 'Tecnólogo',
  profesional: 'Profesional (universitario)',
  otro: 'Otro',
};

export interface ContactoSena {
  nombre: string;
  cargo?: string;
  telefono: string;
  correo: string;
}

export interface ReemplazoAprendiz {
  requerido: boolean;
  estado: EstadoReemplazo;
  vacante_id?: string | null;
  vacante_consecutivo?: string | null;
  aprendiz_id?: string | null;
  aprendiz_nombre?: string | null;
  /** Fecha de ingreso del reemplazo ('yyyy-MM-dd'): cierra la mora. */
  cubierto_en?: string | null;
}

export interface AprendizDoc {
  id: string;
  origen: 'plataforma' | 'manual' | 'importacion';
  nombre_completo: string;
  documento_tipo: string | null;
  documento_numero: string | null;
  email: string;
  telefono: string;
  tipo_aprendiz: TipoAprendiz;
  /** Empresa que CONTRATA (la que cumple la cuota ante el SENA). */
  empresa_codigo: string;
  empresa_nombre: string;
  /** Empresa donde presta el servicio (Tetris): puede ser otra. */
  empresa_servicio_codigo: string;
  empresa_servicio_nombre: string;
  sede_codigo: string;
  sede_nombre: string;
  unidad_id: string;
  unidad_nombre: string;
  lider_uid: string;
  lider_nombre: string;
  analista_uid: string | null;
  analista_nombre: string | null;
  institucion_id: string | null;
  institucion_nombre: string;
  programa: string;
  ficha: string;
  nivel_formacion: string;
  etapa_actual: EtapaAprendiz | null;
  fecha_inicio_lectiva: string | null;
  fecha_fin_lectiva: string | null;
  fecha_inicio_productiva: string | null;
  fecha_fin_productiva: string | null;
  fecha_ingreso: string | null;
  fecha_ingreso_origen?: 'vinculacion' | 'manual' | null;
  meses_contrato: number | null;
  fecha_fin_contrato: string | null;
  fecha_fin_origen?: 'calculada' | 'manual' | null;
  estado: EstadoAprendiz;
  fecha_retiro: string | null;
  motivo_retiro: MotivoRetiroAprendiz | null;
  observacion_retiro: string;
  reemplazo: ReemplazoAprendiz | null;
  reemplaza_a_nombre: string;
  reemplaza_aprendiz_id: string | null;
  /** Observación del Tetris: qué cupo cubre (p. ej. "cupo de posventa"). */
  cupo_cubre: string;
  tutor: ContactoSena | null;
  contacto_aval: ContactoSena | null;
  instructor: ContactoSena | null;
  salario: number | null;
  vacante_id: string | null;
  vacante_consecutivo: string;
  postulacion_id: string | null;
  candidato_id: string | null;
  ultima_bitacora: string | null;
  recordatorio_reemplazo_enviado_en: Timestamp | null;
  observaciones?: string;
  creado_en?: Timestamp;
  creado_por?: string;
  actualizado_en?: Timestamp;
  actualizado_por?: string;
}

export type TipoHistorialAprendiz =
  | 'ingreso'
  | 'observacion'
  | 'bitacora'
  | 'cambio'
  | 'cambio_etapa'
  | 'terminacion'
  | 'recordatorio_lider'
  | 'reemplazo_solicitado'
  | 'reemplazo_cubierto'
  | 'envio_institucion'
  | 'importacion';

export interface HistorialAprendizDoc {
  id: string;
  tipo: TipoHistorialAprendiz;
  texto: string;
  fecha?: string | null;
  creado_en: Timestamp | null;
  creado_por: string;
  creado_por_nombre?: string;
}

export interface ProgramaAvalado {
  nombre: string;
  nivel?: string;
}

export interface InstitucionDoc {
  id: string;
  nombre: string;
  tipo: TipoAprendiz;
  nit?: string;
  ciudad?: string;
  activa: boolean;
  convenio_vigente: boolean;
  convenio_inicio: string | null;
  convenio_vence: string | null;
  convenio_url: string | null;
  convenio_nombre_archivo?: string | null;
  programas: ProgramaAvalado[];
  contacto_aval: ContactoSena | null;
  otros_contactos?: ContactoSena[];
  observaciones: string;
  creado_en?: Timestamp;
  creado_por?: string;
}

export interface CuotaEmpresaSena {
  cuota: number;
  /** Cupos extra por compensación de moras (se suman a la cuota). */
  compensacion: number;
  cupos_universitarios: number;
}

export interface CambioCuotaSena {
  fecha: string;
  empresa_codigo: string;
  antes: CuotaEmpresaSena | null;
  despues: CuotaEmpresaSena;
  motivo: string;
  por_nombre: string;
}

/** Analista que maneja SENA (Karen 09-dic: hoy Catalina y Camila; se cambia en Configuración). */
export interface AnalistaSenaCfg {
  uid: string;
  nombre: string;
  email: string;
}

export interface ConfigSenaDoc {
  id?: string;
  /** Cuota por empresa; los cupos universitarios van por EMPRESA (Karen 09-dic). */
  cuotas: Record<string, CuotaEmpresaSena>;
  smmlv: number;
  porcentaje_lectiva: number;
  meses_alerta_fin: number;
  /** Días HÁBILES (con festivos) para contratar el reemplazo antes de la mora. */
  dias_habiles_reemplazo: number;
  meses_bitacora: number;
  meses_recontacto_bolsa: number;
  /** Primer aviso de inicio para la bolsa (días antes de la fecha de inicio). */
  dias_aviso_inicio: number;
  /** Segundo aviso; quien puede iniciar dentro de este plazo entra directo al proceso. */
  dias_inicio_pronto: number;
  dias_alerta_convenio: number;
  /** Reciben las alertas y se les reparten las solicitudes nuevas. */
  analistas_sena: AnalistaSenaCfg[];
  consecutivo_inicial: number;
  texto_no_viable: string;
  historial_cuotas?: CambioCuotaSena[];
}

export interface ResumenPublicoSena {
  id?: string;
  empresas: Record<
    string,
    {
      cuota: number;
      activos: number;
      faltan: number;
      cupos_universitarios: number;
      universitarios: number;
      cupos_universitarios_abiertos: number;
    }
  >;
  unidades: Record<
    string,
    { unidad_nombre: string; empresa_codigo: string; activos: number; universitarios: number }
  >;
}

/** Perfil que el aprendiz llena en el registro público (vive en candidatos/{id}.perfil_aprendiz). */
export interface PerfilAprendiz {
  tipo: TipoAprendiz;
  institucion_id: string | null;
  institucion_nombre: string;
  programa: string;
  nivel_formacion: string;
  ficha: string;
  estado_formacion: string;
  etapa: string;
  modalidad: string;
  fecha_disponibilidad: string;
  instructor: ContactoSena | null;
  contacto_aval: ContactoSena | null;
  ciudad_residencia?: string;
  registrado_en?: Timestamp;
}

export type EstadoBolsaAprendiz = 'disponible' | 'futuro' | 'en_proceso' | 'no_viable' | 'vinculado' | 'descartado';

export const ESTADO_BOLSA_LABEL: Record<EstadoBolsaAprendiz, string> = {
  disponible: 'Disponible',
  futuro: 'Inicia más adelante',
  en_proceso: 'En proceso',
  no_viable: 'No viable',
  vinculado: 'Vinculado',
  descartado: 'Descartado',
};

export interface BolsaAprendiz {
  estado: EstadoBolsaAprendiz;
  motivo?: string;
  fecha_disponibilidad?: string;
  proximo_recontacto?: string | null;
  ultimo_aviso?: string | null;
}

/** Valores por defecto (espejo de functions/src/sena/comun.ts). */
export const CONFIG_SENA_DEFAULT: ConfigSenaDoc = {
  cuotas: {
    CUM: { cuota: 18, compensacion: 0, cupos_universitarios: 4 },
    EQT: { cuota: 13, compensacion: 0, cupos_universitarios: 3 },
    ING: { cuota: 4, compensacion: 0, cupos_universitarios: 1 },
    LAP: { cuota: 2, compensacion: 0, cupos_universitarios: 0 },
  },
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
  consecutivo_inicial: 202,
  texto_no_viable:
    'Gracias por tu interés en hacer tu práctica con la Organización Equitel. Por ahora solo ' +
    'vinculamos aprendices que estén en formación y bajo la modalidad de contrato de aprendizaje, por lo que en este momento ' +
    'no es viable continuar con tu postulación. Guardamos tus datos y podríamos tenerte en cuenta ' +
    'en el futuro para otros proyectos.',
};
