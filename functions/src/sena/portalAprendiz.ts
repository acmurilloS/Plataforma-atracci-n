import { catalogoPara } from '../documentos/catalogoCarpeta';
import { archivosDe } from '../portal/registrarDocumentoCarpetaPortal';

/**
 * Módulo SENA · datos extra del portal cuando el candidato es un APRENDIZ.
 *
 * Guía Karen, pasos 4 y 6: el aprendiz registra el nombre y el teléfono de su
 * tutor (contacto directo de la institución) y ve/descarga desde su portal el
 * contrato de aprendizaje, la ARL y las afiliaciones que sube Gestión Humana,
 * junto con el estado de su contrato; además puede enviarlos a la institución
 * con un clic (correo del tutor).
 */

/** Documentos de contratación que carga GH y el aprendiz puede descargar. */
export const CLAVES_CONTRATACION_APRENDIZ = [
  'contrato_trabajo',
  'afiliacion_arl',
  'afiliacion_eps',
  'afiliacion_caja',
] as const;

export interface TutorAprendiz {
  nombre: string;
  telefono: string;
  correo: string;
}

export interface DocContratacionPortal {
  clave: string;
  nombre: string;
  archivos: { url: string; nombre: string }[];
}

export interface DatosAprendizPortal {
  tutor: TutorAprendiz | null;
  /** Estado amable del contrato para el aprendiz. */
  estado_contrato: 'en_seleccion' | 'en_contratacion' | 'contrato_activo';
  documentos_contratacion: DocContratacionPortal[];
  /** Último envío de documentos a la institución (ms) y a qué correo. */
  ultimo_envio_institucion_ms: number | null;
  ultimo_envio_institucion_a: string;
}

export function leerTutor(v: unknown): TutorAprendiz | null {
  const t = (v ?? null) as Record<string, unknown> | null;
  if (!t) return null;
  const tutor = {
    nombre: String(t.nombre ?? '').trim(),
    telefono: String(t.telefono ?? '').trim(),
    correo: String(t.correo ?? '').trim(),
  };
  return tutor.nombre || tutor.telefono || tutor.correo ? tutor : null;
}

/** Documentos de contratación ya cargados (con al menos un archivo). */
export function documentosContratacion(
  docsPorClave: Record<string, Record<string, unknown>>,
): DocContratacionPortal[] {
  const items = new Map(catalogoPara(true).map((i) => [i.clave, i]));
  const out: DocContratacionPortal[] = [];
  for (const clave of CLAVES_CONTRATACION_APRENDIZ) {
    const d = docsPorClave[clave];
    if (!d) continue;
    if (String(d.estado ?? '') === 'no_aplica') continue;
    const archivos = archivosDe(d)
      .map((a) => ({ url: a.url, nombre: a.nombre }))
      .filter((a) => a.url);
    if (!archivos.length) continue;
    out.push({ clave, nombre: items.get(clave)?.nombre ?? clave, archivos });
  }
  return out;
}

export function datosAprendizPortal(args: {
  post: Record<string, unknown>;
  estado: string;
  docsPorClave: Record<string, Record<string, unknown>>;
}): DatosAprendizPortal {
  const { post, estado, docsPorClave } = args;
  const estadoContrato: DatosAprendizPortal['estado_contrato'] =
    estado === 'contratado'
      ? 'contrato_activo'
      : estado === 'en_contratacion' || estado === 'en_examenes_medicos'
        ? 'en_contratacion'
        : 'en_seleccion';
  const envio = (post.aprendiz_envio_institucion ?? null) as Record<string, unknown> | null;
  const envioMs =
    (envio?.enviado_en as { toMillis?: () => number } | undefined)?.toMillis?.() ?? null;
  return {
    tutor: leerTutor(post.aprendiz_tutor),
    estado_contrato: estadoContrato,
    documentos_contratacion: documentosContratacion(docsPorClave),
    ultimo_envio_institucion_ms: envioMs,
    ultimo_envio_institucion_a: String(envio?.a ?? ''),
  };
}
