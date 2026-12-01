import { useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { Pause, Play } from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { useAuth } from '../../hooks/useAuth';
import { useColeccion } from '../../hooks/useColeccion';
import { formatearFecha } from '../../utils/fechas';
import { Button } from '../brand';
import type { EstadoVacante, NovedadVacanteDoc, VacanteDoc } from '../../schemas';

/** Mismos roles que gestionan la Bitácora de reprocesos (gh solo consulta). */
const ROLES_REACTIVAN = ['admin', 'coordinador', 'analista'];

/**
 * AvisoSuspendida · aviso arriba del detalle de una vacante `pausada` con el botón
 * para reactivarla justificando el motivo (reu Karen 23-nov: el reloj del líder
 * suspendió CU-BAR-1268 y no encontraba cómo reactivarla).
 *
 * Hace lo mismo que la novedad «Reactivación» de la Bitácora de reprocesos: en un
 * solo batch registra la novedad (con fecha, autor y motivo) y devuelve la vacante
 * a su estado previo a la pausa. El reloj del líder queda en 'pausada' y el
 * programador solo mira relojes 'corriendo', así que no la vuelve a suspender.
 */
export function AvisoSuspendida({ vacante }: { vacante: VacanteDoc }) {
  const { perfil, rol } = useAuth();
  // Misma consulta que la bitácora (comparte índice y caché).
  const { docs: novedades } = useColeccion<NovedadVacanteDoc>('vacante_novedades', {
    filtros: [['vacante_id', '==', vacante.id]],
    orden: ['creado_en', 'desc'],
  });
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (vacante.estado !== 'pausada') return null;

  const suspension = novedades.find((n) => n.tipo === 'suspension');
  const porReloj = vacante.reloj_lider?.estado === 'pausada';
  const puedeReactivar = !!rol && ROLES_REACTIVAN.includes(rol);
  const volveraA = (vacante.estado_previo_pausa ?? 'en_proceso').replace(/_/g, ' ');

  async function reactivar() {
    const texto = motivo.trim();
    if (!texto) {
      setErr('Escribe el motivo de la reactivación.');
      return;
    }
    setErr(null);
    setGuardando(true);
    try {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error('No hay sesión activa.');
      const nombre = perfil ? `${perfil.nombre} ${perfil.apellido}` : '—';
      const estadoNuevo = (vacante.estado_previo_pausa as EstadoVacante | null) ?? 'en_proceso';

      const batch = writeBatch(db);
      const novRef = doc(collection(db, 'vacante_novedades'));
      batch.set(novRef, {
        id: novRef.id,
        vacante_id: vacante.id,
        vacante_consecutivo: vacante.consecutivo,
        tipo: 'reactivacion',
        motivo: texto,
        estado_anterior: 'pausada',
        estado_nuevo: estadoNuevo,
        registrado_por_nombre: nombre,
        creado_en: serverTimestamp(),
        creado_por: uid,
        actualizado_en: serverTimestamp(),
        actualizado_por: uid,
      });
      batch.update(doc(db, 'vacantes', vacante.id), {
        estado: estadoNuevo,
        estado_previo_pausa: null,
        actualizado_en: serverTimestamp(),
        actualizado_por: uid,
      });
      await batch.commit();
      setAbierto(false);
      setMotivo('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No pudimos reactivar la vacante.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="rounded-md border border-warning-500/30 bg-warning-50/60 p-5 space-y-4 print:hidden">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-10 h-10 rounded-md bg-warning-500/10 text-warning-700 flex items-center justify-center shrink-0">
            <Pause size={18} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-[0.10em] uppercase text-warning-700">
              {porReloj ? 'Suspendida por falta de respuesta del líder' : 'Proceso suspendido'}
              {suspension?.creado_en ? ` · ${formatearFecha(suspension.creado_en.toDate())}` : ''}
            </p>
            <p className="mt-1 text-[14px] text-text-strong whitespace-pre-line leading-relaxed">
              {suspension?.motivo?.trim() || 'Sin motivo registrado.'}
            </p>
            {puedeReactivar && (
              <p className="mt-1.5 text-[12px] text-text-muted leading-[1.5]">
                Al reactivarla vuelve a «{volveraA}» y el motivo queda en la bitácora con tu nombre.
              </p>
            )}
          </div>
        </div>
        {puedeReactivar && !abierto && (
          <Button
            variant="brand-primary"
            onClick={() => setAbierto(true)}
            icon={<Play size={13} strokeWidth={1.75} />}
          >
            Reactivar
          </Button>
        )}
      </div>

      {abierto && (
        <div className="space-y-3 border-t border-warning-500/20 pt-4">
          <label className="block">
            <span className="text-[10px] font-bold tracking-[0.08em] uppercase text-text-subtle">
              Motivo de la reactivación *
            </span>
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={2}
              autoFocus
              placeholder="Ej: el líder ya dio fecha de entrevista; se retoma el proceso."
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[13px] text-text-strong placeholder:text-text-subtle focus:outline-none focus:border-brand-500 resize-y"
            />
          </label>
          {err && <p className="text-[12px] text-danger-700">{err}</p>}
          <div className="flex gap-2 flex-wrap">
            <Button
              variant="brand-primary"
              onClick={reactivar}
              loading={guardando}
              disabled={guardando || !motivo.trim()}
              icon={<Play size={13} strokeWidth={1.75} />}
            >
              Confirmar reactivación
            </Button>
            <Button
              variant="neutral-secondary"
              onClick={() => {
                setAbierto(false);
                setErr(null);
              }}
              disabled={guardando}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
