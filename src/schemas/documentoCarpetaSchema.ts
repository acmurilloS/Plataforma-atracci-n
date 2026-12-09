import { z } from 'zod';
import type { Timestamp } from 'firebase/firestore';
import type { CamposAuditoria } from './auditoria';

/**
 * Carpeta digital del candidato · alineado al formato oficial Equitel DGH-F-04 v5.
 * Cada postulación tiene 18 documentos agrupados en 3 secciones.
 * Algunos son "si aplica" (no obligatorios para todo candidato).
 */

export const seccionDocumento = z.enum(['generales', 'seguridad_social', 'hoja_vida']);
export type SeccionDocumento = z.infer<typeof seccionDocumento>;

export const estadoDocumento = z.enum([
  'pendiente',   // no se ha entregado aún
  'entregado',   // candidato lo subió, falta verificar
  'verificado',  // GH revisó y dio OK
  'no_aplica',   // marcado por GH como no requerido para este candidato
]);
export type EstadoDocumento = z.infer<typeof estadoDocumento>;

export interface DocumentoCarpetaCatalogo {
  /** Llave única del documento dentro del checklist (estable, no cambia). */
  clave: string;
  seccion: SeccionDocumento;
  nombre: string;
  /** True si se permite marcar 'no_aplica'. */
  opcional: boolean;
  /** Texto guía para el candidato / GH. */
  ayuda?: string;
  /**
   * True si este documento lo APORTA el candidato (cédula, certificados, HV…).
   * Los internos/generados (contrato, afiliaciones, autorización, referencias)
   * van en false. Se usa para el correo "envío de listado al candidato".
   */
  aporta_candidato?: boolean;
  /**
   * Responsable de cargar/gestionar el documento dentro de la carpeta:
   *  - 'cyd' (Cultura y Desarrollo / Atracción) — default; cuenta para la
   *    completitud de la parte de CyD.
   *  - 'gh' (Gestión Humana) — contrato y afiliaciones; NO bloquea la parte de
   *    CyD, se muestra aparte y GH lo carga al verificar la carpeta.
   * Configurable desde este catálogo (no quemado en la lógica de completitud).
   */
  responsable?: 'cyd' | 'gh';
  /** True si el ítem admite VARIOS archivos (p. ej. antecedentes judiciales). */
  multiple?: boolean;
  /**
   * Ruta al FORMATO OFICIAL (parametrizado por Calidad) que se sirve para
   * diligenciar y subir firmado — p. ej. '/formatos/datos-basicos.pdf'. Cuando
   * está presente, la carpeta muestra un botón "Descargar formato oficial". El
   * documento que se sube debe ser ese formato oficial, no uno inventado.
   */
  plantilla_oficial?: string;
  /**
   * Módulo SENA (guía Karen dic-2026). Variante de la carpeta para APRENDICES:
   *  - `solo_aprendiz`: el ítem SOLO existe en carpetas de aprendices (registro en
   *    aprendizaje, carta de aval de práctica). En las demás carpetas no aparece.
   *  - `no_aplica_aprendiz`: el ítem NO se pide a aprendices (certificados laborales).
   *  - `opcional_aprendiz`: obligatorio en la carpeta general, opcional en la de
   *    aprendices (caja de compensación: el aprendiz no cotiza parafiscales).
   *  - `nombre_aprendiz`: nombre alterno en la carpeta del aprendiz.
   * MANTENER EN SYNC con functions/src/documentos/catalogoCarpeta.ts.
   */
  solo_aprendiz?: boolean;
  no_aplica_aprendiz?: boolean;
  opcional_aprendiz?: boolean;
  nombre_aprendiz?: string;
}

/**
 * Catálogo canónico DGH-F-04 v5. NO eliminar ítems sin coordinar con GH.
 * Si Equitel lanza una versión nueva del formato, agregar ítems aquí y migrar
 * documentos existentes con un script.
 */
