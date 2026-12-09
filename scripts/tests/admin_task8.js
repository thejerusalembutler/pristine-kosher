// Task 8 page checks: admin.html Operations Console (fixture: scripts/fixtures/admin.json)
const F=window.__fixture;
const calls=(m,s)=>window.__calls.filter(x=>x.method===m&&x.url.includes(s));
const tab=n=>$(`#tabs [data-tab="${n}"]`);
const chip=k=>$(`[data-chip="${k}"]`);
const txt=()=>$('#view').innerText;
await wait(500);
assert('console shown for staff, blocked box hidden', $('#app').style.display==='block' && $('#blocked').style.display==='none');
assert('asked the database whether this is a worker', calls('POST','/rpc/is_worker').length===1);

// ---- Open jobs ----
assert('Open jobs tab is the default', tab('open').classList.contains('on'));
const rows=()=>$$('#view .row').map(r=>r.dataset.job);
assert('default list: a1,a2,a3,a4,a8 (not filed a6, not declined a7, not done+unassigned a5)', JSON.stringify(rows().sort())==='["a1","a2","a3","a4","a8"]', rows());
assert('chip counts: All 5, Overdue 3, Today 1, Upcoming 1', chip('all').innerText.includes('5') && chip('overdue').innerText.includes('3') && chip('today').innerText.includes('1') && chip('upcoming').innerText.includes('1'), [...$$('.chip')].map(c=>c.innerText.replace(/\s+/g,' ')).join('|'));
const asg=k=>$(`[data-asg="${k}"]`);
assert('assignment chips: All jobs 5, Assigned 4, Not assigned 1', asg('all').innerText.includes('5') && asg('assigned').innerText.includes('4') && asg('unassigned').innerText.includes('1'), [...$$('[data-asg]')].map(c=>c.innerText.replace(/\s+/g,' ')).join('|'));
const groups=()=>$$('#view .group .ghead h3').map(h=>h.textContent);
assert('grouped by worker, alphabetical, Unassigned last', JSON.stringify(groups())==='["Avi Other","Moshe Test","Unassigned"]', groups());
assert('worker group shows phone link', !!$('[data-group="w1"] a[href^="tel:"]') && $('[data-group="w1"] a[href^="tel:"]').textContent.includes('732-555-0111'));
assert('worker group says how many overdue', $('[data-group="w1"] .ghead').innerText.includes('2 overdue'), $('[data-group="w1"] .ghead').innerText);
assert('overdue/today/upcoming labels', $('[data-job="a1"] .when').innerText.includes('Overdue') && $('[data-job="a2"] .when').innerText.includes('Today') && $('[data-job="a3"] .when').innerText.includes('Upcoming'));
assert('amount still owed shown (a1: 200-100=$100; a8: 300-50-100=$150)', $('[data-job="a1"]').innerText.includes('$100 still owed') && $('[data-job="a8"]').innerText.includes('$150 still owed'), $('[data-job="a8"]').innerText);
assert('row links to the dashboard booking', $('[data-job="a1"] a').getAttribute('href')==='dashboard.html#booking=a1');
assert('Open badge counts overdue (3)', $('#bOpen').textContent==='3');
chip('overdue').click(); await wait(50);
assert('Overdue filter: a1,a4,a8', JSON.stringify(rows().sort())==='["a1","a4","a8"]', rows());
chip('today').click(); await wait(50);
assert('Today filter: a2', JSON.stringify(rows())==='["a2"]', rows());
chip('upcoming').click(); await wait(50);
assert('Upcoming filter: a3', JSON.stringify(rows())==='["a3"]', rows());
chip('all').click(); await wait(30);
asg('unassigned').click(); await wait(50);
assert('Not assigned filter: a4 only (a5 hidden)', JSON.stringify(rows())==='["a4"]', rows());
assert('Not assigned: only the Unassigned group shows', JSON.stringify(groups())==='["Unassigned"]', groups());
$('#showDone').click(); await wait(50);
assert('Show Done-with-no-worker adds a5', JSON.stringify(rows().sort())==='["a4","a5"]', rows());
assert('a5 labelled Done in Workiz', $('[data-job="a5"]').innerText.includes('Done in Workiz'));
$('#showDone').click(); await wait(50);
asg('assigned').click(); await wait(50);
assert('Assigned filter: a1,a2,a3,a8 (no Unassigned group)', JSON.stringify(rows().sort())==='["a1","a2","a3","a8"]' && !groups().includes('Unassigned'), rows());
asg('all').click(); await wait(50);
assert('All jobs filter shows everything again', rows().length===5, rows());
// --- worker lens (top bar) narrows Open jobs; detailed behavior is in admin_task11.js ---
const lens=v=>{ const el=$('#workerLens'); el.value=v; el.dispatchEvent(new Event('change',{bubbles:true})); };
lens('w1'); await wait(80);
assert('lens Moshe: a1,a2,a8 and only his group', JSON.stringify(rows().sort())==='["a1","a2","a8"]' && JSON.stringify(groups())==='["Moshe Test"]', JSON.stringify([rows(),groups()]));
assert('time chips count only his jobs (All 3, Overdue 2, Today 1, Upcoming 0)', chip('all').innerText.includes('3') && chip('overdue').innerText.includes('2') && chip('today').innerText.includes('1') && chip('upcoming').innerText.includes('0'), [...$$('.chip')].map(c=>c.innerText.replace(/\s+/g,' ')).join('|'));
chip('overdue').click(); await wait(50);
assert('lens + Overdue combine: Moshe overdue = a1,a8', JSON.stringify(rows().sort())==='["a1","a8"]', rows());
lens(''); chip('all').click(); await wait(50);
assert('All workers + All open resets the list', rows().length===5, rows());

