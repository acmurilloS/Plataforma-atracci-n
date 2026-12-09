import { useMemo, useState } from 'react';
import { Download, Plus, Search, Upload } from 'lucide-react';
import { Button, Pill } from '../../components/brand';
import { exportarHoja } from '../../utils/exportarExcel';
import { formatearCOP } from '../../utils/moneda';
import {
  ESTADO_APRENDIZ_LABEL,
  ESTADO_REEMPLAZO_LABEL,
  MOTIVO_RETIRO_LABEL,
  TIPO_APRENDIZ_LABEL,
  type AprendizDoc,
} from '../../schemas/senaSchema';
import { fechaCorta, mesesTranscurridos, normalizar } from '../../utils/sena';
import { ImportarAprendicesModal } from './ImportarAprendicesModal';
import { Tabla, inputCls, nombreEmpresaCorto, tdCls, thCls, type FilaAprendiz } from './comunSena';

interface Props {
  filas: FilaAprendiz[];
  hoy: string;
  onAbrir: (ap: AprendizDoc) => void;
  onNuevo: () => void;
}

/** Filas para el Excel (mismas columnas que la tabla + lo calculado). */
export function filasExcelAprendices(filas: FilaAprendiz[], hoy: string) {
  return filas.map(({ ap, rem, etapa, proximaBitacora }) => ({
    Nombre: ap.nombre_completo,
    'Tipo doc.': ap.documento_tipo ?? '',
    Documento: ap.documento_numero ?? '',
    Correo: ap.email,
    Celular: ap.telefono,
    Tipo: TIPO_APRENDIZ_LABEL[ap.tipo_aprendiz] ?? ap.tipo_aprendiz,
    'Empresa que contrata': nombreEmpresaCorto(ap.empresa_codigo, ap.empresa_nombre),
    'Empresa de servicio': nombreEmpresaCorto(ap.empresa_servicio_codigo || ap.empresa_codigo, ap.empresa_servicio_nombre),
    'Unidad de servicio': ap.unidad_nombre,
    Sede: ap.sede_nombre,
    Líder: ap.lider_nombre,
    Analista: ap.analista_nombre ?? '',
    Institución: ap.institucion_nombre,
    Programa: ap.programa,
    Ficha: ap.ficha,
    Etapa: etapa ?? ap.etapa_actual ?? '',
    'Inicio lectiva': fechaCorta(ap.fecha_inicio_lectiva),
    'Fin lectiva': fechaCorta(ap.fecha_fin_lectiva),
    'Inicio productiva': fechaCorta(ap.fecha_inicio_productiva),
    'Fin productiva': fechaCorta(ap.fecha_fin_productiva),
    'Fecha ingreso': fechaCorta(ap.fecha_ingreso),
    'Meses contrato': ap.meses_contrato ?? '',
    'Meses transcurridos': ap.estado === 'activo' ? mesesTranscurridos(ap.fecha_ingreso, hoy) ?? '' : '',
    'Fin contrato': fechaCorta(ap.fecha_fin_contrato),
    Estado: ESTADO_APRENDIZ_LABEL[ap.estado],
    'Fecha retiro': fechaCorta(ap.fecha_retiro),
    'Motivo retiro': ap.motivo_retiro ? MOTIVO_RETIRO_LABEL[ap.motivo_retiro] : '',
    'Observación retiro': ap.observacion_retiro ?? '',
    Reemplazo: ap.reemplazo ? ESTADO_REEMPLAZO_LABEL[ap.reemplazo.estado] : '',
    'Límite reemplazo': fechaCorta(rem.fecha_limite),
    'Días mora': rem.dias_mora || '',
    'Costo mora': rem.costo_mora ? formatearCOP(rem.costo_mora) : '',
    'Reemplaza a': ap.reemplaza_a_nombre,
    'Cubre el cupo de (Tetris)': ap.cupo_cubre,
    Tutor: ap.tutor ? `${ap.tutor.nombre} ${ap.tutor.telefono} ${ap.tutor.correo}`.trim() : '',
    'Próxima bitácora': fechaCorta(proximaBitacora),
    Solicitud: ap.vacante_consecutivo,
  }));
}

