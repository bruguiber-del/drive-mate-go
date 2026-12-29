// Explica con IA un error de Stripe Connect que el conductor pega desde la
// pantalla de alta: causa probable + pasos concretos para completar el alta.
// Llama directamente a la API de Anthropic con la clave de servidor (nunca
// expuesta al cliente) — sin depender de ninguna pasarela de terceros.

import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";

const BodySchema = z.object({
  message: z.string().trim().min(5).max(4000),
});

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-haiku-5-5";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const EXPLAIN_TOOL = {
  name: "stripe_error_help",
  description: "Devuelve la explicación estructurada del error de Stripe Connect.",
  input_schema: {
    type: "object",
    properties: {
      cause: { type: "string", description: "1-2 frases con la causa probable, en español." },
      steps: {
        type: "array",
        items: { type: "string" },
        description: "2-5 pasos cortos y accionables para completar el alta, en orden, en español.",
      },
    },
    required: ["cause", "steps"],
  },
};

async function explain(message: string): Promise<{ cause: string; steps: string[] }> {
  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "",
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      system:
        "Eres un asistente para conductores de una app de viajes compartidos que están " +
        "dando de alta su cuenta de cobros con Stripe Connect. El usuario pega un mensaje " +
        "de error (puede estar en inglés o ser un código técnico). Responde SIEMPRE en " +
        "español, en tono claro y sin tecnicismos, usando la herramienta stripe_error_help. " +
        "Si el mensaje no parece un error de Stripe, dilo en 'cause' y sugiere en 'steps' " +
        "revisar que copió el mensaje completo.",
      messages: [{ role: "user", content: message }],
      tools: [EXPLAIN_TOOL],
      tool_choice: { type: "tool", name: "stripe_error_help" },
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw Object.assign(new Error(`anthropic ${res.status}`), { status: res.status, detail });
  }

  const data = await res.json();
  const toolUse = (data.content ?? []).find((b: { type?: string }) => b.type === "tool_use");
  if (!toolUse) throw new Error("no tool_use block in response");
  return toolUse.input as { cause: string; steps: string[] };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  if (!Deno.env.get("ANTHROPIC_API_KEY")) {
    return json({ error: "Servicio de IA no configurado." }, 500);
  }

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "Pega el mensaje de error (entre 5 y 4000 caracteres)." }, 400);
  }

  try {
    const explanation = await explain(parsed.data.message);
    return json({ cause: explanation.cause, steps: explanation.steps });
  } catch (err) {
    const status = (err as { status?: number }).status;
    console.error("Anthropic API error:", status, (err as { detail?: string }).detail ?? String(err));
    if (status === 401 || status === 403) {
      return json({ error: "El servicio de IA no está disponible ahora mismo. Inténtalo más tarde." }, 503);
    }
    if (status === 429 || (status !== undefined && status >= 500)) {
      return json({ error: "El servicio de IA está saturado. Espera unos segundos y reintenta." }, 503);
    }
    return json({ error: "No se pudo analizar el mensaje. Inténtalo de nuevo." }, 500);
  }
});
