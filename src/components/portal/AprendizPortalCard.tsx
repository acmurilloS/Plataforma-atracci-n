import { useState, type ReactNode } from 'react';
import { httpsCallable } from 'firebase/functions';
import { Check, FileText, GraduationCap, Mail, Pencil, Send, UserRound } from 'lucide-react';
import { functions } from '../../lib/firebase';
import { mensajeErrorSubida } from '../../utils/archivos';
import { formatearFecha } from '../../utils/fechas';
import { Button, Input } from '../brand';

/**
 * AprendizPortalCard · Módulo SENA (guía Karen, pasos 4 y 6).
 *
 * Solo se muestra en el portal de un APRENDIZ. Le deja:
 *  - ver el estado de su contrato de aprendizaje,
 *  - registrar el nombre, teléfono y correo de su tutor (contacto directo en la
 *    institución) → callable `registrarTutorPortal`,
 *  - descargar los documentos de contratación que carga Gestión Humana
 *    (contrato de aprendizaje, ARL, afiliaciones),
 *  - enviarlos con un clic al correo de su tutor → callable
 *    `enviarDocsInstitucionPortal`.
 *
 * Como el resto del portal, cada escritura va con token + cédula (2º factor).
 * MANTENER EN SYNC con `DatosAprendizPortal` de functions/src/sena/portalAprendiz.ts.
 */

export interface TutorAprendizPortal {
  nombre: string;
  telefono: string;
  correo: string;
}

export interface DatosAprendizPortal {
  tutor: TutorAprendizPortal | null;
  estado_contrato: 'en_seleccion' | 'en_contratacion' | 'contrato_activo';
  documentos_contratacion: {
    clave: string;
    nombre: string;
    archivos: { url: string; nombre: string }[];
  }[];
  ultimo_envio_institucion_ms: number | null;
  ultimo_envio_institucion_a: string;
}

const ESTADO_CONTRATO: Record<
  DatosAprendizPortal['estado_contrato'],
  { texto: string; cls: string }
