// LIVE Task 7 check: expects one TEST job "TEST LiveRevise" today (estimate 375, deposit 100 -> $275 to collect)
const card=()=>[...$$('.job')].find(c=>c.innerText.includes('TEST LiveRevise'));
const set=(el,v)=>{ el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); };
const calls=()=>window.__calls.filter(x=>x.url.includes('/functions/v1/job-revise'));
await wait(2500);
assert('live: starts at $275 to collect', card().querySelector('.toCollect').innerText.includes('$275'), card().querySelector('.toCollect').innerText);
const row=card().querySelector('.itemwrap[data-key="addon:stovetop"]');
row.querySelector('[data-rev="remove"]').click();
const p=row.querySelector('[data-panel="remove"]');
p.querySelector('[data-revgo]').click(); await wait(200);
assert('live: empty note blocked in the page (no server call)', calls().length===0 && p.querySelector('.reverr').innerText.includes('note'));
set(p.querySelector('.rnote'),'customer did not want the stovetop');
p.querySelector('[data-revgo]').click(); await wait(4000);
assert('live: server accepted the revision', calls().length===1);
assert('live: to collect dropped by 50 to $225', card().querySelector('.toCollect').innerText.includes('$225'), card().querySelector('.toCollect').innerText);
assert('live: stovetop struck through with its note', card().querySelector('.removedlist').innerText.includes('customer did not want the stovetop'));
assert('live: stovetop gone from checklist', !card().querySelector('.itemwrap[data-key="addon:stovetop"]'));
