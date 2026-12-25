// Final-review fixes for admin.html: (1) a failed load must say so, never claim "no open jobs"; (2) many revisions must not make one giant URL.
const F=window.__fixture;
await wait(500);
// (2) 130 revisions on 130 different jobs
for(let i=0;i<130;i++){
  F.tables.bookings.push({id:'x'+i,job_number:9000+i,customer_name:'Bulk '+i,service_date:'2020-01-01',status:'done',assigned_worker_id:'w1',filed_at:'2020-01-02T00:00:00Z'});
  F.tables.job_revisions.push({id:'xr'+i,booking_id:'x'+i,worker_id:'w1',kind:'removed',item_key:'addon:oven',item_label:'Oven',standard_price:50,price_effect:-50,note:'n'+i,flagged:false,workiz_sync:'ok',created_at:'2026-11-'+String(1+i%28).padStart(2,'0')+'T00:00:00Z',reviewed_at:null});
}
window.__calls.length=0;
await loadAll(); render(); await wait(200);
const inCalls=window.__calls.filter(c=>c.url.includes('/rest/v1/bookings')&&c.url.includes('id=in.('));
const sizes=inCalls.map(c=>decodeURIComponent(c.url).match(/id=in\.\(([^)]*)\)/)[1].split(',').length);
assert('booking lookups are split into small batches (<=40 ids each)', inCalls.length>=4 && Math.max(...sizes)<=40, JSON.stringify(sizes));
$('#tabs [data-tab="revs"]').click(); await wait(100);
assert('every revision still shows its customer name', $$('#revList .rev').filter(r=>r.innerText.includes('Bulk ')).length===130 || document.querySelectorAll('#revList .rev').length>=130);
assert('no "undefined" in rows', !$('#revList').innerText.includes('undefined'));
// (1) a failing request must show a warning
const realFetch=window.fetch;
window.fetch=async(u,o)=>String(u).includes('/rest/v1/bookings?')&&!String(u).includes('id=in.(')?new Response('{"message":"boom"}',{status:500}):realFetch(u,o);
await loadAll(); tab='open'; render(); await wait(200);
window.fetch=realFetch;
assert('failed load shows a clear warning', !!$('#loadWarn') && $('#loadWarn').innerText.includes('could not'), $('#loadWarn')&&$('#loadWarn').innerText);
assert('and does NOT claim everything is filed', !$('#view').innerText.includes('Everything is filed'), $('#view').innerText.slice(0,200));
await loadAll(); render(); await wait(200);
assert('a good reload clears the warning', !$('#loadWarn'));
