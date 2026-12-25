// Task 7 page checks: on-site revisions (run with make_preview.py ... --test scripts/tests/worker_task7.js --run)
const F=window.__fixture, B=F.tables.bookings.find(x=>x.id==='b1');
const set=(el,v)=>{ el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); };
const card=()=>$('.job[data-job="b1"]');
const row=k=>card().querySelector(`.itemwrap[data-key="${k}"]`);
const calls=()=>window.__calls.filter(x=>x.url.includes('/functions/v1/job-revise'));
let rid=0; const addRev=(r)=>{ F.tables.job_revisions.push(Object.assign({id:'r'+(++rid),booking_id:'b1',created_at:'2026-01-0'+(rid)+'T00:00:00Z'},r)); };
await wait(300);
set(card().querySelector('[data-f="kitchen"]'),'45');     // typed before any revision
assert('every item has "Didn\'t do this" and "Edit price"', card().querySelectorAll('.itemwrap').length===4 && card().querySelectorAll('[data-rev="remove"]').length===4 && card().querySelectorAll('[data-rev="price"]').length===4);
assert('note panel hidden at first', [...$$('.revpanel')].every(p=>p.hidden));

// --- remove with a required note ---
row('addon:stovetop').querySelector('[data-rev="remove"]').click();
const rp=row('addon:stovetop').querySelector('[data-panel="remove"]');
assert('remove panel opens', !rp.hidden);
rp.querySelector('[data-revgo]').click(); await wait(100);
assert('empty note is blocked before calling the server', calls().length===0 && rp.querySelector('.reverr').innerText.includes('note'), rp.querySelector('.reverr').innerText);
set(rp.querySelector('.rnote'),'   ');
rp.querySelector('[data-revgo]').click(); await wait(100);
assert('blank-spaces note is blocked too', calls().length===0);
set(rp.querySelector('.rnote'),'customer didn’t want the stovetop');
// what the server would have saved
addRev({kind:'removed',item_key:'addon:stovetop',item_label:'Stovetop',note:'customer didn’t want the stovetop',price_effect:-50}); B.adjustment=-50;
rp.querySelector('[data-revgo]').click(); await wait(600);
const c1=calls()[0];
assert('job-revise called with kind removed + note', calls().length===1 && c1.body.kind==='removed' && c1.body.item_key==='addon:stovetop' && c1.body.note.includes('stovetop') && c1.body.booking_id==='b1', JSON.stringify(c1&&c1.body));
assert('stovetop no longer a checklist row', !row('addon:stovetop'));
assert('removed item listed with its note, struck through', card().querySelector('.removedlist s')&&card().innerText.includes('customer didn’t want the stovetop'), card().querySelector('.removedlist')&&card().querySelector('.removedlist').innerText);
assert('to collect dropped by $50 (275 -> 225)', card().querySelector('.toCollect').innerText.includes('$225'), card().querySelector('.toCollect').innerText);
assert('typed kitchen minutes survived the revision', card().querySelector('[data-f="kitchen"]').value==='45', card().querySelector('[data-f="kitchen"]').value);

