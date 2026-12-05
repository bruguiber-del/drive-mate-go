import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, History, Wallet, Shield, HelpCircle, LogOut, ChevronRight, X, CheckCircle, Car, CalendarClock, Home, Heart, Trash2, Loader2, Music } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { overlayTop } from '@/lib/overlayLayout';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';

interface SettingsMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (section: string) => void;
  /** Nombre real de la cuenta (o correo si aún no tiene nombre). */
  userName: string;
  /** Estado real de verificación, o "Inicia sesión" si no hay cuenta. */
  userSubtitle: string;
  userVerified: boolean;
  /** Foto de perfil ya subida (ver ProfileSection) — null si no tiene. */
  avatarUrl: string | null;
  isAuthenticated: boolean;
  /** Viajes completados (conductor + pasajero), 0 si no hay ninguno. */
  tripCount: number;
  onLogout: () => void;
}

// Sin "Mi perfil" — tocar la tarjeta de usuario de arriba (nombre/avatar)
// ya lleva ahí mismo, así que una entrada aparte en esta lista era un
// camino duplicado al mismo sitio.
const menuItems = [
  { id: 'schedule', icon: CalendarClock, label: 'Programar viaje', description: 'Viajes habituales, como ir cada día al mismo sitio', badge: null },
  { id: 'music', icon: Music, label: 'Música', description: 'Comparte un Jam de Spotify en el viaje', badge: null },
  { id: 'saved-places', icon: Home, label: 'Lugares guardados', description: 'Casa, trabajo y otros sitios de un solo toque', badge: null },
  { id: 'vehicles', icon: Car, label: 'Mis vehículos', description: 'Gestiona tus coches y su coste/km', badge: null },
  { id: 'join-trip', icon: Heart, label: 'Unirme a un viaje', description: 'Entra con el código de un amigo', badge: null },
  { id: 'wallet', icon: Wallet, label: 'Pagos', description: 'Tu tarjeta y tus cobros', badge: null },
  { id: 'security', icon: Shield, label: 'Seguridad', description: 'Acceso a la cuenta, teléfono y carnet de conducir', badge: null },
  { id: 'history', icon: History, label: 'Historial', description: 'Viajes anteriores', badge: 'trips' },
  { id: 'help', icon: HelpCircle, label: 'Ayuda', description: 'Soporte, SOS y FAQ', badge: null },
];


