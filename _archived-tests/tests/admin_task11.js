// Task 11: worker lens moved to a top bar that filters EVERY tab; Open-jobs filters in two labelled rows.
const F=window.__fixture;
const tab=n=>$(`#tabs [data-tab="${n}"]`);
const rows=()=>$$('#view .row').map(r=>r.dataset.job);
const prows=()=>$$('#view [data-pay-row]').map(r=>r.dataset.payRow);
const rv=()=>$$('#revList .rev').map(r=>r.dataset.rev);
await wait(500);

// ---------- the worker lens lives in its own top bar, above the tabs ----------
const lens=$('#workerLens');
assert('there is a worker lens ABOVE the tabs', !!lens && !!(lens.compareDocumentPosition($('#tabs'))&Node.DOCUMENT_POSITION_FOLLOWING), lens&&lens.outerHTML.slice(0,80));
assert('lens defaults to All workers', lens.value==='', lens.value);
assert('lens lists every worker with a name', [...lens.options].map(o=>o.text).join('|').includes('Moshe Test') && [...lens.options].map(o=>o.text).join('|').includes('Avi Other'));
// it is NOT duplicated inside the Open-jobs filter rows any more
assert('no second worker dropdown inside Open jobs', !$('#wFilter'));

// ---------- Open jobs: two labelled rows, one straight line each ----------
assert('a "When" row with the 4 time chips', /when/i.test($('#view').innerText) && !!$('[data-chip="all"]') && !!$('[data-chip="overdue"]') && !!$('[data-chip="today"]') && !!$('[data-chip="upcoming"]'));
assert('an "Assignment" row with the 3 assignment chips', /assignment/i.test($('#view').innerText) && !!$('[data-asg="all"]') && !!$('[data-asg="assigned"]') && !!$('[data-asg="unassigned"]'));
// the two chip rows are separate .chiprow containers, each on its own line
assert('time chips and assignment chips are in different rows', $('[data-chip="all"]').closest('.chiprow')!==$('[data-asg="all"]').closest('.chiprow') && !!$('[data-chip="all"]').closest('.chiprow'));
assert('location search is still present', !!$('#locSearch'));

// ---------- picking a worker in the lens narrows the OPEN tab ----------
const pick=v=>{ lens.value=v; lens.dispatchEvent(new Event('change',{bubbles:true})); };
pick('w1'); await wait(100);
assert('Open jobs now shows only Moshe\'s jobs (a1,a2,a8)', JSON.stringify(rows().sort())==='["a1","a2","a8"]', rows());
assert('time-chip counts reflect just this worker (All 3)', $('[data-chip="all"]').innerText.includes('3'), $('[data-chip="all"]').innerText);
assert('the Assignment row is hidden/disabled while a worker is picked', !$('[data-asg="assigned"]') || $('[data-asg="assigned"]').closest('.chiprow').hasAttribute('hidden'), 'assignment row still interactive');

// ---------- the SAME lens narrows Payments to collect ----------
tab('pay').click(); await wait(100);
assert('Payments shows only Moshe\'s owing job (c1, not c2 which is Avi\'s)', JSON.stringify(prows())==='["c1"]', prows());
// ---------- and Revisions ----------
tab('revs').click(); await wait(100);
$('[data-rf="all"]').click(); await wait(60);
assert('Revisions shows only Moshe\'s changes (r1,r2 — not r3 which is Avi\'s)', JSON.stringify(rv().sort())==='["r1","r2"]', rv());

// ---------- switch to Avi, everything follows ----------
pick('w2'); await wait(100);
assert('still on the Revisions tab, now Avi\'s change r3', JSON.stringify(rv())==='["r3"]', rv());
tab('open').click(); await wait(80);
assert('Open jobs now Avi\'s a3 only', JSON.stringify(rows())==='["a3"]', rows());
tab('pay').click(); await wait(80);
assert('Payments now Avi\'s c2 only', JSON.stringify(prows())==='["c2"]', prows());

// ---------- back to all workers ----------
pick(''); await wait(80);
tab('open').click(); await wait(80);
assert('All workers restores everything (5 open)', rows().length===5, rows());
assert('Assignment row is back when no worker is picked', !!$('[data-asg="assigned"]') && !$('[data-asg="assigned"]').closest('.chiprow').hasAttribute('hidden'));

// the Workers tab (rates/earnings) still has its OWN picker, independent of the lens
tab('workers').click(); await wait(80);
assert('Workers tab keeps its own worker <select>', !!$('#wSel'));
