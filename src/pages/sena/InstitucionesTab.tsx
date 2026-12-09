import { useEffect, useState } from 'react';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { ExternalLink, Plus } from 'lucide-react';
import { Button, Pill } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { storage } from '../../lib/firebase';
import { useColeccion } from '../../hooks/useColeccion';
import { useMutacion } from '../../hooks/useMutacion';
import { MB, mensajeErrorSubida, prepararArchivo } from '../../utils/archivos';
import type { ConfigSenaDoc, InstitucionDoc } from '../../schemas/senaSchema';
import { diasCalendarioEntreIso, fechaCorta } from '../../utils/sena';
import { Aviso, Campo, Tabla, inputCls, tdCls, thCls } from './comunSena';

/**
 * Base de instituciones (Guía, paso 10): convenio vigente (con el archivo y su
 * fecha de vencimiento, que dispara la alerta), programas avalados y el
 * contacto a quien se le piden los avales.
 */
export function InstitucionesTab({ cfg, hoy }: { cfg: ConfigSenaDoc; hoy: string }) {
  const { docs, cargando } = useColeccion<InstitucionDoc>('instituciones', { limit: 500 });
  const [editar, setEditar] = useState<InstitucionDoc | 'nueva' | null>(null);
  const [verInactivas, setVerInactivas] = useState(false);
  const lista = docs
    .filter((i) => verInactivas || i.activa !== false)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-[12.5px] text-text-body">
          <input type="checkbox" checked={verInactivas} onChange={(e) => setVerInactivas(e.target.checked)} /> Ver inactivas
        </label>
        <Button size="small" variant="brand-primary" icon={<Plus size={14} />} onClick={() => setEditar('nueva')}>
          Nueva institución
        </Button>
      </div>
      <Tabla>
        <thead>
          <tr>
            <th className={thCls}>Institución</th>
            <th className={thCls}>Convenio</th>
            <th className={thCls}>Programas avalados</th>
            <th className={thCls}>Contacto para avales</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((i) => {
            const dias = i.convenio_vence ? diasCalendarioEntreIso(hoy, i.convenio_vence) : null;
            return (
              <tr key={i.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditar(i)}>
                <td className={tdCls}>
                  <span className="font-medium text-text-strong">{i.nombre}</span>
                  <span className="block text-[11px] text-text-muted">
                    {i.tipo === 'universitario' ? 'Universidad / institución' : 'SENA / técnica'}
                    {i.ciudad ? ` · ${i.ciudad}` : ''}
                    {i.activa === false ? ' · inactiva' : ''}
                  </span>
                </td>
                <td className={tdCls}>
                  {i.convenio_vigente ? (
                    dias != null && dias < 0 ? (
                      <Pill tono="danger">Vencido {fechaCorta(i.convenio_vence)}</Pill>
                    ) : dias != null && dias <= cfg.dias_alerta_convenio ? (
                      <Pill tono="warning">Vence {fechaCorta(i.convenio_vence)}</Pill>
                    ) : (
                      <Pill tono="success">Vigente{i.convenio_vence ? ` · ${fechaCorta(i.convenio_vence)}` : ''}</Pill>
                    )
                  ) : (
                    <Pill tono="neutral">Sin convenio</Pill>
                  )}
                  {i.convenio_url && (
                    <a href={i.convenio_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="mt-1 flex items-center gap-1 text-[11px] text-brand-700 hover:underline">
                      <ExternalLink size={11} /> Ver convenio
                    </a>
                  )}
                </td>
                <td className={tdCls}>
                  {i.programas?.length ? (
                    <span>
                      {i.programas.slice(0, 3).map((p) => p.nombre).join(', ')}
                      {i.programas.length > 3 ? ` y ${i.programas.length - 3} más` : ''}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className={tdCls}>
                  {i.contacto_aval ? (
                    <>
                      {i.contacto_aval.nombre}
                      <span className="block text-[11px] text-text-muted">{[i.contacto_aval.correo, i.contacto_aval.telefono].filter(Boolean).join(' · ')}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
          {!cargando && lista.length === 0 && (
            <tr>
              <td className={tdCls} colSpan={4}>
                Aún no hay instituciones registradas.
              </td>
            </tr>
          )}
        </tbody>
      </Tabla>
      <InstitucionModal inst={editar} onClose={() => setEditar(null)} />
    </div>
  );
}

function InstitucionModal({ inst, onClose }: { inst: InstitucionDoc | 'nueva' | null; onClose: () => void }) {
  const { crear, actualizar } = useMutacion();
  const actual = inst && inst !== 'nueva' ? inst : null;
  const [f, setF] = useState({
    nombre: '',
    tipo: 'sena' as 'sena' | 'universitario',
    nit: '',
    ciudad: '',
    activa: true,
    convenio_vigente: false,
    convenio_inicio: '',
    convenio_vence: '',
    programas: '',
    aval_nombre: '',
    aval_cargo: '',
    aval_telefono: '',
    aval_correo: '',
    observaciones: '',
  });
  const [archivo, setArchivo] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!inst) return;
    setF({
      nombre: actual?.nombre ?? '',
      tipo: actual?.tipo ?? 'sena',
      nit: actual?.nit ?? '',
      ciudad: actual?.ciudad ?? '',
      activa: actual?.activa ?? true,
      convenio_vigente: actual?.convenio_vigente ?? false,
      convenio_inicio: actual?.convenio_inicio ?? '',
      convenio_vence: actual?.convenio_vence ?? '',
      programas: (actual?.programas ?? []).map((p) => p.nombre).join('\n'),
      aval_nombre: actual?.contacto_aval?.nombre ?? '',
      aval_cargo: actual?.contacto_aval?.cargo ?? '',
      aval_telefono: actual?.contacto_aval?.telefono ?? '',
      aval_correo: actual?.contacto_aval?.correo ?? '',
      observaciones: actual?.observaciones ?? '',
    });
    setArchivo(null);
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inst]);

  if (!inst) return null;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  async function guardar() {
    setErr(null);
    if (f.nombre.trim().length < 2) return setErr('Escribe el nombre de la institución.');
    setGuardando(true);
    try {
      const datos: Record<string, unknown> = {
        nombre: f.nombre.trim(),
        tipo: f.tipo,
        nit: f.nit.trim(),
        ciudad: f.ciudad.trim(),
        activa: f.activa,
        convenio_vigente: f.convenio_vigente,
        convenio_inicio: f.convenio_inicio || null,
        convenio_vence: f.convenio_vence || null,
        programas: f.programas
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((nombre) => ({ nombre })),
        contacto_aval:
          f.aval_nombre || f.aval_correo || f.aval_telefono
            ? { nombre: f.aval_nombre.trim(), cargo: f.aval_cargo.trim(), telefono: f.aval_telefono.trim(), correo: f.aval_correo.trim() }
            : null,
        observaciones: f.observaciones.trim(),
      };
      let id = actual?.id ?? '';
      if (!actual) {
        id = await crear('instituciones', { ...datos, convenio_url: null, convenio_nombre_archivo: null });
      } else {
        await actualizar('instituciones', id, datos);
      }
      if (archivo) {
        const listo = await prepararArchivo(archivo, { permitidos: ['pdf', 'imagen', 'word'], maxBytes: 15 * MB });
        const r = ref(storage, `sena_convenios/${id}/${Date.now()}_${listo.nombreSeguro}`);
        await uploadBytes(r, listo.blob, { contentType: listo.contentType });
        const url = await getDownloadURL(r);
        await actualizar('instituciones', id, { convenio_url: url, convenio_nombre_archivo: listo.nombreSeguro });
      }
      onClose();
    } catch (e) {
      setErr(archivo ? mensajeErrorSubida(e, 'No se pudo guardar.') : e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={actual ? actual.nombre : 'Nueva institución'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="neutral-secondary" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button variant="brand-primary" onClick={guardar} loading={guardando}>
            Guardar
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {err && <Aviso tono="error">{err}</Aviso>}
        <div className="grid gap-3 md:grid-cols-2">
          <Campo label="Nombre" requerido>
            <input className={inputCls} value={f.nombre} onChange={(e) => set('nombre', e.target.value)} />
          </Campo>
          <Campo label="Tipo">
            <select className={inputCls} value={f.tipo} onChange={(e) => set('tipo', e.target.value as 'sena' | 'universitario')}>
              <option value="sena">SENA / técnica</option>
              <option value="universitario">Universidad</option>
            </select>
          </Campo>
          <Campo label="NIT">
            <input className={inputCls} value={f.nit} onChange={(e) => set('nit', e.target.value)} />
          </Campo>
          <Campo label="Ciudad">
            <input className={inputCls} value={f.ciudad} onChange={(e) => set('ciudad', e.target.value)} />
          </Campo>
        </div>
        <label className="flex items-center gap-2 text-[12.5px]">
          <input type="checkbox" checked={f.activa} onChange={(e) => set('activa', e.target.checked)} /> Activa (aparece en el formulario de inscripción)
        </label>

        <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
          <legend className="px-1 text-[12px] font-semibold text-text-muted">Convenio</legend>
          <label className="flex items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={f.convenio_vigente} onChange={(e) => set('convenio_vigente', e.target.checked)} /> Tiene convenio vigente
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <Campo label="Inicio">
              <input type="date" className={inputCls} value={f.convenio_inicio} onChange={(e) => set('convenio_inicio', e.target.value)} />
            </Campo>
            <Campo label="Vence" hint="Te avisamos antes del vencimiento.">
              <input type="date" className={inputCls} value={f.convenio_vence} onChange={(e) => set('convenio_vence', e.target.value)} />
            </Campo>
          </div>
          <Campo label="Archivo del convenio (PDF, imagen o Word)">
            <input type="file" accept=".pdf,.doc,.docx,image/*" className="text-[12.5px]" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          </Campo>
          {actual?.convenio_url && (
            <a href={actual.convenio_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-brand-700 hover:underline">
              <ExternalLink size={12} /> {actual.convenio_nombre_archivo || 'Convenio actual'}
            </a>
          )}
        </fieldset>

        <Campo label="Programas avalados" hint="Uno por línea.">
          <textarea className={inputCls} rows={4} value={f.programas} onChange={(e) => set('programas', e.target.value)} />
        </Campo>

        <fieldset className="grid gap-3 rounded-md border border-slate-200 p-3 md:grid-cols-2">
          <legend className="px-1 text-[12px] font-semibold text-text-muted">Contacto para avales</legend>
          <Campo label="Nombre">
            <input className={inputCls} value={f.aval_nombre} onChange={(e) => set('aval_nombre', e.target.value)} />
          </Campo>
          <Campo label="Cargo">
            <input className={inputCls} value={f.aval_cargo} onChange={(e) => set('aval_cargo', e.target.value)} />
          </Campo>
          <Campo label="Teléfono">
            <input className={inputCls} value={f.aval_telefono} onChange={(e) => set('aval_telefono', e.target.value)} />
          </Campo>
          <Campo label="Correo">
            <input className={inputCls} type="email" value={f.aval_correo} onChange={(e) => set('aval_correo', e.target.value)} />
          </Campo>
        </fieldset>

        <Campo label="Observaciones">
          <textarea className={inputCls} rows={2} value={f.observaciones} onChange={(e) => set('observaciones', e.target.value)} />
        </Campo>
      </div>
    </Modal>
  );
}
