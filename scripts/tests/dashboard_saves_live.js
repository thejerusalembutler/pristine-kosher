await wait(5000);
const b=bookings.find(x=>x.name==='TEST SaveFix'); assert('live: TEST booking loaded', !!b);
const w=workersData.find(x=>x.name==='TEST Worker'); assert('live: TEST Worker loaded', !!w);
await assignWorker(b.id,w.id); await wait(1500);
await setBooking(b.id,'confirmed'); await wait(1500);
assert('live: screen still shows assigned + confirmed (nothing rolled back)', bookings.find(x=>x.id===b.id).assignedWorkerId===w.id && bookings.find(x=>x.id===b.id).status==='confirmed');
