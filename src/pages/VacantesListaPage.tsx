import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, LayoutList, Plus, Search, Sparkles } from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatearFecha } from '../utils/fechas';
import { formatearCOP } from '../utils/moneda';
import type { VacanteDoc } from '../schemas';
import { Button, Card, Pill, type PillTono } from '../components/brand';
import { EncabezadoPagina } from '../components/ui/EncabezadoPagina';
import { useAuth } from '../hooks/useAuth';
import { useResumenesVacantes } from '../hooks/useResumenesVacantes';
import { puedeCrearVacante } from '../utils/accesoRutas';
import { faseTarjeta } from '../utils/reportesVacantes';
import { cn } from '../utils/cn';

/**
 * VacantesListaPage · sistema brand.
 *
 * Tablero principal de coord/GH/admin. Filtros sunken arriba, tabla brand con
 * eyebrow uppercase, pills semánticas por estado y criticidad.
 */

const ESTADOS: string[] = [
  'borrador',
  'devuelta',
  'aprobada',
  'lista_para_publicar',
  'publicada',
  'en_proceso',
  'terna_enviada',
  'seleccionado',
  'en_contratacion',
  'cerrada',
  'desierta',
  'cancelada',
  'pausada',
];

const ESTADO_TONO: Record<string, PillTono> = {
  borrador: 'neutral',
  devuelta: 'danger',
  aprobada: 'brand',
  lista_para_publicar: 'brand',
  publicada: 'warning',
  en_proceso: 'info',
  terna_enviada: 'danger',
  seleccionado: 'success',
  en_contratacion: 'brand',
  cerrada: 'success',
  desierta: 'neutral',
  cancelada: 'neutral',
  pausada: 'warning',
};

const CRITICIDAD_TONO: Record<string, PillTono> = {
  Alta: 'danger',
  Media: 'warning',
  Baja: 'success',
};

const inputClass = cn(
  'block bg-slate-50 border border-slate-200 rounded-md',
  'px-3 py-2 text-[13px] text-text-strong placeholder:text-text-subtle',
  'transition-colors duration-150 ease-out',
  'focus:bg-white focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-300/40',
);

