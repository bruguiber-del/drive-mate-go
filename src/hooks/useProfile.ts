import { useCallback, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface Profile {
  fullName: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  avatarUrl: string | null;
  averageRating: number;
}

interface ProfileRow {
  full_name: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  avatar_url: string | null;
  average_rating: number;
}

function rowToProfile(row: ProfileRow): Profile {
  return {
    fullName: row.full_name,
    phone: row.phone,
    city: row.city,
    country: row.country,
    avatarUrl: row.avatar_url,
    averageRating: row.average_rating,
  };
}

interface ProfileState {
  profile: Profile | null;
  authEmail: string | null;
  emailConfirmed: boolean;
  phoneConfirmed: boolean;
  isAuthenticated: boolean;
  loading: boolean;
  driverTripCount: number;
  passengerTripCount: number;
  licenseApproved: boolean;
}

const INITIAL_STATE: ProfileState = {
  profile: null,
  authEmail: null,
  emailConfirmed: false,
  phoneConfirmed: false,
  isAuthenticated: false,
  loading: true,
  driverTripCount: 0,
  passengerTripCount: 0,
  licenseApproved: false,
};

// Estado a nivel de módulo, no por componente — ProfileSection, el menú
// lateral, Seguridad y Ayuda llaman cada uno a useProfile() por su cuenta;
// antes cada llamada abría su PROPIA carga y suscripción, así que subir una
// foto en Mi Perfil no se veía en el menú hasta recargar la app entera
// (cada uno tenía su propia copia, sin enterarse del cambio del otro).
// Con useSyncExternalStore todos comparten el mismo valor y se repintan
// juntos en cuanto cambia.
let state: ProfileState = INITIAL_STATE;
let currentUserId: string | null = null;
let started = false;
const listeners = new Set<() => void>();

function setState(patch: Partial<ProfileState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function getSnapshot(): ProfileState {
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  ensureStarted();
  return () => listeners.delete(listener);
}

async function loadCounts(userId: string) {
  const [driverRes, passengerRes] = await Promise.all([
    supabase.from('trips').select('id', { count: 'exact', head: true }).eq('driver_id', userId),
    supabase.from('trips').select('id', { count: 'exact', head: true }).eq('passenger_id', userId),
  ]);
  setState({ driverTripCount: driverRes.count ?? 0, passengerTripCount: passengerRes.count ?? 0 });
}

// Mismo criterio que ya usa IdentityVerification para pintar "Carnet
// verificado" — se comparte aquí para que el menú lateral también lo vea.
async function loadLicenseApproved(userId: string) {
  const { data } = await supabase
    .from('verification_requests')
    .select('status')
    .eq('user_id', userId)
    .eq('kind', 'driver_license')
    .eq('status', 'approved')
    .limit(1)
    .maybeSingle();
  setState({ licenseApproved: !!data });
}

async function syncForUser(userId: string | null) {
  currentUserId = userId;
  if (!userId) {
    setState({ ...INITIAL_STATE, loading: false });
    return;
  }

  setState({ loading: true });
  const { data: userData } = await supabase.auth.getUser();
  const user = userData.user;

  setState({
    isAuthenticated: true,
    authEmail: user?.email ?? null,
    emailConfirmed: !!user?.email_confirmed_at,
    phoneConfirmed: !!user?.phone_confirmed_at,
  });

  let { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();

  // Si por lo que sea el trigger de alta no creó la fila todavía, se crea
  // aquí mismo en vez de dejar el perfil vacío para siempre. Sin nombre
  // por defecto: antes se usaba la parte del email antes de la @, así que
  // quien nunca editaba su perfil acababa enseñando su correo (disfrazado
  // de "nombre") a cualquiera con quien se emparejara.
  if (!data) {
    const { data: created } = await supabase
      .from('profiles')
      .insert({ id: userId, full_name: null, phone: user?.phone ?? null })
      .select('*')
      .maybeSingle();
    data = created;
  }

  if (data) setState({ profile: rowToProfile(data as ProfileRow) });
  await loadCounts(userId);
  await loadLicenseApproved(userId);
  setState({ loading: false });
}

function ensureStarted() {
  if (started) return;
  started = true;
  supabase.auth.getUser().then(({ data }) => syncForUser(data.user?.id ?? null));
  supabase.auth.onAuthStateChange((_event, session) => {
    syncForUser(session?.user?.id ?? null);
  });
}

async function updateProfile(
  fields: Partial<Pick<Profile, 'fullName' | 'phone' | 'city' | 'country' | 'avatarUrl'>>,
): Promise<boolean> {
  const userId = currentUserId;
  if (!userId) return false;

  const patch: Record<string, string | null> = {};
  if (fields.fullName !== undefined) patch.full_name = fields.fullName;
  if (fields.phone !== undefined) patch.phone = fields.phone;
  if (fields.city !== undefined) patch.city = fields.city;
  if (fields.country !== undefined) patch.country = fields.country;
  if (fields.avatarUrl !== undefined) patch.avatar_url = fields.avatarUrl;

  const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
  if (error) return false;

  setState({ profile: state.profile ? { ...state.profile, ...fields } : state.profile });
  return true;
}

/**
 * Perfil real del usuario — antes ProfileSection mostraba "Carlos García"
 * y datos fijos sin relación con quien había iniciado sesión. Local-first
 * (funciona sin cuenta), Supabase pasa a ser la fuente de verdad al iniciar
 * sesión, igual que useVehicles.
 */
export function useProfile() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const update = useCallback(updateProfile, []);
  return { ...snapshot, updateProfile: update };
}
