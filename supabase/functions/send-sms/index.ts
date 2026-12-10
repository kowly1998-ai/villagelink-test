// VillageLink — envoi du code de connexion sur WhatsApp (v2.7.0).
// Appelée par Supabase Auth (hook « Send SMS ») chaque fois qu'un code doit partir.
// Le corps est signé (Standard Webhooks) : sans la bonne signature, rien n'est envoyé.
// Réglages (secrets Supabase, jamais dans le dépôt) :
//   SEND_SMS_HOOK_SECRETS    secret donné par Supabase en créant le hook (v1,whsec_...)
//   WHATSAPP_TOKEN           jeton permanent de l'API WhatsApp Cloud (Meta)
//   WHATSAPP_PHONE_NUMBER_ID identifiant du numéro WhatsApp de VillageLink chez Meta
//   WHATSAPP_TEMPLATE        nom du modèle « authentification » validé par Meta (défaut : code_connexion)
//   WHATSAPP_LANG            langue du modèle (défaut : fr)
import { Webhook } from "npm:standardwebhooks@1.0.0";

const GRAPH = "https://graph.facebook.com/v21.0";

const reply = (status: number, message?: string) =>
  new Response(JSON.stringify(message ? { error: { http_code: status, message } } : {}), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, "Méthode non autorisée");

  const secret = (Deno.env.get("SEND_SMS_HOOK_SECRETS") || "").split("|")[0].replace("v1,whsec_", "");
  if (!secret) return reply(500, "Hook non configuré");

  const payload = await req.text();
  let data: { user?: { phone?: string }; sms?: { otp?: string } };
  try {
    data = new Webhook(secret).verify(payload, Object.fromEntries(req.headers)) as typeof data;
  } catch {
    return reply(401, "Signature invalide");
  }

  const phone = String(data.user?.phone || "").replace(/\D/g, "");
  const otp = String(data.sms?.otp || "");
  if (phone.length < 8 || phone.length > 15 || !/^\d{6,10}$/.test(otp)) return reply(400, "Numéro ou code invalide");

  const token = Deno.env.get("WHATSAPP_TOKEN"), numberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !numberId) return reply(500, "WhatsApp pas encore configuré");

  // Modèle « authentification » de Meta : le code dans le texte et dans le bouton « Copier le code ».
  const body = {
    messaging_product: "whatsapp",
    to: phone,
    type: "template",
    template: {
      name: Deno.env.get("WHATSAPP_TEMPLATE") || "code_connexion",
      language: { code: Deno.env.get("WHATSAPP_LANG") || "fr" },
      components: [
        { type: "body", parameters: [{ type: "text", text: otp }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] },
      ],
    },
  };

  try {
    const r = await fetch(`${GRAPH}/${encodeURIComponent(numberId)}/messages`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      // Le numéro n'est pas journalisé en entier : seulement ses 4 derniers chiffres.
      console.error("WhatsApp refusé", r.status, phone.slice(-4), JSON.stringify(j?.error ?? {}).slice(0, 300));
      return reply(r.status === 429 ? 429 : 500, "Le code n'a pas pu être envoyé sur WhatsApp");
    }
  } catch (e) {
    console.error("WhatsApp injoignable", String(e).slice(0, 200));
    return reply(503, "WhatsApp injoignable");
  }
  return reply(200);
});
