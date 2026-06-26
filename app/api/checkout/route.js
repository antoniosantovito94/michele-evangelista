import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "../../../lib/supabaseAdmin";
import { getStripeClient } from "../../../lib/stripe";

const FULFILLMENT_METHODS = new Set(["courier", "local_delivery", "market_pickup"]);

export async function POST(request) {
  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo richiesta non valido." }, { status: 400 });
  }

  const { items, fulfillmentMethod, marketDay, marketLocation, customerEmail } = body ?? {};

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: "Carrello vuoto." }, { status: 400 });
  }

  if (!FULFILLMENT_METHODS.has(fulfillmentMethod)) {
    return NextResponse.json({ error: "Modalita' di consegna non valida." }, { status: 400 });
  }

  if (fulfillmentMethod === "market_pickup" && (!marketDay || !marketLocation)) {
    return NextResponse.json(
      { error: "Seleziona giorno e mercato di ritiro." },
      { status: 400 },
    );
  }

  if (!customerEmail) {
    return NextResponse.json({ error: "Email cliente obbligatoria." }, { status: 400 });
  }

  const supabase = getSupabaseAdminClient();

  if (!supabase) {
    return NextResponse.json({ error: "Configurazione Supabase mancante." }, { status: 500 });
  }

  const lineItems = [];

  for (const requestedItem of items) {
    const quantity = Number(requestedItem.quantity);

    if (!requestedItem.productId || !Number.isInteger(quantity) || quantity <= 0) {
      return NextResponse.json({ error: "Articolo carrello non valido." }, { status: 400 });
    }

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, name, price_cents, status")
      .eq("id", requestedItem.productId)
      .single();

    if (productError || !product || product.status !== "published") {
      return NextResponse.json(
        { error: `Prodotto non disponibile: ${requestedItem.name ?? requestedItem.productId}` },
        { status: 409 },
      );
    }

    let variantId = null;

    if (requestedItem.variantId) {
      const { data: variant, error: variantError } = await supabase
        .from("product_variants")
        .select("id, stock_quantity, active, product_id")
        .eq("id", requestedItem.variantId)
        .single();

      if (
        variantError ||
        !variant ||
        !variant.active ||
        variant.product_id !== product.id ||
        variant.stock_quantity < quantity
      ) {
        return NextResponse.json(
          { error: `Stock insufficiente per: ${product.name}` },
          { status: 409 },
        );
      }

      variantId = variant.id;
    }

    lineItems.push({
      quantity,
      price_data: {
        currency: "eur",
        unit_amount: product.price_cents,
        product_data: {
          name: product.name,
          metadata: {
            product_id: product.id,
            variant_id: variantId ?? "",
          },
        },
      },
    });
  }

  const origin = new URL(request.url).origin;

  try {
    const stripe = getStripeClient();

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lineItems,
      customer_email: customerEmail,
      success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/checkout/cancel`,
      ...(fulfillmentMethod !== "market_pickup"
        ? { shipping_address_collection: { allowed_countries: ["IT"] } }
        : {}),
      metadata: {
        fulfillment_method: fulfillmentMethod,
        market_day: marketDay ?? "",
        market_location: marketLocation ?? "",
      },
    });

    return NextResponse.json({ url: session.url });
  } catch (error) {
    return NextResponse.json(
      { error: error.message ?? "Errore nella creazione della sessione di pagamento." },
      { status: 500 },
    );
  }
}