export const CATALOGO_DOCUMENTOS_CARPETA: readonly DocumentoCarpetaCatalogo[] = [
  // ─── Generales ────────────────────────────────────────────────────────
  {
    clave: 'verificacion_documentos',
    seccion: 'generales',
    nombre: 'Verificación de documentos',
    opcional: true,
    aporta_candidato: false,
    responsable: 'cyd',
    ayuda: 'Súbelo en PDF. Va de primeras en la entrega enumerada a Gestión Humana (reu Karen 27-jul).',
  },
  {
    clave: 'datos_basicos_integrante',
    seccion: 'generales',
    nombre: 'Datos Básicos del Integrante (DGH-F-05)',
    opcional: false,
    ayuda: 'Formato oficial DGH-F-05. Descárgalo, diligéncialo y súbelo firmado.',
    plantilla_oficial: '/formatos/datos-basicos.pdf',
  },
  {
    clave: 'contrato_trabajo',
    seccion: 'generales',
    nombre: 'Contrato de Trabajo',
    opcional: false,
    responsable: 'gh',
    nombre_aprendiz: 'Contrato de aprendizaje',
  },
  {
    clave: 'solicitud_integrantes',
    seccion: 'generales',
    nombre: 'Solicitud de Integrantes / Reporte de Novedad',
    opcional: false,
    multiple: true,
    ayuda: 'Admite varios archivos: la solicitud/reporte y el soporte del aval del líder.',
  },
  {
    clave: 'certificado_discapacidad',
    seccion: 'generales',
    nombre: 'Certificado de discapacidad (Secretaría de Salud)',
    opcional: true,
    ayuda: 'Solo para persona en condición de discapacidad: certificado emitido por la Secretaría de Salud.',
  },

  // ─── Seguridad Social ─────────────────────────────────────────────────
  {
    clave: 'afiliacion_arl',
    seccion: 'seguridad_social',
    nombre: 'Afiliación ARL',
    opcional: false,
    responsable: 'gh',
  },
  {
    clave: 'afiliacion_eps',
    seccion: 'seguridad_social',
    nombre: 'Afiliación EPS',
    opcional: false,
    responsable: 'gh',
  },
  {
    clave: 'afiliacion_caja',
    seccion: 'seguridad_social',
    nombre: 'Afiliación Caja de Compensación',
    opcional: false,
    responsable: 'gh',
    // También obligatoria para aprendices: con la reforma laboral cotizan y se
    // afilian a caja (Karen 09-dic).
  },
  {
    clave: 'certificacion_eps',
    seccion: 'seguridad_social',
    nombre: 'Certificación de EPS',
    opcional: true,
    aporta_candidato: true,
    ayuda: 'Solo si el candidato ya estaba afiliado a una EPS y la mantiene.',
  },
  {
    clave: 'certificacion_afp',
    seccion: 'seguridad_social',
    nombre: 'Certificación de AFP',
    opcional: true,
    aporta_candidato: true,
    ayuda: 'Solo si el candidato ya estaba afiliado a un fondo de pensiones.',
  },
  {
    clave: 'carta_cesantias',
    seccion: 'seguridad_social',
    nombre: 'Carta de Cesantías',
    opcional: true,
    aporta_candidato: true,
    ayuda: 'Solo si traslada cesantías de un empleador anterior.',
  },

  // ─── Documentos Hoja de Vida ──────────────────────────────────────────
  {
    clave: 'fotocopia_cedula',
    seccion: 'hoja_vida',
    nombre: 'Fotocopias de la Cédula de Ciudadanía (4)',
    opcional: false,
    aporta_candidato: true,
  },
  {
    clave: 'certificado_judicial',
    seccion: 'hoja_vida',
    // NO lo aporta el candidato: es un dato delicado que cargan las analistas
    // (reu 18-ago). Se saca del portal del candidato y del correo-listado; sigue
    // obligatorio en la carpeta del staff.
    aporta_candidato: false,
    nombre: 'Certificado Judicial Vigente y antecedentes',
    opcional: false,
    multiple: true,
    ayuda: 'Admite varios archivos: antecedentes de Policía e Informa Colombia y, si hubo novedad, el concepto de Jurídica (trazabilidad de la validación). Lo cargan las analistas, no el candidato.',
  },
  {
    clave: 'certificados_laborales',
    seccion: 'hoja_vida',
    nombre: 'Certificados Laborales (2)',
    opcional: false,
    aporta_candidato: true,
    multiple: true,
    ayuda: 'Admite varios archivos (una certificación por empleador).',
    // No se pide a aprendices (módulo SENA).
    no_aplica_aprendiz: true,
  },
  {
    clave: 'certificados_estudio',
    seccion: 'hoja_vida',
    nombre: 'Fotocopias de los Certificados de Estudio',
    opcional: false,
    aporta_candidato: true,
    multiple: true,
    ayuda: 'Admite varios archivos (bachiller, técnico, tecnólogo, profesional…).',
  },
  {
    clave: 'certificado_medico',
    seccion: 'hoja_vida',
    // Opcional para poder marcarlo "no aplica" cuando la contratación es temporal
    // (no hay examen médico) y no dejar la carpeta pegada en pendiente (reu Karen 04-ago).
    opcional: true,
    nombre: 'Certificado médico de aptitud laboral',
    multiple: true,
    ayuda: 'Admite varios archivos: el concepto de aptitud y, si el candidato ingresa con recomendaciones médicas, el documento firmado de aceptación. Márcalo "no aplica" si la contratación es temporal.',
  },
  {
    clave: 'hoja_vida',
    seccion: 'hoja_vida',
    nombre: 'Hoja de Vida',
    opcional: false,
    aporta_candidato: true,
  },
  {
    clave: 'autorizacion_datos',
    seccion: 'hoja_vida',
    nombre: 'Autorización para recolección y tratamiento de datos personales',
    opcional: false,
    ayuda: 'Habeas Data · Ley 1581 de 2012. Formato oficial por empresa, firmado en el portal.',
  },
  {
    clave: 'debida_diligencia',
    seccion: 'hoja_vida',
    nombre: 'Debida Diligencia / SAGRILAFT (F-CAR-01)',
    opcional: false,
    ayuda: 'Formato oficial F-CAR-01. Descárgalo, diligéncialo y súbelo firmado por el integrante y el oficial de cumplimiento.',
    plantilla_oficial: '/formatos/debida-diligencia.pdf',
  },
  {
    clave: 'evaluacion_psicologica',
    seccion: 'hoja_vida',
    nombre: 'Informe de Evaluación Psicológica',
    opcional: false,
  },
  {
    clave: 'resultado_pruebas_psicologicas',
    seccion: 'hoja_vida',
    nombre: 'Resultado de pruebas psicológicas del candidato',
    opcional: false,
    multiple: true,
    ayuda: 'Admite varios archivos: los resultados de las pruebas psicológicas aplicadas al candidato.',
  },
  {
    clave: 'pruebas_tecnicas',
    seccion: 'hoja_vida',
    nombre: 'Informe de Pruebas Técnicas',
    opcional: true,
    ayuda: 'Si aplica al cargo (técnicos, comerciales).',
  },
  {
    clave: 'verificacion_referencias',
    seccion: 'hoja_vida',
    nombre: 'Verificación de Referencias',
    opcional: false,
    multiple: true,
    ayuda: 'Formato VIDA-F-12 diligenciado dentro de la plataforma. Admite varios archivos.',
  },
  {
    clave: 'aceptacion_condiciones',
    seccion: 'hoja_vida',
    nombre: 'Aceptación de condiciones',
    opcional: true,
    aporta_candidato: false,
    responsable: 'cyd',
    ayuda: 'Súbelo en PDF: aceptación de condiciones del integrante. Va debajo de Verificación de Referencias (reu Karen 27-jul).',
  },
  {
    clave: 'foto',
    seccion: 'hoja_vida',
    nombre: 'Fotografía (foto reciente)',
    opcional: true,
    aporta_candidato: true,
    ayuda: 'Foto reciente del integrante. La sube el candidato desde su portal (o el equipo desde la carpeta).',
  },
  {
    // Va al final para NO correr los ordinales de numeración en Drive de los ítems
    // anteriores (el número = posición fija en el catálogo, ver sincronizarCarpeta).
    clave: 'acuerdo_imagen_voz',
    seccion: 'hoja_vida',
    nombre: 'Acuerdo de uso de imagen y voz',
    opcional: true,
    aporta_candidato: false,
    ayuda: 'Lo firma el candidato desde su portal. Se carga automáticamente en la carpeta al firmarlo.',
  },
  // ─── Módulo SENA: solo en carpetas de aprendices ─────────────────────
  // Al final para NO correr la numeración de Drive. Los sube el aprendiz
  // (portal), la analista o Cultura.
  {
    clave: 'registro_aprendizaje',
    seccion: 'generales',
    nombre: 'Registro en aprendizaje',
    opcional: false,
    aporta_candidato: true,
    solo_aprendiz: true,
    ayuda: 'Solo aprendices. Lo puede subir el aprendiz desde su portal o el equipo de Atracción.',
  },
  {
    clave: 'carta_aval_practica',
    seccion: 'generales',
    nombre: 'Carta de aval de práctica',
    opcional: false,
    aporta_candidato: true,
    solo_aprendiz: true,
    ayuda: 'Solo aprendices. Carta de la institución que avala la práctica. La puede subir el aprendiz desde su portal o el equipo de Atracción.',
  },
];

