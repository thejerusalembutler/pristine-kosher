// Plays the recording-consent notice to a single call leg. Used as the <Number>/
// <Client> `url` so the SECOND party (the one who didn't hear the top-level
// <Say>) also hears the notice before the legs bridge. Returns TwiML that speaks
// the notice and then returns, letting the Dial bridge continue.
//
// Public webhook (Twilio requests it). Validates the Twilio signature when
// TWILIO_AUTH_TOKEN is set; fail closed if set and the signature is bad.
import { twilioSignatureValid, publicUrl } from "../_shared/sms-util.ts";

const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const NOTICE = "This call is being recorded for quality and training.";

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
  if (AUTH_TOKEN) {
    const sig = req.headers.get("x-twilio-signature") || "";
    const ok = await twilioSignatureValid(AUTH_TOKEN, publicUrl(req), params(form), sig);
    if (!ok) return xml(`<Response/>`, 403);
  }
  // <Say> on this leg, then return — the parent <Dial> bridges the two legs after.
  return xml(`<Response><Say>${esc(NOTICE)}</Say></Response>`);
});
