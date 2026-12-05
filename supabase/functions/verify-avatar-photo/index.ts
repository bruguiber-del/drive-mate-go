// Comprueba con IA (detección de caras de Google Vision) que una foto de
// perfil ya subida al bucket PÚBLICO "avatars" de verdad enseña una cara,
// de frente y sola — sin esto, cualquier imagen (un paisaje, un logo, una
// foto de grupo) valía como "foto de perfil", y la obligación de subir foto
// (ver handleDriverToggle/handlePassengerToggle en Index.tsx) perdía todo
// su sentido: confirmar que quien te recoge es quien dice ser.
//
// Recibe: { path } — la ruta YA subida (uploadAvatarPhoto), con el JWT del
// usuario dueño de esa carpeta. Devuelve: { approved, reason }. Si se
// rechaza, el cliente borra la foto subida (deleteAvatarPhoto) — esto NO
// toca profiles ni storage, solo opina.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

const VISION_URL = "https://vision.googleapis.com/v1/images:annotate";
const MIN_FACE_CONFIDENCE = 0.6;
const MAX_ANGLE_DEGREES = 40;

type FaceAnnotation = {
  boundingPoly?: { vertices?: { x?: number; y?: number }[] };
  detectionConfidence?: number;
  panAngle?: number;
  tiltAngle?: number;
  blurredLikelihood?: string;
  underExposedLikelihood?: string;
};

function bboxArea(face: FaceAnnotation): number {
  const vertices = face.boundingPoly?.vertices ?? [];
  const xs = vertices.map((v) => v.x ?? 0);
  const ys = vertices.map((v) => v.y ?? 0);
  if (!xs.length || !ys.length) return 0;
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  const { path } = (await req.json().catch(() => ({}))) as { path?: string };
  if (!path) return json({ error: "path requerido" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return json({ error: "no autenticado" }, 401);
  if (!path.startsWith(`${userId}/`)) return json({ error: "esa foto no es tuya" }, 403);

  const { data: file, error: downloadError } = await admin.storage.from("avatars").download(path);
  if (downloadError || !file) return json({ error: "no se pudo leer la foto" }, 500);

  const apiKey = Deno.env.get("GOOGLE_VISION_API_KEY");
  if (!apiKey) {
    console.error("[verify-avatar-photo] falta GOOGLE_VISION_API_KEY");
    return json({ approved: false, reason: "No se pudo verificar la foto ahora mismo — inténtalo en un momento." });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const imageBase64 = btoa(binary);

  const res = await fetch(`${VISION_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requests: [{ image: { content: imageBase64 }, features: [{ type: "FACE_DETECTION" }] }] }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("[verify-avatar-photo] Google Vision respondió con error", { status: res.status, body: body.slice(0, 500) });
    return json({ approved: false, reason: "No se pudo verificar la foto ahora mismo — inténtalo en un momento." });
  }
  const data = await res.json();
  const result = data?.responses?.[0];
  if (result?.error) {
    console.error("[verify-avatar-photo] Google Vision devolvió un error", result.error);
    return json({ approved: false, reason: "No se pudo verificar la foto ahora mismo — inténtalo en un momento." });
  }

  const faces: FaceAnnotation[] = result?.faceAnnotations ?? [];

  if (faces.length === 0) {
    return json({ approved: false, reason: "No se detectó ninguna cara — haz una foto de frente, con buena luz, solo tú." });
  }
  if (faces.length > 1) {
    return json({ approved: false, reason: "Se detectó más de una persona — la foto tiene que ser solo tuya." });
  }

  const face = faces[0];
  if ((face.detectionConfidence ?? 0) < MIN_FACE_CONFIDENCE) {
    return json({ approved: false, reason: "No se ve bien la cara — prueba con más luz y de más cerca." });
  }
  if (Math.abs(face.panAngle ?? 0) > MAX_ANGLE_DEGREES || Math.abs(face.tiltAngle ?? 0) > MAX_ANGLE_DEGREES) {
    return json({ approved: false, reason: "Mira de frente a la cámara, como en una foto de carnet." });
  }
  if (["LIKELY", "VERY_LIKELY"].includes(face.blurredLikelihood ?? "")) {
    return json({ approved: false, reason: "La foto sale borrosa — mantén el móvil quieto al hacerla." });
  }
  if (["LIKELY", "VERY_LIKELY"].includes(face.underExposedLikelihood ?? "")) {
    return json({ approved: false, reason: "La foto sale muy oscura — hazla con más luz." });
  }

  const area = bboxArea(face);
  // Sin el tamaño real de la imagen no se puede sacar una proporción fiable
  // — se usa el área en bruto como filtro mínimo (una cara de pocos
  // píxeles en una foto moderna de móvil es, en la práctica, una cara
  // diminuta en el encuadre, igual de inútil para reconocer a alguien).
  if (area < 40 * 40) {
    return json({ approved: false, reason: "Acércate más — la cara se ve demasiado pequeña." });
  }

  return json({ approved: true, reason: "Foto válida" });
});
