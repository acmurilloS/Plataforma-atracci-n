import { useMemo, useState } from 'react';
import { doc, serverTimestamp, writeBatch, collection } from 'firebase/firestore';
import { Upload } from 'lucide-react';
import { Button, Pill } from '../../components/brand';
import { Modal } from '../../components/ui/Modal';
import { auth, db } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useEmpresas, useUnidadesDeSede } from '../../hooks/useCatalogos';
import type { AprendizDoc } from '../../schemas/senaSchema';
import { esIso, fechaFinContratoIso, normalizar } from '../../utils/sena';
import { Aviso, Tabla, tdCls, thCls, useLideresSena } from './comunSena';

/**
 * Importa el Excel del indicador ("INDICADOR ATRACCION SENA"): hoja SENA (una
 * fila por aprendiz) + hoja Tetris (qué cupo cubre). Mapea por NOMBRE de
 * columna, deduplica por documento (o por nombre si no hay documento) contra
 * lo que ya está en la plataforma y muestra una vista previa antes de escribir.
 *
 * Estado ACTIVO → activo. PENDIENTE → contrato terminado con el reemplazo
 * pendiente (corre el plazo y la mora), salvo que traiga el integrante que lo
 * reemplazó.
 */

interface Props {
  open: boolean;
  onClose: () => void;
  existentes: AprendizDoc[];
}

type FilaImport = {
  ok: boolean;
  motivo: string;
  datos: Partial<AprendizDoc> & Record<string, unknown>;
};

const EMPRESA_DE_PREFIJO: Record<string, string> = { ET: 'EQT', CU: 'CUM', IG: 'ING', LT: 'LAP', LAP: 'LAP', SLP: 'SLP' };

