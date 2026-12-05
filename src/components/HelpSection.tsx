import { motion } from 'framer-motion';
import { X, HelpCircle, Mail, Loader2, ChevronRight, ChevronDown, Shield, Car, Users, CreditCard, AlertTriangle, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/components/ui/use-toast';
import { useProfile } from '@/hooks/useProfile';
import AdminReportsReview from '@/components/AdminReportsReview';

interface HelpSectionProps {
  isOpen: boolean;
  onClose: () => void;
  /** Viaje activo ahora mismo, si lo hay — se adjunta a la denuncia. */
  tripId?: string | null;
  /** A quién podría estar señalando la denuncia (el conductor, si eres
   *  pasajero; o los pasajeros a bordo, si eres conductor) — opcional,
   *  "accidente" u "otro" no tienen por qué apuntar a nadie en concreto. */
  otherParty?: { id: string; name: string }[];
}

// Único dueño de la app por ahora — sin backend de roles todavía, así que
// esto solo decide si se MUESTRA el botón; quien de verdad autoriza la
// acción es profiles.is_admin, comprobado en el servidor.
const ADMIN_EMAIL = 'bruguiber@gmail.com';

type ReportKind = 'accidente' | 'conductor' | 'pasajero' | 'otro';

const KIND_OPTIONS: { value: ReportKind; label: string }[] = [
  { value: 'accidente', label: 'Accidente' },
  { value: 'conductor', label: 'Mal comportamiento del conductor' },
  { value: 'pasajero', label: 'Mal comportamiento de un pasajero' },
  { value: 'otro', label: 'Otra cosa' },
];

const MIN_LENGTH = 10;

const faqs = [
  {
    category: 'General',
    icon: HelpCircle,
    questions: [
      { q: '¿Qué es Vimatch?', a: 'Vimatch es un navegador social que conecta conductores y pasajeros en tiempo real para compartir viajes en trayectos cotidianos, optimizando rutas y reduciendo costes.' },
      { q: '¿Cómo funciona el matching?', a: 'Nuestro algoritmo analiza rutas activas, horarios y preferencias para encontrar coincidencias óptimas con el mínimo desvío para el conductor.' },
    ]
  },
  {
    category: 'Conductores',
    icon: Car,
    questions: [
      { q: '¿Cuánta compensación puedo recibir?', a: 'La compensación por compartir gastos depende de la distancia y el número de pasajeros. Tú estableces tus preferencias y ves la compensación estimada antes de aceptar.' },
      { q: '¿Qué desvío máximo puedo configurar?', a: 'Puedes ajustar el desvío entre 2 y 15 minutos según tu disponibilidad.' },
    ]
  },
  {
    category: 'Pasajeros',
    icon: Users,
    questions: [
      { q: '¿Cómo funciona el punto de recogida?', a: 'La app calcula el punto óptimo para minimizar el desvío del conductor (máx. 5-10 min caminando). Puedes elegir "puerta a puerta" con coste extra.' },
      { q: '¿Puedo cancelar un viaje?', a: 'Sí, pero las cancelaciones tardías pueden afectar tu valoración.' },
    ]
  },
  {
    category: 'Pagos',
    icon: CreditCard,
    questions: [
      { q: '¿Cuándo se cobra/paga?', a: 'El pago se retiene al confirmar el viaje y se libera al conductor tras finalizar correctamente.' },
      { q: '¿Cuál es la comisión?', a: 'Vimatch cobra un 12% de comisión por cada viaje completado.' },
    ]
  },
];

const HelpSection = ({ isOpen, onClose, tripId = null, otherParty = [] }: HelpSectionProps) => {
  const { toast } = useToast();
  const { authEmail } = useProfile();
  const [expandedFaq, setExpandedFaq] = useState<string | null>(null);
  const [supportMessage, setSupportMessage] = useState('');
  const [sending, setSending] = useState(false);

  const [kind, setKind] = useState<ReportKind | null>(null);
  const [reportedUserId, setReportedUserId] = useState('');
  const [description, setDescription] = useState('');
  const [sendingReport, setSendingReport] = useState(false);
  const [showAdminReports, setShowAdminReports] = useState(false);

  const handleSendSupport = async () => {
    if (supportMessage.trim().length < 5) return;
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('contact-support', {
        body: { message: supportMessage.trim(), context: 'Formulario de Ayuda' },
      });
      if (error || !data?.ok) {
        toast({
          title: 'No se pudo enviar',
          description: (data as { error?: string } | null)?.error ?? 'Inténtalo de nuevo en un momento.',
          variant: 'destructive',
          duration: 3500,
        });
        return;
      }
      toast({ title: 'Mensaje enviado', description: 'Te responderemos en cuanto podamos.', duration: 2500 });
      setSupportMessage('');
    } finally {
      setSending(false);
    }
  };

  const handleSendReport = async () => {
    if (!kind || description.trim().length < MIN_LENGTH) return;
    setSendingReport(true);
    try {
      const { data, error } = await supabase.functions.invoke('submit-report', {
        body: {
          kind,
          description: description.trim(),
          tripId: tripId ?? undefined,
          reportedUserId: reportedUserId || undefined,
        },
      });
      if (error || !data?.ok) {
        toast({
          title: 'No se pudo enviar la denuncia',
          description: (data as { error?: string } | null)?.error ?? error?.message ?? 'Inténtalo de nuevo en un momento.',
          variant: 'destructive',
          duration: 3500,
        });
        return;
      }
      toast({
        title: 'Denuncia enviada',
        description: 'Un admin la revisará lo antes posible.',
        duration: 3000,
      });
      setKind(null);
      setReportedUserId('');
      setDescription('');
    } finally {
      setSendingReport(false);
    }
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
            <h2 className="text-xl font-bold text-foreground">Ayuda y Soporte</h2>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="w-5 h-5" />
            </Button>
          </div>

          <div className="p-6 space-y-6">
            {/* Contactar con soporte — antes esto eran 3 botones (Chat,
                Llamar, Email) que no hacían nada al pulsarlos; no hay
                chat en vivo ni línea de teléfono de verdad detrás, así
                que en su lugar hay un único canal que sí funciona: manda
                un mensaje real al admin (push + email). */}
            <div className="glass rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-primary" />
                <p className="font-medium text-foreground text-sm">Escríbenos</p>
              </div>
              <textarea
                value={supportMessage}
                onChange={(e) => setSupportMessage(e.target.value)}
                rows={3}
                placeholder="Cuéntanos tu problema o duda..."
                className="w-full text-sm px-3 py-2 rounded-lg bg-muted text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
              />
              <Button
                size="sm"
                className="w-full"
                disabled={supportMessage.trim().length < 5 || sending}
                onClick={handleSendSupport}
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enviar mensaje'}
              </Button>
            </div>

            {/* Emergency */}
            <div className="glass rounded-xl p-4 flex items-center gap-3 border border-destructive/30">
              <div className="w-10 h-10 rounded-lg bg-destructive/20 flex items-center justify-center">
                <Shield className="w-5 h-5 text-destructive" />
              </div>
              <div className="flex-1">
                <p className="font-medium text-foreground">¿Emergencia durante un viaje?</p>
                <p className="text-sm text-muted-foreground">Contacta con servicios de emergencia</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  // Antes este botón no hacía nada al pulsarlo — en una
                  // emergencia real eso es lo peor posible.
                  window.location.href = 'tel:112';
                }}
              >
                SOS
              </Button>
            </div>

            {/* Denuncia — antes vivía en su propio apartado de Seguridad;
                ahora está aquí, junto al resto de soporte/SOS. */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-destructive" />
                <h3 className="font-semibold text-foreground">Denunciar</h3>
              </div>
              <p className="text-xs text-muted-foreground">
                Esto avisa directamente a un admin, no es un mensaje al conductor/pasajero.
              </p>

              <div className="grid grid-cols-1 gap-2">
                {KIND_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setKind(opt.value)}
                    className={`text-left px-3 py-2.5 rounded-xl border text-sm transition-colors ${
                      kind === opt.value
                        ? 'border-destructive bg-destructive/10 text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {kind && (kind === 'conductor' || kind === 'pasajero') && otherParty.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">¿Sobre quién? (opcional)</label>
                  <select
                    value={reportedUserId}
                    onChange={(e) => setReportedUserId(e.target.value)}
                    className="w-full text-sm px-3 py-2 rounded-lg bg-muted text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">Sin especificar</option>
                    {otherParty.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Qué ha pasado (mín. 10 letras)</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Describe lo ocurrido..."
                  className="w-full text-sm px-3 py-2 rounded-lg bg-muted text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
                />
              </div>

              <Button
                variant="destructive"
                className="w-full"
                disabled={!kind || description.trim().length < MIN_LENGTH || sendingReport}
                onClick={handleSendReport}
              >
                {sendingReport ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enviar denuncia'}
              </Button>
            </div>

            {authEmail === ADMIN_EMAIL && (
              <button
                onClick={() => setShowAdminReports(true)}
                className="w-full glass rounded-xl p-4 flex items-center gap-3 text-left hover:bg-muted/50 transition-colors"
              >
                <div className="w-10 h-10 rounded-lg bg-destructive/20 flex items-center justify-center">
                  <ShieldAlert className="w-5 h-5 text-destructive" />
                </div>
                <div>
                  <p className="font-medium text-foreground">Denuncias y suspensiones (admin)</p>
                  <p className="text-sm text-muted-foreground">Revisar avisos SOS y cuentas suspendidas por valoración baja</p>
                </div>
              </button>
            )}

            {/* FAQs */}
            <div className="space-y-4">
              <h4 className="font-semibold text-foreground">Preguntas frecuentes</h4>

              {faqs.map((category) => (
                <div key={category.category} className="space-y-2">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <category.icon className="w-4 h-4" />
                    <span className="text-sm font-medium">{category.category}</span>
                  </div>

                  {category.questions.map((faq, idx) => (
                    <button
                      key={idx}
                      className="w-full glass rounded-xl p-4 text-left hover:bg-muted/50 transition-colors"
                      onClick={() => setExpandedFaq(expandedFaq === `${category.category}-${idx}` ? null : `${category.category}-${idx}`)}
                    >
                      <div className="flex items-center justify-between">
                        <p className="font-medium text-foreground pr-4">{faq.q}</p>
                        {expandedFaq === `${category.category}-${idx}` ? (
                          <ChevronDown className="w-5 h-5 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
                        )}
                      </div>
                      {expandedFaq === `${category.category}-${idx}` && (
                        <motion.p
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          className="text-sm text-muted-foreground mt-3 pt-3 border-t border-border"
                        >
                          {faq.a}
                        </motion.p>
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
      {authEmail === ADMIN_EMAIL && (
        <AdminReportsReview isOpen={showAdminReports} onClose={() => setShowAdminReports(false)} />
      )}
    </motion.div>
  );
};

export default HelpSection;
