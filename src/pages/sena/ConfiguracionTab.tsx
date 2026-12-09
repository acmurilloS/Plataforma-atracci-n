import { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/brand';
import { auth, db, functions } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useEmpresas, useUnidadesDeSede } from '../../hooks/useCatalogos';
import { mensajeErrorFuncion } from '../../utils/errores';
import { formatearCOP } from '../../utils/moneda';
import type { CambioCuotaSena, ConfigSenaDoc, CuotaEmpresaSena } from '../../schemas/senaSchema';
import { cuotaDe, fechaCorta, hoyIso, salariosAprendiz } from '../../utils/sena';
import { Aviso, Campo, Seccion, Tabla, inputCls, tdCls, thCls } from './comunSena';

/**
 * Configuración del módulo (solo analistas/coordinación): cuotas por empresa
 * (con su historial: matriz anual, compensación de moras), cupos
 * universitarios por unidad, SMMLV y plazos de las alertas.
 */
export function ConfiguracionTab({ cfg, existe }: { cfg: ConfigSenaDoc; existe: boolean }) {
  const { perfil } = useAuth();
  const { empresas } = useEmpresas();
  const { unidades } = useUnidadesDeSede();
  const [c, setC] = useState<ConfigSenaDoc>(cfg);
  const [motivoCuota, setMotivoCuota] = useState('');
  const [correos, setCorreos] = useState(cfg.correos_analistas.join(', '));
  const [nuevaUnidad, setNuevaUnidad] = useState({ unidad_id: '', cupos: '1' });
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState<{ tono: 'ok' | 'error'; t: string } | null>(null);
  const [prueba, setPrueba] = useState<{ total: number; items?: { seccion: string; texto: string }[] } | null>(null);
  const [probando, setProbando] = useState(false);

  useEffect(() => {
    setC(cfg);
    setCorreos(cfg.correos_analistas.join(', '));
  }, [cfg]);

  const codigos = empresas.map((e) => e.codigo);
  const cuota = (cod: string): CuotaEmpresaSena => c.cuotas[cod] ?? cuotaDe(c, cod);
  const setCuota = (cod: string, k: keyof CuotaEmpresaSena, v: string) =>
    setC((p) => ({ ...p, cuotas: { ...p.cuotas, [cod]: { ...cuota(cod), [k]: Math.max(0, Number(v) || 0) } } }));
  const setNum = (k: keyof ConfigSenaDoc, v: string) => setC((p) => ({ ...p, [k]: Math.max(0, Number(v) || 0) }));

  async function guardar() {
    setMsg(null);
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    // Cambios de cuota → historial (con motivo).
    const cambios: CambioCuotaSena[] = [];
    const nombre = `${perfil?.nombre ?? ''} ${perfil?.apellido ?? ''}`.trim();
    for (const cod of codigos) {
      const antes = existe ? cfg.cuotas[cod] ?? null : null;
      const despues = cuota(cod);
      if (JSON.stringify(antes) !== JSON.stringify(despues)) {
        cambios.push({ fecha: hoyIso(), empresa_codigo: cod, antes, despues, motivo: motivoCuota.trim(), por_nombre: nombre });
      }
    }
    if (existe && cambios.length && motivoCuota.trim().length < 5) {
      return setMsg({ tono: 'error', t: 'Cambiaste cuotas: escribe el motivo (matriz anual, compensación por mora…).' });
    }
    const lista = correos
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /@/.test(s));
    const cuotas: Record<string, CuotaEmpresaSena> = {};
    for (const cod of codigos) cuotas[cod] = cuota(cod);

    setGuardando(true);
    try {
      await setDoc(
        doc(db, 'sena_config', 'general'),
        {
          cuotas,
          cupos_universitarios_unidad: c.cupos_universitarios_unidad,
          smmlv: c.smmlv,
          porcentaje_lectiva: c.porcentaje_lectiva,
          meses_alerta_fin: c.meses_alerta_fin,
          dias_habiles_reemplazo: c.dias_habiles_reemplazo,
          plazo_reemplazo_calendario: c.plazo_reemplazo_calendario,
          meses_bitacora: c.meses_bitacora,
          meses_recontacto_bolsa: c.meses_recontacto_bolsa,
          dias_inicio_pronto: c.dias_inicio_pronto,
          dias_alerta_convenio: c.dias_alerta_convenio,
          correos_analistas: lista,
          consecutivo_inicial: c.consecutivo_inicial,
          texto_no_viable: c.texto_no_viable,
          historial_cuotas: [...(cfg.historial_cuotas ?? []), ...cambios.map((x) => ({ ...x, motivo: x.motivo || 'Configuración inicial' }))],
          actualizado_en: serverTimestamp(),
          actualizado_por: uid,
        },
        { merge: true },
      );
      setMotivoCuota('');
      setMsg({ tono: 'ok', t: 'Configuración guardada.' });
    } catch (e) {
      setMsg({ tono: 'error', t: e instanceof Error ? e.message : 'No se pudo guardar.' });
    } finally {
      setGuardando(false);
    }
  }

  async function probarAlertas() {
    setProbando(true);
    setPrueba(null);
    try {
      const r = await httpsCallable<unknown, { total: number; items?: { seccion: string; texto: string }[] }>(functions, 'correrAlertasSenaCallable')({ simular: true });
      setPrueba(r.data);
    } catch (e) {
      setMsg({ tono: 'error', t: mensajeErrorFuncion(e) });
    } finally {
      setProbando(false);
    }
  }

  const sal = salariosAprendiz(c);
  const unidadesCfg = Object.entries(c.cupos_universitarios_unidad);

  return (
    <div className="space-y-10">
      {!existe && <Aviso tono="info">El módulo aún no tiene configuración guardada: revisa los valores sugeridos (guía de Karen) y guarda.</Aviso>}
      {msg && <Aviso tono={msg.tono}>{msg.t}</Aviso>}

      <Seccion titulo="Cuota de aprendices por empresa" descripcion="La cuota que exige el SENA + los cupos extra por compensación de moras. Los cupos universitarios son parte de la cuota.">
        <Tabla>
          <thead>
            <tr>
              <th className={thCls}>Empresa</th>
              <th className={thCls}>Cuota SENA</th>
              <th className={thCls}>Compensación</th>
              <th className={thCls}>Cupos universitarios</th>
              <th className={thCls}>Total</th>
            </tr>
          </thead>
          <tbody>
            {empresas.map((e) => {
              const q = cuota(e.codigo);
              return (
                <tr key={e.codigo}>
                  <td className={tdCls}>{e.nombre}</td>
                  <td className={tdCls}>
                    <input type="number" min={0} className={`${inputCls} w-24`} value={q.cuota} onChange={(ev) => setCuota(e.codigo, 'cuota', ev.target.value)} />
                  </td>
                  <td className={tdCls}>
                    <input type="number" min={0} className={`${inputCls} w-24`} value={q.compensacion} onChange={(ev) => setCuota(e.codigo, 'compensacion', ev.target.value)} />
                  </td>
                  <td className={tdCls}>
                    <input type="number" min={0} className={`${inputCls} w-24`} value={q.cupos_universitarios} onChange={(ev) => setCuota(e.codigo, 'cupos_universitarios', ev.target.value)} />
                  </td>
                  <td className={tdCls}>{q.cuota + q.compensacion}</td>
                </tr>
              );
            })}
          </tbody>
        </Tabla>
        {existe && (
          <Campo label="Motivo del cambio de cuota" hint="Obligatorio si cambias una cuota. Queda en el historial de cuotas.">
            <input className={inputCls} value={motivoCuota} onChange={(e) => setMotivoCuota(e.target.value)} placeholder="Matriz 2027 / compensación por mora de…" />
          </Campo>
        )}
      </Seccion>

      <Seccion titulo="Cupos universitarios por unidad" descripcion="Opcional: a qué unidades se asignan los cupos universitarios. El líder ve si su unidad tiene cupos abiertos.">
        <div className="flex flex-wrap items-end gap-2">
          <Campo label="Unidad">
            <select className={`${inputCls} w-72`} value={nuevaUnidad.unidad_id} onChange={(e) => setNuevaUnidad((p) => ({ ...p, unidad_id: e.target.value }))}>
              <option value="">Selecciona…</option>
              {unidades.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre} · {u.empresa_codigo}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Cupos">
            <input type="number" min={1} className={`${inputCls} w-20`} value={nuevaUnidad.cupos} onChange={(e) => setNuevaUnidad((p) => ({ ...p, cupos: e.target.value }))} />
          </Campo>
          <Button
            size="small"
            variant="neutral-secondary"
            icon={<Plus size={14} />}
            disabled={!nuevaUnidad.unidad_id}
            onClick={() => {
              const u = unidades.find((x) => x.id === nuevaUnidad.unidad_id);
              if (!u) return;
              setC((p) => ({
                ...p,
                cupos_universitarios_unidad: {
                  ...p.cupos_universitarios_unidad,
                  [u.id]: { empresa_codigo: u.empresa_codigo, unidad_nombre: u.nombre, cupos: Math.max(1, Number(nuevaUnidad.cupos) || 1) },
                },
              }));
              setNuevaUnidad({ unidad_id: '', cupos: '1' });
            }}
          >
            Agregar
          </Button>
        </div>
        {unidadesCfg.length > 0 && (
          <Tabla>
            <tbody>
              {unidadesCfg.map(([id, u]) => (
                <tr key={id}>
                  <td className={tdCls}>{u.unidad_nombre}</td>
                  <td className={tdCls}>{u.empresa_codigo}</td>
                  <td className={tdCls}>{u.cupos} cupos</td>
                  <td className={tdCls}>
                    <button
                      type="button"
                      className="text-text-muted hover:text-danger-700"
                      onClick={() =>
                        setC((p) => {
                          const rest = { ...p.cupos_universitarios_unidad };
                          delete rest[id];
                          return { ...p, cupos_universitarios_unidad: rest };
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
      </Seccion>

      <Seccion titulo="Salario y plazos">
        <div className="grid gap-3 md:grid-cols-3">
          <Campo label="SMMLV vigente" hint={formatearCOP(c.smmlv)}>
            <input type="number" className={inputCls} value={c.smmlv} onChange={(e) => setNum('smmlv', e.target.value)} />
          </Campo>
          <Campo label="% del SMMLV en etapa lectiva" hint={`Lectiva ${formatearCOP(sal.lectiva)} · productiva ${formatearCOP(sal.productiva)}`}>
            <input type="number" className={inputCls} value={c.porcentaje_lectiva} onChange={(e) => setNum('porcentaje_lectiva', e.target.value)} />
          </Campo>
          <Campo label="Aviso de fin de contrato (meses antes)">
            <input type="number" className={inputCls} value={c.meses_alerta_fin} onChange={(e) => setNum('meses_alerta_fin', e.target.value)} />
          </Campo>
          <Campo label="Plazo para contratar el reemplazo (días)" hint="Después de este plazo corre la mora (días × SMMLV / 30).">
            <input type="number" className={inputCls} value={c.dias_habiles_reemplazo} onChange={(e) => setNum('dias_habiles_reemplazo', e.target.value)} />
          </Campo>
          <Campo label="¿Cómo se cuentan esos días?">
            <select className={inputCls} value={c.plazo_reemplazo_calendario ? 'cal' : 'hab'} onChange={(e) => setC((p) => ({ ...p, plazo_reemplazo_calendario: e.target.value === 'cal' }))}>
              <option value="hab">Hábiles (sin fines de semana ni festivos)</option>
              <option value="cal">Calendario</option>
            </select>
          </Campo>
          <Campo label="Bitácora / seguimiento cada (meses)">
            <input type="number" className={inputCls} value={c.meses_bitacora} onChange={(e) => setNum('meses_bitacora', e.target.value)} />
          </Campo>
          <Campo label="Recontactar la bolsa cada (meses)">
            <input type="number" className={inputCls} value={c.meses_recontacto_bolsa} onChange={(e) => setNum('meses_recontacto_bolsa', e.target.value)} />
          </Campo>
          <Campo label="Inicio 'pronto' (días)" hint="Si puede iniciar después, va a la bolsa.">
            <input type="number" className={inputCls} value={c.dias_inicio_pronto} onChange={(e) => setNum('dias_inicio_pronto', e.target.value)} />
          </Campo>
          <Campo label="Alerta de convenio (días antes)">
            <input type="number" className={inputCls} value={c.dias_alerta_convenio} onChange={(e) => setNum('dias_alerta_convenio', e.target.value)} />
          </Campo>
        </div>
      </Seccion>

      <Seccion titulo="Correos y mensajes">
        <Campo label="Correos de las analistas SENA" hint="Reciben las solicitudes nuevas y las alertas. Si lo dejas vacío, van a coordinación.">
          <input className={inputCls} value={correos} onChange={(e) => setCorreos(e.target.value)} placeholder="correo1@equitel.com.co, correo2@…" />
        </Campo>
        <Campo label="Correo de agradecimiento (modalidad no viable)">
          <textarea className={inputCls} rows={4} value={c.texto_no_viable} onChange={(e) => setC((p) => ({ ...p, texto_no_viable: e.target.value }))} />
        </Campo>
      </Seccion>

      <div className="flex flex-wrap gap-2">
        <Button variant="brand-primary" onClick={guardar} loading={guardando}>
          Guardar configuración
        </Button>
        <Button variant="neutral-secondary" onClick={probarAlertas} loading={probando}>
          Ver qué alertas saldrían hoy (sin enviar)
        </Button>
      </div>

      {prueba && (
        <div className="rounded-md border border-slate-200 bg-white p-4 text-[12.5px]">
          <p className="font-semibold text-text-strong">{prueba.total} alertas hoy</p>
          <ul className="mt-2 list-disc pl-5 text-text-body">
            {(prueba.items ?? []).map((i, k) => (
              <li key={k}>
                <span className="text-text-muted">[{i.seccion}]</span> {i.texto}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(cfg.historial_cuotas ?? []).length > 0 && (
        <Seccion titulo="Historial de cambios de cuota">
          <Tabla>
            <thead>
              <tr>
                <th className={thCls}>Fecha</th>
                <th className={thCls}>Empresa</th>
                <th className={thCls}>Antes</th>
                <th className={thCls}>Después</th>
                <th className={thCls}>Motivo</th>
                <th className={thCls}>Por</th>
              </tr>
            </thead>
            <tbody>
              {[...(cfg.historial_cuotas ?? [])].reverse().map((h, i) => (
                <tr key={i}>
                  <td className={tdCls}>{fechaCorta(h.fecha)}</td>
                  <td className={tdCls}>{h.empresa_codigo}</td>
                  <td className={tdCls}>{h.antes ? `${h.antes.cuota} + ${h.antes.compensacion} · univ ${h.antes.cupos_universitarios}` : '—'}</td>
                  <td className={tdCls}>{`${h.despues.cuota} + ${h.despues.compensacion} · univ ${h.despues.cupos_universitarios}`}</td>
                  <td className={tdCls}>{h.motivo}</td>
                  <td className={tdCls}>{h.por_nombre}</td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        </Seccion>
      )}
    </div>
  );
}