export const SECCIONES_LABEL: Record<SeccionDocumento, string> = {
  generales: 'Generales',
  seguridad_social: 'Seguridad Social',
  hoja_vida: 'Documentos Hoja de Vida',
};

/**
 * MOVIMIENTO INTERNO (reu Karen sep-2026): la persona ya es empleada y GH ya
 * tiene su carpeta completa. Solo se exige el reporte de novedad / solicitud de
 * integrante; el resto del checklist NO aplica ("si no está en la lista, no lo
 * necesita").
 */
export const CLAVES_MOVIMIENTO_INTERNO: readonly string[] = ['solicitud_integrantes'];

/**
 * Variante del catálogo según el tipo de carpeta: la general (sin los ítems
 * `solo_aprendiz`) o la de aprendices (sin `no_aplica_aprendiz`, con
 * `opcional_aprendiz` y `nombre_aprendiz` aplicados). Conserva el orden del
 * catálogo (numeración Drive). Espejo de `catalogoPara` en
 * functions/src/documentos/catalogoCarpeta.ts.
 */
function catalogoVariante(esAprendiz: boolean): readonly DocumentoCarpetaCatalogo[] {
  return CATALOGO_DOCUMENTOS_CARPETA.filter((c) =>
    esAprendiz ? !c.no_aplica_aprendiz : !c.solo_aprendiz,
  ).map((c) =>
    esAprendiz
      ? {
          ...c,
          opcional: c.opcional || !!c.opcional_aprendiz,
          nombre: c.nombre_aprendiz ?? c.nombre,
        }
      : c,
  );
}

