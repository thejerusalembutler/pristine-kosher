// Test: turn a lead straight into a job (phone booking), and a "No deposit needed"
// option that books + pushes to Workiz without sending a deposit link.
// Run: node scripts/tests/lead_to_job.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name);
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- behavioral: bookFromLead maps a lead onto the pb form ---
let leads=[{lead_id:'L1', name:'Bonnie Charles', phone:'5166600809', email:'b@x.com',
  address:'50 E 28th St, New York, NY 10016, USA', size:'Large kitchen', requested_date:'2027-04-02', notes:'skeptical', follow_up_note:'called in'}];
let pb=null, tab='leads', rendered=false;
function pbBlank(){ return {customer_id:null,customer_name:'',phone:'',email:'',address:'',city:'',state:'',base:'counters',size:'medium',sink_count:1,island:'',island_count:1,addons:[],date:'',time:'',notes:'',discount:0,payMode:'deposit',last_price:null,last_date:null}; }
function renderPhoneBooking(){ rendered=true; }
eval(extract('splitAddress'));
eval(extract('bookFromLead'));

// splitAddress: pulls city + state out of a combined Google-style address
let a=splitAddress('1344 E 28th St, Brooklyn, NY 11210, USA');
assert('splitAddress pulls street', a.street==='1344 E 28th St', a.street);
assert('splitAddress pulls city', a.city==='Brooklyn', a.city);
assert('splitAddress pulls state', a.state==='NY', a.state);
let a2=splitAddress('just a freeform note');
assert('splitAddress keeps unparseable address in street', a2.street==='just a freeform note' && a2.city==='' && a2.state==='');

bookFromLead('L1');
assert('pre-fills the name', pb.customer_name==='Bonnie Charles', pb.customer_name);
assert('pre-fills phone/email + splits address into street/city/state',
  pb.phone==='5166600809' && pb.email==='b@x.com' && pb.address==='50 E 28th St' && pb.city==='New York' && pb.state==='NY',
  {addr:pb.address, city:pb.city, state:pb.state});
assert('maps size "Large kitchen" -> large', pb.size==='large', pb.size);
assert('carries the requested date', pb.date==='2027-04-02', pb.date);
assert('joins notes + follow-up note', pb.notes==='skeptical — called in', pb.notes);
assert('switches to the customers view so the booking renders', tab==='customers' && rendered===true);
bookFromLead('nope'); // unknown lead: no throw, no change
assert('unknown lead id is a no-op', pb.customer_name==='Bonnie Charles');

// --- static: No-deposit option ---
assert('pbBlank defaults payMode to deposit', /payMode:'deposit'/.test(html));
assert('a payment-mode dropdown is in the form', /data-pbf="payMode"/.test(html));
assert('dropdown offers deposit / none / full options', /value="deposit"[\s\S]{0,120}value="none"[\s\S]{0,160}value="full"/.test(html));
assert('changing payMode re-renders', /e\.target\.dataset\.pbf==='payMode'\)\{ pb\.payMode=e\.target\.value; renderPhoneBooking\(\);/.test(html));
assert('email required unless pay-later (payMode none)', /if\(pb\.payMode!=='none' && !pb\.email\)\{ msg\.textContent='Add an email/.test(html));
assert('pay-later (none) skips the link and returns early', /if\(pb\.payMode==='none'\)\{[\s\S]{0,320}no deposit\. Confirmation[\s\S]{0,160}return;/.test(html));
assert('full mode sends amount_cents on the pay link', /if\(full\) linkBody\.amount_cents=Math\.round\(pbFinal\(pb,pb\.date\)\*100\);/.test(html));

// --- static: the lead "Book" button + wiring ---
assert('each lead has a 📅 Book button', /class="leadBook" data-lead="\$\{esc\(l\.lead_id\)\}"/.test(html));
assert('Book button is wired to bookFromLead', /querySelectorAll\('\.leadBook'\)\.forEach\(b=>b\.addEventListener\('click',\(\)=>bookFromLead\(b\.dataset\.lead\)\)\)/.test(html));

// --- static: optional time slot on the booking form ---
assert('pbBlank includes an empty time', /date:'',time:'',notes/.test(html));
assert('an optional time input is in the form', /<input type="time" data-pbf="time"/.test(html));
assert('blank time shows the confirm-later hint', /Leave blank to confirm a time closer to the appointment\./.test(html));
assert('ticking a time re-renders', /e\.target\.dataset\.pbf==='time'\)\{ pb\.time=e\.target\.value; renderPhoneBooking\(\);/.test(html));
assert('time saved to time_slot (blank -> null)', /service_date:pb\.date, time_slot:pb\.time\|\|null/.test(html));

// --- static: no-deposit booking sends a customer confirmation text + email ---
assert('sendBookingConfirmation helper exists', /async function sendBookingConfirmation\(bookingId\)/.test(html));
assert('it calls send-sms with the confirmation action', /functions\/v1\/send-sms[\s\S]{0,120}action:'confirmation',booking_id:bookingId/.test(html));
assert('it calls send-email with the confirmation action', /functions\/v1\/send-email[\s\S]{0,120}action:'confirmation',booking_id:bookingId/.test(html));
assert('the pay-later booking path sends the confirmation', /if\(pb\.payMode==='none'\)\{\s*\n\s*await sendBookingConfirmation\(booking\.id\);/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
