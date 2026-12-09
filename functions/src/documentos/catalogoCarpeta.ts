/**
 * Réplica server-side del catálogo de la carpeta digital (DGH-F-04 v5).
 *
 * El catálogo "fuente de verdad" vive en src/schemas/documentoCarpetaSchema.ts
 * (frontend). Las Cloud Functions no pueden importar desde src/, así que se
 * replican aquí las claves + flags que el backend necesita (slots del candidato,
 * obligatorios, nombre/sección para escribir documentos_candidato).
 *
 * MANTENER EN SYNC con documentoCarpetaSchema.ts si el catálogo cambia.
 */

export interface ItemCatalogoCarpeta {
  clave: string;
  seccion: 'generales' | 'seguridad_social' | 'hoja_vida';
  nombre: string;
  opcional: boolean;
  aporta_candidato: boolean;
  /** Responsable: 'gh' (contrato, afiliaciones) NO bloquea la parte de CyD. */
  responsable?: 'cyd' | 'gh';
  /**
   * True si el ítem admite VARIOS archivos (certificados laborales, de estudio…).
   * DEBE quedar en sync con `multiple` del catálogo del front
   * (src/schemas/documentoCarpetaSchema.ts): el portal lo usa para AGREGAR a la
   * lista en vez de reemplazar (antes cada archivo nuevo borraba el anterior).
   */
  multiple?: boolean;
  /**
   * Módulo SENA (guía Karen dic-2026). Variante de la carpeta para APRENDICES:
   *  - `solo_aprendiz`: el ítem SOLO existe en carpetas de aprendices (registro en
   *    aprendizaje, carta de aval de práctica). En las demás carpetas no aparece.
   *  - `no_aplica_aprendiz`: el ítem NO se pide a aprendices (certificados laborales).
   *  - `opcional_aprendiz`: obligatorio en la carpeta general, opcional en la de
   *    aprendices (caja de compensación: el aprendiz no cotiza parafiscales).
   *  - `nombre_aprendiz`: nombre alterno en la carpeta del aprendiz.
   * MANTENER EN SYNC con src/schemas/documentoCarpetaSchema.ts.
   */
  solo_aprendiz?: boolean;
  no_aplica_aprendiz?: boolean;
  opcional_aprendiz?: boolean;
  nombre_aprendiz?: string;
}

export const CATALOGO_CARPETA: ItemCatalogoCarpeta[] = [
  { clave: 'verificacion_documentos', seccion: 'generales', nombre: 'Verificación de documentos', opcional: true, aporta_candidato: false, responsable: 'cyd' },
  { clave: 'datos_basicos_integrante', seccion: 'generales', nombre: 'Datos Básicos del Integrante (DGH-F-05)', opcional: false, aporta_candidato: false },
  { clave: 'contrato_trabajo', seccion: 'generales', nombre: 'Contrato de Trabajo', opcional: false, aporta_candidato: false, responsable: 'gh', nombre_aprendiz: 'Contrato de aprendizaje' },
  { clave: 'solicitud_integrantes', seccion: 'generales', nombre: 'Solicitud de Integrantes / Reporte de Novedad', opcional: false, aporta_candidato: false, multiple: true },
  { clave: 'certificado_discapacidad', seccion: 'generales', nombre: 'Certificado de discapacidad (Secretaría de Salud)', opcional: true, aporta_candidato: false },
  { clave: 'afiliacion_arl', seccion: 'seguridad_social', nombre: 'Afiliación ARL', opcional: false, aporta_candidato: false, responsable: 'gh' },
  { clave: 'afiliacion_eps', seccion: 'seguridad_social', nombre: 'Afiliación EPS', opcional: false, aporta_candidato: false, responsable: 'gh' },
  { clave: 'afiliacion_caja', seccion: 'seguridad_social', nombre: 'Afiliación Caja de Compensación', opcional: false, aporta_candidato: false, responsable: 'gh' }, // obligatoria también para aprendices (reforma laboral, Karen 09-dic)
  { clave: 'certificacion_eps', seccion: 'seguridad_social', nombre: 'Certificación de EPS', opcional: true, aporta_candidato: true },
  { clave: 'certificacion_afp', seccion: 'seguridad_social', nombre: 'Certificación de AFP', opcional: true, aporta_candidato: true },
  { clave: 'carta_cesantias', seccion: 'seguridad_social', nombre: 'Carta de Cesantías', opcional: true, aporta_candidato: true },
  { clave: 'fotocopia_cedula', seccion: 'hoja_vida', nombre: 'Fotocopias de la Cédula de Ciudadanía (4)', opcional: false, aporta_candidato: true },
  { clave: 'certificado_judicial', seccion: 'hoja_vida', nombre: 'Certificado Judicial Vigente y antecedentes', opcional: false, aporta_candidato: false, multiple: true },
  { clave: 'certificados_laborales', seccion: 'hoja_vida', nombre: 'Certificados Laborales (2)', opcional: false, aporta_candidato: true, multiple: true, no_aplica_aprendiz: true },
  { clave: 'certificados_estudio', seccion: 'hoja_vida', nombre: 'Fotocopias de los Certificados de Estudio', opcional: false, aporta_candidato: true, multiple: true },
  { clave: 'certificado_medico', seccion: 'hoja_vida', nombre: 'Certificado médico de aptitud laboral', opcional: true, aporta_candidato: false, multiple: true },
  { clave: 'hoja_vida', seccion: 'hoja_vida', nombre: 'Hoja de Vida', opcional: false, aporta_candidato: true },
  { clave: 'autorizacion_datos', seccion: 'hoja_vida', nombre: 'Autorización para recolección y tratamiento de datos personales', opcional: false, aporta_candidato: false },
  { clave: 'debida_diligencia', seccion: 'hoja_vida', nombre: 'Debida Diligencia / SAGRILAFT (F-CAR-01)', opcional: false, aporta_candidato: false },
  { clave: 'evaluacion_psicologica', seccion: 'hoja_vida', nombre: 'Informe de Evaluación Psicológica', opcional: false, aporta_candidato: false },
  { clave: 'resultado_pruebas_psicologicas', seccion: 'hoja_vida', nombre: 'Resultado de pruebas psicológicas del candidato', opcional: false, aporta_candidato: false },
  { clave: 'pruebas_tecnicas', seccion: 'hoja_vida', nombre: 'Informe de Pruebas Técnicas', opcional: true, aporta_candidato: false },
  { clave: 'verificacion_referencias', seccion: 'hoja_vida', nombre: 'Verificación de Referencias', opcional: false, aporta_candidato: false },
  { clave: 'aceptacion_condiciones', seccion: 'hoja_vida', nombre: 'Aceptación de condiciones', opcional: true, aporta_candidato: false, responsable: 'cyd' },
  { clave: 'foto', seccion: 'hoja_vida', nombre: 'Fotografía (foto reciente)', opcional: true, aporta_candidato: true },
  // Va al final para NO correr los ordinales de numeración en Drive de los ítems
  // anteriores (ver sincronizarCarpeta: el número = posición fija en el catálogo).
  { clave: 'acuerdo_imagen_voz', seccion: 'hoja_vida', nombre: 'Acuerdo de uso de imagen y voz', opcional: true, aporta_candidato: false },
  // Módulo SENA: solo en carpetas de aprendices. Al final para no correr la
  // numeración de Drive. Los sube el aprendiz (portal), la analista o Cultura.
  { clave: 'registro_aprendizaje', seccion: 'generales', nombre: 'Registro en aprendizaje', opcional: false, aporta_candidato: true, solo_aprendiz: true },
  { clave: 'carta_aval_practica', seccion: 'generales', nombre: 'Carta de aval de práctica', opcional: false, aporta_candidato: true, solo_aprendiz: true },
];

