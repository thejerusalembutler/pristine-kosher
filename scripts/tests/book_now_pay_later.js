// Test: off-season (non March/April) self-bookings are "book now, pay later" —
// no card step, no charge. Pesach (Mar–Apr) still takes the $100 deposit.
// Covers the customer page (index-onepage.html) + the server action (stripe-pay).
// Run: node scripts/tests/book_now_pay_later.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const html=fs.readFileSync(path.join(root,'index-onepage.html'),'utf8');
const sp=fs.readFileSync(path.join(root,'supabase','functions','stripe-pay','index.ts'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- client: step list skips payment off-season ---
assert('payment step only added for Pesach', /if\(isPesach\(\)\) s\.push\(\{id:'payment',label:'Confirm with card'\}\);/.test(html));
assert('Review button says pay-later off-season',
  /id==='review' \? \(isPesach\(\) \? 'Continue to payment →' : 'Book now — pay later'\)/.test(html));
assert('off-season Review places a no-deposit booking',
  /if\(STEPS\[step\]\.id==='review' && !isPesach\(\)\)\{ await placeNoDeposit\(\); return; \}/.test(html));
assert('placeNoDeposit calls the book_no_deposit server action',
  /action:'book_no_deposit', booking:record/.test(html));
assert('placeNoDeposit does NOT send a card/payment_method',
  !/placeNoDeposit[\s\S]{0,800}payment_method/.test(html));
assert('review copy switches to no-deposit off-season',
  /No deposit needed — <b>book now, pay later<\/b>/.test(html));
assert('success screen switches to no-deposit off-season',
  /Your booking is confirmed — <b>no deposit needed<\/b>/.test(html));

// --- server: book_no_deposit action ---
assert('stripe-pay handles book_no_deposit', /if \(b\.action === "book_no_deposit"\)/.test(sp));
assert('book_no_deposit creates booking with deposit_paid 0 / status none',
  /deposit_paid: 0, deposit_status: "none"/.test(sp));
assert('book_no_deposit never charges (no payment_intents in that block)',
  !/book_no_deposit"[\s\S]{0,900}payment_intents/.test(sp));
assert('book_no_deposit still sends staff alert + customer confirmation',
  /book_no_deposit"[\s\S]{0,1200}action: "staff_alert"[\s\S]{0,600}action: "confirmation"/.test(sp));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
