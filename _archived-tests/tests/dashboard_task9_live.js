// LIVE Task 9: staff dashboard against the real backend. Expects TEST job "TEST DashAdj": estimate 375, deposit 100, -$50 on-site change -> owes $225.
await wait(5000);
const b=bookings.find(x=>x.name==='TEST DashAdj'); assert('live: TEST job loaded', !!b);
openBooking(b.id);
const d=()=>$('#drawer').innerText.replace(/\s+/g,' ');
assert('live: dashboard says Changed on site −$50 → total $325', d().includes('Changed on site −$50 → total $325'), d());
assert('live: dashboard Remaining is $225, same as the worker\'s "to collect"', d().includes('Remaining $225') && $('#chargeAmt-'+b.id).value==='225', d());
assert('live: badge counts unreviewed changes', !$('#revBadge').hidden && +$('#revBadge').textContent>=1, $('#revBadge').outerHTML);
document.getElementById('offAmt-'+b.id).value='225';
await recordOffline(b.id); await wait(2500);
assert('live: after paying the remainder the dashboard says Fully paid', d().includes('Fully paid'), d());
