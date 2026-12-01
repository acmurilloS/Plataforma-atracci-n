import { FilePlus2 } from 'lucide-react';
import { EncabezadoPagina } from '../components/ui/EncabezadoPagina';
import { VacanteForm } from '../components/vacantes/VacanteForm';
import { VIDA_F01_CODIGO, VIDA_F01_OBJETIVO, VIDA_F01_VERSION } from '../utils/formatoVidaF01';

/**
 * NuevaVacantePage · sistema brand.
 *
 * Wrapper con hero header hairline + meta breadcrumb pill + el form
 * en una sola columna ancha. El form maneja su propia estructura por
 * secciones.
 *
 * La solicitud es el formato auditado VIDA-F-01: en la esquina va su código y
 * versión, y debajo del título su objetivo, como en el formato (reu Karen 01-dic).
 */
export default function NuevaVacantePage() {
  return (
    <div className="max-w-4xl mx-auto px-6 py-12 space-y-10">
      <EncabezadoPagina
        icono={<FilePlus2 size={26} strokeWidth={1.6} />}
        tono="brand"
        eyebrow="Paso 1 · Inicio / aval"
        titulo="Nueva solicitud de vacante"
        descripcion={
          <>
            <span className="block italic text-text-body">
              <strong className="not-italic font-semibold">Objetivo:</strong> {VIDA_F01_OBJETIVO}
            </span>
            <span className="block mt-2">
              Completa la información del cargo, adjunta el aval firmado y propón una fecha de
              entrevista con el líder. GH revisará la solicitud antes de pasar al perfilamiento.
            </span>
          </>
        }
        accion={
          <table className="border border-text-strong text-[11px] tabular-nums bg-white">
            <tbody>
              <tr className="border-b border-text-strong">
                <th className="px-3 py-1.5 text-left font-bold uppercase tracking-wide border-r border-text-strong">
                  Código
                </th>
                <td className="px-3 py-1.5 font-mono">{VIDA_F01_CODIGO}</td>
              </tr>
              <tr>
                <th className="px-3 py-1.5 text-left font-bold uppercase tracking-wide border-r border-text-strong">
                  Versión
                </th>
                <td className="px-3 py-1.5 font-mono">{VIDA_F01_VERSION}</td>
              </tr>
            </tbody>
          </table>
        }
      />
      <VacanteForm />
    </div>
  );
}
