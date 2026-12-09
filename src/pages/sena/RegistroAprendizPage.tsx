import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { Check, GraduationCap, Upload } from 'lucide-react';
import { EquitelLogo } from '../../components/EquitelLogo';
import { Button, Card, Pill } from '../../components/brand';
import { TurnstileWidget } from '../../components/portal/TurnstileWidget';
import { auth, functions, storage } from '../../lib/firebase';
import { asegurarSesionAnonima } from '../../lib/sesionAnonima';
import { ETAPA_LABEL, MODALIDAD_LABEL, NIVEL_FORMACION_LABEL, TIPO_APRENDIZ_LABEL } from '../../schemas/senaSchema';
import { MB, mensajeErrorSubida, prepararArchivo } from '../../utils/archivos';
import { mensajeErrorFuncion } from '../../utils/errores';
import { cn } from '../../utils/cn';

/**
 * RegistroAprendizPage · /aprendices/registro[?vacante=id] — formulario público
 * de aprendices (Guía Karen, paso 2). Una sola inscripción por persona; el
 * servidor decide si es viable (contrato de aprendizaje + en formación), si
 * queda en la bolsa (inicia más adelante) o si se postula a la solicitud.
 */

const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
const CONSENT_DEFAULT = {
  version: 'v1-2026-07',
  politica_url: 'https://equitel.com.co/tratamiento-de-datos-personales',
};

interface InstitucionPublica {
  id: string;
  nombre: string;
  tipo: string;
  programas: string[];
}
interface VacantePublica {
  id: string;
  consecutivo: string;
  empresa_nombre: string;
  sede_nombre: string;
  tipo_aprendiz: string;
  programa_aprendiz: string;
  etapa_aprendiz: string;
  funciones_aprendiz: string;
}
type Resultado = 'postulado' | 'bolsa' | 'no_viable';

const inputCls = cn(
  'block w-full bg-slate-50 border border-slate-200 rounded-md',
  'px-3 py-2 text-[13px] text-text-strong placeholder:text-text-subtle',
  'focus:bg-white focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40',
);

function Campo({ label, children, ayuda }: { label: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted mb-1">{label}</span>
      {children}
      {ayuda && <span className="block mt-1 text-[11px] text-text-muted">{ayuda}</span>}
    </label>
  );
}

const CONTACTO_VACIO = { nombre: '', cargo: '', telefono: '', correo: '' };