// --- add an item from the dropdown, at a non-standard price ---
card().querySelector('[data-addtoggle]').click();
const ap=card().querySelector('.addpanel');
assert('add panel opens', !ap.hidden);
assert('dropdown lists items not on the job (incl. Stovetop again, lomi)', [...ap.querySelectorAll('option')].some(o=>o.value==='addon:stovetop') && [...ap.querySelectorAll('option')].some(o=>o.value==='addon:lomi') && ![...ap.querySelectorAll('option')].some(o=>o.value==='addon:oven'));
assert('dropdown shows standard prices', ap.innerText.includes('Microwave — $25'), ap.innerText.slice(0,300));
const sel=ap.querySelector('.addsel'); sel.value='addon:microwave'; sel.dispatchEvent(new Event('change',{bubbles:true}));
assert('picking an item fills its standard price', ap.querySelector('.addprice').value==='25', ap.querySelector('.addprice').value);
assert('no flag hint at the standard price', ap.querySelector('.rhint').textContent==='');
set(ap.querySelector('.addprice'),'20');
assert('non-standard price shows a flag warning', ap.querySelector('.rhint').textContent.includes('flagged'), ap.querySelector('.rhint').textContent);
ap.querySelector('[data-revgo]').click(); await wait(100);
assert('add without a note is blocked', calls().length===1);
set(ap.querySelector('.rnote'),'customer asked, small discount');
addRev({kind:'added',item_key:'addon:microwave',item_label:'Microwave',charged_price:20,note:'customer asked, small discount',price_effect:20,flagged:true}); B.adjustment=-30;
ap.querySelector('[data-revgo]').click(); await wait(600);
const c2=calls()[1];
assert('job-revise called with kind added, key and price', calls().length===2 && c2.body.kind==='added' && c2.body.item_key==='addon:microwave' && c2.body.charged_price===20 && c2.body.note.includes('discount'), JSON.stringify(c2&&c2.body));
assert('microwave now a checklist row at $20 with its note', row('addon:microwave') && row('addon:microwave').innerText.includes('$20') && row('addon:microwave').innerText.includes('small discount'), row('addon:microwave')&&row('addon:microwave').innerText);
assert('to collect now $245', card().querySelector('.toCollect').innerText.includes('$245'), card().querySelector('.toCollect').innerText);
assert('new item must still be ticked before filing', card().querySelector('.reason').textContent.includes('tick every item'));

// --- edit the price of an existing item ---
row('addon:oven').querySelector('[data-rev="price"]').click();
const pp=row('addon:oven').querySelector('[data-panel="price"]');
assert('price panel opens prefilled with current price', !pp.hidden && pp.querySelector('.rprice').value==='10', pp.querySelector('.rprice').value);
set(pp.querySelector('.rprice'),'5');
assert('flag hint appears for a changed price', pp.querySelector('.rhint').textContent.includes('flagged'));
pp.querySelector('[data-revgo]').click(); await wait(100);
assert('price change without note blocked', calls().length===2);
set(pp.querySelector('.rnote'),'small discount');
addRev({kind:'repriced',item_key:'addon:oven',item_label:'Oven',charged_price:5,note:'small discount',price_effect:-5,flagged:true}); B.adjustment=-35;
pp.querySelector('[data-revgo]').click(); await wait(600);
const c3=calls()[2];
assert('job-revise called with kind repriced', calls().length===3 && c3.body.kind==='repriced' && c3.body.item_key==='addon:oven' && c3.body.charged_price===5, JSON.stringify(c3&&c3.body));
assert('oven shows $5 and its note', row('addon:oven').innerText.includes('$5') && row('addon:oven').innerText.includes('small discount'), row('addon:oven').innerText);
assert('to collect now $240', card().querySelector('.toCollect').innerText.includes('$240'), card().querySelector('.toCollect').innerText);

// --- refund line when total drops below the deposit ---
B.adjustment=-300; await $('#date').dispatchEvent(new Event('change')); await wait(500);
assert('refund due line shown (total 75, deposit 100 -> $25)', card().querySelector('.toCollect').innerText.includes('Refund due $25') && card().querySelector('.toCollect').innerText.includes('office will handle'), card().querySelector('.toCollect').innerText);
assert('to collect is $0 (never negative)', card().querySelector('.toCollect').innerText.startsWith('$0'), card().querySelector('.toCollect').innerText);
B.adjustment=-35; await $('#date').dispatchEvent(new Event('change')); await wait(500);

// --- server rejects ---
F.functions['job-revise']={__status:400,body:{ok:false,error:'Oven is already on this job.'}};
row('addon:oven').querySelector('[data-rev="remove"]').click();
const rp2=row('addon:oven').querySelector('[data-panel="remove"]'); set(rp2.querySelector('.rnote'),'x');
rp2.querySelector('[data-revgo]').click(); await wait(400);
assert('server error text shown in the panel', rp2.querySelector('.reverr').innerText.includes('already on this job'), rp2.querySelector('.reverr').innerText);
assert('button re-enabled after an error', !rp2.querySelector('[data-revgo]').disabled);
