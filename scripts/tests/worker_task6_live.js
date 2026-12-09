// LIVE Task 6 check: real backend, logged in as the TEST worker; expects one TEST job named "TEST LivePage" today.
const card=()=>[...$$('.job')].find(c=>c.innerText.includes('TEST LivePage'));
const set=(el,v)=>{ el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); };
await wait(2500);
const c=card();
assert('live: test job card is on the page', !!c, $('#jobs').innerText.slice(0,200));
const earnedBefore=Number($('#earned').textContent.replace('$',''));
c.querySelectorAll('.itemchk').forEach(x=>{ x.checked=true; x.dispatchEvent(new Event('change',{bubbles:true})); });
set(c.querySelector('[data-f="kitchen"]'),'60'); set(c.querySelector('[data-f="drive"]'),'15');
c.querySelector('[data-pay="cash"]').click(); set(c.querySelector('[data-f="cash"]'),'275');
assert('live: File enabled when the form is complete', !c.querySelector('.donebtn').disabled, c.querySelector('.reason').textContent);
c.querySelector('.donebtn').click(); await wait(4000);
assert('live: celebration shows 36.25', $('#celebrate').innerText.includes('You earned $36.25 on this job!'), $('#celebrate').innerText);
const earnedAfter=Number($('#earned').textContent.replace('$',''));
assert('live: header earned rose by 36.25', Math.abs(earnedAfter-earnedBefore-36.25)<0.005, earnedBefore+' -> '+earnedAfter);
assert('live: card now shows Filed', card().classList.contains('filedcard'));
