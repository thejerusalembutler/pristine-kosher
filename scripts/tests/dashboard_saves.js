// Dashboard saves must use the STAFF login (not the public key) and must not claim success when the save is refused.
await wait(600);
const seen=[]; const real=window.fetch;
window.fetch=async(u,o={})=>{ seen.push({u:String(u),m:(o.method||'GET').toUpperCase(),a:(o.headers||{}).Authorization||(o.headers||{}).authorization,b:o.body}); return real(u,o); };
const patches=(t)=>seen.filter(s=>s.m==='PATCH'&&s.u.includes('/rest/v1/'+t));
localStorage.setItem('pk_staff_token','STAFFTOKEN');
// 1) assign
openBooking('d1'); await assignWorker('d1','w1'); await wait(200);
let p=patches('bookings').find(s=>s.b&&s.b.includes('assigned_worker_id'));
assert('assign saves with the staff login', !!p && p.a==='Bearer STAFFTOKEN', p&&p.a);
// 2) unassign
await unassign('d1'); await wait(200);
p=patches('bookings').filter(s=>s.b&&s.b.includes('"assigned_worker_id":null')).pop();
assert('unassign saves with the staff login', !!p && p.a==='Bearer STAFFTOKEN', p&&p.a);
// 3) confirm a booking
await setBooking('d4','confirmed'); await wait(200);
p=patches('bookings').find(s=>s.b&&s.b.includes('"status":"confirmed"'));
assert('confirm/decline saves with the staff login', !!p && p.a==='Bearer STAFFTOKEN', p&&p.a);
// 4) a refused save must be reported and rolled back
window.fetch=async(u,o={})=>((o.method||'GET').toUpperCase()==='PATCH' ? new Response('{"code":"42501"}',{status:401}) : real(u,o));
let alerted=''; window.alert=m=>{alerted=m;};
const before=bookings.find(b=>b.id==='d2').assignedWorkerId;
await assignWorker('d2','w1'); await wait(200);
assert('refused assign is rolled back on screen', bookings.find(b=>b.id==='d2').assignedWorkerId===before, bookings.find(b=>b.id==='d2').assignedWorkerId);
assert('and the user is told it did not save', /not saved|could not|couldn/i.test(alerted), alerted);
const st=bookings.find(b=>b.id==='d3').status;
await setBooking('d3','declined'); await wait(200);
assert('refused decline is rolled back too', bookings.find(b=>b.id==='d3').status===st, bookings.find(b=>b.id==='d3').status);
