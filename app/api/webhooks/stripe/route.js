import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "../../../../lib/supabaseAdmin";
import { getStripeClient } from "../../../../lib/stripe";

export async function POST(request) {
  const signature = request.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!signature || !webhookSecret) {
    return NextResponse.json({ error: "Webhook non configurato." }, { status: 400 });
  }

  const rawBody = await request.text();
  const stripe = getStripeClient();

  let event;

  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (error) {
    return NextResponse.json({ error: `Firma webhook non valida: ${error.message}` }, { status: 400 });
  }

  if (event.type !== "checkout.session.completed") {
    return NextResponse.json({ received: true });
  }

  const session = event.data.object;
  const supabase = getSupabaseAdminClient();

  if (!supabase) {
    return NextResponse.json({ error: "Configurazione Supabase mancante." }, { status: 500 });
  }

  const { data: existingOrder } = await supabase
    .from("orders")
    .select("id")
    .eq("stripe_session_id", session.id)
    .maybeSingle();

  if (existingOrder) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  const lineItems = await stripe.checkout.sessions.listLineItems(session.id, {
    expand: ["data.price.product"],
  });

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      stripe_session_id: session.id,
      stripe_payment_intent_id: session.payment_intent ?? null,
      customer_email: session.customer_details?.email ?? session.customer_email ?? null,
      status: "paid",
      fulfillment_method: session.metadata?.fulfillment_method || null,
      market_pickup_location: session.metadata?.market_location || null,
      market_pickup_day: session.metadata?.market_day || null,
      total_cents: session.amount_total ?? 0,
      currency: (session.currency ?? "eur").toUpperCase(),
    })
    .select("id")
    .single();

  if (orderError) {
    if (orderError.code === "23505") {
      return NextResponse.json({ received: true, duplicate: true });
    }

    return NextResponse.json({ error: orderError.message }, { status: 500 });
  }

  for (const lineItem of lineItems.data) {
    const product = lineItem.price?.product;
    const variantId = product?.metadata?.variant_id || null;

    await supabase.from("order_items").insert({
      order_id: order.id,
      product_variant_id: variantId || null,
      product_name: product?.name ?? lineItem.description ?? "Articolo",
      unit_price_cents: lineItem.price?.unit_amount ?? 0,
      quantity: lineItem.quantity ?? 1,
    });

    if (variantId) {
      const { data: variant } = await supabase
        .from("product_variants")
        .select("stock_quantity")
        .eq("id", variantId)
        .single();

      if (variant) {
        const nextStock = Math.max(0, variant.stock_quantity - (lineItem.quantity ?? 1));

        await supabase
          .from("product_variants")
          .update({ stock_quantity: nextStock })
          .eq("id", variantId);

        await supabase
          .from("inventory")
          .update({ quantity: nextStock })
          .eq("product_variant_id", variantId);
      }
    }
  }

  return NextResponse.json({ received: true });
}