export default function VacantesListaPage() {
  const { rol } = useAuth();
  const [vacantes, setVacantes] = useState<VacanteDoc[]>([]);
  const [cargando, setCargando] = useState(true);
  const [filtroEstado, setFiltroEstado] = useState('');
  const [filtroEmpresa, setFiltroEmpresa] = useState('');
  const [filtroSede, setFiltroSede] = useState('');
  const [filtroUnidad, setFiltroUnidad] = useState('');
  const [filtroCargo, setFiltroCargo] = useState('');
  const [busqueda, setBusqueda] = useState('');

  useEffect(() => {
    // 150 (antes 100): las solicitudes de aprendiz se descartan abajo en cliente y
    // no deben quitarle cupo a las vacantes normales del listado.
    const q = query(collection(db, 'vacantes'), orderBy('creado_en', 'desc'), limit(150));
    return onSnapshot(
      q,
      (snap) => {
        // Módulo SENA: las solicitudes de aprendiz viven en su propia pestaña; el
        // listado general no las muestra. Filtro en cliente (un `!=` de Firestore
        // descartaría las vacantes viejas que no tienen el campo).
        setVacantes(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<VacanteDoc, 'id'>) }))
            .filter((v) => !v.es_aprendiz),
        );
        setCargando(false);
      },
      () => setCargando(false),
    );
  }, []);

  const empresasUnicas = useMemo(() => {
    const s = new Set(vacantes.map((v) => v.empresa_codigo).filter(Boolean));
    return Array.from(s).sort();
  }, [vacantes]);
  const sedesUnicas = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of vacantes) {
      if (v.sede_codigo) m.set(v.sede_codigo, v.sede_nombre ?? v.sede_codigo);
    }
    return Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [vacantes]);
  const unidadesUnicas = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of vacantes) {
      if (v.unidad_id) m.set(v.unidad_id, v.unidad_nombre ?? v.unidad_id);
    }
    return Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [vacantes]);
  const cargosUnicos = useMemo(
    () =>
      Array.from(new Set(vacantes.map((v) => v.cargo_nombre).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'es'),
      ),
    [vacantes],
  );

  // Fase real (candidatos en curso) junto al estado: el estado de la vacante se queda
  // atrás cuando la analista avanza candidatos desde la lista (reu Karen 10-sep).
  const idsVacantes = useMemo(() => vacantes.map((v) => v.id), [vacantes]);
  const { porVacante: resumenes } = useResumenesVacantes(idsVacantes);

  const filtradas = useMemo(() => {
    return vacantes.filter((v) => {
      if (filtroEstado && v.estado !== filtroEstado) return false;
      if (filtroEmpresa && v.empresa_codigo !== filtroEmpresa) return false;
      if (filtroSede && v.sede_codigo !== filtroSede) return false;
      if (filtroUnidad && v.unidad_id !== filtroUnidad) return false;
      if (filtroCargo && v.cargo_nombre !== filtroCargo) return false;
      if (busqueda) {
        const q = busqueda.trim().toLowerCase();
        return (
          v.cargo_nombre.toLowerCase().includes(q) ||
          v.consecutivo.toLowerCase().includes(q) ||
          v.lider_nombre.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [vacantes, filtroEstado, filtroEmpresa, filtroSede, filtroUnidad, filtroCargo, busqueda]);

  return (
    <div className="max-w-7xl mx-auto px-6 py-12 space-y-8">
      <EncabezadoPagina
        icono={<LayoutList size={26} strokeWidth={1.6} />}
        tono="brand"
        eyebrow="Operación"
        titulo="Todas las vacantes"
        descripcion={
          <>
            Vista de coordinación, GH y admin.{' '}
            <span className="tabular-nums font-semibold text-text-body">
              {vacantes.length} mostradas
            </span>{' '}
            · 100 más recientes. Filtra por estado, empresa o buscador libre.
          </>
        }
        accion={
          // La analista ve esta pantalla pero NO puede crear vacantes (eso es del
          // líder/coordinación) — antes el botón la mandaba a "Sin permisos".
          puedeCrearVacante(rol) ? (
            <Link to="/vacantes/nueva">
              <Button variant="brand-primary" icon={<Plus size={13} strokeWidth={1.75} />}>
                Nueva vacante
              </Button>
            </Link>
          ) : undefined
        }
      />

      {/* Filtros sunken */}
      <Card padding="md">
        <div className="flex flex-wrap gap-2.5 items-center">
          <div className="relative flex-1 min-w-[240px]">
            <Search
              size={13}
              strokeWidth={1.75}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle pointer-events-none"
            />
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por cargo, consecutivo, líder…"
              className={cn(inputClass, 'w-full pl-9')}
            />
          </div>
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            className={inputClass}
          >
            <option value="">Todos los estados</option>
            {ESTADOS.map((e) => (
              <option key={e} value={e}>
                {e.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <select
            value={filtroEmpresa}
            onChange={(e) => setFiltroEmpresa(e.target.value)}
            className={inputClass}
          >
            <option value="">Todas las empresas</option>
            {empresasUnicas.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
          <select
            value={filtroSede}
            onChange={(e) => setFiltroSede(e.target.value)}
            className={inputClass}
          >
            <option value="">Todas las sedes</option>
            {sedesUnicas.map(([cod, nombre]) => (
              <option key={cod} value={cod}>
                {nombre}
              </option>
            ))}
          </select>
          <select
            value={filtroUnidad}
            onChange={(e) => setFiltroUnidad(e.target.value)}
            className={inputClass}
          >
            <option value="">Todas las unidades</option>
            {unidadesUnicas.map(([uid, nombre]) => (
              <option key={uid} value={uid}>
                {nombre}
              </option>
            ))}
          </select>
          <select
            value={filtroCargo}
            onChange={(e) => setFiltroCargo(e.target.value)}
            className={inputClass}
          >
            <option value="">Todos los cargos</option>
            {cargosUnicos.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {/* Tabla */}
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60">
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Consecutivo
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Cargo
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Empresa / Sede
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Criticidad
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Salario
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Estado
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Líder
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-[10px] uppercase tracking-[0.06em] text-text-muted">
                  Creada
                </th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {cargando && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-text-muted text-[13px]">
                    Cargando…
                  </td>
                </tr>
              )}
              {!cargando && filtradas.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-14 text-center">
                    <div className="mx-auto max-w-md">
                      <div className="w-12 h-12 rounded-md bg-brand-50 text-brand-700 flex items-center justify-center mx-auto mb-3">
                        <Sparkles size={20} strokeWidth={1.5} />
                      </div>
                      <p className="text-[15px] font-medium text-text-strong">
                        Sin vacantes con estos filtros
                      </p>
                      <p className="text-[12px] text-text-muted mt-1">
                        Cambia los filtros o crea una nueva desde el botón superior.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
              {filtradas.map((v) => (
                <tr
                  key={v.id}
                  className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50/40 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-text-strong">
                    {v.consecutivo || (
                      <span className="text-text-subtle italic">pendiente</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-text-strong font-medium">{v.cargo_nombre}</td>
                  <td className="px-4 py-3 text-text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <Building2
                        size={11}
                        strokeWidth={1.5}
                        className="text-text-subtle shrink-0"
                      />
                      <span className="font-mono text-[12px]">
                        {v.empresa_codigo} / {v.sede_codigo}
                      </span>
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tono={CRITICIDAD_TONO[v.criticidad] ?? 'neutral'}>
                      {v.criticidad}
                    </Pill>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-text-body">
                    {formatearCOP(v.salario_base)}
                  </td>
                  <td className="px-4 py-3">
                    <Pill tono={ESTADO_TONO[v.estado] ?? 'neutral'} dot>
                      {v.estado.replace(/_/g, ' ')}
                    </Pill>
                    {/* Fase real cuando los candidatos van por delante del estado. */}
                    {(() => {
                      const f = faseTarjeta(v, resumenes.get(v.id));
                      return f.secundario ? (
                        <p className="mt-1 text-[11px] text-text-muted">
                          {f.letra ? `Fase ${f.letra} · ` : ''}
                          {f.texto}
                        </p>
                      ) : null;
                    })()}
                  </td>
                  <td className="px-4 py-3 text-text-muted">{v.lider_nombre}</td>
                  <td className="px-4 py-3 text-text-muted tabular-nums">
                    {v.creado_en ? formatearFecha(v.creado_en.toDate()) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <Link
                      to={`/vacantes/${v.id}`}
                      className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700 hover:text-brand-800 hover:underline"
                    >
                      Ver
                      <ArrowRight size={12} strokeWidth={1.75} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
