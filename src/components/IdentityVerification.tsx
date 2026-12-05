import { useEffect, useState } from "react";
import { CheckCircle, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneNumberInput } from "@/components/PhoneNumberInput";
import { useToast } from "@/components/ui/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { pickPhoto, submitDocumentForVerification } from "@/lib/documentVerification";

const E164 = /^\+[1-9]\d{7,14}$/;

const STATUS_TEXT: Record<string, string> = {
  pending: "Pendiente de revisión",
  approved: "Carnet verificado",
  rejected: "Rechazado: haz una foto más clara",
  needs_review: "En revisión manual",
};

interface IdentityVerificationProps {
  phoneConfirmed: boolean;
  /** Para que el teléfono recién verificado quede también en profiles.phone
   *  (lo que ve el resto de la app) — se pasa desde fuera en vez de llamar
   *  aquí a useProfile(), para no abrir una segunda suscripción de perfil
   *  en paralelo a la que ya tiene quien monta este componente. */
  onPhoneVerified?: (phone: string) => void;
}

/** Verificación del teléfono (SMS) y del carnet de conducir (foto + IA). */
const IdentityVerification = ({ phoneConfirmed, onPhoneVerified }: IdentityVerificationProps) => {
  const { toast } = useToast();
  const [phone, setPhone] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [licenseStatus, setLicenseStatus] = useState<{ status: string; reason: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("verification_requests")
        .select("status, reason")
        .eq("kind", "driver_license")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!cancelled && data) setLicenseStatus(data);
    })();
    return () => { cancelled = true; };
  }, []);

  const sendCode = async () => {
    if (!E164.test(phone)) {
      toast({ title: "Número no válido", description: "Usa el formato internacional, p. ej. +34600111222", duration: 3000 });
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ phone });
    setBusy(false);
    if (error) {
      // Error típico: ese número ya quedó asociado a OTRA cuenta — p. ej.
      // si antes se usó ese mismo número para entrar por SMS (login crea su
      // propia cuenta por teléfono, distinta de la cuenta por email). El
      // mensaje de Supabase llega en inglés y no explica el porqué.
      const alreadyRegistered = /already been registered|already exists/i.test(error.message);
      toast({
        title: "No se pudo enviar el código",
        description: alreadyRegistered
          ? "Ese número ya está vinculado a otra cuenta de VIMATCH — puede que lo usaras antes para entrar por SMS. Prueba con otro número, o inicia sesión directamente con ese número."
          : error.message,
        duration: alreadyRegistered ? 6000 : 4000,
      });
      return;
    }
    setCodeSent(true);
  };

  const verifyCode = async () => {
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone, token: code, type: "phone_change" });
    setBusy(false);
    if (error) {
      toast({ title: "Código incorrecto", description: error.message, duration: 3000 });
      return;
    }
    toast({ title: "Teléfono verificado", duration: 2500 });
    onPhoneVerified?.(phone);
  };

  const uploadLicense = async () => {
    const photo = await pickPhoto();
    if (!photo) return;
    setBusy(true);
    try {
      const result = await submitDocumentForVerification({ kind: "driver_license", file: photo });
      setLicenseStatus({ status: result.status, reason: result.reason });
    } catch (err) {
      toast({ title: "No se pudo subir la foto", description: err instanceof Error ? err.message : "Inténtalo de nuevo", duration: 4000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {!phoneConfirmed && (
        <div className="glass rounded-xl p-4 space-y-3">
          <p className="font-medium text-foreground">Verificar teléfono</p>
          {!codeSent ? (
            <>
              <PhoneNumberInput value={phone} onChange={setPhone} />
              <Button size="sm" className="w-full" disabled={busy} onClick={sendCode}>Enviar código por SMS</Button>
            </>
          ) : (
            <>
              <Input placeholder="Código de 6 dígitos" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.trim())} />
              <Button size="sm" className="w-full" disabled={busy} onClick={verifyCode}>Verificar código</Button>
            </>
          )}
        </div>
      )}

      <div className="glass rounded-xl p-4 space-y-2">
        <p className="font-medium text-foreground">Carnet de conducir</p>
        {licenseStatus?.status !== "approved" && (
          <p className="text-xs text-muted-foreground">
            Haz una foto legible del carnet. Se revisa con IA y, si no está clara, pasa a revisión manual.
          </p>
        )}
        {licenseStatus && (
          <div className="flex items-center gap-3">
            <div className={cn(
              "w-10 h-10 rounded-lg flex items-center justify-center shrink-0",
              licenseStatus.status === "approved" ? "bg-success/20" : "bg-warning/20",
            )}>
              {licenseStatus.status === "approved"
                ? <CheckCircle className="w-5 h-5 text-success" />
                : <AlertCircle className="w-5 h-5 text-warning" />}
            </div>
            <div className="min-w-0">
              <p className="font-medium text-foreground">{STATUS_TEXT[licenseStatus.status] ?? licenseStatus.status}</p>
              {licenseStatus.reason && <p className="text-sm text-muted-foreground">{licenseStatus.reason}</p>}
            </div>
          </div>
        )}
        {licenseStatus?.status !== "approved" && (
          <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={uploadLicense}>
            Subir foto del carnet
          </Button>
        )}
      </div>
    </div>
  );
};

export default IdentityVerification;
