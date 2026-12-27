// Public edge function: ranks appointment times for a customer WITHOUT exposing
// any worker/customer data. Input: {date, market, lat, lng}. Output: ranked open slots.
// Logic: a slot is "best" when a worker who serves this market already has a nearby
// job around that time (little extra driving). Slots whose HOUR is already full for
// the area (booked jobs >= that hour's worker capacity) are dropped entirely.

import { createClient } from "jsr:@supabase/supabase-js@2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// service hours by weekday (0=Sun..6=Sat), minutes from midnight; last start = close-60
const HOURS: Record<number,[number,number]> = {
  0:[8*60,23*60],1:[8*60,23*60],2:[8*60,23*60],3:[8*60,23*60],4:[8*60,23*60],
  5:[8*60,15*60],6:[20*60+30,24*60],
};
function miles(a:number,b:number,c:number,d:number){
  const R=3959,toRad=(x:number)=>x*Math.PI/180;
  const dLat=toRad(c-a),dLng=toRad(d-b);
  const h=Math.sin(dLat/2)**2+Math.cos(toRad(a))*Math.cos(toRad(c))*Math.sin(dLng/2)**2;
  return R*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function hhmm(m:number){ const h=Math.floor(m/60),mm=m%60; return `${String(h).padStart(2,"0")}:${mm===0?"00":"30"}`; }
function hourKey(m:number){ return String(Math.floor(m/60)).padStart(2,"0")+":00"; }

Deno.serve(async (req)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors});
  try{
    const { date, market, lat, lng } = await req.json();
    if(!date) return json({error:"date required"},400);
    const dow = new Date(`${date}T00:00:00`).getDay();
    const [open,close] = HOURS[dow] || [8*60,23*60];
    const lastStart = close-60;

    // all open 30-min slots that day
    const slots:number[]=[];
    for(let m=open;m<=lastStart;m+=30) slots.push(m);

    // --- Resolve the area by name, so we can look up its worker capacity. ---
    // `market` is the area NAME chosen in the booking picker (e.g. "Monsey"), or a
    // free-typed "Other" value that won't match an area (then: no capacity gate).
    let areaId: string | null = null;
    if(market){
      const { data: area } = await sb.from("service_areas").select("id").eq("name", market).maybeSingle();
      areaId = area?.id ?? null;
    }

    // --- Worker capacity per HOUR for this area+date (if the area is known). ---
    // capByHour["10:00"] = number of workers available that hour. A specific
    // (area,date,hour) row wins; otherwise the area's whole-day default
    // (sentinel date 0001-01-01, slot "") applies. Unknown => no limit.
    const capByHour: Record<string, number> = {};
    let dayDefault: number | null = null;
    if(areaId){
      const { data: caps } = await sb.from("area_capacity")
        .select("cap_date,time_slot,worker_count")
        .eq("area_id", areaId)
        .or(`cap_date.eq.${date},cap_date.eq.0001-01-01`);
      (caps||[]).forEach((c:any)=>{
        if(c.cap_date==="0001-01-01" && (!c.time_slot)) dayDefault = c.worker_count;
        else if(c.cap_date===date && c.time_slot) capByHour[String(c.time_slot).slice(0,5)] = c.worker_count;
      });
    }
    // capacity for a given start-minute's hour; null = no known limit
    const capacityAt = (m:number): number | null => {
      const hk = hourKey(m);
      if(hk in capByHour) return capByHour[hk];
      if(dayDefault!=null) return dayDefault;
      return null;
    };

    // existing assigned jobs that day in this market (private data — stays server-side)
    const { data: jobs } = await sb.from("bookings")
      .select("time_slot,lat,lng,market,assigned_worker_id")
      .eq("service_date",date).not("assigned_worker_id","is",null);
    const dayJobs = (jobs||[]).filter((j:any)=>j.lat!=null && j.time_slot);

    // how many jobs in THIS area already start within a given clock hour
    const bookedInHour = (m:number): number => {
      const hk = hourKey(m);
      return (jobs||[]).filter((j:any)=>{
        if(!j.time_slot) return false;
        if(market && j.market && j.market!==market) return false;   // same area only
        const [jh,jm] = String(j.time_slot).split(":").map(Number);
        return hourKey(jh*60+jm)===hk;
      }).length;
    };

    // A slot is BLOCKED when its hour is full: booked jobs >= capacity for that hour.
    const isFull = (m:number): boolean => {
      const cap = capacityAt(m);
      if(cap==null) return false;          // no known capacity => never blocked here
      return bookedInHour(m) >= cap;
    };

    // score each OPEN slot: higher = better (a nearby worker is around at that time)
    const scored = slots.filter(m=>!isFull(m)).map(m=>{
      let best = 999;   // miles to nearest existing job at/around this time
      dayJobs.forEach((j:any)=>{
        const [jh,jm] = j.time_slot.split(":").map(Number);
        const jMin = jh*60+jm;
        if(Math.abs(jMin-m) <= 90 && lat!=null && j.lat!=null){   // within 1.5h
          const d = miles(lat,lng,+j.lat,+j.lng);
          if(d<best) best=d;
        }
      });
      const score = best===999 ? 0 : Math.max(0, 30 - best);   // 0..30
      return { slot:hhmm(m), minutes:m, score, nearestMi: best===999?null:Math.round(best*10)/10 };
    });

    const MAX_SUGGESTIONS = 8;
    const withWorker = scored.filter(s=>s.score>0).sort((a,b)=>b.score-a.score);

    let recommended:string[];
    let curated = true;
    if(withWorker.length>0){
      recommended = withWorker.slice(0,MAX_SUGGESTIONS).map(s=>s.slot);
    } else {
      curated = false;
      const spread = scored.filter(s=>s.minutes>=9*60 && s.minutes<=18*60);
      const step = Math.max(1, Math.floor(spread.length/6));
      recommended = spread.filter((_,i)=>i%step===0).slice(0,6).map(s=>s.slot);
    }

    // allSlots = every bookable slot that isn't full (so the "show all times"
    // fallback also respects capacity). If capacity blocks everything, fall back
    // to all service-hour slots so the customer is never left with nothing.
    let allSlots = slots.filter(m=>!isFull(m)).map(hhmm);
    if(allSlots.length===0) allSlots = slots.map(hhmm);

    return json({ date, recommended, curated, allSlots });
  }catch(e){ return json({error:String(e)},500); }
});
function json(b:unknown,s=200){ return new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}}); }
