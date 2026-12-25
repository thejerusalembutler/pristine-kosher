// LIVE Task 8 check as the staff TEST login. Expects one TEST job "TEST LiveAdmin" (today, TEST Worker, open)
// and one unreviewed revision on it (price differs -> flagged).
await wait(4000);
assert('live: console shown for staff', $('#app').style.display==='block' && $('#blocked').style.display==='none');
const job=$('[data-job]'); const mine=[...$$('[data-job]')].find(r=>r.innerText.includes('TEST LiveAdmin'));
assert('live: TEST job listed under TEST Worker as Today with $275 owed', !!mine && mine.closest('.group').querySelector('h3').textContent==='TEST Worker' && mine.querySelector('.when').innerText.includes('Today') && mine.innerText.includes('$275 still owed'), mine&&mine.innerText);
$('#tabs [data-tab="revs"]').click(); await wait(300);
const rv=[...$$('#revList .rev')].find(r=>r.innerText.includes('TEST LiveAdmin'));
assert('live: its revision shows flagged with note and TEST Worker', !!rv && rv.classList.contains('flagged') && rv.innerText.includes('live admin check note') && rv.innerText.includes('TEST Worker') && rv.innerText.includes('standard $50 → charged $30'), rv&&rv.innerText);
rv.querySelector('[data-reviewed]').click(); await wait(2500);
assert('live: after Reviewed it leaves the unreviewed list', ![...$$('#revList .rev')].some(r=>r.innerText.includes('live admin check note')));
$('#tabs [data-tab="workers"]').click(); await wait(200);
const s=$('#wSel'); s.value=[...s.options].find(o=>o.text==='TEST Worker').value; s.dispatchEvent(new Event('change',{bubbles:true})); await wait(2500);
assert('live: Workers tab loads TEST Worker with rates', $('#rK').value!=='' && $('#rD').value!=='' && $('#wEarned').innerText.startsWith('$'), $('.stats')&&$('.stats').innerText);
