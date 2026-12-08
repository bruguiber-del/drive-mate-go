import { useState, useCallback, useMemo, useEffect } from 'react';
import { Users, Timer, PawPrint, Baby, MapPin, User, Euro, Save, Info, CalendarClock, ChevronRight, Heart, Share2, Copy, Loader2, Signpost } from 'lucide-react';
import { Clipboard } from '@capacitor/clipboard';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { calculatePrice, PET_SURCHARGE, CHILD_SEAT_SURCHARGE } from '@/lib/priceCalculator';
import StripeConnectCard from '@/components/StripeConnectCard';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/components/ui/use-toast';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
  DrawerClose,
} from '@/components/ui/drawer';

export interface DriverSettingsData {
  seats: number;
  maxDetour: number;
  doorToDoor: boolean;
  acceptsPets: boolean;
  hasChildSeat: boolean;
  genderPreference: 'none' | 'women' | 'men';
}

interface DriverSettingsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (settings: DriverSettingsData) => void;
  /** Ajustes ya guardados — sin esto, el panel se reiniciaba a los valores
   *  por defecto cada vez que se abría, aunque ya se hubiera guardado algo. */
  initialSettings?: DriverSettingsData;
  /** Coste/km del vehículo activo — sin esto se usa el genérico. */
  costPerKm?: number;
  /** Precio real detectado en las gasolineras de tu ruta ahora mismo, si hay
   *  una activa — para que se note que el número de arriba no es fijo. */
  fuelPriceInfo?: { pricePerLiter: number; stationCount: number } | null;
  /** Abre la pantalla de viajes habituales — es lo primero que se ve en
   *  estos ajustes, antes incluso que la compensación. */
  onOpenRecurringTrips: () => void;
  /** Viaje activo de esta sesión de conducción — hace falta para generar el
   *  código de invitación de amigo. Null si todavía no hay (no debería
   *  pasar: se crea en el mismo instante en que se activa modo conductor). */
  tripId?: string | null;
}

/** Código para que un amigo se una directamente a este coche, sin pasar
 *  por la búsqueda de conductor cercano — disponible en cualquier viaje,
 *  no solo dentro de "viaje en grupo". */
const InviteFriendCard = ({ tripId }: { tripId?: string | null }) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState<string | null>(null);

  const handleGetCode = useCallback(async () => {
    if (!tripId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('trip-invite-code', { body: { tripId } });
      const result = data as { code?: string; error?: string } | null;
      if (error || !result?.code) {
        toast({ title: 'No se pudo generar el código', description: result?.error ?? 'Inténtalo de nuevo', duration: 3000 });
        return;
      }
      setCode(result.code);
    } finally {
      setLoading(false);
    }
  }, [tripId, toast]);

  const shareText = code
    ? `Únete a mi viaje en VIMATCH — código ${code}. Ábrelo en la app, en "Unirme a un viaje", y te pongo el precio amistoso.`
    : '';

  const handleShare = useCallback(async () => {
    if (!code) return;
    try {
      if (navigator.share) {
        await navigator.share({ text: shareText });
        return;
      }
    } catch {
      /* el usuario canceló el share nativo — no es un fallo real */
    }
    try {
      await Clipboard.write({ string: shareText });
      toast({ title: 'Copiado — pégalo donde quieras mandarlo', duration: 2000 });
    } catch {
      toast({ title: 'No se pudo copiar', duration: 2000 });
    }
  }, [code, shareText, toast]);

  return (
    <div className="glass rounded-xl p-3 mb-4">
      <div className="flex items-center gap-2 mb-1.5">
        <Heart className="w-4 h-4 text-primary" />
        <p className="text-sm font-semibold text-foreground">Invitar a un amigo</p>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">
        Se une directamente a tu coche, sin buscar conductor — le pones tú el precio (o gratis).
      </p>
      {code ? (
        <div className="flex items-center gap-2">
          <p className="flex-1 text-center text-xl font-bold tracking-[0.3em] text-foreground bg-muted rounded-lg py-2">
            {code}
          </p>
          <Button type="button" variant="outline" size="icon" onClick={handleShare} aria-label="Compartir código">
            <Share2 className="w-4 h-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => Clipboard.write({ string: code }).then(() => toast({ title: 'Código copiado', duration: 1500 }))}
            aria-label="Copiar código"
          >
            <Copy className="w-4 h-4" />
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" className="w-full" disabled={loading || !tripId} onClick={handleGetCode}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Generar código para compartir'}
        </Button>
      )}
    </div>
  );
};

