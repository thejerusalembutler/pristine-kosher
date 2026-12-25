// A logged-in WORKER opening admin.html must see a blocked message and load no data.
await wait(500);
assert('blocked message shown', $('#blocked').style.display==='block');
assert('console hidden', $('#app').style.display==='none');
const dataCalls=window.__calls.filter(c=>c.url.includes('/rest/v1/')&&!c.url.includes('/rpc/'));
assert('no bookings/workers/revisions requested', dataCalls.length===0, JSON.stringify(dataCalls.map(c=>c.url)));