function claveCol(s: unknown): string {
  return normalizar(String(s ?? '')).replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Nombre de unidad comparable: en el indicador "INGENERGIA X" es "IG X" en el catálogo. */
function claveUnidad(s: string): string {
  return normalizar(s).replace(/\s+/g, ' ').replace(/^ingenergia\b/, 'ig');
}

/** Palabras de un nombre (sin tildes, minúsculas, sin iniciales sueltas). */
function palabras(s: string): string[] {
  return normalizar(s)
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/** Excel serial / Date / texto → 'yyyy-MM-dd'. */
function aIso(v: unknown, parseSerial: (n: number) => { y: number; m: number; d: number } | null): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    const p = parseSerial(v);
    return p ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : null;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export function ImportarAprendicesModal({ open, onClose, existentes }: Props) {
  const { perfil } = useAuth();
  const { empresas } = useEmpresas();
  const { unidades } = useUnidadesDeSede();
  const { lideres } = useLideresSena(open);
  const [filas, setFilas] = useState<FilaImport[]>([]);
  const [archivo, setArchivo] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);

  const codigoLap = empresas.some((e) => e.codigo === 'SLP') ? 'SLP' : 'LAP';

  async function leer(file: File) {
    setErr(null);
    setOk(null);
    setFilas([]);
    setArchivo(file.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const parseSerial = (n: number) => {
        const p = XLSX.SSF.parse_date_code(n);
        return p ? { y: p.y, m: p.m, d: p.d } : null;
      };
      const hojaSena =
        wb.SheetNames.find((n) => claveCol(n) === 'sena') ??
        wb.SheetNames.find((n) => {
          const r = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, range: 0 })[0] ?? [];
          return r.some((c) => claveCol(c) === 'nombre del aprendiz');
        });
      if (!hojaSena) throw new Error('No encontré la hoja "SENA" (con la columna "NOMBRE DEL APRENDIZ").');
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[hojaSena], { header: 1, raw: true, defval: null });
      const head = (rows[0] ?? []).map(claveCol);
      const col = (...nombres: string[]) => head.findIndex((h) => nombres.includes(h));
      const C = {
        doc: col('doc'),
        num: col('numero de documento'),
        nombre: col('nombre del aprendiz'),
        reemplaza: col('reemplaza a'),
        correo: col('correo personal'),
        celular: col('celular'),
        lider: col('lider del aprendiz'),
        analista: col('analista'),
        empresa: col('empresa'),
        unidad: col('unidad'),
        ciudad: col('ciudad'),
        inst: col('datos de institucion academica', 'institucion'),
        programa: col('programa'),
        ingreso: col('fecha de ingreso contrato'),
        productiva: col('fecha inicio etapa productiva'),
        meses: col('meses de contrato'),
        hasta: col('fecha contrato hasta'),
        estado: col('estado'),
        tipo: col('tipo aprendiz'),
        consecutivo: col('consecutivo'),
        integrante: col('nombre del integrante'),
        ingresoInt: col('ingreso integrante'),
        comentarios: col('comentarios'),
        etapa: col('etapa'),
      };
      if (C.nombre < 0) throw new Error('La hoja SENA no tiene la columna "NOMBRE DEL APRENDIZ".');

      // Tetris: nombre → cupo que cubre.
      const tetris = new Map<string, string>();
      const hojaTetris = wb.SheetNames.find((n) => claveCol(n) === 'tetris');
      if (hojaTetris) {
        const tr = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[hojaTetris], { header: 1, raw: true, defval: null });
        const th = (tr[0] ?? []).map(claveCol);
        const iNom = th.findIndex((h) => h.startsWith('nombre del aprendiz'));
        const iCubre = th.findIndex((h) => h.startsWith('cubre el cupo'));
        const iUni = th.findIndex((h) => h.startsWith('unidad lider del cupo'));
        for (const r of tr.slice(1)) {
          const n = normalizar(String(r[iNom] ?? ''));
          if (!n || iCubre < 0) continue;
          const txt = [r[iCubre], iUni >= 0 ? r[iUni] : null].filter(Boolean).map(String).join(' · ');
          if (txt) tetris.set(n, txt);
        }
      }

      const docsExist = new Set(existentes.map((a) => (a.documento_numero ?? '').replace(/\D/g, '')).filter(Boolean));
      const nombresExist = new Set(existentes.map((a) => normalizar(a.nombre_completo)));
      const vistos = new Set<string>();
      const lideresPorNombre = new Map(lideres.map((l) => [normalizar(l.nombre), l]));
      const palabrasLideres = lideres.map((l) => ({ l, p: palabras(l.nombre) }));
      // En el indicador el líder viene con el nombre completo (p. ej. dos nombres
      // y dos apellidos) y en la plataforma como nombre + apellido del usuario,
      // así que casi nunca coincide exacto. Se acepta si todas las palabras de
      // uno están en el otro (mínimo 2) y un solo usuario cumple; la vista previa
      // muestra con quién quedó cada fila antes de importar.
      const buscarLider = (txt: string) => {
        if (!txt) return undefined;
        const exacto = lideresPorNombre.get(normalizar(txt));
        if (exacto) return exacto;
        const t = new Set(palabras(txt));
        const cands = palabrasLideres.filter(({ p }) => {
          const comunes = p.filter((x) => t.has(x)).length;
          return comunes >= 2 && (comunes === p.length || comunes === t.size);
        });
        return cands.length === 1 ? cands[0].l : undefined;
      };
      const out: FilaImport[] = [];

      for (const r of rows.slice(1)) {
        const g = (i: number) => (i >= 0 ? r[i] : null);
        const estadoTxt = normalizar(String(g(C.estado) ?? ''));
        const pendiente = estadoTxt.startsWith('pendiente');
        const nombreCol = String(g(C.nombre) ?? '').trim();
        const reemplazaTxt = String(g(C.reemplaza) ?? '').trim();
        // En el indicador, cuando un aprendiz termina y su cupo queda PENDIENTE
        // de reemplazo, la columna del nombre queda vacía y su nombre pasa a
        // "Reemplaza a"; el resto de la fila (documento, contacto, contrato) son
        // sus datos. Ese aprendiz es el que se importa como terminado.
        const nombreDeReemplaza = !nombreCol && pendiente && !!reemplazaTxt;
        const nombre = nombreCol || (nombreDeReemplaza ? reemplazaTxt : '');
        const numDoc = String(g(C.num) ?? '').replace(/\.0+$/, '').replace(/\D/g, '');
        const prefijo = String(g(C.empresa) ?? '').trim().toUpperCase();
        const unidadTxt = String(g(C.unidad) ?? '').trim();
        // Filas vacías o de relleno: se ignoran. Una fila con datos pero sin
        // nombre se muestra en la vista previa para que no se pierda en silencio.
        if (!nombre && !numDoc && !prefijo && !unidadTxt) continue;
        const clave = numDoc || normalizar(nombre);
        let empresa = EMPRESA_DE_PREFIJO[prefijo] ?? (empresas.some((e) => e.codigo === prefijo) ? prefijo : '');
        if (empresa === 'LAP' || empresa === 'SLP') empresa = codigoLap;
        const emp = empresas.find((e) => e.codigo === empresa);
        const cUnidad = claveUnidad(unidadTxt);
        const unidad =
          unidades.find((u) => claveUnidad(u.nombre) === cUnidad && u.empresa_codigo === empresa) ??
          unidades.find((u) => claveUnidad(u.nombre) === cUnidad);
        const liderTxt = String(g(C.lider) ?? '').trim();
        const lider = buscarLider(liderTxt);
        const ingreso = aIso(g(C.ingreso), parseSerial);
        const meses = Number(g(C.meses)) || null;
        const hasta = aIso(g(C.hasta), parseSerial);
        const integrante = String(g(C.integrante) ?? '').trim();
        const ingresoInt = aIso(g(C.ingresoInt), parseSerial);
        const etapaTxt = normalizar(String(g(C.etapa) ?? ''));
        const tipo = normalizar(String(g(C.tipo) ?? '')).includes('universitario') ? 'universitario' : 'sena';
        const finCalc = ingreso && meses ? fechaFinContratoIso(ingreso, meses) : null;

        let motivo = '';
        if (!nombre) motivo = 'Sin nombre del aprendiz en el Excel';
        else if (docsExist.has(numDoc) || (!numDoc && nombresExist.has(normalizar(nombre)))) motivo = 'Ya está en la plataforma';
        else if (vistos.has(clave)) motivo = 'Repetido en el archivo';
        else if (!empresa) motivo = prefijo ? `Empresa "${prefijo}" no reconocida` : 'Sin empresa en el Excel';
        if (nombre) vistos.add(clave);

        const datos: FilaImport['datos'] = {
          origen: 'importacion',
          nombre_completo: nombre || '(sin nombre)',
          documento_tipo: String(g(C.doc) ?? 'CC').trim() || 'CC',
          documento_numero: numDoc || null,
          email: String(g(C.correo) ?? '').trim(),
          telefono: String(g(C.celular) ?? '').replace(/\.0+$/, '').trim(),
          tipo_aprendiz: tipo,
          empresa_codigo: empresa,
          empresa_nombre: emp?.nombre ?? empresa,
          empresa_servicio_codigo: empresa,
          empresa_servicio_nombre: emp?.nombre ?? empresa,
          sede_codigo: '',
          sede_nombre: String(g(C.ciudad) ?? '').trim(),
          unidad_id: unidad?.id ?? '',
          unidad_nombre: unidad?.nombre ?? unidadTxt,
          lider_uid: lider?.uid ?? '',
          lider_nombre: lider?.nombre ?? liderTxt,
          analista_uid: null,
          analista_nombre: String(g(C.analista) ?? '').trim() || null,
          institucion_id: null,
          institucion_nombre: String(g(C.inst) ?? '').trim() || (tipo === 'sena' ? 'SENA' : ''),
          programa: String(g(C.programa) ?? '').trim(),
          ficha: '',
          nivel_formacion: '',
          etapa_actual: etapaTxt.startsWith('lectiva') ? 'lectiva' : etapaTxt.startsWith('productiva') ? 'productiva' : null,
          fecha_inicio_lectiva: null,
          fecha_fin_lectiva: null,
          fecha_inicio_productiva: aIso(g(C.productiva), parseSerial),
          fecha_fin_productiva: null,
          fecha_ingreso: ingreso,
          fecha_ingreso_origen: ingreso ? 'manual' : null,
          meses_contrato: meses,
          fecha_fin_contrato: hasta ?? finCalc,
          fecha_fin_origen: hasta ? (hasta === finCalc ? 'calculada' : 'manual') : finCalc ? 'calculada' : null,
          estado: pendiente ? 'finalizado' : 'activo',
          fecha_retiro: pendiente ? hasta ?? finCalc : null,
          motivo_retiro: pendiente ? 'fin_contrato' : null,
          observacion_retiro: pendiente ? 'Importado del indicador como PENDIENTE de reemplazo.' : '',
          reemplazo: pendiente
            ? integrante
              ? { requerido: true, estado: 'cubierto', aprendiz_nombre: integrante, cubierto_en: ingresoInt ?? null }
              : { requerido: true, estado: 'pendiente' }
            : null,
          reemplaza_a_nombre: nombreDeReemplaza ? '' : reemplazaTxt,
          reemplaza_aprendiz_id: null,
          cupo_cubre: tetris.get(normalizar(nombre)) ?? '',
          tutor: null,
          contacto_aval: null,
          instructor: null,
          salario: null,
          vacante_id: null,
          vacante_consecutivo: String(g(C.consecutivo) ?? '').trim(),
          postulacion_id: null,
          candidato_id: null,
          ultima_bitacora: null,
          recordatorio_reemplazo_enviado_en: null,
          observaciones: String(g(C.comentarios) ?? '').trim(),
        };
        out.push({ ok: !motivo, motivo, datos });
      }
      setFilas(out);
      if (!out.length) setErr('La hoja SENA no tiene filas con nombre.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo leer el archivo.');
    }
  }

  const aImportar = useMemo(() => filas.filter((f) => f.ok), [filas]);

  async function importar() {
    const uid = auth.currentUser?.uid;
    if (!uid) return setErr('No hay sesión activa.');
    setImportando(true);
    setErr(null);
    try {
      const autor = `${perfil?.nombre ?? ''} ${perfil?.apellido ?? ''}`.trim();
      // Lotes de 200 aprendices (cada uno = 2 escrituras: doc + historial).
      for (let i = 0; i < aImportar.length; i += 200) {
        const b = writeBatch(db);
        for (const f of aImportar.slice(i, i + 200)) {
          const ref = doc(collection(db, 'aprendices'));
          b.set(ref, {
            ...f.datos,
            id: ref.id,
            creado_en: serverTimestamp(),
            creado_por: uid,
            actualizado_en: serverTimestamp(),
            actualizado_por: uid,
          });
          b.set(doc(collection(db, 'aprendices', ref.id, 'historial')), {
            tipo: 'importacion',
            texto: `Importado desde ${archivo}.${f.datos.cupo_cubre ? `\nCupo que cubre: ${String(f.datos.cupo_cubre)}` : ''}${f.datos.observaciones ? `\nComentarios: ${String(f.datos.observaciones)}` : ''}`,
            creado_en: serverTimestamp(),
            creado_por: uid,
            creado_por_nombre: autor,
          });
        }
        await b.commit();
      }
      setOk(`Importados ${aImportar.length} aprendices.`);
      setFilas([]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo importar.');
    } finally {
      setImportando(false);
    }
  }

  const sinUnidad = aImportar.filter((f) => !f.datos.unidad_id).length;
  const sinLider = aImportar.filter((f) => !f.datos.lider_uid).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title="Importar aprendices desde Excel"
      description='Sube el archivo del indicador (hoja "SENA" y, si está, "Tetris"). Los cupos en PENDIENTE se cargan con el aprendiz que terminó (columna "Reemplaza a") y su reemplazo pendiente, para que cuente el plazo y la mora. Verás una vista previa antes de importar; los que ya existen se omiten.'
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="neutral-secondary" onClick={onClose} disabled={importando}>
            Cerrar
          </Button>
          <Button variant="brand-primary" onClick={importar} loading={importando} disabled={!aImportar.length}>
            Importar {aImportar.length || ''}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {err && <Aviso tono="error">{err}</Aviso>}
        {ok && <Aviso tono="ok">{ok}</Aviso>}
        <label className="flex cursor-pointer items-center gap-3 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-[13px] text-text-body hover:border-brand-500">
          <Upload size={18} />
          <span>{archivo || 'Elige el archivo .xlsx'}</span>
          <input
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const fl = e.target.files?.[0];
              if (fl) void leer(fl);
              e.target.value = '';
            }}
          />
        </label>

        {filas.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2 text-[12px]">
              <Pill tono="success">{aImportar.length} para importar</Pill>
              <Pill tono="neutral">{filas.length - aImportar.length} omitidos</Pill>
              {sinUnidad > 0 && <Pill tono="warning">{sinUnidad} sin unidad del catálogo (queda el texto)</Pill>}
              {sinLider > 0 && (
                <Pill tono="warning">
                  {sinLider} sin usuario de líder (queda el nombre; asígnalo en Editar para que lo vea en Mis aprendices)
                </Pill>
              )}
            </div>
            <Tabla className="max-h-[50vh] overflow-y-auto">
              <thead>
                <tr>
                  <th className={thCls}>Aprendiz</th>
                  <th className={thCls}>Empresa</th>
                  <th className={thCls}>Unidad</th>
                  <th className={thCls}>Líder</th>
                  <th className={thCls}>Ingreso → fin</th>
                  <th className={thCls}>Estado</th>
                  <th className={thCls}>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f, i) => (
                  <tr key={i} className={f.ok ? '' : 'opacity-60'}>
                    <td className={tdCls}>{f.datos.nombre_completo}</td>
                    <td className={tdCls}>{String(f.datos.empresa_codigo || '—')}</td>
                    <td className={tdCls}>
                      {String(f.datos.unidad_nombre || '—')}
                      {!f.datos.unidad_id && f.datos.unidad_nombre ? ' *' : ''}
                    </td>
                    <td className={tdCls}>
                      {String(f.datos.lider_nombre || '—')}
                      {f.datos.lider_nombre && !f.datos.lider_uid ? (
                        <span className="text-warning-700"> · sin usuario</span>
                      ) : null}
                    </td>
                    <td className={tdCls}>
                      {esIso(f.datos.fecha_ingreso) ? f.datos.fecha_ingreso : '—'} → {esIso(f.datos.fecha_fin_contrato) ? f.datos.fecha_fin_contrato : '—'}
                    </td>
                    <td className={tdCls}>
                      {f.datos.estado === 'activo'
                        ? 'Activo'
                        : (f.datos.reemplazo as { estado?: string } | null)?.estado === 'cubierto'
                          ? 'Terminado · reemplazo cubierto'
                          : 'Terminado · reemplazo pendiente'}
                    </td>
                    <td className={tdCls}>{f.ok ? <span className="text-success-700">Nuevo</span> : f.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          </>
        )}
      </div>
    </Modal>
  );
}
