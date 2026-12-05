import { Camera, CameraDirection, CameraResultType, CameraSource, type Photo } from "@capacitor/camera";
import { supabase } from "@/integrations/supabase/client";

export type DocumentKind = "driver_license" | "vehicle";
export type DocumentVerdict = "approved" | "rejected" | "needs_review";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"];

/** Abre el selector de fotos (con cámara en el móvil) y devuelve el archivo elegido.
 *  El <input> se mete en la página (oculto) antes de abrir el selector y se
 *  quita al terminar — suelto, sin meterlo en el DOM, el WebView nativo de
 *  la app a veces no entrega bien el evento de "ya elegiste la foto" (se
 *  queda como si no hubieras hecho nada, sin aviso ni error).
 *  `capture`: con "environment"/"user" fuerza la cámara directamente (así
 *  venían el carnet y la matrícula); sin ponerlo, el selector deja elegir
 *  también una foto que ya tengas en la galería (hace falta para la foto de
 *  perfil, que mucha gente ya tiene hecha de antes). */
function pickPhotoWithCapture(capture?: "environment" | "user"): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    if (capture) input.setAttribute("capture", capture);
    input.style.position = "fixed";
    input.style.top = "-1000px";
    input.style.opacity = "0";
    document.body.appendChild(input);

    const finish = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.onchange = () => finish(input.files?.[0] ?? null);
    input.oncancel = () => finish(null);
    input.click();
  });
}

export function pickPhoto(): Promise<File | null> {
  return pickPhotoWithCapture("environment");
}

// El <input type=file> de antes abría el selector de fotos del propio
// sistema (fuera de la app), así que iOS nunca pedía permiso para ello.
// El plugin nativo sí accede de verdad a la cámara/galería DESDE la app,
// así que iOS exige permiso explícito — se pide aquí mismo, antes de
// intentar abrir nada, para que salga el aviso nativo de iOS la primera
// vez (y para poder avisar con un mensaje claro si ya estaba denegado
// de antes, en vez de quedarse callado).
async function ensureAvatarCameraPermissions(): Promise<void> {
  try {
    const perm = await Camera.requestPermissions({ permissions: ["camera", "photos"] });
    if (perm.camera === "denied" && perm.photos === "denied") {
      throw new Error("VIMATCH no tiene permiso para la cámara ni las fotos. Actívalo en Ajustes → VIMATCH → Fotos/Cámara.");
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("VIMATCH no tiene permiso")) throw err;
    // Si falla el propio requestPermissions (plugin aún no enlazado, por
    // ejemplo), seguimos e intentamos getPhoto igualmente — ese dará su
    // propio error más abajo si de verdad no funciona.
  }
}

async function photoToFile(photo: Photo, opts: { unmirror: boolean }): Promise<File | null> {
  if (!photo.webPath) return null;
  const blob = await fetch(photo.webPath).then((r) => r.blob());
  const ext = photo.format === "jpg" ? "jpeg" : photo.format || "jpeg";
  const file = new File([blob], `avatar.${ext}`, { type: `image/${ext}` });
  if (!opts.unmirror) return file;

  // La cámara frontal se captura en espejo (como un espejo de verdad) y
  // el propio plugin nativo no la revierte al guardarla — a diferencia de
  // la app Fotos del sistema, que sí la deja "normal". Se revierte aquí
  // con un lienzo volteado horizontalmente antes de seguir.
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(bitmap, 0, 0);
      const blob2 = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, `image/${ext}`));
      return blob2 ? new File([blob2], `avatar.${ext}`, { type: `image/${ext}` }) : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

function isCancelError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /cancel/i.test(message);
}

/** Hace una foto nueva con la cámara frontal — lo normal para una foto de
 *  perfil. Usa el plugin NATIVO de cámara en vez de un <input type=file>:
 *  ese selector web guardaba la foto en espejo de verdad en el archivo
 *  final al usar la cámara delantera (no solo en la vista previa, que
 *  siempre sale en espejo en cualquier cámara — eso es normal). */
export async function takeAvatarPhoto(): Promise<File | null> {
  await ensureAvatarCameraPermissions();
  let photo: Photo;
  try {
    photo = await Camera.getPhoto({
      quality: 85,
      resultType: CameraResultType.Uri,
      source: CameraSource.Camera,
      direction: CameraDirection.Front,
      correctOrientation: true,
      promptLabelCancel: "Cancelar",
    });
  } catch (err) {
    if (isCancelError(err)) return null;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`No se pudo abrir la cámara: ${message}`);
  }
  return photoToFile(photo, { unmirror: true });
}

/** Elige una foto ya existente de la galería — para quien ya tenga una
 *  buena foto de antes y no quiera hacerse una nueva en el momento. */
export async function pickAvatarPhotoFromLibrary(): Promise<File | null> {
  await ensureAvatarCameraPermissions();
  let photo: Photo;
  try {
    photo = await Camera.getPhoto({
      quality: 85,
      resultType: CameraResultType.Uri,
      source: CameraSource.Photos,
      correctOrientation: true,
    });
  } catch (err) {
    if (isCancelError(err)) return null;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`No se pudo abrir la galería: ${message}`);
  }
  return photoToFile(photo, { unmirror: false });
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.85;

