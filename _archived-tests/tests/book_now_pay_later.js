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

// --- client: step list includes payment for Pesach OR off-season pay-now ---
assert('payment step added for Pesach or pay-now', /if\(isPesach\(\) \|\| state\.payNow\) s\.push\(\{id:'payment',label:'Confirm with card'\}\);/.test(html));
assert('Review button says pay-later off-season',
  /id==='review' \? \(isPesach\(\) \? 'Continue to payment →' : 'Book now — pay later'\)/.test(html));
assert('off-season Review places a no-deposit booking (pay-later path)',
  /if\(STEPS\[step\]\.id==='review' && !isPesach\(\)\)\{ await placeNoDeposit\(\); return; \}/.test(html));
assert('placeNoDeposit calls the book_no_deposit server action',
  /action:'book_no_deposit', booking:record/.test(html));
assert('placeNoDeposit does NOT send a card/payment_method',
  !/placeNoDeposit[\s\S]{0,800}payment_method/.test(html));
assert('off-season review shows a Pay-now (full price) button',
  /id="payNowBtn"[\s\S]{0,60}Pay now \(\$\{money\(total\(\)\)\}\)/.test(html));
assert('success screen switches to paid-in-full when payNow',
  /state\.payNow\s*\n?\s*\? `You’re <b>paid in full<\/b>/.test(html));

// --- client: pay-now charges full price via the setup action ---
assert('pay-now sends pay_in_full + full amount_cents to setup',
  /payInFull \? \{ pay_in_full:true, amount_cents: Math\.round\(total\(\)\*100\) \} : \{\}/.test(html));
assert('pay-now payment button shows the full amount',
  /state\.payNow \? `Pay \$\{money\(total\(\)\)\} & book`/.test(html));

// --- server: setup supports pay_in_full / full amount ---
assert('setup charges amount_cents when pay_in_full', /payInFull && Number\(b\.amount_cents\) > 0 \? Math\.round\(Number\(b\.amount_cents\)\) : DEPOSIT_CENTS/.test(sp));
assert('paid-in-full booking is marked paid_in_full', /\.\.\.\(payInFull \? \{ paid_in_full: true \} : \{\}\)/.test(sp));
assert('deposit_link accepts a full amount_cents for admin pay-now', /const linkCents = Number\(b\.amount_cents\) > 0 \? Math\.round\(Number\(b\.amount_cents\)\) : DEPOSIT_CENTS;/.test(sp));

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
