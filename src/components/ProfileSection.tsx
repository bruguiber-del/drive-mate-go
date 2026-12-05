import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { User, Star, Car, Users, X, Loader2, Pencil, Check, Camera, Images, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useProfile } from '@/hooks/useProfile';
import { useToast } from '@/components/ui/use-toast';
import { Combobox } from '@/components/ui/combobox';
import { COUNTRY_CALLING_CODES } from '@/lib/countryCallingCodes';
import { SPANISH_CITIES } from '@/lib/spanishCities';
import {
  takeAvatarPhoto,
  pickAvatarPhotoFromLibrary,
  uploadAvatarPhoto,
  deleteAvatarPhoto,
  verifyAvatarPhoto,
  applyLicensePhotoAsAvatar,
} from '@/lib/documentVerification';

const COUNTRY_OPTIONS = COUNTRY_CALLING_CODES.map((c) => ({ value: c.iso2, label: c.name }));
const CITY_OPTIONS = SPANISH_CITIES.map((c) => ({ value: c, label: c }));
const OTHER_CITY = 'Otra';

function countryName(iso2: string | null): string {
  if (!iso2) return 'Sin especificar';
  return COUNTRY_CALLING_CODES.find((c) => c.iso2 === iso2)?.name ?? iso2;
}

/** Al cargar un perfil guardado, separa la ciudad en lo que va en el
 *  desplegable y lo que va en el campo libre (según el país y si la
 *  ciudad guardada está en la lista curada de España). */
function splitCityForCountry(country: string, city: string | null): { city: string; customCity: string } {
  if (!city) return { city: '', customCity: '' };
  if (country === 'ES') {
    return SPANISH_CITIES.includes(city) ? { city, customCity: '' } : { city: OTHER_CITY, customCity: city };
  }
  return { city: '', customCity: city };
}

interface ProfileSectionProps {
  isOpen: boolean;
  onClose: () => void;
}

