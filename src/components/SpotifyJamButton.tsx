import { useState } from 'react';
import { Music } from 'lucide-react';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';
import SpotifyJamSheet from '@/components/SpotifyJamSheet';

interface SpotifyJamButtonProps {
  /** Viaje activo — se reenvía tal cual a SpotifyJamSheet. */
  tripId?: string | null;
}

/** Botón redondo (mismo lenguaje visual que RoadAlertButton) para la
 *  música del viaje — siempre visible, aunque Spotify no esté conectado
 *  todavía: sin conexión, pulsarlo pide conectar en vez de abrir el campo
 *  del enlace (antes el botón entero desaparecía, lo que lo hacía
 *  invisible/imposible de descubrir para quien nunca había entrado a Mi
 *  Perfil). También hay una entrada "Música" en el menú lateral
 *  (SettingsMenu) que abre el mismo panel, para quien no la encuentre
 *  sobre el mapa. */
const SpotifyJamButton = ({ tripId }: SpotifyJamButtonProps) => {
  const { loading } = useSpotifyConnection();
  const [open, setOpen] = useState(false);

  if (loading) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Música del viaje (Spotify Jam)"
        className="relative w-16 h-16 rounded-full flex flex-col items-center justify-center shrink-0 border-4 border-success bg-card shadow-lg pointer-events-auto transition-colors"
      >
        <Music className="w-6 h-6 text-success" />
        <span className="text-[9px] font-bold leading-none mt-1 text-success">Jam</span>
      </button>

      <SpotifyJamSheet isOpen={open} onClose={() => setOpen(false)} tripId={tripId} />
    </>
  );
};

export default SpotifyJamButton;