/**
 * Catálogo que aplica a una postulación: completo (general o de aprendiz), o el
 * mínimo si es movimiento interno (se aplica sobre la variante correspondiente).
 */
export function catalogoCarpetaPara(
  movimientoInterno: boolean,
  esAprendiz = false,
): readonly DocumentoCarpetaCatalogo[] {
  const base = catalogoVariante(esAprendiz);
  return movimientoInterno
    ? base.filter((c) => CLAVES_MOVIMIENTO_INTERNO.includes(c.clave))
    : base;
}

/** True si el documento lo gestiona Gestión Humana (no bloquea la parte CyD). */
export function esResponsableGH(d: { responsable?: 'cyd' | 'gh' }): boolean {
  return d.responsable === 'gh';
}

/**
 * Helper: cuántos del checklist son obligatorios. Sin argumento (o 'cyd') cuenta
 * la parte de Cultura y Desarrollo (excluye los de GH, que no la bloquean); con
 * 'gh' cuenta los obligatorios a cargo de Gestión Humana.
 */
export function totalObligatorios(responsable?: 'cyd' | 'gh'): number {
  // Carpeta general (sin los ítems solo de aprendices).
  return catalogoCarpetaPara(false).filter((d) => {
    if (d.opcional) return false;
    if (responsable === 'gh') return esResponsableGH(d);
    return !esResponsableGH(d); // sin arg | 'cyd' → parte de CyD/Atracción
  }).length;
}

