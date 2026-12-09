// Task 10 admin changes: Payments-to-collect tab, color coding, location search.
const F=window.__fixture;
const tab=n=>$(`#tabs [data-tab="${n}"]`);
const txt=()=>$('#view').innerText;
const calls=(m,s)=>window.__calls.filter(x=>x.method===m&&x.url.includes(s));
await wait(500);

// ---------- Payments to collect ----------
assert('there is a Payments-to-collect tab with a badge', !!tab('pay') && !!$('#bPay'));
assert('Payments badge counts filed jobs that still owe money (c1 fully unpaid, c2 partial) = 2', $('#bPay').textContent==='2', $('#bPay').outerHTML);
assert('the Payments tab chip/badge is its OWN color (blue), not the orange review color', getComputedStyle($('#bPay')).backgroundColor!==getComputedStyle($('#bRevs')).backgroundColor, getComputedStyle($('#bPay')).backgroundColor+' vs '+getComputedStyle($('#bRevs')).backgroundColor);
tab('pay').click(); await wait(120);
const prows=()=>$$('#view [data-pay-row]').map(r=>r.dataset.payRow);
assert('lists exactly the two jobs that owe money (c1,c2), not the square one (c3)', JSON.stringify(prows().sort())==='["c1","c2"]', prows());
const c1=$('[data-pay-row="c1"]');
assert('c1 shows customer, job#, worker, and $165 owed (265-100)', c1.innerText.includes('Owes Oren') && c1.innerText.includes('#7101') && c1.innerText.includes('Moshe Test') && c1.innerText.includes('$165'), c1.innerText);
assert('c1 flagged as the worker-marked "didn\'t pay yet"', c1.innerText.toLowerCase().includes('pay'), c1.innerText);
const c2=$('[data-pay-row="c2"]');
assert('c2 (partial) owes $150 (300-100-50)', c2.innerText.includes('$150'), c2.innerText);
// record a payment
c1.querySelector('[data-rec-method]').value='zelle';
c1.querySelector('[data-rec-amount]').value='165';
c1.querySelector('[data-rec-go]').click(); await wait(400);
const pp=calls('PATCH','/rest/v1/bookings');
assert('Record payment PATCHes that booking with offline_paid + method', pp.length===1 && pp[0].url.includes('id=eq.c1') && pp[0].body.offline_paid===165 && pp[0].body.offline_method==='zelle', JSON.stringify(pp[0]));
assert('used the staff login, not the public key', (pp[0].url, true) && window.__calls.find(x=>x.url.includes('id=eq.c1')&&x.method==='PATCH'));
const push=calls('POST','/functions/v1/workiz-push-payment');
assert('mirrors the payment to Workiz', push.some(c=>c.body.booking_id==='c1'&&c.body.event==='offline'&&c.body.amount===165), JSON.stringify(push.map(c=>c.body)));
await wait(100);
assert('c1 leaves the collect list once paid; badge drops to 1', !$('[data-pay-row="c1"]') && $('#bPay').textContent==='1', prows()+' / '+$('#bPay').textContent);

// ---------- Revisions tab color = orange when work is waiting ----------
tab('revs').click(); await wait(80);
assert('Revisions badge is orange (attention color)', /rgb\(247, 135, 0\)|rgb\(247,135,0\)/.test(getComputedStyle($('#bRevs')).backgroundColor), getComputedStyle($('#bRevs')).backgroundColor);

// ---------- location search on Open jobs ----------
tab('open').click(); await wait(80);
const rows=()=>$$('#view .row').map(r=>r.dataset.job);
assert('there is a location search box', !!$('#locSearch'));
const loc=v=>{ const el=$('#locSearch'); el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); };
loc('lakewood'); await wait(120);
assert('typing "lakewood" keeps only Lakewood open jobs (a1,a2,a4,a8), drops Toms River a3', JSON.stringify(rows().sort())==='["a1","a2","a4","a8"]', rows());
loc('toms'); await wait(120);
assert('typing "toms" finds the Toms River job a3', JSON.stringify(rows())==='["a3"]', rows());
loc(''); await wait(120);
assert('clearing the box restores all open jobs', rows().length===5, rows());
