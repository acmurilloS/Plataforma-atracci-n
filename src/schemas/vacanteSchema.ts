import { z } from 'zod';
import type { Timestamp } from 'firebase/firestore';
import { codigoEmpresaSede, criticidad, estadoVacante, tipoMovimiento, tipoSolicitud } from './enums';
import type { CamposAuditoria } from './auditoria';

export const vacanteInputSchema = z.object({
  empresa_codigo: codigoEmpresaSede,
  empresa_nombre: z.string().min(1),
  sede_codigo: codigoEmpresaSede,
  sede_nombre: z.string().min(1),
  unidad_id: z.string().min(1, 'Selecciona una unidad'),
  unidad_nombre: z.string().min(1),
  cargo_id: z.string().min(1, 'Selecciona un cargo'),
  cargo_nombre: z.string().min(1),
  cargo_criticidad_al_crear: criticidad,

  criticidad,
  tipo_solicitud: tipoSolicitud,
  /**
   * Si tipo_solicitud == 'reemplazo_indefinido', nombre de la persona que
   * sale. Permite a GH cruzar contra el control de planta y validar bajas.
   * Vacío si la vacante es aumento o temporal.
   */
  reemplaza_a_nombre: z.string().max(120).default(''),
  /**
   * Reemplazo (reu Karen + Diego 08-oct): cargo que tenía la persona que sale
   * (del catálogo) y si el nuevo integrante entra con sus mismas condiciones. Si
   * cambia el cargo o las condiciones, la solicitud EXIGE el aval (ver
   * utils/avalSolicitud.ts). Vacíos/null en las vacantes de antes de este cambio.
   */
  reemplaza_a_cargo_id: z.string().max(120).default(''),
  reemplaza_a_cargo_nombre: z.string().max(160).default(''),
  reemplazo_mismas_condiciones: z.boolean().nullable().default(null),
  /**
   * Si tipo_solicitud == 'necesidad_temporal', meses estimados de la
   * cobertura (1–36). null en los otros tipos.
   */
  temporalidad_meses: z
    .union([z.number().int().min(1).max(36), z.null()])
    .default(null),
  /**
   * Detalle libre de la necesidad temporal (proyecto, pico, cobertura).
   * Vacío si la vacante no es temporal.
   */
  temporalidad_descripcion: z.string().max(500).default(''),
  justificacion: z
    .string()
    .min(20, 'La justificación debe tener al menos 20 caracteres')
    .max(2000, 'Máximo 2000 caracteres'),

  salario_base: z
    .number({
      required_error: 'Ingresa el salario base',
      invalid_type_error: 'Ingresa un valor numérico',
    })
    .positive('El salario debe ser mayor a 0')
    .max(100_000_000, 'Valor fuera de rango'),
  /** Concepto / resumen de la comisión para el candidato (texto libre de siempre). */
  comisiones_texto: z.string().max(1500).default(''),
  /**
   * Comisiones estructuradas (reu Karen 16-sep): Cultura y Desarrollo necesita
   * saber si es por presupuesto o por indicadores, cuál, cómo se mide y si
   * aplica bolsa. null = vacante anterior a este cambio (sin clasificar).
   * Ver src/utils/comisiones.ts.
   */
  comision_tipo: z.enum(['ninguna', 'presupuesto', 'indicadores', 'mixta']).nullable().default(null),
  comision_base: z.string().max(3000, 'Máximo 3.000 caracteres.').default(''),
  comision_medicion: z.string().max(3000, 'Máximo 3.000 caracteres: resume la tabla o deja solo los rangos.').default(''),
  comision_aplica_bolsa: z.boolean().default(false),
  comision_bolsa_detalle: z.string().max(300).default(''),
  rodamiento: z.boolean().default(false),
  /** Valor del auxilio de rodamiento (lista de Karen o texto libre). Vacío / "No aplica" = sin rodamiento. */
  rodamiento_valor: z.string().max(120).default(''),
  /** Horario y tipo de contrato: se prellenan (y bloquean) al enviar las
   *  condiciones laborales al candidato, para que la analista no los edite; los
   *  define quien crea la vacante (reu 18-ago). Opcionales por retro-compat. */
  horario_laboral: z.string().max(200).default(''),
  tipo_contrato: z.enum(['indefinido', 'temporal']).default('indefinido'),
  tiempo_contrato: z.string().max(60).default(''),
  /**
   * Garantizado (reu 08-oct): Diego pidió el desglose automático. Se captura el
   * TOTAL mensual garantizado (incluye el básico) y su duración; la plataforma
   * calcula básico + diferencia "no prestacional" (utils/garantizado.ts).
   * null = no aplica o vacante anterior (que solo tiene `garantizado_texto`).
   */
  garantizado_total_mes: z.number().positive().max(100_000_000).nullable().default(null),
  garantizado_duracion: z.string().max(80).default(''),
  /** Observaciones del garantizado (y el texto libre de las vacantes viejas). */
  garantizado_texto: z.string().max(500).default(''),
  en_banda: z.boolean().nullable(),
  sin_banda_validada: z.boolean().default(false),
  requiere_validacion_gh: z.boolean().default(false),

  /**
   * URL del aval en Drive (webViewLink). NO obligatorio al crear la vacante —
   * si el líder no lo tiene firmado al momento, la solicitud queda con flag
   * `aval_pendiente=true` y Karen/Maribel la gestionan. Decisión de producto:
   * desbloquear al líder es prioridad sobre forzar aval previo.
   */
  aval_url: z
    .union([z.string().url(), z.literal('')])
    .default(''),
  /**
   * ID del archivo en Google Drive — habilita preview embebido vía iframe.
   * Opcional para tolerar avales viejos que aún están en Firebase Storage.
   */
  aval_drive_file_id: z.string().default(''),
  /**
   * True cuando el líder envía sin haber adjuntado el aval. GH/Coord lo ve
   * desde Aprobaciones y puede pedirlo después o adjuntarlo en nombre del líder.
   */
  aval_pendiente: z.boolean().default(false),
  /**
   * El líder marca que este cargo NO requiere aval (ej. reemplazo): así la
   * vacante no aparece como "aval pendiente" en Aprobaciones aunque no tenga PDF.
   * Excluyente con aval_pendiente (si no requiere, no está pendiente).
   */
  aval_no_requiere: z.boolean().default(false),

  /**
   * Movimiento interno (reu Karen sep-2026): la persona ya es empleada y solo se
   * formaliza el cambio de cargo. Salta reclutamiento/selección/decisión y no
   * agenda entrevista con líder. Marca aparte del tipo de solicitud.
   */
  es_movimiento_interno: z.boolean().default(false),
  tipo_movimiento: tipoMovimiento.nullable().default(null),

  // Nullable: un movimiento interno no tiene entrevista. Cuando NO es movimiento,
  // el form la exige (validación manual en VacanteForm, como la temporalidad).
  fecha_entrevista_propuesta: z
    .date({ invalid_type_error: 'Fecha inválida' })
    .nullable()
    .default(null),

  lider_uid: z.string().min(1),
  lider_nombre: z.string().min(1),
  /** Cargo del solicitante (líder). Se captura al crear la vacante y prellena el
   *  "cargo del solicitante" de la Solicitud de Integrante (antes salía en blanco). */
  lider_cargo: z.string().max(120).default(''),
});

