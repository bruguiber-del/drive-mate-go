import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';

/** A esta página solo se llega si quien abre el enlace de ubicación NO
 *  tiene VIMATCH instalado — con la app instalada, iOS intercepta este
 *  mismo enlace por Universal Links y abre la app directamente (ver
 *  apple-app-site-association y el listener appUrlOpen en Index.tsx),
 *  sin llegar a cargar esta página en absoluto. */
const SharedLocation = () => {
  const [params] = useSearchParams();
  const lat = params.get('lat');
  const lng = params.get('lng');
  const name = params.get('name') ?? 'Ubicación compartida';
  const hasCoords = lat && lng;
  const googleMapsUrl = hasCoords ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : null;

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background">
      <div className="max-w-sm text-center space-y-4">
        <h1 className="text-xl font-bold text-foreground">{name}</h1>
        {googleMapsUrl ? (
          <>
            <p className="text-sm text-muted-foreground">
              Si tienes VIMATCH instalado, este enlace se abre directo en la app.
            </p>
            <Button className="w-full" onClick={() => window.open(googleMapsUrl, '_blank')}>
              Ver en Google Maps
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Falta la ubicación en el enlace.</p>
        )}
      </div>
    </main>
  );
};

export default SharedLocation;
