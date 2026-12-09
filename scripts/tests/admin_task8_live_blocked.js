// LIVE: the TEST *worker* login opens admin.html -> blocked, and the database would refuse the data anyway.
await wait(3000);
assert('live: worker sees the blocked message', $('#blocked').style.display==='block' && $('#app').style.display==='none');
const reads=window.__calls.filter(c=>c.url.includes('/rest/v1/')&&!c.url.includes('/rpc/'));
assert('live: no data requested by the page', reads.length===0, JSON.stringify(reads.map(c=>c.url)));
