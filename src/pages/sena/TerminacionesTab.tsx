import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Button, Pill } from '../../components/brand';
import { exportarHoja } from '../../utils/exportarExcel';
import { formatearCOP } from '../../utils/moneda';
import { ESTADO_REEMPLAZO_LABEL, MOTIVO_RETIRO_LABEL, type AprendizDoc } from '../../schemas/senaSchema';
import { fechaCorta } from '../../utils/sena';
import { Tabla, inputCls, nombreEmpresaCorto, tdCls, thCls, type FilaAprendiz } from './comunSena';

/**
 * Historial de terminaciones (Guía, paso 9): fin de contrato, renuncias y
 * terminaciones por mal desempeño o incumplimiento, con motivo y
 * observaciones, el estado del reemplazo y la mora que generó.
 */
export function TerminacionesTab({ filas, onAbrir }: { filas: FilaAprendiz[]; onAbrir: (ap: AprendizDoc) => void }) {
  const [motivo, setMotivo] = useState('');
  const [rango, setRango] = useState<'todo' | 'anio'>('anio');
  const anio = new Date().getFullYear();

  const terminados = useMemo(
    () =>
      filas
        .filter((f) => f.ap.estado !== 'activo')
        .filter((f) => !motivo || f.ap.motivo_retiro === motivo)
        .filter((f) => rango === 'todo' || (f.ap.fecha_retiro ?? f.ap.fecha_fin_contrato ?? '').startsWith(String(anio)))
        .sort((a, b) => (b.ap.fecha_retiro ?? '').localeCompare(a.ap.fecha_retiro ?? '')),
    [filas, motivo, rango, anio],
  );

  const conteo = useMemo(() => {
    const m: Record<string, number> = {};
    for (const f of terminados) m[f.ap.motivo_retiro ?? 'otro'] = (m[f.ap.motivo_retiro ?? 'otro'] ?? 0) + 1;
    return m;
  }, [terminados]);
  const moraTotal = terminados.reduce((s, f) => s + f.rem.costo_mora, 0);

  function descargar() {
    void exportarHoja(
      terminados.map(({ ap, rem }) => ({
        Nombre: ap.nombre_completo,
        Documento: ap.documento_numero ?? '',
        Tipo: ap.tipo_aprendiz,
        Empresa: nombreEmpresaCorto(ap.empresa_codigo, ap.empresa_nombre),
        Unidad: ap.unidad_nombre,
        Líder: ap.lider_nombre,
        Ingreso: fechaCorta(ap.fecha_ingreso),
        'Fin contrato': fechaCorta(ap.fecha_fin_contrato),
        'Fecha retiro': fechaCorta(ap.fecha_retiro),
        Motivo: ap.motivo_retiro ? MOTIVO_RETIRO_LABEL[ap.motivo_retiro] : '',
        Observaciones: ap.observacion_retiro ?? '',
        Reemplazo: ap.reemplazo ? ESTADO_REEMPLAZO_LABEL[ap.reemplazo.estado] : '',
        'Reemplazado por': ap.reemplazo?.aprendiz_nombre ?? '',
        'Límite reemplazo': fechaCorta(rem.fecha_limite),
        'Días mora': rem.dias_mora || '',
        'Costo mora': rem.costo_mora ? formatearCOP(rem.costo_mora) : '',
      })),
      'Terminaciones',
      'Terminaciones_SENA',
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <select className={`${inputCls} w-auto`} value={rango} onChange={(e) => setRango(e.target.value as typeof rango)}>
            <option value="anio">Este año</option>
            <option value="todo">Todo el historial</option>
          </select>
          <select className={`${inputCls} w-auto`} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">Todos los motivos</option>
            {Object.entries(MOTIVO_RETIRO_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Button size="small" variant="neutral-secondary" icon={<Download size={14} />} onClick={descargar} disabled={!terminados.length}>
          Descargar Excel
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 text-[12px]">
        {Object.entries(conteo).map(([k, n]) => (
          <Pill key={k} tono="neutral">
            {MOTIVO_RETIRO_LABEL[k as keyof typeof MOTIVO_RETIRO_LABEL] ?? k}: {n}
          </Pill>
        ))}
        {moraTotal > 0 && <Pill tono="danger">Mora generada: {formatearCOP(moraTotal)}</Pill>}
      </div>

      <Tabla>
        <thead>
          <tr>
            <th className={thCls}>Aprendiz</th>
            <th className={thCls}>Empresa / unidad</th>
            <th className={thCls}>Retiro</th>
            <th className={thCls}>Motivo y observaciones</th>
            <th className={thCls}>Reemplazo</th>
            <th className={thCls}>Mora</th>
          </tr>
        </thead>
        <tbody>
          {terminados.map((f) => (
            <tr key={f.ap.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onAbrir(f.ap)}>
              <td className={tdCls}>
                <span className="font-medium text-text-strong">{f.ap.nombre_completo}</span>
                <span className="block text-[11px] text-text-muted">{f.ap.programa}</span>
              </td>
              <td className={tdCls}>
                {nombreEmpresaCorto(f.ap.empresa_codigo, f.ap.empresa_nombre)}
                <span className="block text-[11px] text-text-muted">{f.ap.unidad_nombre}</span>
              </td>
              <td className={tdCls}>{fechaCorta(f.ap.fecha_retiro ?? f.ap.fecha_fin_contrato)}</td>
              <td className={tdCls}>
                {f.ap.motivo_retiro ? MOTIVO_RETIRO_LABEL[f.ap.motivo_retiro] : '—'}
                {f.ap.observacion_retiro && <span className="block text-[11px] text-text-muted whitespace-pre-line">{f.ap.observacion_retiro}</span>}
              </td>
              <td className={tdCls}>
                {f.ap.reemplazo ? ESTADO_REEMPLAZO_LABEL[f.ap.reemplazo.estado] : '—'}
                {f.ap.reemplazo?.aprendiz_nombre && <span className="block text-[11px] text-text-muted">{f.ap.reemplazo.aprendiz_nombre}</span>}
                {f.rem.aplica && !f.rem.cubierto && !f.rem.en_mora && (
                  <span className="block text-[11px] text-warning-700">Límite {fechaCorta(f.rem.fecha_limite)}</span>
                )}
              </td>
              <td className={tdCls}>
                {f.rem.dias_mora ? (
                  <span className={f.rem.en_mora ? 'text-danger-700' : 'text-text-muted'}>
                    {f.rem.dias_mora} días · {formatearCOP(f.rem.costo_mora)}
                    {!f.rem.en_mora && ' (cerrada)'}
                  </span>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
          {terminados.length === 0 && (
            <tr>
              <td className={tdCls} colSpan={6}>
                No hay terminaciones en este rango.
              </td>
            </tr>
          )}
        </tbody>
      </Tabla>
    </div>
  );
}