const SettingsMenu = ({ isOpen, onClose, onNavigate, userName, userSubtitle, userVerified, avatarUrl, isAuthenticated, tripCount, onLogout }: SettingsMenuProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Misma acción que "Borrar mi cuenta" en Mi Perfil — aquí también, justo
  // arriba de "Cerrar sesión", para quien la busque desde el menú en vez de
  // entrar primero al perfil.
  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      const { data, error } = await supabase.functions.invoke('delete-account', { body: {} });
      const message = (data as { error?: string } | null)?.error;
      if (error || message) {
        toast({
          title: 'No se pudo borrar la cuenta',
          description: message ?? error?.message ?? 'Inténtalo de nuevo en un momento.',
          variant: 'destructive',
          duration: 3500,
        });
        return;
      }
      await supabase.auth.signOut();
      onClose();
      navigate('/');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-background/80 backdrop-blur-sm z-40"
            onClick={onClose}
          />

          {/* Menu */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            // w-80 (320px) fijo con un tope de 85vw se pensó para pantallas
            // anchas — en un móvil normal (375-430px) 85vw da más de 320px,
            // así que ganaba siempre el fijo y dejaba un hueco feo a la
            // derecha en vez de ocupar casi toda la pantalla como un menú
            // lateral normal. Ahora es al revés: una anchura relativa a la
            // pantalla, con un tope para que no se vuelva absurdo en tablet.
            className="fixed left-0 top-0 bottom-0 w-[82vw] max-w-sm z-50"
          >
            <div className="h-full bg-card border-r border-border p-6 flex flex-col">
              {/* Header — el panel ocupa toda la pantalla desde arriba
                  (top-0), así que sin tener en cuenta el notch/isla
                  dinámica, el título y la X quedaban tapados por la barra
                  de estado del móvil. Mismo truco que el resto de avisos
                  anclados arriba (overlayTop). */}
              <div className="flex items-center justify-between mb-6 shrink-0" style={{ marginTop: overlayTop(0) }}>
                <h1 className="text-2xl font-extrabold">
                  <span className="text-gradient">VI</span>
                  <span className="text-foreground">MATCH</span>
                </h1>
                <Button variant="ghost" size="icon-sm" onClick={onClose}>
                  <X className="w-5 h-5" />
                </Button>
              </div>

              {/* User Card */}
              <button 
                className="flex items-center gap-3 p-4 rounded-xl bg-gradient-to-r from-primary/20 to-secondary/20 mb-6 hover:from-primary/30 hover:to-secondary/30 transition-colors"
                onClick={() => {
                  onNavigate('profile');
                  onClose();
                }}
              >
                <div className="w-14 h-14 rounded-full overflow-hidden bg-gradient-to-br from-primary to-secondary flex items-center justify-center shrink-0">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <User className="w-7 h-7 text-primary-foreground" />
                  )}
                </div>
                <div className="flex-1 text-left">
                  <p className="font-bold text-foreground">{userName}</p>
                  <div className="flex items-center gap-1 text-sm text-muted-foreground">
                    {userVerified && <CheckCircle className="w-4 h-4 text-success" />}
                    <span>{userSubtitle}</span>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-muted-foreground" />
              </button>

              {/* Menu Items — flex-1 + min-h-0 es lo que permite que esto
                  haga scroll en vez de cortarse: sin min-h-0, un hijo
                  flex-1 nunca se encoge por debajo de su contenido, así
                  que "Ayuda" y "Cerrar sesión" quedaban fuera de pantalla
                  sin ninguna forma de llegar a ellos. */}
              <nav className="flex-1 min-h-0 overflow-y-auto space-y-1">
                {menuItems.map((item) => (
                  <button
                    key={item.id}
                    className="w-full flex items-center gap-4 p-4 rounded-xl hover:bg-muted transition-colors text-left group"
                    onClick={() => {
                      onNavigate(item.id);
                      onClose();
                    }}
                  >
                    <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center group-hover:bg-primary/20 transition-colors">
                      <item.icon className="w-5 h-5 text-muted-foreground group-hover:text-primary transition-colors" />
                    </div>
                    <div className="flex-1">
                      <p className="font-medium text-foreground">{item.label}</p>
                      <p className="text-sm text-muted-foreground">{item.description}</p>
                    </div>
                    {item.id === 'history' && tripCount > 0 ? (
                      <span className="px-2 py-1 rounded-full bg-primary/20 text-primary text-xs font-bold">
                        {tripCount}
                      </span>
                    ) : (
                      <ChevronRight className="w-5 h-5 text-muted-foreground" />
                    )}
                  </button>
                ))}
              </nav>

              {/* Borrar cuenta — justo encima de cerrar sesión, lo último
                  antes de esa, para quien la busque desde aquí en vez de
                  entrar primero a Mi Perfil (donde también está). */}
              {isAuthenticated && (
                <button
                  className="flex items-center gap-4 p-4 rounded-xl hover:bg-destructive/10 transition-colors text-left group"
                  onClick={() => setShowDeleteConfirm(true)}
                >
                  <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center group-hover:bg-destructive/20 transition-colors">
                    <Trash2 className="w-5 h-5 text-muted-foreground group-hover:text-destructive transition-colors" />
                  </div>
                  <p className="font-medium text-foreground group-hover:text-destructive transition-colors">
                    Borrar cuenta
                  </p>
                </button>
              )}

              {/* Logout */}
              <button
                className="flex items-center gap-4 p-4 rounded-xl hover:bg-destructive/10 transition-colors text-left group"
                disabled={!isAuthenticated}
                onClick={() => {
                  onLogout();
                  onClose();
                }}
              >
                <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center group-hover:bg-destructive/20 transition-colors">
                  <LogOut className="w-5 h-5 text-muted-foreground group-hover:text-destructive transition-colors" />
                </div>
                <p className="font-medium text-foreground group-hover:text-destructive transition-colors">
                  Cerrar sesión
                </p>
              </button>
            </div>
          </motion.div>

          <AlertDialog open={showDeleteConfirm} onOpenChange={(open) => !deleting && setShowDeleteConfirm(open)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Borrar tu cuenta para siempre?</AlertDialogTitle>
                <AlertDialogDescription>
                  Se eliminarán tu perfil, vehículos, historial de viajes, valoraciones, documentos de
                  verificación y cualquier otro dato asociado a tu cuenta. Esta acción no se puede deshacer.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(e) => {
                    e.preventDefault();
                    handleDeleteAccount();
                  }}
                  disabled={deleting}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Sí, borrar mi cuenta'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </AnimatePresence>
  );
};

export default SettingsMenu;