export type VacanteInput = z.infer<typeof vacanteInputSchema>;

export interface VacanteDoc extends Omit<VacanteInput, 'fecha_entrevista_propuesta'>, CamposAuditoria {
  id: string;
  consecutivo: string;
  estado: z.infer<typeof estadoVacante>;
  /**
   * Estado que tenía la vacante justo antes de suspenderse (estado = 'pausada').
   * Lo usa la bitácora de reprocesos para devolverla a su estado previo al
   * reactivarla. null cuando no está suspendida.
   */
  estado_previo_pausa?: z.infer<typeof estadoVacante> | null;
  fecha_entrevista_propuesta: Timestamp | null;
  fecha_entrevista_pactada: Timestamp | null;
  aval_aprobado_por: string | null;
  aval_aprobado_en: Timestamp | null;
  /**
   * Observaciones que deja quien aprueba (GH / Diego) al aprobar en la pantalla
   * de Aprobaciones (reu Karen 09-jul). Antes la "nota" se perdía (solo iba al
   * mensaje al líder). null si aprobó sin observaciones. Opcional por retrocompat.
   */
  aval_observaciones?: string | null;
  /**
   * Motivo de la ÚLTIMA devolución de GH (reu 08-oct: el rechazo ya no cierra la
   * vacante, la devuelve al líder). Se conserva después de reenviar/aprobar como
   * historia; la UI solo lo resalta mientras la vacante está `devuelta` o recién
   * corregida. Las vacantes viejas lo tienen junto a `razon_cierre: 'GH rechazó…'`.
   */
  aval_rechazo_motivo?: string | null;
  /**
   * Devolución de GH (callable `decidirSolicitudVacante`, decisión 'devolver').
   * Quién y cuándo devolvió por última vez, y cuántas veces se ha devuelto.
   */
  devuelta_en?: Timestamp | null;
  devuelta_por?: string | null;
  devuelta_por_nombre?: string | null;
  devoluciones?: number;
  /**
   * Foto de las condiciones al momento de devolver: al reenviar se compara
   * contra ella para decirle a GH qué cambió (aunque el líder haya editado la
   * identificación por aparte). Solo datos que ya están en la vacante.
   */
  devolucion_snapshot?: Record<string, unknown> | null;
  /**
   * Reenvío del líder tras corregir (callable `reenviarSolicitudVacante`):
   * cuándo, quién, su nota para GH y la lista legible de cambios.
   */
  reenviada_en?: Timestamp | null;
  reenviada_por?: string | null;
  reenviada_por_nombre?: string | null;
  reenvio_nota?: string | null;
  reenvio_cambios?: string[] | null;
  reenvios?: number;
  proceso_activo_id: string | null;
  analista_uid: string | null;
  analista_nombre: string | null;
  /**
   * Auditoría de la asignación MANUAL de analista (la hace el staff desde la
   * vacante; antes quedaba auto-asignada la que entraba a perfilar). Solo la
   * setea la callable `asignarAnalista` (Admin SDK); las firestore.rules
   * bloquean cambiar analista_uid/nombre desde el cliente. Opcionales para
   * retrocompatibilidad con vacantes viejas.
   */
  analista_asignado_por?: string | null;
  analista_asignado_en?: Timestamp | null;
  /**
   * PRIMERA asignación de analista (reu 08-oct). `analista_asignado_en` se pisa
   * en cada reasignación (p. ej. el traslado de las vacantes de Génesis), y el
   * indicador "Asignación de analista" medía hasta la reasignación: 38 días en
   * vez de 8. Este campo no se pisa nunca; lo pone `asignarAnalista`.
   */
  analista_primera_asignacion_en?: Timestamp | null;
  /**
   * Fecha REAL de activación del proceso (reu Karen 19-ago). Para procesos viejos
   * migrados de la base anterior, `creado_en` es la fecha de carga, no la de inicio
   * real. Coordinación la fija en la sección Asignación; cuando existe, el cálculo
   * de días del proceso la usa como apertura en vez de `creado_en`.
   */
  fecha_activacion?: Timestamp | null;
  cerrada_en: Timestamp | null;
  razon_cierre: string | null;
  /**
   * Reapertura automática (incidente ET-MOS-1017, 15-oct): la persona contratada
   * salió del proceso y la vacante quedó sin contratado. Lo escribe el trigger
   * `onContratacionRevertida`; `cierre_revertido` guarda el cierre que se deshizo
   * (sin nombre ni estado de la persona: este doc es de lectura pública).
   */
  reabierta_en?: Timestamp | null;
  reabierta_por?: string | null;
  reaperturas?: number;
  cierre_revertido?: { cerrada_en: Timestamp | null; postulacion_id: string } | null;
  /**
   * Reloj de 48h del líder (paso 13).
   * `terna_enviada_en` arranca cuando la analista cierra la terna y la envía al líder.
   * Los `recordatorio_*_enviado_en` se setean por la scheduled function para evitar
   * duplicados. `terna_respondida_en` se setea cuando el líder toma cualquier
   * decisión (aprobar/descartar) en /vacantes/:id/terna, lo que detiene los recordatorios.
   */
  terna_enviada_en: Timestamp | null;
  terna_respondida_en: Timestamp | null;
  /**
   * Fecha en que la analista envió el CONCEPTO DE ATRACCIÓN (el "informe") al
   * líder para que revise a los finalistas. Lo setea ConceptoAtraccionPage al
   * usar "Enviar al líder"; sale como columna del Excel (pedido Karen 09-sep).
   */
  concepto_enviado_lider_en?: Timestamp | null;
  /**
   * Reloj del líder tras el Concepto/terna (reu Karen 09-sep, punto 7). Lo arma y
   * avanza el servidor (onVacanteEnvioLider + recordatoriosLider); el cliente solo
   * lo detiene a mano. Solo enums, uids y fechas: el get de vacantes es público.
   */
  reloj_lider?: RelojLider | null;
  recordatorio_48h_enviado_en: Timestamp | null;
  recordatorio_24h_enviado_en: Timestamp | null;
  recordatorio_expirado_en: Timestamp | null;
  /**
   * Aviso automático a Cultura y Desarrollo (Diego) para validar las condiciones
   * de la solicitud. Lo escribe el trigger onVacanteCreate (Admin SDK). null
   * mientras no se haya enviado.
   */
  correo_cultura_enviado_en?: Timestamp | null;
  correo_cultura_destinatario?: string | null;
  correo_cultura_error?: string | null;
  correo_cultura_error_en?: Timestamp | null;
  /**
   * Revisión de coordinación ANTES del correo a Diego (pedido Karen 11-dic). true
   * mientras coordinación no le dé «Aprobar y enviar a Diego» a una
   * solicitud que radicó un líder; mientras tanto no aparece en la bandeja de GH.
   * Lo escriben onVacanteCreate y las callables (Admin SDK), nunca el cliente.
   */
  revision_coordinacion_pendiente?: boolean;
  revisada_coordinacion_en?: Timestamp | null;
  revisada_coordinacion_por?: string | null;
  revisada_coordinacion_por_nombre?: string | null;
  /**
   * Módulo SENA: la vacante es una SOLICITUD DE APRENDIZ. Opcional (las vacantes
   * viejas no lo tienen). Las listas/tableros generales de Atracción NO muestran
   * estas vacantes (viven en la pestaña SENA): filtrar en cliente con
   * `!v.es_aprendiz` — nunca con un `!=` de Firestore (descarta los docs sin el campo).
   */
  es_aprendiz?: boolean;
  tipo_aprendiz?: 'sena' | 'universitario';
  etapa_aprendiz?: 'lectiva' | 'productiva' | 'cualquiera';
  programa_aprendiz?: string;
  nivel_formacion?: string;
  duracion_meses_aprendiz?: number | null;
  motivo_aprendiz?: 'reemplazo' | 'cupo_nuevo' | 'compensacion';
  reemplaza_aprendiz_id?: string;
  funciones_aprendiz?: string;
  fecha_inicio_deseada?: string;
  salario_lectiva?: number;
  salario_productiva?: number;
  empresa_servicio_codigo?: string;
  empresa_servicio_nombre?: string;
  cupo_cubre?: string;
}

export type EstadoRelojLider = 'corriendo' | 'detenido' | 'pausada' | 'bloqueado';

export type MotivoRelojLider =
  | 'entrevista_lider'
  | 'candidato_avanzo'
  | 'descarte_lider'
  | 'decision_lider'
  | 'estado_no_aplica'
  | 'manual'
  | 'suspension_manual'
  | 'config_reiniciada'
  | 'aviso_sin_correo'
  | 'recordatorio_sin_correo';

export interface RelojLider {
  estado: EstadoRelojLider;
  origen: 'concepto' | 'terna';
  ciclo: number;
  envio_ms: number;
  inicio: Timestamp;
  recordatorio_en: Timestamp;
  vence_en: Timestamp;
  modo_plazo: string;
  aviso_notificacion_id: string;
  recordatorio_notificacion_id: string | null;
  recordatorio_enviado_en: Timestamp | null;
  pausada_en: Timestamp | null;
  detenido_en: Timestamp | null;
  motivo: MotivoRelojLider | null;
  reenvios: number;
  lider_uid: string;
}

export { estadoVacante };
