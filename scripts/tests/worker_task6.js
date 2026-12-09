// Task 6 page checks (run with: python3 scripts/make_preview.py worker.html scripts/fixtures/worker.json /tmp/pv.html --test scripts/tests/worker_task6.js --run)
const F=window.__fixture, set=(el,v)=>{ el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); };
const card=id=>$(`.job[data-job="${id}"]`);
const tick=(c,on=true)=>c.querySelectorAll('.itemchk').forEach(x=>{ x.checked=on; x.dispatchEvent(new Event('change',{bubbles:true})); });
const pay=(c,m)=>c.querySelector(`[data-pay="${m}"]`).click();
const fileBtn=c=>c.querySelector('.donebtn');
await wait(300);

// header + list view
assert('earned header = filed pay (51.25 + 20)', $('#earned').textContent==='$71.25', $('#earned').textContent);
assert('list view shows all 3 jobs today', $$('.job').length===3, $$('.job').length);
assert('filed job shows badge with its earned pay', card('b3').innerText.includes('Filed') && card('b3').innerText.includes('$51.25'), card('b3').innerText);
assert('summary counts filed jobs 1/3', $('#daysum').innerText.includes('1/3'), $('#daysum').innerText);
assert('"All jobs today" button is selected by default', $('#viewbar [data-view="list"]').classList.contains('sel'));

// the form: disabled until complete, with a reason
const c=card('b1');
assert('File disabled on an empty form', fileBtn(c).disabled);
assert('reason says what is missing', c.querySelector('.reason').textContent.includes('tick every item') && c.querySelector('.reason').textContent.includes('kitchen minutes'), c.querySelector('.reason').textContent);
assert('there are NO gas or tolls boxes (pay is time only)', !c.querySelector('[data-f="gas"]') && !c.querySelector('[data-f="tolls"]') && !/\bgas\b|\btolls\b/i.test(c.innerText), c.innerText.slice(0,0));
assert('label says Driving to this job', c.innerText.includes('Driving to this job'));
assert('label says Money received — not including tip', c.innerText.includes('Money received — not including tip'));
assert('item rows show prices', c.innerText.includes('$265') && c.innerText.includes('$50'), '');
assert('to collect = 375 - 100 deposit = $275', c.querySelector('.toCollect').innerText.includes('$275'), c.querySelector('.toCollect').innerText);
tick(c); set(c.querySelector('[data-f="kitchen"]'),'60'); set(c.querySelector('[data-f="drive"]'),'15');
assert('still disabled: no payment method chosen', fileBtn(c).disabled && c.querySelector('.reason').textContent.includes('how they paid'));
pay(c,'cash'); set(c.querySelector('[data-f="cash"]'),'100');
assert('cash 100 does not cover 275 -> disabled', fileBtn(c).disabled);
assert('shows still owed after this $175', c.querySelector('.afterbal').textContent.includes('$175'), c.querySelector('.afterbal').textContent);
set(c.querySelector('[data-f="cash"]'),'275');
assert('cash 275 covers balance -> enabled', !fileBtn(c).disabled, c.querySelector('.reason').textContent);
assert('fully covered message', c.querySelector('.afterbal').textContent.includes('Fully covered'));
set(c.querySelector('[data-f="drive"]'),'');
assert('blank driving blocks filing', fileBtn(c).disabled);
set(c.querySelector('[data-f="drive"]'),'0');
assert('driving 0 is allowed', !fileBtn(c).disabled);
set(c.querySelector('[data-f="drive"]'),'15');
// "Didn't pay yet" still files
set(c.querySelector('[data-f="cash"]'),''); pay(c,'unpaid');
assert('Didn\'t pay yet files even with no cash', !fileBtn(c).disabled);
assert('button text says customer didn\'t pay yet', fileBtn(c).textContent.includes('didn’t pay yet'), fileBtn(c).textContent);
pay(c,'cash'); set(c.querySelector('[data-f="cash"]'),'275');

