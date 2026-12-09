import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, BellRing, CalendarClock, GraduationCap, Users, Wallet } from 'lucide-react';
import { KpiCard, Pill } from '../../components/brand';
import { useEmpresas } from '../../hooks/useCatalogos';
import { formatearCOP } from '../../utils/moneda';
import type { AprendizDoc, ConfigSenaDoc } from '../../schemas/senaSchema';
import { cuotaDe, diasCalendarioEntreIso, esIso, fechaCorta } from '../../utils/sena';
import { Seccion, Tabla, nombreEmpresaCorto, tdCls, thCls, type FilaAprendiz } from './comunSena';

interface Props {
  filas: FilaAprendiz[];
  cfg: ConfigSenaDoc;
  hoy: string;
  onAbrir: (ap: AprendizDoc) => void;
}

/** ¿Estaba activo el aprendiz ese día? */
function activoEn(ap: AprendizDoc, dia: string): boolean {
  if (!esIso(ap.fecha_ingreso) || ap.fecha_ingreso > dia) return false;
  if (ap.estado === 'activo') return true;
  const fin = (esIso(ap.fecha_retiro) && ap.fecha_retiro) || (esIso(ap.fecha_fin_contrato) && ap.fecha_fin_contrato) || null;
  return !fin || fin >= dia;
}

function restarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00-05:00`);
  d.setUTCDate(d.getUTCDate() - n);
  return new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Desde cuándo la empresa cumple (o incumple) su cuota: recorre hacia atrás los
 * últimos 2 años contando aprendices activos por día contra la cuota ACTUAL.
 */
function tramoCumplimiento(aps: AprendizDoc[], cuota: number, hoy: string) {
  const cumple = (d: string) => aps.filter((a) => activoEn(a, d)).length >= cuota;
  const hoyCumple = cumple(hoy);
  for (let i = 1; i <= 730; i++) {
    const d = restarDias(hoy, i);
    if (cumple(d) !== hoyCumple) {
      const desde = restarDias(hoy, i - 1);
      return { cumple: hoyCumple, desde, dias: diasCalendarioEntreIso(desde, hoy) + 1 };
    }
  }
  return { cumple: hoyCumple, desde: null as string | null, dias: 730 };
}

export function ResumenTab({ filas, cfg, hoy, onAbrir }: Props) {
  const { empresas } = useEmpresas();

  const activos = filas.filter((f) => f.ap.estado === 'activo');
  const activosSena = activos.filter((f) => f.ap.tipo_aprendiz !== 'universitario').length;
  const activosUniv = activos.length - activosSena;
  const enMora = filas.filter((f) => f.rem.en_mora);
  const costoMora = enMora.reduce((s, f) => s + f.rem.costo_mora, 0);
  const terminan = activos.filter((f) => f.terminaPronto);
  const sinAviso = terminan.filter((f) => !f.ap.recordatorio_reemplazo_enviado_en);
  const porVencer = filas.filter(
    (f) => f.rem.aplica && !f.rem.cubierto && !f.rem.en_mora && (f.rem.dias_habiles_restantes ?? 99) <= 5,
  );
  const bitacoras = activos.filter((f) => f.proximaBitacora && f.proximaBitacora <= hoy);

  const codigos = useMemo(() => {
    const s = new Set<string>([...Object.keys(cfg.cuotas), ...filas.map((f) => f.ap.empresa_codigo)]);
    // LAP/SLP son la misma empresa: deja el que esté en el catálogo.
    const enCatalogo = new Set(empresas.map((e) => e.codigo));
    if (s.has('LAP') && s.has('SLP')) s.delete(enCatalogo.has('SLP') ? 'LAP' : 'SLP');
    return [...s].filter(Boolean).sort();
  }, [cfg.cuotas, filas, empresas]);

  const porEmpresa = useMemo(
    () =>
      codigos.map((cod) => {
        const misma = (c: string) => c === cod || (['LAP', 'SLP'].includes(c) && ['LAP', 'SLP'].includes(cod));
        const aps = filas.filter((f) => misma(f.ap.empresa_codigo));
        const act = aps.filter((f) => f.ap.estado === 'activo');
        const q = cuotaDe(cfg, cod);
        const total = q.cuota + q.compensacion;
        const univ = act.filter((f) => f.ap.tipo_aprendiz === 'universitario').length;
        const mora = aps.filter((f) => f.rem.en_mora);
        const nombre = empresas.find((e) => e.codigo === cod)?.nombre ?? nombreEmpresaCorto(cod);
        return {
          cod,
          nombre,
          cuota: q.cuota,
          compensacion: q.compensacion,
          total,
          activos: act.length,
          sena: act.length - univ,
          univ,
          faltan: Math.max(0, total - act.length),
          cuposUniv: q.cupos_universitarios,
          univAbiertos: Math.max(0, q.cupos_universitarios - univ),
          moraDias: mora.reduce((s, f) => s + f.rem.dias_mora, 0),
          moraCosto: mora.reduce((s, f) => s + f.rem.costo_mora, 0),
          tramo: total > 0 ? tramoCumplimiento(aps.map((f) => f.ap), total, hoy) : null,
        };
      }),
    [codigos, filas, cfg, empresas, hoy],
  );

  const totalCuota = porEmpresa.reduce((s, e) => s + e.total, 0);
  const faltanTotal = porEmpresa.reduce((s, e) => s + e.faltan, 0);

  const cuposUnidad = useMemo(() => {
    return Object.entries(cfg.cupos_universitarios_unidad).map(([uid, c]) => {
      const ocupados = activos.filter((f) => f.ap.unidad_id === uid && f.ap.tipo_aprendiz === 'universitario').length;
      return { uid, ...c, ocupados, abiertos: Math.max(0, c.cupos - ocupados) };
    });
  }, [cfg.cupos_universitarios_unidad, activos]);

  const tetris = filas.filter(
    (f) =>
      f.ap.estado === 'activo' &&
      (f.ap.cupo_cubre?.trim() ||
        (f.ap.empresa_servicio_codigo && f.ap.empresa_servicio_codigo !== f.ap.empresa_codigo)),
  );

  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          eyebrow="Aprendices activos"
          valor={activos.length}
          caption={`${activosSena} SENA · ${activosUniv} universitarios`}
          icono={<Users size={18} />}
          tono="brand"
          progreso={totalCuota ? { valor: Math.min(activos.length, totalCuota), total: totalCuota } : undefined}
        />
        <KpiCard
          eyebrow="Cuota total"
          valor={totalCuota}
          caption={faltanTotal ? `Faltan ${faltanTotal} para cumplir` : 'Todas las empresas cumplen'}
          icono={<GraduationCap size={18} />}
          tono={faltanTotal ? 'warning' : 'success'}
        />
        <KpiCard
          eyebrow="En mora con el SENA"
          valor={enMora.length}
          caption={enMora.length ? `${formatearCOP(costoMora)} acumulado` : 'Sin moras'}
          icono={<Wallet size={18} />}
          tono={enMora.length ? 'danger' : 'success'}
        />
        <KpiCard
          eyebrow={`Terminan en ≤ ${cfg.meses_alerta_fin} meses`}
          valor={terminan.length}
          caption={sinAviso.length ? `${sinAviso.length} sin aviso al líder` : 'Líderes avisados'}
          icono={<CalendarClock size={18} />}
          tono={sinAviso.length ? 'warning' : 'neutral'}
        />
      </div>

      <Seccion
        titulo="Cuota por empresa"
        descripcion="La cuota incluye la compensación por moras. Cumplimiento calculado día a día con los aprendices activos contra la cuota actual (últimos 2 años)."
      >
        <Tabla>
          <thead>
            <tr>
              <th className={thCls}>Empresa</th>
              <th className={thCls}>Cuota</th>
              <th className={thCls}>Activos</th>
              <th className={thCls}>Faltan</th>
              <th className={thCls}>Cupos universitarios</th>
              <th className={thCls}>Mora</th>
              <th className={thCls}>Cumplimiento</th>
            </tr>
          </thead>
          <tbody>
            {porEmpresa.map((e) => (
              <tr key={e.cod}>
                <td className={tdCls}>
                  <span className="font-medium text-text-strong">{e.nombre}</span>
                </td>
                <td className={tdCls}>
                  {e.total}
                  {e.compensacion > 0 && (
                    <span className="text-text-muted"> ({e.cuota} + {e.compensacion} comp.)</span>
                  )}
                </td>
                <td className={tdCls}>
                  {e.activos} <span className="text-text-muted">({e.sena} SENA · {e.univ} univ.)</span>
                </td>
                <td className={tdCls}>
                  {e.faltan ? <Pill tono="warning">{e.faltan}</Pill> : <Pill tono="success">0</Pill>}
                </td>
                <td className={tdCls}>
                  {e.cuposUniv ? (
                    <>
                      {e.univ}/{e.cuposUniv} ocupados ·{' '}
                      {e.univAbiertos ? (
                        <span className="text-success-700 font-medium">{e.univAbiertos} abiertos</span>
                      ) : (
                        <span className="text-text-muted">cerrados</span>
                      )}
                    </>
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
                <td className={tdCls}>
                  {e.moraDias ? (
                    <span className="text-danger-700">
                      {e.moraDias} días · {formatearCOP(e.moraCosto)}
                    </span>
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
                <td className={tdCls}>
                  {e.tramo ? (
                    <span className={e.tramo.cumple ? 'text-success-700' : 'text-warning-700'}>
                      {e.tramo.cumple ? 'Cumple' : 'No cumple'}{' '}
                      {e.tramo.desde ? `desde ${fechaCorta(e.tramo.desde)} (${e.tramo.dias} días)` : 'hace más de 2 años'}
                    </span>
                  ) : (
                    <span className="text-text-muted">Sin cuota configurada</span>
                  )}
                </td>
              </tr>
            ))}
            {porEmpresa.length === 0 && (
              <tr>
                <td className={tdCls} colSpan={7}>
                  Configura las cuotas en la pestaña Configuración.
                </td>
              </tr>
            )}
          </tbody>
        </Tabla>
      </Seccion>

      {(enMora.length > 0 || porVencer.length > 0 || sinAviso.length > 0 || bitacoras.length > 0) && (
        <Seccion titulo="Alertas" descripcion="Haz clic en un aprendiz para gestionarlo.">
          <div className="grid gap-4 lg:grid-cols-2">
            <ListaAlerta
              titulo="En mora (reemplazo no contratado)"
              icono={<AlertTriangle size={15} className="text-danger-600" />}
              items={enMora.map((f) => ({
                f,
                txt: `${f.rem.dias_mora} días · ${formatearCOP(f.rem.costo_mora)} · límite ${fechaCorta(f.rem.fecha_limite)}`,
              }))}
              onAbrir={onAbrir}
            />
            <ListaAlerta
              titulo="Plazo de reemplazo por vencer"
              icono={<CalendarClock size={15} className="text-warning-600" />}
              items={porVencer.map((f) => ({
                f,
                txt: `Quedan ${f.rem.dias_habiles_restantes} días hábiles (límite ${fechaCorta(f.rem.fecha_limite)})`,
              }))}
              onAbrir={onAbrir}
            />
            <ListaAlerta
              titulo={`Terminan en ≤ ${cfg.meses_alerta_fin} meses sin aviso al líder`}
              icono={<BellRing size={15} className="text-info-600" />}
              items={sinAviso.map((f) => ({ f, txt: `Termina el ${fechaCorta(f.ap.fecha_fin_contrato)} · ${f.ap.lider_nombre || 'sin líder'}` }))}
              onAbrir={onAbrir}
            />
            <ListaAlerta
              titulo="Bitácoras / seguimientos pendientes"
              icono={<CalendarClock size={15} className="text-text-muted" />}
              items={bitacoras.map((f) => ({ f, txt: `Desde ${fechaCorta(f.proximaBitacora)}` }))}
              onAbrir={onAbrir}
            />
          </div>
        </Seccion>
      )}

      {cuposUnidad.length > 0 && (
        <Seccion titulo="Cupos universitarios por unidad">
          <Tabla>
            <thead>
              <tr>
                <th className={thCls}>Unidad</th>
                <th className={thCls}>Empresa</th>
                <th className={thCls}>Cupos</th>
                <th className={thCls}>Ocupados</th>
                <th className={thCls}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {cuposUnidad.map((c) => (
                <tr key={c.uid}>
                  <td className={tdCls}>{c.unidad_nombre}</td>
                  <td className={tdCls}>{nombreEmpresaCorto(c.empresa_codigo)}</td>
                  <td className={tdCls}>{c.cupos}</td>
                  <td className={tdCls}>{c.ocupados}</td>
                  <td className={tdCls}>
                    {c.abiertos ? <Pill tono="success">{c.abiertos} abiertos</Pill> : <Pill tono="neutral">Cerrado</Pill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        </Seccion>
      )}

      <Seccion
        titulo="Hoja de Tetris"
        descripcion="Aprendices que contrata una empresa pero prestan el servicio en otra unidad o empresa, y qué cupo cubren."
      >
        <Tabla>
          <thead>
            <tr>
              <th className={thCls}>Aprendiz</th>
              <th className={thCls}>Contrata</th>
              <th className={thCls}>Presta el servicio en</th>
              <th className={thCls}>Reemplaza a</th>
              <th className={thCls}>Cubre el cupo de</th>
              <th className={thCls}>Ingreso</th>
            </tr>
          </thead>
          <tbody>
            {tetris.map((f) => (
              <tr key={f.ap.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onAbrir(f.ap)}>
                <td className={tdCls}>{f.ap.nombre_completo}</td>
                <td className={tdCls}>{nombreEmpresaCorto(f.ap.empresa_codigo, f.ap.empresa_nombre)}</td>
                <td className={tdCls}>
                  {nombreEmpresaCorto(f.ap.empresa_servicio_codigo || f.ap.empresa_codigo, f.ap.empresa_servicio_nombre)} ·{' '}
                  {f.ap.unidad_nombre} {f.ap.lider_nombre ? `(${f.ap.lider_nombre})` : ''}
                </td>
                <td className={tdCls}>{f.ap.reemplaza_a_nombre || '—'}</td>
                <td className={tdCls}>{f.ap.cupo_cubre || '—'}</td>
                <td className={tdCls}>{fechaCorta(f.ap.fecha_ingreso)}</td>
              </tr>
            ))}
            {tetris.length === 0 && (
              <tr>
                <td className={tdCls} colSpan={6}>
                  No hay movimientos de Tetris registrados.
                </td>
              </tr>
            )}
          </tbody>
        </Tabla>
      </Seccion>
    </div>
  );
}

function ListaAlerta({
  titulo,
  icono,
  items,
  onAbrir,
}: {
  titulo: string;
  icono: ReactNode;
  items: { f: FilaAprendiz; txt: string }[];
  onAbrir: (ap: AprendizDoc) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white p-4">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-text-strong">
        {icono} {titulo} <span className="text-text-muted font-normal">({items.length})</span>
      </p>
      <ul className="mt-2 divide-y divide-slate-100">
        {items.slice(0, 12).map(({ f, txt }) => (
          <li key={f.ap.id}>
            <button
              type="button"
              onClick={() => onAbrir(f.ap)}
              className="w-full py-1.5 text-left text-[12.5px] hover:text-brand-700"
            >
              <span className="font-medium text-text-strong">{f.ap.nombre_completo}</span>{' '}
              <span className="text-text-muted">· {nombreEmpresaCorto(f.ap.empresa_codigo)} · {txt}</span>
            </button>
          </li>
        ))}
      </ul>
      {items.length > 12 && <p className="mt-1 text-[11px] text-text-muted">y {items.length - 12} más…</p>}
    </div>
  );
}
