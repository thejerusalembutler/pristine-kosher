// LIVE: admin Payments-to-collect records a payment on a filed-but-unpaid TEST job.
await wait(5000);
$('#tabs [data-tab="pay"]').click(); await wait(400);
const row=[...$$('[data-pay-row]')].find(r=>r.innerText.includes('TEST CollectLive'));
assert('live: the unpaid TEST job is listed to collect', !!row, $('#view').innerText.slice(0,300));
assert('live: it shows the right owed amount ($275 = 375-100 deposit)', row.innerText.includes('$275'), row.innerText);
row.querySelector('[data-rec-method]').value='zelle';
row.querySelector('[data-rec-amount]').value='275';
row.querySelector('[data-rec-go]').click(); await wait(3000);
assert('live: it leaves the collect list after recording', ![...$$('[data-pay-row]')].some(r=>r.innerText.includes('TEST CollectLive')));