// ---- Revisions ----
tab('revs').click(); await wait(80);
assert('Revisions badge shows 2 unreviewed', $('#bRevs').textContent==='2');
const rv=()=>$$('#revList .rev').map(r=>r.dataset.rev);
assert('unreviewed list: r2 then r1 (newest first), not reviewed r3', JSON.stringify(rv())==='["r2","r1"]', rv());
const r1=$('[data-rev="r1"]');
assert('r1 shows flag, standard→charged, effect, note, worker, customer, job', r1.classList.contains('flagged') && r1.innerText.includes('standard $50 → charged $30') && r1.innerText.includes('−$20') && r1.innerText.includes('customer negotiated') && r1.innerText.includes('Moshe Test') && r1.innerText.includes('Overdue Olga') && r1.innerText.includes('#7001'), r1.innerText);
assert('workiz error shown prominently', !!r1.querySelector('.pill.bad') && r1.innerText.includes('Workiz not updated'));
const r2=$('[data-rev="r2"]');
assert('removal shows "was $50", not flagged, no Workiz warning', r2.innerText.includes('was $50') && !r2.classList.contains('flagged') && !r2.querySelector('.pill.bad'));
assert('note is HTML-escaped (no injected <b>)', !r2.querySelector('.note b') && r2.innerText.includes('<b>x</b>'));
assert('revision links to the job', r1.querySelector('a').getAttribute('href')==='dashboard.html#booking=a1');
$('[data-rf="flagged"]').click(); await wait(50);
assert('Flagged filter: r1 only', JSON.stringify(rv())==='["r1"]', rv());
$('[data-rf="all"]').click(); await wait(50);
assert('All filter shows 3 incl. reviewed r3 with its reviewer, no button', rv().length===3 && $('[data-rev="r3"]').innerText.includes('Reviewed by someone@x.com') && !$('[data-rev="r3"] [data-reviewed]'), rv());
$('[data-rf="unreviewed"]').click(); await wait(50);
$('[data-reviewed="r1"]').click(); await wait(300);
const pc=calls('PATCH','/rest/v1/job_revisions');
assert('Reviewed PATCHes that one revision with who + when', pc.length===1 && pc[0].url.includes('id=eq.r1') && !!pc[0].body.reviewed_at && pc[0].body.reviewed_by==='office@example.com', JSON.stringify(pc[0]));
assert('r1 leaves the unreviewed list; badge drops to 1', JSON.stringify(rv())==='["r2"]' && $('#bRevs').textContent==='1', rv());
$('[data-reviewed="r2"]').click(); await wait(300);
assert('all reviewed: empty message and badge hidden', $('#revList').innerText.includes('Nothing waiting for review') && $('#bRevs').classList.contains('zero'));

// ---- Workers ----
tab('workers').click(); await wait(80);
assert('Workers tab asks to pick a worker', txt().includes('Pick a worker'));
const sel=$('#wSel'); sel.value='w1'; sel.dispatchEvent(new Event('change',{bubbles:true})); await wait(300);
assert('earned = sum of w1 filed pay (51.25+40+40 = $131.25) and 3 filed', $('#wEarned').innerText==='$131.25' && $('.stats').innerText.toLowerCase().includes('jobs filed'), $('.stats').innerText);
assert('open count 3 (a1,a2,a8), 2 overdue', $('.stats').innerText.replace(/\s+/g,' ').includes('3 (2 overdue)'), $('.stats').innerText);
assert('rates prefilled 30 / 25', $('#rK').value==='30' && $('#rD').value==='25');
assert('today\'s jobs: a2 open and a6 filed with pay breakdown', !!$('[data-wjob="a2"]') && !!$('[data-wjob="a6"]') && $('[data-wjob="a6"]').innerText.includes('kitchen 60 min × $30/h = $30.00') && $('[data-wjob="a6"]').innerText.includes('gas $10.00') && $('[data-wjob="a6"]').innerText.includes('Zelle'), $('[data-wjob="a6"]')&&$('[data-wjob="a6"]').innerText);
assert('their changes listed (r1,r2) with Reviewed state', $$('#wRevs .rev').length===2);
// invalid rates are refused locally
$('#rK').value='-5'; $('#saveRates').click(); await wait(100);
assert('negative rate refused, no request', calls('PATCH','/rest/v1/workers').length===0 && $('#rateMsg').textContent.includes('between 0 and 500'));
$('#rK').value=''; $('#saveRates').click(); await wait(100);
assert('empty rate refused', calls('PATCH','/rest/v1/workers').length===0);
$('#rK').value='32.5'; $('#rD').value='27'; $('#saveRates').click(); await wait(300);
const wp=calls('PATCH','/rest/v1/workers');
assert('valid rates PATCH that worker', wp.length===1 && wp[0].url.includes('id=eq.w1') && wp[0].body.hourly_rate===32.5 && wp[0].body.drive_rate===27, JSON.stringify(wp[0]));
assert('saved message', $('#rateMsg').textContent.includes('Saved'));
assert('only the rates were sent (no other columns)', JSON.stringify(Object.keys(wp[0].body).sort())==='["drive_rate","hourly_rate"]');
// date change
const dt=$('#wDate'); dt.value='2020-03-01'; dt.dispatchEvent(new Event('change',{bubbles:true})); await wait(300);
assert('date change shows that day\'s jobs (a1)', !!$('[data-wjob="a1"]') && !$('[data-wjob="a2"]'));
// View worker link from Open jobs
tab('open').click(); await wait(50);
$('[data-openworker="w2"]').click(); await wait(300);
assert('"View worker →" jumps to Workers tab for w2', tab('workers').classList.contains('on') && $('#wSel').value==='w2');
assert('w2 earned = its one filed job c2 ($40.00)', $('#wEarned').innerText==='$40.00', $('#wEarned').innerText);