/** Convierte la foto a JPEG y la reduce de tamaño antes de subirla — dos
 *  fallos reales de una sola vez: la API de visión de Claude no admite
 *  HEIC (el formato por defecto de un iPhone al elegir una foto YA
 *  guardada en la galería — solo la cámara en directo da JPEG), así que
 *  esas fotos fallaban siempre y acababan en revisión manual sin motivo
 *  real; y una foto de 10+ MB de una cámara moderna se acerca al límite
 *  de tamaño de la API, aparte de tardar mucho en subir. Ni la matrícula
 *  ni el carnet necesitan más resolución que esta para leerse bien.
 *  Si algo falla aquí (formato raro, sin soporte de canvas…), se sube la
 *  foto original tal cual en vez de bloquear la verificación entera. */
async function toUploadableJpeg(file: File, opts: { alreadyUpright?: boolean } = {}): Promise<Blob> {
  // Sin "imageOrientation: from-image", createImageBitmap ignora la
  // orientación EXIF de la foto (muy normal en selfies del móvil) y la
  // dibuja tal cual venían los píxeles — por eso salía girada/en espejo.
  // Si el motor no soporta esa opción (muy antiguo), cae a leerla sin más
  // en vez de fallar y bloquear la subida entera.
  // La foto de perfil (pickAvatarPhoto) ya sale derecha de ahí —
  // Camera.getPhoto con correctOrientation ya gira los píxeles de verdad —
  // así que aplicar el EXIF aquí también la giraba una SEGUNDA vez
  // (quedaba de lado): para esas, opts.alreadyUpright salta ese paso.
  const bitmap = opts.alreadyUpright
    ? await createImageBitmap(file)
    : await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  try {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    return blob ?? file;
  } finally {
    bitmap.close();
  }
}

/** Sube la foto a un bucket privado, crea la solicitud y la revisa con IA
 *  (o la deja en revisión manual si la IA no está segura). */
export async function submitDocumentForVerification(opts: {
  kind: DocumentKind;
  file: File;
  vehicleId?: string;
}): Promise<{ status: DocumentVerdict; reason: string }> {
  if (!ALLOWED_TYPES.includes(opts.file.type)) {
    throw new Error("La foto debe ser JPG, PNG, WEBP o HEIC");
  }
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) throw new Error("Inicia sesión para verificar");

  const uploadBlob = await toUploadableJpeg(opts.file).catch(() => opts.file);
  const path = `${userId}/${crypto.randomUUID()}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("verification-docs")
    .upload(path, uploadBlob, { contentType: "image/jpeg", upsert: false });
  if (uploadError) throw uploadError;

  const { data: row, error: insertError } = await supabase
    .from("verification_requests")
    .insert({ user_id: userId, kind: opts.kind, vehicle_id: opts.vehicleId ?? null, storage_path: path })
    .select("id")
    .single();
  if (insertError || !row) throw insertError ?? new Error("No se pudo crear la solicitud");

  const { data, error } = await supabase.functions.invoke("verify-document", { body: { requestId: row.id } });
  if (error) throw error;
  return data as { status: DocumentVerdict; reason: string };
}

/** Sube la foto de perfil (estilo carnet, para que quien comparta viaje
 *  contigo pueda reconocerte) a un bucket PÚBLICO, a diferencia del resto
 *  de documentos. Devuelve también la ruta (no solo la URL pública) para
 *  poder borrarla si luego verifyAvatarPhoto la rechaza. */
export async function uploadAvatarPhoto(file: File): Promise<{ url: string; path: string }> {
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error("La foto debe ser JPG, PNG, WEBP o HEIC");
  }
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) throw new Error("Inicia sesión para subir tu foto");

  const uploadBlob = await toUploadableJpeg(file, { alreadyUpright: true }).catch(() => file);
  const path = `${userId}/${crypto.randomUUID()}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("avatars")
    .upload(path, uploadBlob, { contentType: "image/jpeg", upsert: false });
  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from("avatars").getPublicUrl(path);
  return { url: data.publicUrl, path };
}

/** Borra una foto de perfil ya subida — para limpiar la que acaba de
 *  rechazar verifyAvatarPhoto, que si no se queda huérfana en el bucket. */
export async function deleteAvatarPhoto(path: string): Promise<void> {
  await supabase.storage.from("avatars").remove([path]);
}

/** La IA (detección de caras de Google Vision) comprueba que la foto de
 *  perfil de verdad enseña una cara, de frente y sola — para que quien
 *  comparta viaje contigo pueda reconocerte de verdad, no vale cualquier
 *  imagen. `path` es la ruta YA subida al bucket "avatars" (uploadAvatarPhoto). */
export async function verifyAvatarPhoto(path: string): Promise<{ approved: boolean; reason: string }> {
  const { data, error } = await supabase.functions.invoke("verify-avatar-photo", { body: { path } });
  if (error || !data) {
    throw new Error((data as { reason?: string } | null)?.reason ?? error?.message ?? "No se pudo verificar la foto");
  }
  return data as { approved: boolean; reason: string };
}

/** Si no tienes una foto de perfil válida, recorta solo la cara de tu
 *  carnet de conducir ya verificado (nunca el documento entero — tiene tu
 *  nombre y DNI) y la usa como foto de perfil. */
export async function applyLicensePhotoAsAvatar(): Promise<string> {
  const { data, error } = await supabase.functions.invoke("license-photo-as-avatar", { body: {} });
  const result = data as { url?: string; error?: string } | null;
  if (error || !result?.url) {
    throw new Error(result?.error ?? error?.message ?? "No se pudo usar la foto del carnet");
  }
  return result.url;
}
