// Public edge function: returns the list of active service areas plus the cities
// mapped to each, so the booking page can offer a type-to-search location picker.
// Exposes ONLY area names + mapped city/state (no private data). Read-only.

import { createClient } from "jsr:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { data: areas } = await sb.from("service_areas").select("id,name").order("name");
    const { data: rules } = await sb.from("area_city_rules").select("city,state,area_id");
    const cityByArea: Record<string, string[]> = {};
    (rules || []).forEach((r: any) => {
      const label = [r.city, r.state].filter(Boolean).join(", ");
      if (!r.area_id || !label) return;
      (cityByArea[r.area_id] = cityByArea[r.area_id] || []).push(label);
    });
    const out = (areas || []).map((a: any) => ({ id: a.id, name: a.name, cities: cityByArea[a.id] || [] }));
    return new Response(JSON.stringify({ areas: out }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