export function AprendicesTab({ filas, hoy, onAbrir, onNuevo }: Props) {
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState<'activo' | 'todos' | 'terminados'>('activo');
  const [empresa, setEmpresa] = useState('');
  const [tipo, setTipo] = useState('');
  const [etapa, setEtapa] = useState('');
  const [alerta, setAlerta] = useState('');
  const [importar, setImportar] = useState(false);

  const empresas = useMemo(() => [...new Set(filas.map((f) => f.ap.empresa_codigo))].filter(Boolean).sort(), [filas]);

  const visibles = useMemo(() => {
    const t = normalizar(q);
    return filas
      .filter((f) => {
        if (estado === 'activo' && f.ap.estado !== 'activo') return false;
        if (estado === 'terminados' && f.ap.estado === 'activo') return false;
        if (empresa && f.ap.empresa_codigo !== empresa) return false;
        if (tipo && f.ap.tipo_aprendiz !== tipo) return false;
        if (etapa && (f.etapa ?? f.ap.etapa_actual) !== etapa) return false;
        if (alerta === 'mora' && !f.rem.en_mora) return false;
        if (alerta === 'termina' && !f.terminaPronto) return false;
        if (alerta === 'bitacora' && !(f.proximaBitacora && f.proximaBitacora <= hoy)) return false;
        if (alerta === 'tetris' && !f.ap.cupo_cubre && f.ap.empresa_servicio_codigo === f.ap.empresa_codigo) return false;
        if (t) {
          const txt = normalizar(
            `${f.ap.nombre_completo} ${f.ap.documento_numero ?? ''} ${f.ap.unidad_nombre} ${f.ap.lider_nombre} ${f.ap.programa} ${f.ap.institucion_nombre}`,
          );
          if (!txt.includes(t)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.ap.fecha_fin_contrato ?? '9999').localeCompare(b.ap.fecha_fin_contrato ?? '9999'));
  }, [filas, q, estado, empresa, tipo, etapa, alerta, hoy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input className={`${inputCls} pl-9`} placeholder="Buscar por nombre, documento, unidad, líder, programa…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={`${inputCls} w-auto`} value={estado} onChange={(e) => setEstado(e.target.value as typeof estado)}>
          <option value="activo">Activos</option>
          <option value="terminados">Terminados</option>
          <option value="todos">Todos</option>
        </select>
        <select className={`${inputCls} w-auto`} value={empresa} onChange={(e) => setEmpresa(e.target.value)}>
          <option value="">Todas las empresas</option>
          {empresas.map((e) => (
            <option key={e} value={e}>
              {nombreEmpresaCorto(e)}
            </option>
          ))}
        </select>
        <select className={`${inputCls} w-auto`} value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">SENA y universitarios</option>
          <option value="sena">SENA</option>
          <option value="universitario">Universitarios</option>
        </select>
        <select className={`${inputCls} w-auto`} value={etapa} onChange={(e) => setEtapa(e.target.value)}>
          <option value="">Toda etapa</option>
          <option value="lectiva">Lectiva</option>
          <option value="productiva">Productiva</option>
        </select>
        <select className={`${inputCls} w-auto`} value={alerta} onChange={(e) => setAlerta(e.target.value)}>
          <option value="">Sin filtro de alerta</option>
          <option value="termina">Terminan pronto</option>
          <option value="mora">En mora</option>
          <option value="bitacora">Bitácora pendiente</option>
          <option value="tetris">Tetris</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-text-muted">{visibles.length} aprendices</p>
        <div className="flex flex-wrap gap-2">
          <Button size="small" variant="neutral-secondary" icon={<Download size={14} />} onClick={() => void exportarHoja(filasExcelAprendices(visibles, hoy), 'Aprendices', 'Aprendices_SENA')} disabled={!visibles.length}>
            Descargar Excel
          </Button>
          <Button size="small" variant="neutral-secondary" icon={<Upload size={14} />} onClick={() => setImportar(true)}>
            Importar Excel
          </Button>
          <Button size="small" variant="brand-primary" icon={<Plus size={14} />} onClick={onNuevo}>
            Registrar aprendiz
          </Button>
        </div>
      </div>

      <Tabla>
        <thead>
          <tr>
            <th className={thCls}>Aprendiz</th>
            <th className={thCls}>Tipo</th>
            <th className={thCls}>Contrata</th>
            <th className={thCls}>Unidad de servicio</th>
            <th className={thCls}>Líder</th>
            <th className={thCls}>Institución / programa</th>
            <th className={thCls}>Etapa</th>
            <th className={thCls}>Contrato</th>
            <th className={thCls}>Estado</th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((f) => {
            const ap = f.ap;
            const et = f.etapa ?? ap.etapa_actual;
            return (
              <tr key={ap.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onAbrir(ap)}>
                <td className={tdCls}>
                  <span className="font-medium text-text-strong">{ap.nombre_completo}</span>
                  {ap.documento_numero && <span className="block text-[11px] text-text-muted">{ap.documento_numero}</span>}
                </td>
                <td className={tdCls}>{TIPO_APRENDIZ_LABEL[ap.tipo_aprendiz] ?? ap.tipo_aprendiz}</td>
                <td className={tdCls}>{nombreEmpresaCorto(ap.empresa_codigo, ap.empresa_nombre)}</td>
                <td className={tdCls}>
                  {ap.unidad_nombre}
                  {ap.empresa_servicio_codigo && ap.empresa_servicio_codigo !== ap.empresa_codigo && (
                    <span className="block text-[11px] text-info-700">Tetris · {nombreEmpresaCorto(ap.empresa_servicio_codigo, ap.empresa_servicio_nombre)}</span>
                  )}
                </td>
                <td className={tdCls}>{ap.lider_nombre || '—'}</td>
                <td className={tdCls}>
                  {ap.institucion_nombre || '—'}
                  <span className="block text-[11px] text-text-muted">{ap.programa}</span>
                </td>
                <td className={tdCls}>
                  {et ? (et === 'lectiva' ? 'Lectiva' : 'Productiva') : '—'}
                  <span className="block text-[11px] text-text-muted">
                    {et === 'lectiva'
                      ? `${fechaCorta(ap.fecha_inicio_lectiva)} → ${fechaCorta(ap.fecha_fin_lectiva)}`
                      : et === 'productiva'
                        ? `${fechaCorta(ap.fecha_inicio_productiva)} → ${fechaCorta(ap.fecha_fin_productiva)}`
                        : ''}
                  </span>
                </td>
                <td className={tdCls}>
                  {fechaCorta(ap.fecha_ingreso)} → {fechaCorta(ap.fecha_fin_contrato)}
                  {ap.meses_contrato ? <span className="block text-[11px] text-text-muted">{ap.meses_contrato} meses</span> : null}
                </td>
                <td className={tdCls}>
                  <div className="flex flex-col items-start gap-1">
                    <Pill tono={ap.estado === 'activo' ? 'success' : 'neutral'}>{ESTADO_APRENDIZ_LABEL[ap.estado]}</Pill>
                    {f.rem.en_mora && <Pill tono="danger">Mora {f.rem.dias_mora} d</Pill>}
                    {f.terminaPronto && <Pill tono="warning">Termina pronto{ap.recordatorio_reemplazo_enviado_en ? ' · avisado' : ''}</Pill>}
                    {f.proximaBitacora && f.proximaBitacora <= hoy && <Pill tono="info">Bitácora</Pill>}
                  </div>
                </td>
              </tr>
            );
          })}
          {visibles.length === 0 && (
            <tr>
              <td className={tdCls} colSpan={9}>
                No hay aprendices con esos filtros.
              </td>
            </tr>
          )}
        </tbody>
      </Tabla>

      <ImportarAprendicesModal open={importar} onClose={() => setImportar(false)} existentes={filas.map((f) => f.ap)} />
    </div>
  );
}