export default function RegistroAprendizPage() {
  const [params] = useSearchParams();
  const vacanteId = params.get('vacante') ?? '';

  const [cargando, setCargando] = useState(true);
  const [instituciones, setInstituciones] = useState<InstitucionPublica[]>([]);
  const [vacante, setVacante] = useState<VacantePublica | null>(null);
  const [consent, setConsent] = useState(CONSENT_DEFAULT);

  const [form, setForm] = useState({
    nombres: '',
    apellidos: '',
    documento_tipo: 'CC',
    documento_numero: '',
    email: '',
    telefono: '',
    ciudad_residencia: '',
    tipo_aprendiz: 'sena',
    institucion_id: '',
    institucion_nombre: '',
    programa: '',
    nivel_formacion: '',
    ficha: '',
    estado_formacion: '',
    etapa: '',
    modalidad: '',
    fecha_disponibilidad: '',
  });
  const [instructor, setInstructor] = useState(CONTACTO_VACIO);
  const [contactoAval, setContactoAval] = useState(CONTACTO_VACIO);
  const [cv, setCv] = useState<File | null>(null);
  const [habeas, setHabeas] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaError, setCaptchaError] = useState(false);
  const [resetCaptcha, setResetCaptcha] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    (async () => {
      try {
        await asegurarSesionAnonima();
      } catch {
        /* el callable de contexto no exige sesión */
      }
      try {
        const fn = httpsCallable<
          { vacante_id?: string },
          {
            consent: { version: string; politica_url: string } | null;
            instituciones: InstitucionPublica[];
            vacante: VacantePublica | null;
          }
        >(functions, 'contextoRegistroAprendiz');
        const res = await fn(vacanteId ? { vacante_id: vacanteId } : {});
        setInstituciones(res.data.instituciones ?? []);
        setVacante(res.data.vacante);
        if (res.data.consent?.version && res.data.consent.politica_url) setConsent(res.data.consent);
        if (res.data.vacante?.tipo_aprendiz === 'universitario') set({ tipo_aprendiz: 'universitario' });
      } catch (e) {
        console.warn('No se pudo cargar el contexto del registro', e);
      } finally {
        setCargando(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vacanteId]);

  const instsDelTipo = instituciones.filter((i) => !i.tipo || i.tipo === form.tipo_aprendiz || i.tipo === 'ambos');
  const instSel = instituciones.find((i) => i.id === form.institucion_id);
  const captchaRequerido = !!TURNSTILE_SITE_KEY;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!cv) return setError('Adjunta tu hoja de vida en PDF.');
    if (!habeas) return setError('Debes autorizar el tratamiento de tus datos personales para continuar.');
    if (captchaRequerido && !captcha) return setError('Completa la verificación de seguridad.');
    if (!form.institucion_id && !form.institucion_nombre.trim() && form.tipo_aprendiz !== 'sena') {
      return setError('Indica tu institución.');
    }
    setEnviando(true);
    try {
      let cvUrl: string;
      try {
        const listo = await prepararArchivo(cv, { permitidos: ['pdf'], maxBytes: 5 * MB });
        await asegurarSesionAnonima();
        const r = ref(storage, `cvs/aprendices/${Date.now()}_${listo.nombreSeguro}`);
        await uploadBytes(r, listo.blob, {
          contentType: listo.contentType,
          customMetadata: { uploaderUid: auth.currentUser?.uid ?? '' },
        });
        cvUrl = await getDownloadURL(r);
      } catch (err) {
        setError(mensajeErrorSubida(err));
        return;
      }
      const fn = httpsCallable<Record<string, unknown>, { ok: true; resultado: Resultado }>(functions, 'registrarAprendizPostulante');
      const res = await fn({
        ...form,
        institucion_nombre: instSel?.nombre ?? form.institucion_nombre,
        instructor,
        contacto_aval: contactoAval,
        cv_url: cvUrl,
        vacante_id: vacante?.id ?? '',
        captcha_token: captcha ?? '',
        habeas: { aceptado: true, version: consent.version, politica_url: consent.politica_url },
      });
      setResultado(res.data.resultado);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(mensajeErrorFuncion(err, 'No pudimos registrar tus datos. Inténtalo de nuevo en unos minutos.'));
      setResetCaptcha((n) => n + 1);
    } finally {
      setEnviando(false);
    }
  }

  if (resultado) {
    const textos: Record<Resultado, { titulo: string; cuerpo: string }> = {
      postulado: {
        titulo: '¡Gracias por registrarte!',
        cuerpo:
          'Recibimos tu hoja de vida para esta solicitud de aprendiz. El equipo de Atracción la revisará y te contactará por correo o WhatsApp.',
      },
      bolsa: {
        titulo: '¡Gracias por registrarte!',
        cuerpo:
          'Tu hoja de vida quedó en nuestra base de aprendices. Te contactaremos cuando se abra un cupo que se ajuste a tu perfil y a tu fecha de inicio.',
      },
      no_viable: {
        titulo: 'Gracias por tu interés',
        cuerpo:
          'Por ahora solo vinculamos aprendices con contrato de aprendizaje que estén en formación. Te enviamos un correo con más información.',
      },
    };
    const t = textos[resultado];
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6 py-16">
        <div className="max-w-lg w-full">
          <Card padding="lg">
            <div className="text-center">
              <div className="mx-auto h-14 w-14 rounded-full bg-success-50 text-success-700 flex items-center justify-center">
                <Check size={26} strokeWidth={2} />
              </div>
              <h1 className="mt-4 text-[24px] font-semibold tracking-[-0.012em] text-text-strong">{t.titulo}</h1>
              <p className="mt-2 text-[13px] text-text-body leading-[1.55]">{t.cuerpo}</p>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="relative overflow-hidden bg-text-strong text-white py-14 px-6">
        <div aria-hidden className="pointer-events-none absolute -right-40 -bottom-48 h-96 w-[560px] rounded-full bg-brand-600 opacity-90" />
        <div className="relative max-w-4xl mx-auto">
          <div className="flex items-center gap-4 mb-6">
            <EquitelLogo size={36} />
            <span className="h-7 w-px bg-white/25" aria-hidden />
            <span className="text-[10px] uppercase tracking-[0.22em] text-white/80 font-bold">Aprendices</span>
          </div>
          <h1 className="text-[40px] md:text-[48px] font-light leading-[1.05] tracking-[-0.03em] max-w-3xl">
            {vacante ? `Aprendiz ${TIPO_APRENDIZ_LABEL[vacante.tipo_aprendiz as 'sena'] ?? ''} · ${vacante.programa_aprendiz}` : 'Registro de aprendices'}
          </h1>
          <p className="text-white/75 mt-3 text-[16px] leading-[1.45]">
            {vacante
              ? `${vacante.empresa_nombre}${vacante.sede_nombre ? ` · ${vacante.sede_nombre}` : ''}`
              : 'Déjanos tus datos para tener en cuenta tu perfil en nuestras plazas de aprendizaje.'}
          </p>
          {vacante && (
            <div className="mt-5 flex gap-2 flex-wrap">
              <span className="inline-flex items-center rounded-full bg-white/10 border border-white/20 px-3 py-1 text-[11px] font-mono">{vacante.consecutivo}</span>
              {vacante.etapa_aprendiz && (
                <span className="inline-flex items-center rounded-full bg-white/10 border border-white/20 px-3 py-1 text-[11px]">
                  Etapa {ETAPA_LABEL[vacante.etapa_aprendiz]?.toLowerCase() ?? vacante.etapa_aprendiz}
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        {vacanteId && !cargando && !vacante && (
          <Card padding="md">
            <p className="text-[13px] text-text-body">
              Esta solicitud ya no recibe postulaciones, pero puedes registrarte igual: tu hoja de vida quedará en nuestra base de aprendices.
            </p>
          </Card>
        )}
        {vacante?.funciones_aprendiz && (
          <Card padding="lg">
            <Pill tono="brand">Sobre la plaza</Pill>
            <p className="mt-3 text-[14px] text-text-body whitespace-pre-line leading-[1.65]">{vacante.funciones_aprendiz}</p>
          </Card>
        )}

        <form onSubmit={onSubmit} className="space-y-6">
          <Card padding="lg">
            <h2 className="text-[18px] font-semibold text-text-strong mb-4">Tus datos</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Campo label="Nombres *">
                <input className={inputCls} required value={form.nombres} onChange={(e) => set({ nombres: e.target.value })} />
              </Campo>
              <Campo label="Apellidos *">
                <input className={inputCls} required value={form.apellidos} onChange={(e) => set({ apellidos: e.target.value })} />
              </Campo>
              <Campo label="Tipo de documento *">
                <select className={inputCls} value={form.documento_tipo} onChange={(e) => set({ documento_tipo: e.target.value })}>
                  <option value="CC">Cédula de ciudadanía</option>
                  <option value="TI">Tarjeta de identidad</option>
                  <option value="CE">Cédula de extranjería</option>
                  <option value="PPT">PPT</option>
                  <option value="PEP">PEP</option>
                  <option value="PA">Pasaporte</option>
                </select>
              </Campo>
              <Campo label="Número de documento *">
                <input className={inputCls} required inputMode="numeric" value={form.documento_numero} onChange={(e) => set({ documento_numero: e.target.value })} />
              </Campo>
              <Campo label="Correo *">
                <input className={inputCls} required type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
              </Campo>
              <Campo label="Celular *">
                <input className={inputCls} required inputMode="tel" value={form.telefono} onChange={(e) => set({ telefono: e.target.value })} />
              </Campo>
              <Campo label="Ciudad de residencia">
                <input className={inputCls} value={form.ciudad_residencia} onChange={(e) => set({ ciudad_residencia: e.target.value })} />
              </Campo>
            </div>
          </Card>

          <Card padding="lg">
            <h2 className="text-[18px] font-semibold text-text-strong mb-4">Tu formación</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Campo label="Eres aprendiz *">
                <select
                  className={inputCls}
                  value={form.tipo_aprendiz}
                  onChange={(e) => set({ tipo_aprendiz: e.target.value, institucion_id: '', programa: '' })}
                >
                  <option value="sena">SENA</option>
                  <option value="universitario">Universitario</option>
                </select>
              </Campo>
              <Campo label={form.tipo_aprendiz === 'sena' ? 'Centro / institución' : 'Universidad o institución *'}>
                <select className={inputCls} value={form.institucion_id} onChange={(e) => set({ institucion_id: e.target.value, programa: '' })}>
                  <option value="">{instsDelTipo.length ? 'Selecciona…' : 'Escríbela abajo'}</option>
                  {instsDelTipo.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.nombre}
                    </option>
                  ))}
                  {instsDelTipo.length > 0 && <option value="">Otra (escríbela abajo)</option>}
                </select>
              </Campo>
              {!form.institucion_id && (
                <Campo label="Nombre de la institución">
                  <input className={inputCls} value={form.institucion_nombre} onChange={(e) => set({ institucion_nombre: e.target.value })} />
                </Campo>
              )}
              <Campo label="Programa de formación *">
                <input className={inputCls} required list="programas-inst" value={form.programa} onChange={(e) => set({ programa: e.target.value })} />
                <datalist id="programas-inst">
                  {(instSel?.programas ?? []).map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </Campo>
              <Campo label="Nivel">
                <select className={inputCls} value={form.nivel_formacion} onChange={(e) => set({ nivel_formacion: e.target.value })}>
                  <option value="">Selecciona…</option>
                  {Object.entries(NIVEL_FORMACION_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo label="Ficha / código">
                <input className={inputCls} value={form.ficha} onChange={(e) => set({ ficha: e.target.value })} />
              </Campo>
              <Campo label="Estado de tu formación *" ayuda="Para el contrato de aprendizaje debes estar estudiando.">
                <select
                  className={inputCls}
                  required
                  value={form.estado_formacion === 'terminado' ? 'terminado' : form.etapa}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'terminado') set({ estado_formacion: 'terminado', etapa: '' });
                    else if (v) set({ estado_formacion: 'estudiando', etapa: v });
                    else set({ estado_formacion: '', etapa: '' });
                  }}
                >
                  <option value="">Selecciona…</option>
                  <option value="lectiva">Estoy en etapa lectiva</option>
                  <option value="productiva">Estoy en etapa productiva</option>
                  <option value="terminado">Ya terminé mi formación</option>
                </select>
              </Campo>
              <Campo label="Modalidad de tu práctica *">
                <select className={inputCls} required value={form.modalidad} onChange={(e) => set({ modalidad: e.target.value })}>
                  <option value="">Selecciona…</option>
                  {Object.entries(MODALIDAD_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo label="¿Desde cuándo puedes iniciar? *">
                <input className={inputCls} required type="date" value={form.fecha_disponibilidad} onChange={(e) => set({ fecha_disponibilidad: e.target.value })} />
              </Campo>
            </div>
          </Card>

          <Card padding="lg">
            <h2 className="text-[18px] font-semibold text-text-strong mb-1">Contactos de tu institución</h2>
            <p className="text-[12px] text-text-muted mb-4">Los usamos para pedir la carta de aval y coordinar tu práctica.</p>
            {(
              [
                ['Tu instructor o tutor', instructor, setInstructor],
                ['A quién le pedimos la carta de aval', contactoAval, setContactoAval],
              ] as const
            ).map(([titulo, val, setVal]) => (
              <div key={titulo} className="mb-4 last:mb-0">
                <p className="text-[13px] font-medium text-text-strong mb-2">{titulo}</p>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <input className={inputCls} placeholder="Nombre" value={val.nombre} onChange={(e) => setVal({ ...val, nombre: e.target.value })} />
                  <input className={inputCls} placeholder="Cargo" value={val.cargo} onChange={(e) => setVal({ ...val, cargo: e.target.value })} />
                  <input className={inputCls} placeholder="Teléfono" value={val.telefono} onChange={(e) => setVal({ ...val, telefono: e.target.value })} />
                  <input className={inputCls} placeholder="Correo" type="email" value={val.correo} onChange={(e) => setVal({ ...val, correo: e.target.value })} />
                </div>
              </div>
            ))}
          </Card>

          <Card padding="lg">
            <h2 className="text-[18px] font-semibold text-text-strong mb-4">Hoja de vida</h2>
            <label className="flex items-center gap-3 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-4 cursor-pointer hover:bg-white">
              <Upload size={18} className="text-text-muted" />
              <span className="text-[13px] text-text-body">{cv ? cv.name : 'Adjunta tu hoja de vida en PDF (máx. 5 MB)'}</span>
              <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => setCv(e.target.files?.[0] ?? null)} />
            </label>

            <label className="mt-5 flex items-start gap-2 text-[12px] text-text-body leading-[1.5]">
              <input type="checkbox" className="mt-0.5" checked={habeas} onChange={(e) => setHabeas(e.target.checked)} />
              <span>
                Autorizo el tratamiento de mis datos personales según la{' '}
                <a href={consent.politica_url} target="_blank" rel="noreferrer" className="text-brand-700 underline">
                  política de tratamiento de datos
                </a>
                .
              </span>
            </label>

            {captchaRequerido && (
              <div className="mt-4">
                <TurnstileWidget siteKey={TURNSTILE_SITE_KEY} onToken={setCaptcha} onError={() => setCaptchaError(true)} resetTrigger={resetCaptcha} />
                {captchaError && (
                  <p className="text-[11px] text-danger-700">
                    No cargó la verificación de seguridad. Desactiva el bloqueador de anuncios o la VPN y recarga la página.
                  </p>
                )}
              </div>
            )}

            {error && <p className="mt-4 text-[13px] text-danger-700">{error}</p>}

            <div className="mt-5 flex justify-end">
              <Button type="submit" variant="brand-primary" size="large" loading={enviando} disabled={cargando} icon={<GraduationCap size={16} />}>
                Enviar mi registro
              </Button>
            </div>
          </Card>
        </form>
      </main>
    </div>
  );
}