> = {
  en_seleccion: {
    texto: 'En proceso de selección',
    cls: 'text-text-muted bg-slate-100 border-slate-200',
  },
  en_contratacion: {
    texto: 'En contratación',
    cls: 'text-info-700 bg-info-50 border-info-500/25',
  },
  contrato_activo: {
    texto: 'Contrato activo',
    cls: 'text-success-700 bg-success-50 border-success-500/25',
  },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

interface Props {
  token: string;
  cedula: string;
  datos: DatosAprendizPortal;
  /** El portal actualiza su copia del tutor tras guardarlo. */
  onTutorGuardado: (tutor: TutorAprendizPortal) => void;
  /** El portal registra el último envío a la institución. */
  onEnviado: (a: string, enviadoMs: number) => void;
}

export function AprendizPortalCard({ token, cedula, datos, onTutorGuardado, onEnviado }: Props) {
  const estado = ESTADO_CONTRATO[datos.estado_contrato] ?? ESTADO_CONTRATO.en_seleccion;
  const docs = datos.documentos_contratacion ?? [];
  const correoTutor = (datos.tutor?.correo ?? '').trim();

  const [enviando, setEnviando] = useState(false);
  const [msgEnvio, setMsgEnvio] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);

  const puedeEnviar = docs.length > 0 && EMAIL_RE.test(correoTutor) && !enviando;

  async function enviarInstitucion() {
    if (!puedeEnviar) return;
    if (
      !window.confirm(
        `Vamos a enviar ${docs.length === 1 ? 'tu documento' : `tus ${docs.length} documentos`} de contratación al correo de tu tutor (${correoTutor}). ¿Continuar?`,
      )
    )
      return;
    setEnviando(true);
    setMsgEnvio(null);
    try {
      const fn = httpsCallable<
        { token: string; cedula: string },
        { ok: true; a: string; enviados: number; adjuntos: boolean }
      >(functions, 'enviarDocsInstitucionPortal');
      const res = await fn({ token, cedula });
      const a = res.data.a || correoTutor;
      setMsgEnvio({ tipo: 'ok', texto: `Enviados a ${a}` });
      onEnviado(a, Date.now());
    } catch (e) {
      setMsgEnvio({ tipo: 'err', texto: mensajeErrorSubida(e, 'No se pudieron enviar. Reintenta.') });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-brand-card overflow-hidden">
      <div className="px-5 sm:px-7 py-4 border-b border-slate-100 flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 min-w-0">
          <GraduationCap size={18} strokeWidth={1.75} className="text-brand-600 mt-0.5 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-text-strong">
              Mi contrato de aprendizaje
            </h2>
            <p className="text-[12px] text-text-muted mt-0.5">
              Tu tutor, tus documentos de contratación y el envío a tu institución.
            </p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center text-[11.5px] font-medium border rounded-full px-2.5 py-0.5 ${estado.cls}`}
        >
          {estado.texto}
        </span>
      </div>

      <div className="px-5 sm:px-7 py-5 space-y-6">
        <TutorBloque
          token={token}
          cedula={cedula}
          tutor={datos.tutor}
          onGuardado={onTutorGuardado}
        />

        <Bloque titulo="Documentos de contratación">
          {docs.length === 0 ? (
            <p className="text-[13px] text-text-muted leading-[1.55]">
              Cuando Gestión Humana cargue tu contrato de aprendizaje, la ARL y tus afiliaciones,
              los verás aquí para descargarlos.
            </p>
          ) : (
            <ul className="space-y-2">
              {docs.map((d) => (
                <li key={d.clave} className="rounded-md bg-slate-50 px-3 py-2">
                  <p className="text-[13px] font-medium text-text-strong">{d.nombre}</p>
                  <ul className="mt-1 space-y-0.5">
                    {d.archivos.map((a, i) => (
                      <li key={`${a.url}-${i}`} className="flex items-center gap-2 text-[12px]">
                        <FileText size={13} strokeWidth={1.75} className="text-text-subtle shrink-0" />
                        <a
                          href={a.url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate text-brand-700 hover:text-brand-800 hover:underline"
                        >
                          {a.nombre || `Descargar archivo ${i + 1}`}
                        </a>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Bloque>

        <Bloque titulo="Enviar a mi institución">
          <p className="text-[12.5px] text-text-muted leading-[1.55]">
            Envía con un clic tus documentos de contratación al correo de tu tutor.
          </p>
          <div className="mt-3 flex items-center gap-3 flex-wrap">
            <Button
              onClick={enviarInstitucion}
              loading={enviando}
              disabled={!puedeEnviar}
              variant="brand-primary"
              icon={<Send size={14} strokeWidth={1.9} />}
            >
              {enviando ? 'Enviando…' : 'Enviar a mi institución'}
            </Button>
            {!enviando && docs.length > 0 && !EMAIL_RE.test(correoTutor) && (
              <span className="text-[12px] text-warning-700">
                Registra el correo de tu tutor para poder enviarlos.
              </span>
            )}
          </div>
          {msgEnvio && (
            <p
              className={`mt-2 text-[12.5px] ${
                msgEnvio.tipo === 'ok' ? 'text-success-700' : 'text-danger-700'
              }`}
            >
              {msgEnvio.tipo === 'ok' && (
                <Check size={13} strokeWidth={2.25} className="inline -mt-0.5 mr-1" />
              )}
              {msgEnvio.texto}
            </p>
          )}
          {!!datos.ultimo_envio_institucion_ms && (
            <p className="mt-2 text-[11.5px] text-text-subtle tabular-nums">
              Último envío: {formatearFecha(new Date(datos.ultimo_envio_institucion_ms), 'dd/MM/yyyy HH:mm')}
              {datos.ultimo_envio_institucion_a && ` · a ${datos.ultimo_envio_institucion_a}`}
            </p>
          )}
        </Bloque>
      </div>
    </section>
  );
}

/** "Mi tutor": muestra lo guardado o el formulario para registrarlo/editarlo. */
function TutorBloque({
  token,
  cedula,
  tutor,
  onGuardado,
}: {
  token: string;
  cedula: string;
  tutor: TutorAprendizPortal | null;
  onGuardado: (tutor: TutorAprendizPortal) => void;
}) {
  const [editando, setEditando] = useState(!tutor);
  const [form, setForm] = useState<TutorAprendizPortal>({
    nombre: tutor?.nombre ?? '',
    telefono: tutor?.telefono ?? '',
    correo: tutor?.correo ?? '',
  });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function abrirEdicion() {
    setForm({
      nombre: tutor?.nombre ?? '',
      telefono: tutor?.telefono ?? '',
      correo: tutor?.correo ?? '',
    });
    setErr(null);
    setEditando(true);
  }

  async function guardar() {
    const limpio: TutorAprendizPortal = {
      nombre: form.nombre.trim(),
      telefono: form.telefono.trim(),
      correo: form.correo.trim().toLowerCase(),
    };
    // Mismas reglas que el servidor (registrarTutorPortal), para avisar antes.
    if (limpio.nombre.length < 3) {
      setErr('Escribe el nombre de tu tutor.');
      return;
    }
    if (limpio.telefono.replace(/\D/g, '').length < 7) {
      setErr('Escribe un teléfono válido de tu tutor.');
      return;
    }
    if (limpio.correo && !EMAIL_RE.test(limpio.correo)) {
      setErr('El correo del tutor no es válido.');
      return;
    }
    setGuardando(true);
    setErr(null);
    try {
      const fn = httpsCallable<
        { token: string; cedula: string; tutor: TutorAprendizPortal },
        { ok: true; tutor: TutorAprendizPortal }
      >(functions, 'registrarTutorPortal');
      const res = await fn({ token, cedula, tutor: limpio });
      onGuardado(res.data.tutor ?? limpio);
      setEditando(false);
    } catch (e) {
      setErr(mensajeErrorSubida(e, 'No se pudo guardar. Reintenta.'));
    } finally {
      setGuardando(false);
    }
  }

  if (!editando && tutor) {
    return (
      <Bloque
        titulo="Mi tutor"
        accion={
          <button
            type="button"
            onClick={abrirEdicion}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:text-brand-800"
          >
            <Pencil size={12} strokeWidth={1.9} />
            Editar
          </button>
        }
      >
        <div className="rounded-md bg-slate-50 px-3 py-2.5 space-y-1 text-[13px]">
          <p className="flex items-center gap-2 text-text-strong font-medium">
            <UserRound size={14} strokeWidth={1.75} className="text-text-subtle shrink-0" />
            {tutor.nombre || '—'}
          </p>
          <p className="text-text-body pl-[22px] tabular-nums">{tutor.telefono || '—'}</p>
          {tutor.correo ? (
            <p className="flex items-center gap-2 text-text-body">
              <Mail size={14} strokeWidth={1.75} className="text-text-subtle shrink-0" />
              {tutor.correo}
            </p>
          ) : (
            <p className="text-[12px] text-warning-700 pl-[22px]">
              Sin correo: agrégalo para poder enviar tus documentos a la institución.
            </p>
          )}
        </div>
      </Bloque>
    );
  }

  return (
    <Bloque titulo="Mi tutor">
      <p className="text-[12.5px] text-text-muted leading-[1.55] mb-3">
        Una vez te asignen, registra el nombre y el teléfono de tu tutor (tu contacto directo en la
        institución).
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          label="Nombre del tutor"
          name="tutor_nombre"
          autoComplete="off"
          value={form.nombre}
          onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
          disabled={guardando}
        />
        <Input
          label="Teléfono"
          name="tutor_telefono"
          inputMode="tel"
          autoComplete="off"
          value={form.telefono}
          onChange={(e) => setForm((f) => ({ ...f, telefono: e.target.value }))}
          disabled={guardando}
        />
        <div className="sm:col-span-2">
          <Input
            label="Correo (opcional)"
            name="tutor_correo"
            type="email"
            autoComplete="off"
            hint="Lo necesitas para enviar tus documentos a la institución."
            value={form.correo}
            onChange={(e) => setForm((f) => ({ ...f, correo: e.target.value }))}
            disabled={guardando}
          />
        </div>
      </div>
      {err && <p className="mt-2 text-[12px] text-danger-700">{err}</p>}
      <div className="mt-3 flex items-center gap-2">
        <Button
          onClick={guardar}
          loading={guardando}
          disabled={guardando}
          variant="brand-primary"
          icon={<Check size={14} strokeWidth={2} />}
        >
          {guardando ? 'Guardando…' : 'Guardar tutor'}
        </Button>
        {tutor && (
          <Button
            onClick={() => {
              setErr(null);
              setEditando(false);
            }}
            disabled={guardando}
            variant="neutral-tertiary"
          >
            Cancelar
          </Button>
        )}
      </div>
    </Bloque>
  );
}

function Bloque({
  titulo,
  accion,
  children,
}: {
  titulo: string;
  accion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <p className="text-[10px] font-bold tracking-[0.08em] uppercase text-text-subtle">{titulo}</p>
        {accion}
      </div>
      {children}
    </div>
  );
}