export const ITEM_POR_CLAVE: Record<string, ItemCatalogoCarpeta> = Object.fromEntries(
  CATALOGO_CARPETA.map((i) => [i.clave, i]),
);

/**
 * Catálogo que aplica a una carpeta: el general (sin los ítems `solo_aprendiz`)
 * o la variante de aprendices (sin `no_aplica_aprendiz`, con `opcional_aprendiz`
 * y `nombre_aprendiz` aplicados). Conserva el orden del catálogo (numeración Drive).
 */
export function catalogoPara(esAprendiz: boolean): ItemCatalogoCarpeta[] {
  return CATALOGO_CARPETA.filter((i) =>
    esAprendiz ? !i.no_aplica_aprendiz : !i.solo_aprendiz,
  ).map((i) =>
    esAprendiz
      ? {
          ...i,
          opcional: i.opcional || !!i.opcional_aprendiz,
          nombre: i.nombre_aprendiz ?? i.nombre,
        }
      : i,
  );
}

/** Claves que aporta el candidato en la carpeta GENERAL (los slots del portal). */
export const CLAVES_APORTA_CANDIDATO = catalogoPara(false)
  .filter((i) => i.aporta_candidato)
  .map((i) => i.clave);

/** Slots del portal según el tipo de carpeta. */
export function clavesAportaCandidatoPara(esAprendiz: boolean): string[] {
  return catalogoPara(esAprendiz)
    .filter((i) => i.aporta_candidato)
    .map((i) => i.clave);
}

/**
 * Todas las claves que un candidato PUEDE subir desde el portal (general ∪
 * aprendiz). Lo usan las callables de subida/quitar como lista blanca.
 */
export const CLAVES_APORTA_CANDIDATO_TODAS = CATALOGO_CARPETA.filter((i) => i.aporta_candidato).map(
  (i) => i.clave,
);

const esGH = (i: ItemCatalogoCarpeta) => i.responsable === 'gh';

/** Obligatorios de CyD según el tipo de carpeta (aprendiz o general). */
export function clavesObligatoriasPara(esAprendiz: boolean): string[] {
  return catalogoPara(esAprendiz)
    .filter((i) => !i.opcional && !esGH(i))
    .map((i) => i.clave);
}

/** Obligatorios de GH según el tipo de carpeta (aprendiz o general). */
export function clavesObligatoriasGHPara(esAprendiz: boolean): string[] {
  return catalogoPara(esAprendiz)
    .filter((i) => !i.opcional && esGH(i))
    .map((i) => i.clave);
}

/**
 * Claves obligatorias de la parte de CyD/Atracción (evalúan si CyD completó su
 * parte → dispara el aviso a GH y el auto-armado). Excluye los de GH (contrato,
 * afiliaciones): esos no bloquean la parte de CyD.
 */
export const CLAVES_OBLIGATORIAS = clavesObligatoriasPara(false);

/** Claves obligatorias a cargo de Gestión Humana (contrato, afiliaciones). */
export const CLAVES_OBLIGATORIAS_GH = clavesObligatoriasGHPara(false);