// typed values survive switching views
$('#viewbar [data-view="one"]').click(); await wait(100);
assert('one-at-a-time shows a single card', $$('.job').length===1, $$('.job').length);
assert('one-view starts on first open job (Job 2 of 3)', $('.jobnav .mid').innerText.includes('Job 2 of 3'), $('.jobnav .mid').innerText);
assert('view choice saved', localStorage.getItem('pk_worker_view')==='one');
assert('typed kitchen minutes survived the view switch', $('[data-f="kitchen"]').value==='60', $('[data-f="kitchen"]').value);
assert('typed items stayed ticked', $$('.itemchk:checked').length===4, $$('.itemchk:checked').length);
$('[data-nav="1"]').click(); await wait(50);
assert('Next goes to job 3', $('.jobnav .mid').innerText.includes('Job 3 of 3') && $$('.job[data-job="b2"]').length===1);
$('[data-nav="-1"]').click(); await wait(50);

// server says "incomplete" -> shown to the worker, job stays open
F.functions['job-file']={__status:400,body:{ok:false,missing:['kitchen_min','cash_received']}};
fileBtn(card('b1')).click(); await wait(200);
assert('server missing list is shown', card('b1').querySelector('.fileerr').innerText.includes('kitchen minutes') && card('b1').querySelector('.fileerr').innerText.includes('money received'), card('b1').querySelector('.fileerr').innerText);
assert('job still open after rejection', !!card('b1') && !card('b1').classList.contains('filedcard'));

// success -> request body + celebration
F.functions['job-file']={ok:true,pay:{payKitchen:30,payDrive:6.25,payTotal:51.25},earnedTotal:122.5};
const row=F.tables.bookings.find(x=>x.id==='b1'); Object.assign(row,{filed_at:'2026-01-01T00:00:00Z',pay_total:51.25,payment_method:'cash',cash_collected:275}); // what the server would have saved
const before=window.__calls.length;
fileBtn(card('b1')).click(); await wait(2600);
const call=window.__calls.slice(before).find(x=>x.url.includes('/functions/v1/job-file'));
assert('File calls job-file with action file', !!call && call.body.action==='file' && call.body.booking_id==='b1');
const fm=call&&call.body.form||{};
assert('form carries minutes, cash, method — and no gas/tolls', fm.kitchen_min===60 && fm.drive_min===15 && fm.cash_received===275 && fm.pay_method==='cash' && !('gas' in fm) && !('tolls' in fm), JSON.stringify(fm));
assert('form carries every catalog item key', ['counters:standard','island:large','addon:stovetop','addon:oven'].every(k=>fm.items_done.includes(k)), JSON.stringify(fm.items_done));
const cel=$('#celebrate');
assert('celebration is showing', cel.classList.contains('show'));
assert('celebration says you earned $51.25 on this job', cel.innerText.includes('You earned $51.25 on this job!'), cel.innerText);
assert('celebration count-up ends at $122.50 total', $('#owedCount').textContent==='$122.50', $('#owedCount').textContent);
assert('celebration has balloons and confetti', cel.querySelectorAll('.balloon').length>=10 && cel.querySelectorAll('.confetti').length>=20);
assert('header earned updated to $122.50', $('#earned').textContent==='$122.50', $('#earned').textContent);
cel.click(); await wait(100);
assert('tap dismisses the celebration', !cel.classList.contains('show'));
assert('one-view moved on to the next open job', $('.jobnav .mid').innerText.includes('Job 3 of 3'), $('.jobnav .mid').innerText);

// undo
F.functions['job-file']={ok:true,earnedTotal:71.25};
Object.assign(row,{filed_at:null,pay_total:null});
$('[data-nav="-1"]').click(); await wait(50);
$('[data-undo="b1"]').click(); await wait(300);
assert('undo calls job-file undo', window.__calls.some(x=>x.url.includes('job-file')&&x.body&&x.body.action==='undo'));
assert('undo puts earned back', $('#earned').textContent==='$71.25', $('#earned').textContent);
