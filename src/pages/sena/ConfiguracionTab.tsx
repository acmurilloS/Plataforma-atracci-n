import { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Plus, X } from 'lucide-react';
import { Button } from '../../components/brand';
import { auth, db, functions } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useEmpresas } from '../../hooks/useCatalogos';
import { mensajeErrorFuncion } from '../../utils/errores';
import { formatearCOP } from '../../utils/moneda';
import type { AnalistaSenaCfg, CambioCuotaSena, ConfigSenaDoc, CuotaEmpresaSena } from '../../schemas/senaSchema';
import { cuotaDe, fechaCorta, hoyIso, salariosAprendiz } from '../../utils/sena';
import { Aviso, Campo, Seccion, Tabla, inputCls, tdCls, thCls, useAnalistasSena } from './comunSena';

/**
 * Configuración del módulo (solo analistas/coordinación): cuotas por empresa
 * (con su historial: matriz anual, compensación de moras) y sus cupos
 * universitarios, las analistas que manejan SENA, SMMLV y plazos de las alertas.
 */
export function ConfiguracionTab({ cfg, existe }: { cfg: ConfigSenaDoc; existe: boolean }) {
  const { perfil } = useAuth();
  const { empresas } = useEmpresas();
  const { analistas: opcionesAnalistas, cargando: cargandoAnalistas } = useAnalistasSena();
  const [c, setC] = useState<ConfigSenaDoc>(cfg);
  const [motivoCuota, setMotivoCuota] = useState('');
  const [nuevaAnalista, setNuevaAnalista] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState<{ tono: 'ok' | 'error'; t: string } | null>(null);
  const [prueba, setPrueba] = useState<{ total: number; items?: { seccion: string; texto: string }[] } | null>(null);
  const [probando, setProbando] = useState(false);

  useEffect(() => {
    setC(cfg);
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
    const cuotas: Record<string, CuotaEmpresaSena> = {};
    for (const cod of codigos) cuotas[cod] = cuota(cod);

    setGuardando(true);
    try {
      await setDoc(
        doc(db, 'sena_config', 'general'),
        {
          cuotas,
          smmlv: c.smmlv,
          porcentaje_lectiva: c.porcentaje_lectiva,
          meses_alerta_fin: c.meses_alerta_fin,
          dias_habiles_reemplazo: c.dias_habiles_reemplazo,
          meses_bitacora: c.meses_bitacora,
          meses_recontacto_bolsa: c.meses_recontacto_bolsa,
          dias_aviso_inicio: c.dias_aviso_inicio,
          dias_inicio_pronto: c.dias_inicio_pronto,
          dias_alerta_convenio: c.dias_alerta_convenio,
          analistas_sena: c.analistas_sena,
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
  const elegidas = new Set(c.analistas_sena.map((a) => a.uid));
  const disponibles = opcionesAnalistas.filter((a) => !elegidas.has(a.uid));
  const agregarAnalista = () => {
    const a = opcionesAnalistas.find((x) => x.uid === nuevaAnalista);
    if (!a) return;
    const nueva: AnalistaSenaCfg = { uid: a.uid, nombre: a.nombre, email: a.email };
    setC((p) => ({ ...p, analistas_sena: [...p.analistas_sena, nueva] }));
    setNuevaAnalista('');
  };

  return (
    <div className="space-y-10">
      {!existe && <Aviso tono="info">El módulo aún no tiene configuración guardada: revisa los valores sugeridos (guía de Karen) y guarda.</Aviso>}
      {msg && <Aviso tono={msg.tono}>{msg.t}</Aviso>}

      <Seccion titulo="Cuota de aprendices por empresa" descripcion="La cuota que exige el SENA + los cupos extra por compensación de moras. Los cupos universitarios son por empresa y hacen parte de la cuota.">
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
          <Campo label="Plazo para contratar el reemplazo (días hábiles)" hint="Sin fines de semana ni festivos. Después corre la mora: 1 SMMLV por cada mes, por aprendiz.">
            <input type="number" className={inputCls} value={c.dias_habiles_reemplazo} onChange={(e) => setNum('dias_habiles_reemplazo', e.target.value)} />
          </Campo>
          <Campo label="Bitácora / seguimiento cada (meses)">
            <input type="number" className={inputCls} value={c.meses_bitacora} onChange={(e) => setNum('meses_bitacora', e.target.value)} />
          </Campo>
          <Campo label="Recontactar la bolsa cada (meses)">
            <input type="number" className={inputCls} value={c.meses_recontacto_bolsa} onChange={(e) => setNum('meses_recontacto_bolsa', e.target.value)} />
          </Campo>
          <Campo label="Bolsa: primer aviso de inicio (días antes)" hint="Alerta cuando a una HV de la bolsa le faltan estos días para poder iniciar.">
            <input type="number" className={inputCls} value={c.dias_aviso_inicio} onChange={(e) => setNum('dias_aviso_inicio', e.target.value)} />
          </Campo>
          <Campo label="Bolsa: segundo aviso de inicio (días antes)" hint="Quien puede iniciar dentro de estos días entra directo al proceso; si inicia después, queda en la bolsa.">
            <input type="number" className={inputCls} value={c.dias_inicio_pronto} onChange={(e) => setNum('dias_inicio_pronto', e.target.value)} />
          </Campo>
          <Campo label="Alerta de convenio (días antes)">
            <input type="number" className={inputCls} value={c.dias_alerta_convenio} onChange={(e) => setNum('dias_alerta_convenio', e.target.value)} />
          </Campo>
        </div>
      </Seccion>

      <Seccion
        titulo="Analistas que manejan SENA"
        descripcion="Reciben las alertas del módulo y se les reparten las solicitudes nuevas (a la que tenga menos abiertas). Si no hay ninguna, las solicitudes quedan sin asignar y las alertas van a coordinación."
      >
        {c.analistas_sena.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {c.analistas_sena.map((a) => (
              <span key={a.uid} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[12.5px] text-text-strong">
                {a.nombre}
                <button
                  type="button"
                  aria-label={`Quitar a ${a.nombre}`}
                  className="text-text-muted hover:text-danger-700"
                  onClick={() => setC((p) => ({ ...p, analistas_sena: p.analistas_sena.filter((x) => x.uid !== a.uid) }))}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[12.5px] text-text-muted">Aún no hay analistas elegidas.</p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Campo label="Agregar analista">
            <select className={`${inputCls} w-72`} value={nuevaAnalista} onChange={(e) => setNuevaAnalista(e.target.value)} disabled={cargandoAnalistas}>
              <option value="">{cargandoAnalistas ? 'Cargando…' : 'Selecciona…'}</option>
              {disponibles.map((a) => (
                <option key={a.uid} value={a.uid}>
                  {a.nombre}
                </option>
              ))}
            </select>
          </Campo>
          <Button size="small" variant="neutral-secondary" icon={<Plus size={14} />} disabled={!nuevaAnalista} onClick={agregarAnalista}>
            Agregar
          </Button>
        </div>
        <p className="text-[11px] text-text-subtle">Los cambios se aplican al guardar la configuración.</p>
      </Seccion>

      <Seccion titulo="Mensajes">
        <Campo label="Correo de agradecimiento (no viable)" hint="Se envía si la modalidad no es contrato de aprendizaje o si ya terminó la formación.">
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
