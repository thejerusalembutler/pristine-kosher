// Task 9 page checks: dashboard shows on-site price changes, refund-due flag, review badge, and opens a booking from a link.
await wait(600);
const drawer=()=>$('#drawer').innerText.replace(/\s+/g,' ');
// --- unreviewed badge + menu link ---
assert('Operations link goes to admin.html', $('#adminLink').getAttribute('href')==='admin.html');
assert('badge shows 2 unreviewed changes (not the reviewed one)', !$('#revBadge').hidden && $('#revBadge').textContent==='2', $('#revBadge').outerHTML);
// --- d1: card on file, -$50 on site, deposit 100 -> total 325, remaining 225 ---
openBooking('d1');
assert('d1 shows "Changed on site −$50 → total $325"', drawer().includes('Changed on site −$50 → total $325'), drawer());
assert('d1 remaining is $225 (matches the worker\'s "to collect")', drawer().includes('Remaining $225') && $('#chargeAmt-d1').value==='225', drawer());
assert('d1 no refund flag', !$('#drawer .refundflag'));
// --- d2: paid 255 but total now 175 -> refund $80, no charge button ---
openBooking('d2');
assert('d2 flags Refund due $80', !!$('#drawer .refundflag') && drawer().includes('Refund due $80'), drawer());
assert('d2 says nothing is refunded automatically', drawer().includes('nothing is refunded automatically'));
assert('d2 has no Charge card button and is marked fully paid', !$('#chargeAmt-d2') && drawer().includes('Fully paid'));
assert('d2 never made a refund call', !window.__calls.some(c=>/refund/i.test(c.url)||(c.body&&/refund/i.test(JSON.stringify(c.body)))));
// --- d3: no card at all, still gets the adjustment + refund rows ---
openBooking('d3');
assert('d3 (no card) shows card None, change on site and refund $30', drawer().includes('None') && drawer().includes('Changed on site −$30 → total $75') && drawer().includes('Refund due $30'), drawer());
// --- d4: untouched job shows neither ---
openBooking('d4');
assert('d4 shows no site-change row and no refund', !drawer().includes('Changed on site') && !$('#drawer .refundflag') && drawer().includes('Remaining $5'), drawer());
// --- d5: total can\'t go below zero ---
openBooking('d5');
assert('d5 total clamps at $0, refund = everything paid ($100)', drawer().includes('→ total $0') && drawer().includes('Refund due $100'), drawer());
// --- open from a link ---
closeDrawer();
openedFromHash=null; location.hash='#booking=d2'; await wait(300);
assert('#booking=<id> opens that booking', drawer().includes('Refund Rina'), drawer());
closeDrawer(); openedFromHash=null; location.hash='#booking=does-not-exist'; await wait(300);
assert('unknown id: no crash, drawer stays closed', !$('#drawer').classList.contains('open'));
openedFromHash=null; location.hash='#booking=d1'; await loadBookings(); await wait(300);
assert('opens after a (re)load too', drawer().includes('Card Carla'), drawer());
await loadBookings(); await wait(200);
openBooking('d2'); await loadBookings(); await wait(200);
assert('reloading does not re-open d1 over what you are looking at', drawer().includes('Refund Rina'), drawer());
