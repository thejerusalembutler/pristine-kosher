// index-onepage.html: card is charged FIRST and the server creates the booking (no direct insert from the page).
const calls=(m,s)=>window.__calls.filter(c=>(!m||c.method===m)&&c.url.includes(s));
await wait(300);
assert('page starts at step 1 of 8', document.body.innerText.toUpperCase().includes('STEP 1 OF 8'), document.body.innerText.slice(0,120));
// fill the whole form through the page's own state, then render every step to be sure none crash
Object.assign(state,{market:'Lakewood, NJ',base:'counters',size:'medium',island:'large',addons:['stovetop','oven'],date:new Date(Date.now()+864e5*3).toISOString().slice(0,10),flex:'exact',time:'09:00',
  name:'TEST Booker',phone:'555-0100',email:'t@example.com',address:'1 Test St, Lakewood, NJ',notes:'side door',referral:'google'});
for(let i=0;i<STEPS.length;i++){ step=i; render(); await wait(60); }
assert('every step renders (8 steps)', STEPS.length===8 && document.body.innerText.length>200, STEPS.length);
assert('estimate: medium 265 + large island 50 + stovetop 50 + oven 10 = $375', total()===375, total());
// fake Stripe so we can press the real button
let pmCalls=0;
stripe={createPaymentMethod:async()=>{pmCalls++;return {paymentMethod:{id:'pm_test'}};},elements:()=>({create:()=>({mount(){},on(){}})})};
step=STEPS.length-1; render(); await wait(100);
cardElement={};
$('#next').click(); await wait(900);
const insert=calls('POST','/rest/v1/bookings');
assert('the page never inserts a booking itself', insert.length===0, JSON.stringify(insert.map(c=>c.url)));
const sp=calls('POST','/functions/v1/stripe-pay');
assert('stripe-pay called once with action setup', sp.length===1 && sp[0].body.action==='setup', JSON.stringify(sp.map(c=>c.body&&c.body.action)));
const rec=sp[0].body.booking;
assert('whole booking record sent to the server with a client id', !!rec && !!rec.id && rec.customer_name==='TEST Booker' && rec.market==='Lakewood, NJ' && rec.estimate===375, JSON.stringify(rec));
assert('medium is sent as "standard" (what the back end knows)', rec.size==='standard', rec.size);
assert('no legacy booking_id sent', !('booking_id' in sp[0].body));
assert('card token sent, not card details', sp[0].body.payment_method==='pm_test' && !JSON.stringify(sp[0].body).includes('4242'));
assert('confirmation email + Workiz push fired for that id', calls('POST','/functions/v1/send-email').some(c=>c.body.booking_id===rec.id) && calls('POST','/functions/v1/workiz-push-job').some(c=>c.body.booking_id===rec.id));
assert('thank-you screen shown', document.body.innerText.includes('Thanks, TEST'), document.body.innerText.slice(0,200));
