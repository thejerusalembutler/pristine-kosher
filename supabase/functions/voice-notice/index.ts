// Plays the recording-consent notice to a single call leg. Used as the <Number>/
// <Client> `url` so the SECOND party (the one who didn't hear the top-level
// <Say>) also hears the notice before the legs bridge. Returns TwiML that speaks
// the notice and then returns, letting the Dial bridge continue.
//
// Public webhook (Twilio requests it). Validates the Twilio signature when
// TWILIO_AUTH_TOKEN is set; fail closed if set and the signature is bad.
import { requireTwilioSignature, twilioWebhookUrl } from "../_shared/sms-util.ts";

const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
// Spoken to the STAFF leg that answers (cell or browser), before the bridge.
// Leads with "Pristine Kosher call" so a staff member answering on a cell knows
// it's a business call even though the on-screen caller ID is the customer's
// number (we can't brand the cell's caller ID without carriers blocking it).
const NOTICE = "Pristine Kosher call. This call is being recorded for quality and training.";

function xml(body: string, status = 200) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
    status, headers: { "Content-Type": "text/xml" },
  });
}
function esc(s: string) {
  return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function params(form: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of form.entries()) o[k] = String(v);
  return o;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return xml(`<Response/>`, 405);
  const form = await req.formData();
  // FAIL CLOSED: reject unless token set AND signature matches the exact public URL
  // (built from PUBLIC_FN_BASE; any query string on this leg's url is preserved).
  const sigOk = await requireTwilioSignature({
    authToken: AUTH_TOKEN,
    url: twilioWebhookUrl(req, "voice-notice", FN_BASE),
    params: params(form),
    signature: req.headers.get("x-twilio-signature") || "",
  });
  if (!sigOk) return xml(`<Response/>`, 403);
  // <Say> on this leg, then return — the parent <Dial> bridges the two legs after.
  return xml(`<Response><Say>${esc(NOTICE)}</Say></Response>`);
});
