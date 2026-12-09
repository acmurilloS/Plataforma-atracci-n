import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { GraduationCap, Plus } from 'lucide-react';
import { Button } from '../../components/brand';
import { EncabezadoPagina } from '../../components/ui/EncabezadoPagina';
import { CargandoPagina } from '../../components/ui/CargandoPagina';
import type { AprendizDoc } from '../../schemas/senaSchema';
import { AprendicesTab } from './AprendicesTab';
import { AprendizDetalleModal } from './AprendizDetalleModal';
import { AprendizFormModal } from './AprendizFormModal';
import { BolsaTab } from './BolsaTab';
import { ConfiguracionTab } from './ConfiguracionTab';
import { InstitucionesTab } from './InstitucionesTab';
import { ResumenTab } from './ResumenTab';
import { SolicitudesTab } from './SolicitudesTab';
import { TerminacionesTab } from './TerminacionesTab';
import { TabBtn, useDatosSena } from './comunSena';

type Tab = 'resumen' | 'aprendices' | 'solicitudes' | 'terminaciones' | 'bolsa' | 'instituciones' | 'configuracion';
const TABS: Tab[] = ['resumen', 'aprendices', 'solicitudes', 'terminaciones', 'bolsa', 'instituciones', 'configuracion'];

/**
 * PanelSenaPage · /sena — módulo SENA (Guía Karen, dic-2026).
 *
 * Pestaña SEPARADA del tablero general de Atracción: las solicitudes y los
 * aprendices no aparecen en las listas generales. Las analistas de Atracción
 * tienen el 100% del control (GH no revisa condiciones).
 */
export default function PanelSenaPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : 'resumen';
  const setTab = (t: Tab) => setParams((p) => {
    const n = new URLSearchParams(p);
    n.set('tab', t);
    return n;
  }, { replace: true });

  const { filas, aprendices, cfg, cfgExiste, hoy, cargando } = useDatosSena();
  const [abiertoId, setAbiertoId] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; ap: AprendizDoc | null }>({ open: false, ap: null });

  const filaAbierta = useMemo(() => filas.find((f) => f.ap.id === abiertoId) ?? null, [filas, abiertoId]);
  const abrir = (ap: AprendizDoc) => setAbiertoId(ap.id);

  const activos = filas.filter((f) => f.ap.estado === 'activo').length;
  const terminados = filas.length - activos;
  const alertas = filas.filter((f) => f.rem.en_mora || (f.terminaPronto && !f.ap.recordatorio_reemplazo_enviado_en)).length;

  if (cargando && !filas.length) return <CargandoPagina />;

  return (
    <div className="max-w-7xl mx-auto px-6 py-12 space-y-8">
      <EncabezadoPagina
        icono={<GraduationCap size={26} strokeWidth={1.6} />}
        tono="brand"
        eyebrow="Módulo SENA"
        titulo="Aprendices SENA y universitarios"
        descripcion="Cuota por empresa, contratos, etapas, reemplazos y mora con el SENA. Las solicitudes de aprendiz no pasan por GH: ustedes tienen el control total."
        accion={
          <Button variant="brand-primary" icon={<Plus size={15} />} onClick={() => navigate('/sena/solicitud')}>
            Nueva solicitud
          </Button>
        }
      />

      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex gap-6 -mb-px">
          <TabBtn label="Resumen" activo={tab === 'resumen'} onClick={() => setTab('resumen')} count={alertas || undefined} alerta={alertas > 0} />
          <TabBtn label="Aprendices" count={activos} activo={tab === 'aprendices'} onClick={() => setTab('aprendices')} />
          <TabBtn label="Solicitudes" activo={tab === 'solicitudes'} onClick={() => setTab('solicitudes')} />
          <TabBtn label="Terminaciones" count={terminados} activo={tab === 'terminaciones'} onClick={() => setTab('terminaciones')} />
          <TabBtn label="Bolsa de HV" activo={tab === 'bolsa'} onClick={() => setTab('bolsa')} />
          <TabBtn label="Instituciones" activo={tab === 'instituciones'} onClick={() => setTab('instituciones')} />
          <TabBtn label="Configuración" activo={tab === 'configuracion'} onClick={() => setTab('configuracion')} />
        </nav>
      </div>

      {tab === 'resumen' && <ResumenTab filas={filas} cfg={cfg} hoy={hoy} onAbrir={abrir} />}
      {tab === 'aprendices' && <AprendicesTab filas={filas} hoy={hoy} onAbrir={abrir} onNuevo={() => setForm({ open: true, ap: null })} />}
      {tab === 'solicitudes' && <SolicitudesTab onNueva={() => navigate('/sena/solicitud')} aprendices={aprendices} />}
      {tab === 'terminaciones' && <TerminacionesTab filas={filas} onAbrir={abrir} />}
      {tab === 'bolsa' && <BolsaTab cfg={cfg} hoy={hoy} />}
      {tab === 'instituciones' && <InstitucionesTab cfg={cfg} hoy={hoy} />}
      {tab === 'configuracion' && <ConfiguracionTab cfg={cfg} existe={cfgExiste} />}

      <AprendizDetalleModal
        fila={form.open ? null : filaAbierta}
        onClose={() => setAbiertoId(null)}
        onEditar={(ap) => setForm({ open: true, ap })}
      />
      <AprendizFormModal
        open={form.open}
        aprendiz={form.ap}
        onClose={() => setForm({ open: false, ap: null })}
        onGuardado={(id) => setAbiertoId(id)}
      />
    </div>
  );
}