const DriverSettingsSheet = ({ isOpen, onClose, onSave, initialSettings, costPerKm, fuelPriceInfo, onOpenRecurringTrips, tripId }: DriverSettingsSheetProps) => {
  const [seats, setSeats] = useState(initialSettings?.seats ?? 3);
  const [maxDetour, setMaxDetour] = useState(initialSettings?.maxDetour ?? 5);
  const [doorToDoor, setDoorToDoor] = useState(initialSettings?.doorToDoor ?? true);
  const [acceptsPets, setAcceptsPets] = useState(initialSettings?.acceptsPets ?? false);
  const [hasChildSeat, setHasChildSeat] = useState(initialSettings?.hasChildSeat ?? false);
  const [genderPreference, setGenderPreference] = useState<'none' | 'women' | 'men'>(
    initialSettings?.genderPreference ?? 'none',
  );

  // Ajustes de desvío pagado — a diferencia del resto de este panel (solo
  // en este dispositivo, vía useDriverSettings/localStorage), estos dos
  // los lee search-scheduled-trips en el servidor, así que viven en
  // profiles y se cargan/guardan directo contra Supabase.
  const [acceptsDetourPassengers, setAcceptsDetourPassengers] = useState(false);
  const [maxDetourKm, setMaxDetourKm] = useState(10);
  useEffect(() => {
    if (!isOpen) return;
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid) return;
      const { data } = await supabase.from('profiles').select('accepts_detour_passengers, max_detour_km').eq('id', uid).maybeSingle();
      if (data) {
        setAcceptsDetourPassengers(data.accepts_detour_passengers ?? false);
        setMaxDetourKm(data.max_detour_km ?? 10);
      }
    })();
  }, [isOpen]);

  const handleSave = useCallback(() => {
    onSave({ seats, maxDetour, doorToDoor, acceptsPets, hasChildSeat, genderPreference });
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid) return;
      await supabase
        .from('profiles')
        .update({ accepts_detour_passengers: acceptsDetourPassengers, max_detour_km: maxDetourKm })
        .eq('id', uid);
    })();
    onClose();
  }, [seats, maxDetour, doorToDoor, acceptsPets, hasChildSeat, genderPreference, acceptsDetourPassengers, maxDetourKm, onSave, onClose]);

  // Rango real (trayecto corto ~5km / largo ~20km), con los extras que
  // tengas marcados ya sumados — antes era un "4 - 8€" fijo sin relación
  // con nada de lo que hubiera en este mismo panel.
  const compensationRange = useMemo(() => {
    const extras = { hasPet: acceptsPets, hasChildSeat };
    const passengerCount = Math.min(4, Math.max(1, seats)) as 1 | 2 | 3 | 4;
    const short = calculatePrice({ distanceKm: 5, passengerCount, costPerKm, ...extras });
    const long = calculatePrice({ distanceKm: 20, passengerCount, costPerKm, ...extras });
    return { low: short.driverIncome, high: long.driverIncome };
  }, [acceptsPets, hasChildSeat, costPerKm, seats]);

  return (
    <Drawer open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="max-h-[85vh] bg-background border-border">
        <div className="overflow-y-auto px-4 pb-2">
          <DrawerHeader className="px-0 pt-2 pb-3">
            <DrawerTitle className="text-lg font-bold text-foreground">Ajustes de conductor</DrawerTitle>
          </DrawerHeader>

          {/* Programar viaje — lo primero que se ve, por delante incluso de
              la compensación. Lleva a "Viajes habituales": trayectos que se
              repiten (p. ej. "todos los días voy de aquí a aquí"). */}
          <button
            type="button"
            onClick={onOpenRecurringTrips}
            className="w-full flex items-center gap-3 p-3 rounded-xl bg-primary/10 border border-primary/30 mb-4 hover:bg-primary/15 transition-colors"
          >
            <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4.5 h-4.5 text-primary" />
            </div>
            <div className="flex-1 text-left">
              <p className="text-sm font-semibold text-foreground">Programar viaje</p>
              <p className="text-[11px] text-muted-foreground">Viajes habituales, como ir cada día al mismo sitio</p>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground" />
          </button>

          {/* Sin esto no hay cuenta a la que transferir nada — va antes
             incluso que la compensación, porque sin ella da igual lo que
             se calcule, no hay forma real de cobrarlo. */}
          <StripeConnectCard />

          <InviteFriendCard tripId={tripId} />

          {/* Section 1: Compensation - TOP PRIORITY */}
          <div className="bg-gradient-to-r from-success/20 to-primary/20 rounded-xl p-3 mb-4">
            <div className="flex items-center gap-2 mb-0.5">
              <Euro className="w-4 h-4 text-success" />
              <p className="text-xs text-muted-foreground">Compensación estimada por compartir gastos hoy</p>
            </div>
            <p className="text-xl font-bold text-foreground">
              {compensationRange.low.toFixed(2)} - {compensationRange.high.toFixed(2)}€{' '}
              <span className="text-xs font-normal text-muted-foreground">por persona</span>
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Lo que recibes por persona con {seats} {seats === 1 ? 'plaza' : 'plazas'} ocupada{seats === 1 ? '' : 's'}, sin contar desvíos. La comisión de la app es el 12% del coste real, repartida entre todos los que compartís coche — tú pagas tu parte igual que cada pasajero la suya.
            </p>
            {fuelPriceInfo && (
              <p className="text-[10px] text-success mt-0.5">
                Combustible a {fuelPriceInfo.pricePerLiter.toFixed(3)}€/L — media real de {fuelPriceInfo.stationCount}{' '}
                gasolinera{fuelPriceInfo.stationCount === 1 ? '' : 's'} en tu ruta
              </p>
            )}
          </div>

          {/* Seats - Compact segmented control */}
          <div className="mb-4">
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
              <Users className="w-3.5 h-3.5" />
              Plazas disponibles
            </label>
            <div className="flex gap-1.5 bg-muted/50 rounded-lg p-1">
              {[0, 1, 2, 3, 4].map((num) => (
                <button
                  key={num}
                  onClick={() => setSeats(num)}
                  className={cn(
                    "flex-1 py-2 rounded-md text-sm font-bold transition-all",
                    seats === num
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {num}
                </button>
              ))}
            </div>
            {seats === 0 && (
              <p className="text-[10px] text-muted-foreground mt-1.5">
                Con 0 plazas no te encuentran pasajeros desconocidos — para ir
                solo con amigos (enlace de invitación o viaje en grupo), sin
                avisos de gente que no conoces.
              </p>
            )}
          </div>

          {/* Max Detour - Compact. Por pasajero: lo que aporta CADA
              candidato individualmente, no la suma de todos los que ya
              llevas — así puedes poner un tope bajo sin que rechace a un
              segundo o tercer pasajero solo por venir detrás de otro. */}
          <div className="mb-4">
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
              <Timer className="w-3.5 h-3.5" />
              Desvío máximo por pasajero:{' '}
              <span className="text-foreground font-bold">
                {maxDetour === 0 ? 'en la ruta' : `+${maxDetour} min`}
              </span>
            </label>
            <input
              type="range"
              min={0}
              max={15}
              step={1}
              value={maxDetour}
              onChange={(e) => setMaxDetour(Number(e.target.value))}
              className="w-full h-1.5 bg-muted rounded-full appearance-none cursor-pointer accent-primary"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>En la ruta</span>
              <span>15 min</span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">
              Se aplica a cada pasajero por separado, no a la suma de todos.
            </p>
          </div>

          {/* Section 2: Trip Preferences */}
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Preferencias del viaje</p>

          {/* Compact toggle rows ~60px */}
          <button
            onClick={() => setAcceptsPets(!acceptsPets)}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl mb-1.5 transition-all",
              acceptsPets
                ? "bg-primary/10 border border-primary/30"
                : "bg-muted/50 border border-transparent"
            )}
          >
            <PawPrint className={cn("w-4 h-4 shrink-0", acceptsPets ? "text-primary" : "text-muted-foreground")} />
            <div className="flex-1 text-left min-w-0">
              <p className="text-sm font-medium text-foreground leading-tight">Acepto mascotas</p>
              <p className="text-[11px] text-muted-foreground">
                Aportación de {PET_SURCHARGE.toFixed(0)}€ por protección y limpieza del vehículo
              </p>
            </div>
            <div className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all",
              acceptsPets ? "border-primary bg-primary" : "border-muted-foreground/40"
            )}>
              {acceptsPets && <div className="w-2.5 h-2.5 bg-primary-foreground rounded-full" />}
            </div>
          </button>

          <button
            onClick={() => setHasChildSeat(!hasChildSeat)}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl mb-1.5 transition-all",
              hasChildSeat
                ? "bg-secondary/10 border border-secondary/30"
                : "bg-muted/50 border border-transparent"
            )}
          >
            <Baby className={cn("w-4 h-4 shrink-0", hasChildSeat ? "text-secondary" : "text-muted-foreground")} />
            <div className="flex-1 text-left min-w-0">
              <p className="text-sm font-medium text-foreground leading-tight">Silla infantil</p>
              <p className="text-[11px] text-muted-foreground">
                Aportación de {CHILD_SEAT_SURCHARGE.toFixed(0)}€ por amortización y ocupación del sistema
              </p>
            </div>
            <div className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all",
              hasChildSeat ? "border-secondary bg-secondary" : "border-muted-foreground/40"
            )}>
              {hasChildSeat && <div className="w-2.5 h-2.5 bg-secondary-foreground rounded-full" />}
            </div>
          </button>

          {hasChildSeat && (
            <p className="text-[10px] text-muted-foreground mb-1.5 px-3">
              ⚠️ El conductor es responsable del uso correcto del sistema de retención infantil.
            </p>
          )}

          <button
            onClick={() => setDoorToDoor(!doorToDoor)}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl mb-1.5 transition-all",
              doorToDoor
                ? "bg-success/10 border border-success/30"
                : "bg-muted/50 border border-transparent"
            )}
          >
            <MapPin className={cn("w-4 h-4 shrink-0", doorToDoor ? "text-success" : "text-muted-foreground")} />
            <div className="flex-1 text-left min-w-0">
              <p className="text-sm font-medium text-foreground leading-tight">Puerta a puerta</p>
              <p className="text-[11px] text-muted-foreground">Sin coste aparte — solo el desvío real que cause</p>
            </div>
            <div className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all",
              doorToDoor ? "border-success bg-success" : "border-muted-foreground/40"
            )}>
              {doorToDoor && <div className="w-2.5 h-2.5 bg-success-foreground rounded-full" />}
            </div>
          </button>

          {doorToDoor && (
            <div className="flex items-start gap-1.5 px-3 mb-2">
              <Info className="w-3 h-3 text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-[10px] text-muted-foreground">
                No lleva ninguna tarifa fija: si recoger o dejar exactamente en la puerta te desvía
                de tu ruta, esos km de más se cobran igual que cualquier otro desvío, ni más ni menos.
              </p>
            </div>
          )}

          <button
            onClick={() => setAcceptsDetourPassengers(!acceptsDetourPassengers)}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl mb-1.5 transition-all",
              acceptsDetourPassengers
                ? "bg-primary/10 border border-primary/30"
                : "bg-muted/50 border border-transparent"
            )}
          >
            <Signpost className={cn("w-4 h-4 shrink-0", acceptsDetourPassengers ? "text-primary" : "text-muted-foreground")} />
            <div className="flex-1 text-left min-w-0">
              <p className="text-sm font-medium text-foreground leading-tight">Aceptar pasajeros fuera de ruta</p>
              <p className="text-[11px] text-muted-foreground">
                En viajes programados: te paga el km extra real del desvío, sin margen
              </p>
            </div>
            <div className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all",
              acceptsDetourPassengers ? "border-primary bg-primary" : "border-muted-foreground/40"
            )}>
              {acceptsDetourPassengers && <div className="w-2.5 h-2.5 bg-primary-foreground rounded-full" />}
            </div>
          </button>

          {acceptsDetourPassengers && (
            <div className="px-3 mb-2">
              <label className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                Km máximo de desvío
                <span className="text-foreground font-bold">{maxDetourKm} km</span>
              </label>
              <input
                type="range"
                min={1}
                max={30}
                step={1}
                value={maxDetourKm}
                onChange={(e) => setMaxDetourKm(Number(e.target.value))}
                className="w-full h-1.5 bg-muted rounded-full appearance-none cursor-pointer accent-primary"
              />
            </div>
          )}

          {/* Section 3: Passenger Preferences */}
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 mt-3">Preferencia de pasajero</p>

          <div className="flex gap-1.5 bg-muted/50 rounded-lg p-1 mb-1">
            {[
              { value: 'none', label: 'Indiferente' },
              { value: 'women', label: 'Solo mujeres' },
              { value: 'men', label: 'Solo hombres' },
            ].map((option) => (
              <button
                key={option.value}
                onClick={() => setGenderPreference(option.value as 'none' | 'women' | 'men')}
                className={cn(
                  "flex-1 py-2 px-1 rounded-md text-xs font-medium transition-all",
                  genderPreference === option.value
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground px-1 mb-2">
            Filtra coincidencias; no es obligatoria.
          </p>
        </div>

        {/* Sticky save button */}
        <DrawerFooter className="px-4 pt-2 pb-4 border-t border-border">
          <Button variant="driver" size="lg" className="w-full" onClick={handleSave}>
            <Save className="w-4 h-4 mr-1.5" />
            Guardar ajustes
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
};

export default DriverSettingsSheet;