/**
 * Un documento del checklist cuenta como "listo" (verde) si está `verificado` o
 * marcado `no_aplica`. `entregado` (subido, sin verificar) y `pendiente` NO cuentan.
 *
 * Reu 18-ago-2026: antes cada pantalla contaba distinto — la pantalla Carpetas
 * sumaba `no_aplica` (→ 100%) y la pestaña Documentos solo `verificado` (→ 50%),
 * así que la MISMA carpeta salía 100% para una persona y 50% para otra. Esta es la
 * ÚNICA fuente de verdad de la completitud; la usan CarpetasPage y DocumentosTab.
 */
export function docCarpetaListo(estado: string | null | undefined): boolean {
  return estado === 'verificado' || estado === 'no_aplica';
}

export interface CompletitudCarpeta {
  /** Parte de Cultura y Desarrollo (gobierna la entrega/aprobación). */
  cyd: { listos: number; total: number; porcentaje: number };
  /** Parte de Gestión Humana (contrato + afiliaciones; se muestra aparte). */
  gh: { listos: number; total: number; porcentaje: number };
  /** Nombres de los obligatorios de GH que aún faltan. */
  pendientesGH: string[];
}

/**
 * Completitud de la carpeta en dos niveles (CyD gobierna, GH aparte) con la regla
 * única `docCarpetaListo`. `estadoDe(clave)` devuelve el estado del documento de
 * esa clave (o undefined si no existe todavía).
 */
export function calcularCompletitudCarpeta(
  estadoDe: (clave: string) => string | null | undefined,
  opciones?: { movimientoInterno?: boolean; esAprendiz?: boolean },
): CompletitudCarpeta {
  // Movimiento interno → solo cuenta el reporte de novedad (catálogo mínimo).
  // Aprendiz → variante de la carpeta de aprendices (módulo SENA).
  const catalogo = catalogoCarpetaPara(!!opciones?.movimientoInterno, !!opciones?.esAprendiz);
  const oblCyD = catalogo.filter((c) => !c.opcional && !esResponsableGH(c));
  const oblGH = catalogo.filter((c) => !c.opcional && esResponsableGH(c));
  const pct = (v: number, t: number) => (t > 0 ? Math.round((v / t) * 100) : 100);
  const contar = (arr: readonly DocumentoCarpetaCatalogo[]) =>
    arr.filter((c) => docCarpetaListo(estadoDe(c.clave))).length;
  const lc = contar(oblCyD);
  const lg = contar(oblGH);
  return {
    cyd: { listos: lc, total: oblCyD.length, porcentaje: pct(lc, oblCyD.length) },
    gh: { listos: lg, total: oblGH.length, porcentaje: pct(lg, oblGH.length) },
    pendientesGH: oblGH.filter((c) => !docCarpetaListo(estadoDe(c.clave))).map((c) => c.nombre),
  };
}

// ─── Documento individual del candidato (un row por ítem del checklist) ───

/** Un archivo dentro de un ítem que admite varios (catalogo.multiple). */
export interface ArchivoCarpeta {
  url: string;
  nombre: string;
  tamano_bytes?: number | null;
  subido_en?: Timestamp | null;
}

export interface DocumentoCandidatoDoc extends CamposAuditoria {
  id: string;
  postulacion_id: string;
  candidato_id: string;
  candidato_nombre: string;

  /** Llave del catálogo (datos_basicos_integrante, afiliacion_arl, etc.). */
  clave: string;
  seccion: SeccionDocumento;
  nombre: string;

  estado: EstadoDocumento;

  // Archivo subido (cuando estado != 'pendiente' y != 'no_aplica').
  // En ítems `multiple`, archivo_url/nombre_archivo apuntan al PRIMER archivo y
  // la lista completa vive en `archivos`.
  archivo_url: string | null;
  nombre_archivo: string | null;
  tamano_bytes: number | null;
  /** Lista de archivos cuando el ítem admite varios (catalogo.multiple). */
  archivos?: ArchivoCarpeta[];

  observaciones: string;

  // Auditoría de la verificación
  fecha_entrega: Timestamp | null;
  verificado_en: Timestamp | null;
  verificado_por_uid: string | null;
  verificado_por_nombre: string | null;
}
