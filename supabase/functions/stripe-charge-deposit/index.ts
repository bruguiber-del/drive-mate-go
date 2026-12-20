// Cobra la fianza de reserva al aceptar de antemano una plaza en un viaje
// programado (puntual o una ocurrencia de un habitual) — a diferencia de
// stripe-authorize-trip (una RETENCIÓN que caduca a los 7 días), esto es un
// cobro real e inmediato: una reserva con días de antelación no puede
// depender de una retención que expira antes del propio viaje.
//
// Lleva la misma comisión del 12% que cualquier otro cobro (ver
// priceCalculator.ts) — si el pasajero cancela y la fianza se pierde, el
// reparto 88/12 ya hecho aquí es definitivo; si el conductor cancela el
// viaje, se devuelve entera (ver cancel-scheduled-trip).
//
// Recibe: { tripPassengerId, depositAmountCents, passengerPrice }. Devuelve:
// { paymentIntentId, status }.
//
// El cambio de estado a 'waiting_pickup' se hace aquí mismo, justo después
// de cobrar — antes lo hacía el propio móvil del conductor en una segunda
// llamada aparte (un simple .update() tras recibir la respuesta de esta
// función). Si esa segunda llamada fallaba (red, app en segundo plano...),
// la fianza quedaba cobrada pero la reserva seguía viéndose 'requested',
// sin que nadie lo notara. Al estar todo en la misma función, ya no hay un
// segundo viaje de red del que depender para que quede consistente.

import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const COMMISSION = 0.12;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const stripeKey = Deno.env.get("STRIPE_TEST_API_KEY");
  if (!stripeKey) return json({ error: "Stripe no configurado (falta STRIPE_TEST_API_KEY)" }, 500);
  const stripe = new Stripe(stripeKey);

  const authHeader = req.headers.get("Authorization") ?? "";
  const { tripPassengerId, depositAmountCents, passengerPrice } = (await req.json().catch(() => ({}))) as {
    tripPassengerId?: string;
    depositAmountCents?: number;
    passengerPrice?: number;
  };
  if (!tripPassengerId || !depositAmountCents || depositAmountCents <= 0) {
    return json({ error: "falta tripPassengerId o depositAmountCents" }, 400);
  }
  if (typeof passengerPrice !== "number" || passengerPrice <= 0) {
    return json({ error: "falta passengerPrice" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  // El conductor de ese tramo tiene que ser quien está llamando — misma
  // comprobación que stripe-authorize-trip.
  const { data: row } = await admin
    .from("trip_passengers")
    .select("id, passenger_id, deposit_payment_intent_id, trips!inner(driver_id)")
    .eq("id", tripPassengerId)
    .maybeSingle();

  const driverId = (row as unknown as { trips: { driver_id: string } } | null)?.trips.driver_id;
  if (!row || driverId !== user.id) {
    return json({ error: "no autorizado para este tramo" }, 403);
  }
  if (!row.passenger_id) {
    return json({ error: "este tramo todavía no tiene pasajero" }, 400);
  }
  if (row.deposit_payment_intent_id) {
    return json({ error: "este tramo ya tiene una fianza cobrada" }, 409);
  }

  const [{ data: passengerProfile }, { data: driverProfile }, { data: verifiedVehicle }] = await Promise.all([
    admin.from("profiles").select("stripe_customer_id").eq("id", row.passenger_id).maybeSingle(),
    admin.from("profiles").select("stripe_connect_account_id").eq("id", driverId).maybeSingle(),
    admin
      .from("vehicles")
      .select("id")
      .eq("user_id", driverId)
      .eq("is_active", true)
      .eq("verification_status", "verified")
      .limit(1)
      .maybeSingle(),
  ]);

  if (!passengerProfile?.stripe_customer_id) {
    return json({ error: "el pasajero todavía no ha guardado ninguna tarjeta" }, 400);
  }
  if (!driverProfile?.stripe_connect_account_id) {
    return json({ error: "falta completar el alta de Stripe Connect (modo conductor)" }, 400);
  }
  // Mismo requisito que el modo conductor en tiempo real (ver
  // handleVehicleSelected en Index.tsx) — sin esto, un conductor con el
  // vehículo todavía sin verificar podía aceptar reservas programadas y
  // cobrar fianzas igualmente, cosa que el modo conductor normal sí impide.
  if (!verifiedVehicle) {
    return json({ error: "verifica la matrícula de tu vehículo antes de poder aceptar reservas" }, 400);
  }

  const customer = await stripe.customers.retrieve(passengerProfile.stripe_customer_id);
  const defaultPaymentMethod = !customer.deleted
    ? (customer.invoice_settings?.default_payment_method as string | null)
    : null;
  if (!defaultPaymentMethod) {
    return json({ error: "no hay ninguna tarjeta guardada como predeterminada" }, 400);
  }

  const amount = Math.round(depositAmountCents);
  const applicationFeeAmount = Math.round(amount * COMMISSION);

  let paymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency: "eur",
      customer: passengerProfile.stripe_customer_id,
      payment_method: defaultPaymentMethod,
      off_session: true,
      confirm: true,
      capture_method: "automatic",
      transfer_data: { destination: driverProfile.stripe_connect_account_id },
      application_fee_amount: applicationFeeAmount,
    });
  } catch (err) {
    const stripeErr = err as { code?: string; message?: string };
    const message =
      stripeErr.code === "authentication_required"
        ? "La tarjeta guardada pide verificación adicional (3D Secure) — en modo prueba, usa el número 4242 4242 4242 4242, que no la pide."
        : (stripeErr.message ?? "No se pudo cobrar la fianza.");
    return json({ error: message }, 402);
  }

  await admin
    .from("trip_passengers")
    .update({
      deposit_payment_intent_id: paymentIntent.id,
      deposit_amount_cents: amount,
      status: "waiting_pickup",
      price: passengerPrice,
    })
    .eq("id", tripPassengerId);

  return json({ paymentIntentId: paymentIntent.id, status: paymentIntent.status });
});
