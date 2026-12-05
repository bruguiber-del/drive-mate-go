import { useState } from 'react';
import { motion } from 'framer-motion';
import { X, MapPin, Clock, Star, Car, User, Users, ArrowRight, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUserTrips, formatTripDate, formatTripTime, type UserTrip } from '@/hooks/useUserTrips';
import TripCompanionsSheet, { type TripCompanionsTarget } from '@/components/TripCompanionsSheet';

type HistoryFilter = 'solo' | 'driver' | 'passenger';

interface TripHistoryProps {
  isOpen: boolean;
  onClose: () => void;
}

interface DisplayTrip {
  id: string;
  type: 'driver' | 'passenger';
  origin: string;
  destination: string;
  date: string;
  time: string;
  rating: number;
  amount: number;
}

const toDisplayTrip = (t: UserTrip): DisplayTrip => ({
  id: t.id,
  type: t.role,
  origin: t.originName ?? 'Origen',
  destination: t.destinationName ?? 'Destino',
  date: formatTripDate(t.createdAt),
  time: formatTripTime(t.createdAt),
  rating: t.rating ?? 0,
  amount: t.price ?? 0,
});

const TripCard = ({
  trip,
  index,
  showAmount = true,
  onSelect,
}: {
  trip: DisplayTrip;
  index: number;
  showAmount?: boolean;
  onSelect: (trip: DisplayTrip) => void;
}) => (
  <motion.button
    type="button"
    onClick={() => onSelect(trip)}
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ delay: index * 0.05 }}
    className="w-full glass rounded-xl p-4 text-left hover:bg-muted/50 transition-colors"
  >
    <div className="flex items-start gap-3">
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
        trip.type === 'driver' ? 'bg-primary/20' : 'bg-secondary/20'
      }`}>
        {trip.type === 'driver' ? (
          <Car className="w-5 h-5 text-primary" />
        ) : (
          <User className="w-5 h-5 text-secondary" />
        )}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium text-foreground">{trip.origin}</span>
          <ArrowRight className="w-4 h-4 text-muted-foreground" />
          <span className="font-medium text-foreground">{trip.destination}</span>
        </div>

        <div className="flex items-center gap-3 mt-1 text-sm text-muted-foreground">
          <span>{trip.date}</span>
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {trip.time}
          </span>
        </div>

        <div className="flex items-center justify-between mt-2">
          <div className="flex items-center gap-1">
            {[...Array(5)].map((_, i) => (
              <Star
                key={i}
                className={`w-3 h-3 ${
                  i < trip.rating ? 'text-warning fill-warning' : 'text-muted'
                }`}
              />
            ))}
          </div>

          {/* En solitario no hubo con quién repartir el coste — mostrar
              "+€0.00" ahí no es un cobro real, solo ruido. */}
          {showAmount && (
            trip.type === 'driver' ? (
              <span className="text-sm font-bold text-success">+€{trip.amount.toFixed(2)}</span>
            ) : (
              <span className="text-sm font-medium text-foreground">-€{trip.amount.toFixed(2)}</span>
            )
          )}
        </div>
      </div>

      <ChevronRight className="w-4 h-4 text-muted-foreground/50 shrink-0 mt-1" />
    </div>
  </motion.button>
);

const TripSection = ({
  title,
  trips,
  showAmount = true,
  onSelect,
}: {
  title: string;
  trips: DisplayTrip[];
  showAmount?: boolean;
  onSelect: (trip: DisplayTrip) => void;
}) => {
  if (trips.length === 0) {
    return (
      <div className="glass rounded-xl p-6 text-center">
        <MapPin className="w-6 h-6 text-muted-foreground mx-auto mb-2" />
        <p className="text-sm text-muted-foreground">Todavía no tienes viajes aquí.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-muted-foreground px-1">{title}</h3>
      <div className="space-y-3">
        {trips.map((trip, index) => (
          <TripCard key={trip.id} trip={trip} index={index} showAmount={showAmount} onSelect={onSelect} />
        ))}
      </div>
    </div>
  );
};

const FILTER_OPTIONS: { value: HistoryFilter; label: string; icon: typeof User }[] = [
  { value: 'solo', label: 'Solitario', icon: Car },
  { value: 'driver', label: 'Conductor', icon: Users },
  { value: 'passenger', label: 'Pasajero', icon: User },
];

const TripHistory = ({ isOpen, onClose }: TripHistoryProps) => {
  const { trips: realTrips, isAuthenticated } = useUserTrips(isOpen);
  // A petición del usuario: arriba se elige qué lista ver (no las tres
  // mezcladas a la vez como antes) — "en solitario" nunca tiene con quién
  // repartir el coste, así que ahí ni se muestra el €.
  const [filter, setFilter] = useState<HistoryFilter>('passenger');
  const [selectedCompanionsTarget, setSelectedCompanionsTarget] = useState<TripCompanionsTarget | null>(null);

  // Antes, sin sesión iniciada, se mostraban 4 viajes de muestra y las
  // cifras fijas "79 viajes" / "234,50€" como si fueran tuyas — una
  // inquietud real si alguien las toma por su propio historial. Sin cuenta
  // no hay datos que mostrar, así que se pide iniciar sesión directamente.
  //
  // A petición del usuario, el historial se separa en tres grupos en vez de
  // una lista única mezclada: como pasajero, como conductor compartiendo
  // viaje (con pasajeros de verdad, no una fila a 0€ de un emparejamiento
  // que no llegó a cuajar) y como conductor en solitario (donde 0€ sí es lo
  // normal, porque no hubo nadie con quien repartir el coste).
  const passengerTrips = isAuthenticated
    ? realTrips.filter((t) => t.role === 'passenger').map(toDisplayTrip)
    : [];
  const sharedDriverTrips = isAuthenticated
    ? realTrips.filter((t) => t.role === 'driver' && (t.realPassengerCount ?? 0) > 0).map(toDisplayTrip)
    : [];
  const soloDriverTrips = isAuthenticated
    ? realTrips.filter((t) => t.role === 'driver' && (t.realPassengerCount ?? 0) === 0).map(toDisplayTrip)
    : [];

  const totalTrips = passengerTrips.length + sharedDriverTrips.length + soloDriverTrips.length;
  // Lo que cobraste de más (como conductor) menos lo que pagaste (como
  // pasajero) — un solo número que resume si este mes has salido ganando o
  // pagando más de lo que te han compensado.
  const driverEarnings = sharedDriverTrips.reduce((sum, t) => sum + t.amount, 0);
  const passengerSpending = passengerTrips.reduce((sum, t) => sum + t.amount, 0);
  const balance = driverEarnings - passengerSpending;

  const handleSelectTrip = (trip: DisplayTrip) => {
    setSelectedCompanionsTarget({ id: trip.id, role: trip.type });
  };

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50"
    >
      <div className="absolute inset-0 bg-background/95 backdrop-blur-md" onClick={onClose} />

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 25 }}
        className="absolute inset-x-0 bottom-0 top-12 bg-card rounded-t-3xl overflow-hidden"
      >
        <div className="h-full overflow-y-auto">
          {/* Header */}
          <div className="sticky top-0 bg-card/95 backdrop-blur-sm p-4 flex items-center justify-between border-b border-border">
            <h2 className="text-xl font-bold text-foreground">Historial de viajes</h2>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="w-5 h-5" />
            </Button>
          </div>

          <div className="p-4 space-y-5">
            {!isAuthenticated ? (
              <div className="glass rounded-xl p-6 text-center">
                <User className="w-6 h-6 text-muted-foreground mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">Inicia sesión para ver tu historial de viajes.</p>
              </div>
            ) : (
              <>
                {/* Resumen general — antes de elegir solitario/conductor/
                    pasajero, la suma de los tres y el balance neto (lo
                    cobrado de más menos lo pagado). */}
                <div className="grid grid-cols-2 gap-3 mb-1">
                  <div className="glass rounded-xl p-4 text-center">
                    <p className="text-2xl font-bold text-primary">{totalTrips}</p>
                    <p className="text-sm text-muted-foreground">Viajes totales</p>
                  </div>
                  <div className="glass rounded-xl p-4 text-center">
                    <p className={cn('text-2xl font-bold', balance >= 0 ? 'text-success' : 'text-destructive')}>
                      {balance >= 0 ? '+' : ''}€{balance.toFixed(2)}
                    </p>
                    <p className="text-sm text-muted-foreground">Balance</p>
                  </div>
                </div>

                {totalTrips === 0 ? (
                  <div className="glass rounded-xl p-6 text-center">
                    <MapPin className="w-6 h-6 text-muted-foreground mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">Todavía no tienes viajes registrados.</p>
                  </div>
                ) : (
                  <>
                    {/* Selector — como pasajero/conductor sí pagaste/cobraste
                        algo; en solitario no, así que es su propia opción en
                        vez de una sección más dentro de la misma lista. */}
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted">
                      {FILTER_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setFilter(opt.value)}
                          className={cn(
                            'flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-colors',
                            filter === opt.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
                          )}
                        >
                          <opt.icon className="w-3.5 h-3.5" />
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {filter === 'solo' && (
                      <>
                        <div className="glass rounded-xl p-4 text-center">
                          <p className="text-2xl font-bold text-primary">{soloDriverTrips.length}</p>
                          <p className="text-sm text-muted-foreground">Viajes en solitario</p>
                        </div>
                        <TripSection title="Como conductor · En solitario" trips={soloDriverTrips} showAmount={false} onSelect={handleSelectTrip} />
                      </>
                    )}
                    {filter === 'driver' && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="glass rounded-xl p-4 text-center">
                            <p className="text-2xl font-bold text-primary">{sharedDriverTrips.length}</p>
                            <p className="text-sm text-muted-foreground">Viajes totales</p>
                          </div>
                          <div className="glass rounded-xl p-4 text-center">
                            <p className="text-2xl font-bold text-success">€{driverEarnings.toFixed(2)}</p>
                            <p className="text-sm text-muted-foreground">Compensado</p>
                          </div>
                        </div>
                        <TripSection title="Como conductor · Compartiendo viaje" trips={sharedDriverTrips} onSelect={handleSelectTrip} />
                      </>
                    )}
                    {filter === 'passenger' && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="glass rounded-xl p-4 text-center">
                            <p className="text-2xl font-bold text-primary">{passengerTrips.length}</p>
                            <p className="text-sm text-muted-foreground">Viajes totales</p>
                          </div>
                          <div className="glass rounded-xl p-4 text-center">
                            <p className="text-2xl font-bold text-foreground">€{passengerSpending.toFixed(2)}</p>
                            <p className="text-sm text-muted-foreground">Pagado a conductores</p>
                          </div>
                        </div>
                        <TripSection title="Como pasajero" trips={passengerTrips} onSelect={handleSelectTrip} />
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </motion.div>

      <TripCompanionsSheet target={selectedCompanionsTarget} onClose={() => setSelectedCompanionsTarget(null)} />
    </motion.div>
  );
};

export default TripHistory;
