import { useState } from 'react';
import { motion } from 'framer-motion';
import { X, Mail, Lock, Pencil, CheckCircle, AlertCircle, User, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { useProfile } from '@/hooks/useProfile';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';
import IdentityVerification from '@/components/IdentityVerification';
import AdminVerificationReview from '@/components/AdminVerificationReview';
import PushNotificationCard from '@/components/PushNotificationCard';

interface SecuritySectionProps {
  isOpen: boolean;
  onClose: () => void;
}

// Único dueño de la app por ahora — sin backend de roles todavía, así que
// esto solo decide si se MUESTRA el botón; quien de verdad autoriza la
// acción es profiles.is_admin, comprobado en el servidor en la edge
// function de revisión.
const ADMIN_EMAIL = 'bruguiber@gmail.com';

/**
 * Seguridad de la cuenta — antes este apartado tenía el SOS/denuncias (eso
 * se movió a Ayuda, que ya tenía su propio aviso de emergencia); ahora es
 * donde vive todo lo que protege el ACCESO a la cuenta y confirma quién
 * eres de verdad: correo, contraseña, teléfono y carnet de conducir.
 */
const SecuritySection = ({ isOpen, onClose }: SecuritySectionProps) => {
  const { toast } = useToast();
  const { authEmail, emailConfirmed, phoneConfirmed, profile, isAuthenticated, loading, updateProfile } = useProfile();

  const [editingEmail, setEditingEmail] = useState(false);
  const [draftEmail, setDraftEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [editingPassword, setEditingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [showAdminReview, setShowAdminReview] = useState(false);

  const startEditingEmail = () => {
    setDraftEmail(authEmail ?? '');
    setEditingEmail(true);
  };

  const handleSaveEmail = async () => {
    const email = draftEmail.trim();
    if (!email || email === authEmail) {
      setEditingEmail(false);
      return;
    }
    setSavingEmail(true);
    const { error } = await supabase.auth.updateUser({ email });
    setSavingEmail(false);
    if (error) {
      toast({ title: 'No se pudo cambiar el correo', description: error.message, variant: 'destructive', duration: 3500 });
      return;
    }
    // Supabase no cambia el correo al momento: manda un enlace de
    // confirmación (al nuevo, y normalmente también al antiguo) y solo se
    // aplica de verdad al confirmarlo — por eso authEmail no cambia aún.
    toast({
      title: 'Revisa tu correo',
      description: `Te hemos mandado un enlace de confirmación a ${email}. Hasta que lo confirmes, sigues entrando con el correo actual.`,
      duration: 5000,
    });
    setEditingEmail(false);
  };

  const startEditingPassword = () => {
    setNewPassword('');
    setConfirmPassword('');
    setEditingPassword(true);
  };

  const handleSavePassword = async () => {
    if (newPassword.length < 6) {
      toast({ title: 'La contraseña es demasiado corta', description: 'Al menos 6 caracteres.', duration: 2500 });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ title: 'Las contraseñas no coinciden', duration: 2500 });
      return;
    }
    setSavingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSavingPassword(false);
    if (error) {
      toast({ title: 'No se pudo cambiar la contraseña', description: error.message, variant: 'destructive', duration: 3500 });
      return;
    }
    toast({ title: 'Contraseña actualizada', duration: 2500 });
    setNewPassword('');
    setConfirmPassword('');
    setEditingPassword(false);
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
            <h2 className="text-xl font-bold text-foreground">Seguridad</h2>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="w-5 h-5" />
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : !isAuthenticated ? (
            <div className="p-6 text-center text-sm text-muted-foreground mt-10">
              Inicia sesión para gestionar la seguridad de tu cuenta.
            </div>
          ) : (
          <div className="p-6 space-y-6">
            {/* Acceso a la cuenta */}
            <div className="space-y-3">
              <h4 className="font-semibold text-foreground">Acceso a la cuenta</h4>

              {editingEmail ? (
                <div className="glass rounded-xl p-4 space-y-2">
                  <Label htmlFor="account-email">Nuevo correo</Label>
                  <Input
                    id="account-email"
                    type="email"
                    value={draftEmail}
                    onChange={(e) => setDraftEmail(e.target.value)}
                    placeholder="tu@correo.com"
                  />
                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" className="flex-1" onClick={() => setEditingEmail(false)} disabled={savingEmail}>
                      Cancelar
                    </Button>
                    <Button variant="driver" className="flex-1" onClick={handleSaveEmail} disabled={savingEmail || !draftEmail.trim()}>
                      {savingEmail ? 'Guardando...' : 'Guardar'}
                    </Button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={startEditingEmail} className="w-full text-left glass rounded-xl p-4 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                    <Mail className="w-5 h-5 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <label className="text-sm text-muted-foreground">Correo de acceso</label>
                    <p className="font-medium text-foreground truncate">{authEmail ?? 'Sin correo asociado'}</p>
                  </div>
                  <Pencil className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                </button>
              )}

              {editingPassword ? (
                <div className="glass rounded-xl p-4 space-y-2">
                  <Label htmlFor="account-new-password">Nueva contraseña</Label>
                  <Input
                    id="account-new-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Al menos 6 caracteres"
                    autoFocus
                  />
                  <Label htmlFor="account-confirm-password">Repite la contraseña</Label>
                  <Input
                    id="account-confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite la contraseña"
                  />
                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" className="flex-1" onClick={() => setEditingPassword(false)} disabled={savingPassword}>
                      Cancelar
                    </Button>
                    <Button variant="driver" className="flex-1" onClick={handleSavePassword} disabled={savingPassword || !newPassword || !confirmPassword}>
                      {savingPassword ? 'Guardando...' : 'Guardar'}
                    </Button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={startEditingPassword} className="w-full text-left glass rounded-xl p-4 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <label className="text-sm text-muted-foreground">Contraseña</label>
                    <p className="font-medium text-foreground">••••••••</p>
                  </div>
                  <Pencil className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
                </button>
              )}
            </div>

            {/* Notificaciones — antes vivía en Mi Perfil; encaja mejor aquí,
                junto al resto de ajustes de cuenta/dispositivo. */}
            <PushNotificationCard />

            {/* Verificación — señales reales, no fechas inventadas */}
            <div className="space-y-3">
              <h4 className="font-semibold text-foreground">Verificación de identidad</h4>

              <div className="glass rounded-xl p-4 flex items-center gap-3">
                <div className={cn("w-10 h-10 rounded-lg flex items-center justify-center", emailConfirmed ? "bg-success/20" : "bg-warning/20")}>
                  {emailConfirmed
                    ? <CheckCircle className="w-5 h-5 text-success" />
                    : <AlertCircle className="w-5 h-5 text-warning" />}
                </div>
                <div>
                  <p className="font-medium text-foreground">{emailConfirmed ? 'Email verificado' : 'Email sin verificar'}</p>
                  <p className="text-sm text-muted-foreground">{authEmail ?? 'Sin correo asociado'}</p>
                </div>
              </div>

              <div className="glass rounded-xl p-4 flex items-center gap-3">
                <div className={cn("w-10 h-10 rounded-lg flex items-center justify-center", phoneConfirmed ? "bg-success/20" : "bg-warning/20")}>
                  {phoneConfirmed
                    ? <CheckCircle className="w-5 h-5 text-success" />
                    : <AlertCircle className="w-5 h-5 text-warning" />}
                </div>
                <div>
                  <p className="font-medium text-foreground">{phoneConfirmed ? 'Teléfono verificado' : 'Teléfono sin verificar'}</p>
                  <p className="text-sm text-muted-foreground">{profile?.phone ?? 'Sin número asociado'}</p>
                </div>
              </div>

              {/* Cambiar/verificar el teléfono y subir el carnet de
                  conducir — ambos datos importantes de verdad para
                  confirmar quién eres, de ahí que vivan aquí y no en Mi
                  Perfil. */}
              <IdentityVerification
                phoneConfirmed={phoneConfirmed}
                onPhoneVerified={(phone) => updateProfile({ phone })}
              />

              {authEmail === ADMIN_EMAIL && (
                <button
                  onClick={() => setShowAdminReview(true)}
                  className="w-full glass rounded-xl p-4 flex items-center gap-3 text-left hover:bg-muted/50 transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-primary/20 flex items-center justify-center">
                    <User className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Revisión de documentos (admin)</p>
                    <p className="text-sm text-muted-foreground">Aprobar o rechazar a mano lo que la IA no resolvió</p>
                  </div>
                </button>
              )}
            </div>
          </div>
          )}
        </div>
      </motion.div>
      {authEmail === ADMIN_EMAIL && (
        <AdminVerificationReview isOpen={showAdminReview} onClose={() => setShowAdminReview(false)} />
      )}
    </motion.div>
  );
};

export default SecuritySection;
