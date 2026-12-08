/**
 * El mensaje real que devuelve una Edge Function en una respuesta de error
 * (status no-2xx) — confirmado leyendo el código fuente instalado de
 * @supabase/supabase-js (node_modules/@supabase/functions-js/dist/module/FunctionsClient.js):
 * en cuanto `!response.ok`, la librería lanza `FunctionsHttpError` ANTES de
 * leer el cuerpo, así que `data` siempre vale null en ese caso — por mucho
 * que la función devuelva `{ error: "..." }` en el cuerpo con las cabeceras
 * CORS puestas, `data?.error` nunca llega a existir. El cuerpo real solo es
 * accesible a través de `error.context` (el propio `Response`, sin leer
 * todavía). `data?.error` se deja además como red de seguridad por si algún
 * día la función responde 200 con un error "blando" en el cuerpo.
 */
export async function edgeFunctionErrorMessage(
  error: unknown,
  data?: { error?: string } | null,
): Promise<string | null> {
  if (data?.error) return data.error;
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = await context.clone().json();
      if (body?.error) return body.error as string;
    } catch {
      /* el cuerpo no era JSON — se cae al mensaje genérico de abajo */
    }
  }
  return error instanceof Error ? error.message : null;
}