const ProfileSection = ({ isOpen, onClose }: ProfileSectionProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    profile, authEmail, isAuthenticated, loading,
    driverTripCount, passengerTripCount, updateProfile,
  } = useProfile();

  const [isEditing, setIsEditing] = useState(false);
  const [editingNameInline, setEditingNameInline] = useState(false);
  const [inlineName, setInlineName] = useState('');
  const [savingInlineName, setSavingInlineName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftCountry, setDraftCountry] = useState('ES');
  const [draftCity, setDraftCity] = useState('');
  // Solo cuando la ciudad elegida en la lista es "Otra" (o el país no es
  // España, que no tiene lista curada de ciudades todavía).
  const [draftCustomCity, setDraftCustomCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [usingLicensePhoto, setUsingLicensePhoto] = useState(false);

  // Foto de perfil — obligatoria tanto para activar modo conductor como
  // modo pasajero (ver handleVehicleSelected/handlePassengerToggle en
  // Index.tsx), para que quien comparte viaje contigo pueda reconocerte.
  // La IA (verifyAvatarPhoto) comprueba que de verdad sale una cara, sola
  // y de frente — si no, se borra lo subido y no se guarda como perfil.
  // Dos acciones separadas (cámara / galería) en vez de un único selector
  // nativo combinado: así sabemos siempre de cuál de las dos vino la
  // foto, que hace falta para revertir el espejo solo en la de cámara.
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);

  const processAvatarFile = async (photo: File | null) => {
    if (!photo) return;
    setUploadingAvatar(true);
    try {
      const { url, path } = await uploadAvatarPhoto(photo);
      const verdict = await verifyAvatarPhoto(path);
      if (!verdict.approved) {
        deleteAvatarPhoto(path).catch(() => {});
        toast({ title: 'Foto no válida', description: verdict.reason, variant: 'destructive', duration: 5000 });
        return;
      }
      const ok = await updateProfile({ avatarUrl: url });
      if (!ok) {
        toast({ title: 'No se pudo guardar la foto', description: 'Inténtalo de nuevo en un momento.', variant: 'destructive', duration: 3500 });
      }
    } catch (err) {
      toast({ title: 'No se pudo subir la foto', description: err instanceof Error ? err.message : 'Inténtalo de nuevo', duration: 4000 });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleTakePhoto = async () => {
    try {
      await processAvatarFile(await takeAvatarPhoto());
    } catch (err) {
      toast({ title: 'No se pudo subir la foto', description: err instanceof Error ? err.message : 'Inténtalo de nuevo', duration: 4000 });
    }
  };

  const handlePickFromLibrary = async () => {
    try {
      await processAvatarFile(await pickAvatarPhotoFromLibrary());
    } catch (err) {
      toast({ title: 'No se pudo subir la foto', description: err instanceof Error ? err.message : 'Inténtalo de nuevo', duration: 4000 });
    }
  };

  // Alternativa para quien no tenga (o no le deje subir) una buena foto de
  // perfil: recorta SOLO la cara de su carnet de conducir ya verificado —
  // nunca el documento entero, que lleva nombre/DNI y quedaría público.
  const handleUseLicensePhoto = async () => {
    setUsingLicensePhoto(true);
    try {
      const url = await applyLicensePhotoAsAvatar();
      const ok = await updateProfile({ avatarUrl: url });
      if (!ok) {
        toast({ title: 'No se pudo guardar la foto', description: 'Inténtalo de nuevo en un momento.', variant: 'destructive', duration: 3500 });
      }
    } catch (err) {
      toast({ title: 'No se pudo usar la foto del carnet', description: err instanceof Error ? err.message : 'Inténtalo de nuevo', duration: 5000 });
    } finally {
      setUsingLicensePhoto(false);
    }
  };

  // Quitar la foto actual — antes solo se podía "pisar" subiendo otra ya
  // aprobada (tocando la propia foto), sin forma de volver al estado "sin
  // foto" para intentarlo de cero. No borra el archivo del bucket (gasto
  // mínimo), solo el enlace guardado en el perfil.
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const handleRemoveAvatar = async () => {
    setRemovingAvatar(true);
    try {
      const ok = await updateProfile({ avatarUrl: null });
      if (!ok) {
        toast({ title: 'No se pudo quitar la foto', description: 'Inténtalo de nuevo en un momento.', variant: 'destructive', duration: 3500 });
      }
    } finally {
      setRemovingAvatar(false);
    }
  };

  useEffect(() => {
    if (profile) {
      setDraftName(profile.fullName ?? '');
      const country = profile.country ?? 'ES';
      setDraftCountry(country);
      const split = splitCityForCountry(country, profile.city);
      setDraftCity(split.city);
      setDraftCustomCity(split.customCity);
    }
  }, [profile]);

  if (!isOpen) return null;

  // Si el perfil todavía no ha llegado de Supabase (un fallo de red al
  // cargar, por ejemplo), "Sin especificar" se ve en pantalla exactamente
  // igual que un campo vacío de verdad — entrar en edición en ese momento
  // precargaría los campos en blanco, y guardar así borraría de verdad los
  // datos reales que sí había en la base de datos. Mejor no dejar editar
  // todavía que arriesgarse a eso.
  const startEditing = () => {
    if (!profile) {
      toast({ title: 'Espera a que carguen tus datos', description: 'Inténtalo de nuevo en un momento.', duration: 2500 });
      return;
    }
    setDraftName(profile.fullName ?? '');
    const country = profile.country ?? 'ES';
    setDraftCountry(country);
    const split = splitCityForCountry(country, profile.city ?? null);
    setDraftCity(split.city);
    setDraftCustomCity(split.customCity);
    setIsEditing(true);
  };

  const startEditingNameInline = () => {
    setInlineName(profile?.fullName ?? '');
    setEditingNameInline(true);
  };

  // Edición de verdad ahí mismo, arriba — antes tocar el nombre/correo solo
  // bajaba hasta el campo de "Datos personales" para rellenarlo ahí, que
  // seguía siendo un paso de más en vez de escribir directamente donde se
  // tocó.
  const handleSaveNameInline = async () => {
    setSavingInlineName(true);
    const ok = await updateProfile({ fullName: inlineName.trim() || null });
    setSavingInlineName(false);
    if (ok) setEditingNameInline(false);
  };

  const effectiveCity = draftCountry === 'ES'
    ? (draftCity === OTHER_CITY ? draftCustomCity : draftCity)
    : draftCustomCity;

  const handleSave = async () => {
    // Segundo cierre del mismo fallo que startEditing ya evita al entrar:
    // si el perfil se quedara sin cargar DESPUÉS de haber entrado en
    // edición (p. ej. la sesión se refresca mientras tanto), esto impide
    // que se llegue a guardar nada sobre un perfil que no se sabe si es
    // el real — mejor avisar que arriesgarse a borrar datos de verdad.
    if (!profile) {
      toast({ title: 'No se pudo guardar', description: 'Tus datos no han cargado bien — cierra y vuelve a abrir Mi Perfil.', duration: 4000 });
      return;
    }
    setSaving(true);
    const ok = await updateProfile({
      fullName: draftName || null,
      country: draftCountry || null,
      city: effectiveCity || null,
    });
    setSaving(false);
    if (ok) setIsEditing(false);
  };

  const initials = (profile?.fullName || authEmail || '?').trim().charAt(0).toUpperCase();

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
            <h2 className="text-xl font-bold text-foreground">Mi Perfil</h2>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="w-5 h-5" />
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : !isAuthenticated ? (
            <div className="p-6 flex flex-col items-center text-center gap-4 mt-10">
              <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center">
                <User className="w-10 h-10 text-muted-foreground" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-foreground">Todavía no has iniciado sesión</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Crea tu cuenta para tener tu propio perfil, guardar tus datos y ver tu historial real.
                </p>
              </div>
              <Button variant="driver" onClick={() => navigate('/auth')}>Iniciar sesión o registrarme</Button>
            </div>
          ) : (
          <div className="p-6 space-y-6">
            {/* Avatar & Name */}
            <div className="flex flex-col items-center">
              <div className="relative">
                <DropdownMenu open={avatarMenuOpen} onOpenChange={setAvatarMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      disabled={uploadingAvatar}
                      className="relative w-24 h-24 rounded-full overflow-hidden bg-gradient-to-br from-primary to-secondary flex items-center justify-center group"
                      aria-label={profile?.avatarUrl ? 'Cambiar foto de perfil' : 'Subir foto de perfil (obligatoria)'}
                    >
                      {profile?.avatarUrl ? (
                        <img src={profile.avatarUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-3xl font-bold text-primary-foreground">{initials}</span>
                      )}
                      <div className="absolute inset-0 bg-background/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        {uploadingAvatar ? (
                          <Loader2 className="w-6 h-6 animate-spin text-foreground" />
                        ) : (
                          <Camera className="w-6 h-6 text-foreground" />
                        )}
                      </div>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center">
                    <DropdownMenuItem onClick={handleTakePhoto}>
                      <Camera className="w-4 h-4 mr-2" /> Hacer una foto
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handlePickFromLibrary}>
                      <Images className="w-4 h-4 mr-2" /> Elegir de la galería
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {profile?.avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={removingAvatar}
                    aria-label="Quitar foto de perfil"
                    className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow-md border-2 border-card"
                  >
                    {removingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
              {!profile?.avatarUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => setAvatarMenuOpen(true)}
                    disabled={uploadingAvatar}
                    className="mt-2 flex items-center gap-1.5 text-xs font-medium text-warning"
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    Falta tu foto — obligatoria para conducir o viajar
                  </button>
                  <button
                    type="button"
                    onClick={handleUseLicensePhoto}
                    disabled={usingLicensePhoto}
                    className="mt-1 flex items-center gap-1.5 text-xs font-medium text-primary"
                  >
                    {usingLicensePhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    ¿No tienes una foto buena? Usa la de tu carnet de conducir
                  </button>
                </>
              )}
              <h3 className="mt-4 text-xl font-bold text-foreground">
                {profile?.fullName || 'Sin nombre todavía'}
              </h3>
              {/* Al tocar donde sale el correo se edita el NOMBRE ahí mismo,
                  sin bajar a ningún sitio — antes esto solo llevaba hasta
                  el campo de "Datos personales" más abajo para rellenarlo. */}
              {editingNameInline ? (
                <div className="flex items-center gap-1.5 w-full max-w-xs">
                  <Input
                    autoFocus
                    value={inlineName}
                    onChange={(e) => setInlineName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveNameInline();
                      if (e.key === 'Escape') setEditingNameInline(false);
                    }}
                    placeholder="Tu nombre y apellidos"
                    className="text-center h-8 text-sm"
                  />
                  <Button size="icon-sm" variant="ghost" disabled={savingInlineName} onClick={handleSaveNameInline}>
                    {savingInlineName ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 text-success" />}
                  </Button>
                  <Button size="icon-sm" variant="ghost" disabled={savingInlineName} onClick={() => setEditingNameInline(false)}>
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={startEditingNameInline}
                  className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
                >
                  <span>{authEmail ?? profile?.phone ?? ''}</span>
                  <Pencil className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Stats */}
            <div className="grid grid-cols-3 gap-3">
              <div className="glass rounded-xl p-4 text-center">
                <div className="flex items-center justify-center gap-1 text-warning">
                  <Star className="w-5 h-5 fill-current" />
                  <span className="text-xl font-bold">{profile?.averageRating.toFixed(1) ?? '5.0'}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Valoración</p>
              </div>
              <div className="glass rounded-xl p-4 text-center">
                <div className="flex items-center justify-center gap-1 text-primary">
                  <Car className="w-5 h-5" />
                  <span className="text-xl font-bold">{driverTripCount}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Como conductor</p>
              </div>
              <div className="glass rounded-xl p-4 text-center">
                <div className="flex items-center justify-center gap-1 text-secondary">
                  <Users className="w-5 h-5" />
                  <span className="text-xl font-bold">{passengerTripCount}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Como pasajero</p>
              </div>
            </div>

            {/* Personal Data — el teléfono se cambia desde Seguridad (junto
                a su verificación por SMS y el carnet), no aquí, para no
                tener dos sitios distintos editando el mismo dato. */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-foreground">Datos personales</h4>
                {!isEditing && (
                  <button className="text-sm font-medium text-primary" onClick={startEditing}>Editar</button>
                )}
              </div>

              {isEditing ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="profile-name">Nombre completo</Label>
                    <Input id="profile-name" value={draftName} onChange={(e) => setDraftName(e.target.value)} placeholder="Tu nombre" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="profile-country">País</Label>
                    <Combobox
                      id="profile-country"
                      options={COUNTRY_OPTIONS}
                      value={draftCountry}
                      onChange={(next) => {
                        setDraftCountry(next);
                        // La ciudad depende del país (de momento solo España
                        // tiene lista curada) — si cambia el país, limpia.
                        setDraftCity(''); setDraftCustomCity('');
                      }}
                      placeholder="Elige un país"
                      searchPlaceholder="Buscar país..."
                      emptyText="Ningún país coincide."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="profile-city">Ciudad</Label>
                    {draftCountry === 'ES' ? (
                      <>
                        <Combobox
                          id="profile-city"
                          options={CITY_OPTIONS}
                          value={draftCity}
                          onChange={setDraftCity}
                          placeholder="Elige una ciudad"
                          searchPlaceholder="Buscar ciudad..."
                          emptyText="Ninguna ciudad coincide."
                        />
                        {draftCity === OTHER_CITY && (
                          <Input
                            value={draftCustomCity}
                            onChange={(e) => setDraftCustomCity(e.target.value)}
                            placeholder="Escribe tu ciudad"
                            className="mt-1.5"
                          />
                        )}
                      </>
                    ) : (
                      <Input
                        id="profile-city"
                        value={draftCustomCity}
                        onChange={(e) => setDraftCustomCity(e.target.value)}
                        placeholder="Tu ciudad"
                      />
                    )}
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" className="flex-1" onClick={() => setIsEditing(false)} disabled={saving}>
                      Cancelar
                    </Button>
                    <Button variant="driver" className="flex-1" onClick={handleSave} disabled={saving}>
                      {saving ? 'Guardando...' : 'Guardar'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Cada campo entra en edición al tocarlo, no solo desde
                      "Editar" arriba — un toque en cualquiera de ellos hace
                      justo lo mismo que ese botón (misma startEditing, que
                      ya precarga los campos a la vez). */}
                  <button type="button" onClick={startEditing} className="w-full text-left glass rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label className="text-sm text-muted-foreground">Nombre completo</label>
                      <p className="font-medium text-foreground truncate">{profile?.fullName || 'Sin especificar'}</p>
                    </div>
                    <Pencil className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                  </button>
                  <button type="button" onClick={startEditing} className="w-full text-left glass rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label className="text-sm text-muted-foreground">País</label>
                      <p className="font-medium text-foreground truncate">{countryName(profile?.country ?? null)}</p>
                    </div>
                    <Pencil className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                  </button>
                  <button type="button" onClick={startEditing} className="w-full text-left glass rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label className="text-sm text-muted-foreground">Ciudad</label>
                      <p className="font-medium text-foreground truncate">{profile?.city || 'Sin especificar'}</p>
                    </div>
                    <Pencil className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                  </button>
                </div>
              )}
            </div>
          </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};

export default ProfileSection;
