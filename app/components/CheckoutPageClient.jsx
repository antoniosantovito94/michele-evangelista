"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { readCartItems } from "./cartStorage";
import { weeklyMarkets } from "../../lib/markets";

const FULFILLMENT_METHODS = [
  { value: "courier", label: "Corriere nazionale" },
  { value: "local_delivery", label: "Consegna locale" },
  { value: "market_pickup", label: "Ritiro ai mercati" },
];

export default function CheckoutPageClient() {
  const [items, setItems] = useState([]);
  const [fulfillmentMethod, setFulfillmentMethod] = useState("courier");
  const [marketDay, setMarketDay] = useState(weeklyMarkets[0].day);
  const [customerEmail, setCustomerEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    setItems(readCartItems());
  }, []);

  const totalCents = useMemo(
    () => items.reduce((total, item) => total + item.priceCents * item.quantity, 0),
    [items],
  );

  const selectedMarket = weeklyMarkets.find((market) => market.day === marketDay);

  if (items.length === 0) {
    return (
      <main className="placeholder-page">
        <section className="placeholder-shell">
          <p className="eyebrow">Checkout</p>
          <h1>Il carrello e' vuoto</h1>
          <Link className="button button-outline" href="/prodotti">
            Continua lo shopping
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="placeholder-page">
      <section className="placeholder-shell">
        <p className="eyebrow">Checkout</p>
        <h1>Modalita' di consegna</h1>

        <fieldset>
          {FULFILLMENT_METHODS.map((method) => (
            <label key={method.value} style={{ display: "block" }}>
              <input
                type="radio"
                name="fulfillmentMethod"
                value={method.value}
                checked={fulfillmentMethod === method.value}
                onChange={() => setFulfillmentMethod(method.value)}
              />
              {" "}
              {method.label}
            </label>
          ))}
        </fieldset>

        {fulfillmentMethod === "market_pickup" ? (
          <label style={{ display: "block" }}>
            Giorno e mercato di ritiro
            <select value={marketDay} onChange={(event) => setMarketDay(event.target.value)}>
              {weeklyMarkets.map((market) => (
                <option key={market.day} value={market.day}>
                  {market.day} - {market.location}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label style={{ display: "block" }}>
          Email per la conferma d'ordine
          <input
            type="email"
            required
            value={customerEmail}
            onChange={(event) => setCustomerEmail(event.target.value)}
            placeholder="nome@esempio.it"
          />
        </label>

        <p>
          <strong>Totale: &euro; {formatPrice(totalCents)}</strong>
        </p>

        {errorMessage ? <p role="alert">{errorMessage}</p> : null}

        <button
          className="button button-dark"
          type="button"
          disabled={isSubmitting}
          onClick={() => handleCheckout({
            items,
            fulfillmentMethod,
            marketDay: fulfillmentMethod === "market_pickup" ? marketDay : null,
            marketLocation:
              fulfillmentMethod === "market_pickup" ? selectedMarket?.location ?? null : null,
            customerEmail,
            setIsSubmitting,
            setErrorMessage,
          })}
        >
          {isSubmitting ? "Attendere..." : "Procedi al pagamento"}
        </button>
      </section>
    </main>
  );
}

async function handleCheckout({
  items,
  fulfillmentMethod,
  marketDay,
  marketLocation,
  customerEmail,
  setIsSubmitting,
  setErrorMessage,
}) {
  setErrorMessage("");

  if (!customerEmail) {
    setErrorMessage("Inserisci un'email valida per procedere.");
    return;
  }

  setIsSubmitting(true);

  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map((item) => ({
          productId: item.productId,
          variantId: item.variant?.id ?? null,
          name: item.name,
          quantity: item.quantity,
        })),
        fulfillmentMethod,
        marketDay,
        marketLocation,
        customerEmail,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      setErrorMessage(data.error ?? "Errore durante la creazione del checkout.");
      setIsSubmitting(false);
      return;
    }

    window.location.href = data.url;
  } catch {
    setErrorMessage("Errore di rete. Riprova.");
    setIsSubmitting(false);
  }
}

function formatPrice(cents) {
  return new Intl.NumberFormat("it-IT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}
