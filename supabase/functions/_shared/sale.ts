// ============================================================
//  The sale email: once an order is paid, each artist on it is
//  emailed their part — the works, the buyer's delivery choice (the
//  address to courier to, or the city they collect in) and the
//  payout. Replying reaches the buyer. An artist with no login yet
//  (staging's test artists) has theirs sent to the gallery.
//
//  Called by `payment` and `paystack-webhook` after settle(); the
//  order's `artists_notified_at` is claimed first, so whichever comes
//  second sends nothing.
// ============================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { COMMISSION } from "./paystack.ts";
import { notifyGallery, sendEmail } from "./notify.ts";

type Delivery = { artist_id: number; method: "courier" | "pickup"; price: number; city?: string };
type Item = { title: string; kind: string; quantity: number; price: number; works: { artist_id: number } | null };

function rand(n: number): string {
  return "R " + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export async function emailArtists(db: SupabaseClient, reference: string): Promise<void> {
  const { data: order } = await db.from("orders")
    .update({ artists_notified_at: new Date().toISOString() })
    .eq("reference", reference).eq("status", "paid").is("artists_notified_at", null)
    .select("id, env, name, email, address, city, country, delivery")
    .maybeSingle();
  if (!order) return;   // not paid, or already sent

  const { data: items } = await db.from("order_items")
    .select("title, kind, quantity, price, works(artist_id)").eq("order_id", order.id);
  const deliveries = (order.delivery ?? []) as Delivery[];

  for (const d of deliveries) {
    const mine = ((items ?? []) as unknown as Item[]).filter((i) => i.works?.artist_id === d.artist_id);
    if (!mine.length) continue;
    const { data: artist } = await db.from("artists").select("name, user_id").eq("id", d.artist_id).maybeSingle();
    if (!artist) continue;

    const works = mine.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const commission = Math.round(works * COMMISSION);
    const lines = mine.map((i) => i.kind === "print"
      ? `  - ${i.title}: print${i.quantity > 1 ? ` × ${i.quantity}` : ""}, ${rand(i.price)}${i.quantity > 1 ? " each" : ""}`
      : `  - ${i.title}: the original, ${rand(i.price)}`);
    const fee = d.price ? rand(d.price) : "free";
    const delivery = d.method === "courier"
      ? [
        `Delivery: courier (${fee}). Send to:`,
        `  ${order.name}`,
        `  ${order.address}`,
        `  ${order.city}, ${order.country}`,
        "",
        "Pack and send the work, insured for its full price, within 7 working days, and email the buyer the tracking details.",
      ]
      : [
        `Delivery: self pickup in ${d.city || "your city"} (${fee}).`,
        "",
        "Email the buyer within 2 working days to arrange a time and place to collect.",
      ];

    const body = [
      `Hello ${artist.name},`,
      "",
      `${order.name} has bought from you through SAAM (order ${order.id}):`,
      "",
      ...lines,
      "",
      ...delivery,
      "",
      `Buyer: ${order.name} <${order.email}>. Reply to this email to reach them.`,
      "",
      `Your payout: ${rand(works)} for the work, less SAAM's ${COMMISSION * 100}% commission (${rand(commission)}), ` +
        `plus ${rand(d.price)} delivery = ${rand(works - commission + d.price)}, less your part of Paystack's fee. ` +
        "Paystack pays it into your account.",
    ].join("\n");
    const subject = `Sold: ${mine.map((i) => i.title).join(", ")} (order ${order.id})`;

    let to = "";
    if (artist.user_id) {
      const { data } = await db.auth.admin.getUserById(artist.user_id);
      to = data?.user?.email ?? "";
    }
    const sent = to
      ? await sendEmail(order.env, to, subject, body, order.email)
      : await notifyGallery(order.env, `${subject} — ${artist.name} has no login`, body, order.email);
    if (!sent) console.error(`sale email not sent: order ${order.id}, artist ${d.artist_id}`);
  }
}
