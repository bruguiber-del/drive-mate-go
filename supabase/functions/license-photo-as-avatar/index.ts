// Para quien no tenga (o no le deje subir) una buena foto de perfil: usa
// la foto de SU PROPIO carnet de conducir ya verificado, pero recortando
// SOLO la cara con IA — nunca el documento entero, que lleva nombre, DNI y
// demás datos y acabaría expuesto como foto pública a cualquiera con quien
// comparta viaje. Decisión explícita del usuario (no solo mía): recorte de
// cara sí, documento completo no.
//
// Recibe: {} (nada — el JWT ya dice quién eres). Busca la última solicitud
// de carnet APROBADA de este usuario, le detecta la cara con Google Vision,
// la recorta con margen y la sube al bucket público "avatars". Devuelve:
// { url } o { error }.

import { createClient } from "npm:@supabase/supabase-js@2";
import { Image } from "https://deno.land/x/imagescript@1.2.17/mod.ts";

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
// Margen alrededor de la cara detectada — una cara "en bruto" de Vision es
// muy ajustada (poco más que ojos/nariz/boca); sin margen, el recorte sale
// pegado y raro como foto de perfil. Más margen arriba (pelo/frente) que a
// los lados, y algo menos abajo (barbilla/cuello).
const PAD_SIDES = 0.25;
const PAD_TOP = 0.35;
const PAD_BOTTOM = 0.2;

type Vertex = { x?: number; y?: number };
type FaceAnnotation = { boundingPoly?: { vertices?: Vertex[] } };

function bboxOf(vertices: Vertex[]): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs = vertices.map((v) => v.x ?? 0);
  const ys = vertices.map((v) => v.y ?? 0);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return json({ error: "no autenticado" }, 401);

  const { data: license } = await admin
    .from("verification_requests")
    .select("storage_path")
    .eq("user_id", userId)
    .eq("kind", "driver_license")
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!license) {
    return json({ error: "Todavía no tienes ningún carnet de conducir verificado." }, 404);
  }

  const { data: file, error: downloadError } = await admin.storage
    .from("verification-docs")
    .download(license.storage_path);
  if (downloadError || !file) return json({ error: "No se pudo leer la foto de tu carnet." }, 500);

  const bytes = new Uint8Array(await file.arrayBuffer());

  const apiKey = Deno.env.get("GOOGLE_VISION_API_KEY");
  if (!apiKey) {
    console.error("[license-photo-as-avatar] falta GOOGLE_VISION_API_KEY");
    return json({ error: "No se pudo procesar la foto ahora mismo — inténtalo en un momento." }, 500);
  }

  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const imageBase64 = btoa(binary);

  const visionRes = await fetch(`${VISION_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requests: [{ image: { content: imageBase64 }, features: [{ type: "FACE_DETECTION" }] }] }),
  });
  if (!visionRes.ok) {
    console.error("[license-photo-as-avatar] Google Vision respondió con error", visionRes.status);
    return json({ error: "No se pudo procesar la foto ahora mismo — inténtalo en un momento." }, 500);
  }
  const visionData = await visionRes.json();
  const result = visionData?.responses?.[0];
  const faces: FaceAnnotation[] = result?.faceAnnotations ?? [];
  if (faces.length === 0) {
    return json({ error: "No se encontró tu cara en la foto del carnet — sube una foto de perfil tuya en su lugar." }, 422);
  }

  // Si hubiera más de una (no debería, es un carnet), la más grande es la
  // cara de verdad del documento — el resto suelen ser falsos positivos en
  // el fondo o el texto.
  const biggest = faces
    .map((f) => ({ f, box: bboxOf(f.boundingPoly?.vertices ?? []) }))
    .sort((a, b) => (b.box.maxX - b.box.minX) * (b.box.maxY - b.box.minY) - (a.box.maxX - a.box.minX) * (a.box.maxY - a.box.minY))[0];

  try {
    const image = await Image.decode(bytes);
    const { minX, minY, maxX, maxY } = biggest.box;
    const faceWidth = maxX - minX;
    const faceHeight = maxY - minY;

    let cropX = Math.round(minX - faceWidth * PAD_SIDES);
    let cropY = Math.round(minY - faceHeight * PAD_TOP);
    let cropW = Math.round(faceWidth * (1 + 2 * PAD_SIDES));
    let cropH = Math.round(faceHeight * (1 + PAD_TOP + PAD_BOTTOM));

    cropX = Math.max(0, cropX);
    cropY = Math.max(0, cropY);
    cropW = Math.min(cropW, image.width - cropX);
    cropH = Math.min(cropH, image.height - cropY);
    if (cropW <= 0 || cropH <= 0) throw new Error("recorte vacío");

    image.crop(cropX, cropY, cropW, cropH);
    const encoded = await image.encodeJPEG(85);

    const path = `${userId}/${crypto.randomUUID()}.jpg`;
    const { error: uploadError } = await admin.storage
      .from("avatars")
      .upload(path, encoded, { contentType: "image/jpeg", upsert: false });
    if (uploadError) throw uploadError;

    const { data: pub } = admin.storage.from("avatars").getPublicUrl(path);
    return json({ url: pub.publicUrl });
  } catch (err) {
    console.error("[license-photo-as-avatar] no se pudo recortar la foto", err);
    return json({ error: "No se pudo recortar la foto del carnet — sube una foto de perfil tuya en su lugar." }, 500);
  }
});
