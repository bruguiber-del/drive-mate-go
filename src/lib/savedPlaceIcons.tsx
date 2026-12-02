import {
  Home, Briefcase, Star, Dumbbell, ShoppingCart, Heart, GraduationCap, Utensils,
  type LucideIcon,
} from 'lucide-react';
import type { SavedPlace } from '@/hooks/useSavedPlaces';

/** Catálogo fijo de antes de poder elegir cualquier emoji con el propio
 *  teclado del móvil — se sigue reconociendo para que los sitios
 *  guardados con uno de estos no se queden sin icono. */
const LEGACY_ICON_BY_ID: Record<string, LucideIcon> = {
  star: Star,
  dumbbell: Dumbbell,
  'shopping-cart': ShoppingCart,
  heart: Heart,
  'graduation-cap': GraduationCap,
  utensils: Utensils,
};

interface SavedPlaceIconProps {
  place: Pick<SavedPlace, 'kind' | 'icon'>;
  className?: string;
}

/** Casa y Trabajo llevan siempre su propio icono fijo. El resto usa el
 *  emoji que se haya escrito a mano (con el teclado del propio móvil,
 *  tocando el icono de emoji/globo) o, si es un sitio guardado de antes
 *  de eso, el icono fijo que tenía entonces. */
export function SavedPlaceIcon({ place, className }: SavedPlaceIconProps) {
  if (place.kind === 'home') return <Home className={className} />;
  if (place.kind === 'work') return <Briefcase className={className} />;
  const LegacyIcon = place.icon ? LEGACY_ICON_BY_ID[place.icon] : undefined;
  if (LegacyIcon) return <LegacyIcon className={className} />;
  if (place.icon) return <span aria-hidden className="leading-none">{place.icon}</span>;
  return <Star className={className} />;
}
