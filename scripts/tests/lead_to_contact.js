// Test: "any contact who gives us a name is ours forever."
// A NAMED lead becomes a permanent customer the moment it's captured (match on
// phone digits so we never duplicate; fill blanks on a known customer, never
// clobber). Nameless leads (spam/robots/tests) are NOT saved. Plus the admin
// Leads tab has a 🗑 Junk button that permanently deletes a junk lead.
// Run: node scripts/tests/lead_to_contact.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const cap=fs.readFileSync(path.join(root,'supabase','functions','capture-lead','index.ts'),'utf8');
const html=fs.readFileSync(path.join(root,'admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- capture-lead: named lead -> customer ---
assert('only saves a contact when the lead has a NAME (spam guard)',
  /const name = row\.name as string \| null;\s*\n\s*if \(name && \(phone \|\| email\)\)/.test(cap));
assert('normalizes phone to digits (drops leading US 1)',
  /\.replace\(\/\[\^0-9\]\/g, ""\)\.replace\(\/\^1\(\\d\{10\}\)\$\/, "\$1"\)/.test(cap));
assert('looks up an existing customer by phone or 2nd phone',
  /from\("customers"\)[\s\S]{0,160}\.or\(`phone\.ilike[\s\S]{0,60}phone2\.ilike/.test(cap));
assert('matches on exact normalized digits (not just the ilike prefilter)',
  /norm\(c\.phone\) === digits \|\| norm\(c\.phone2\) === digits/.test(cap));
assert('known customer: only fills blanks, never clobbers',
  /if \(email && !match\.email && !match\.secondary_email\) patch\.email = email;/.test(cap)
  && /if \(row\.address && !match\.address\) patch\.address = row\.address;/.test(cap));
assert('only writes an update when there is something to fill',
  /if \(Object\.keys\(patch\)\.length\) \{\s*\n\s*await sb\.from\("customers"\)\.update\(patch\)/.test(cap));
assert('new person is inserted as a customer with source lead:*',
  /await sb\.from\("customers"\)\.insert\(\{[\s\S]{0,160}source: `lead:\$\{\(row\.source as string\) \|\| "website"\}`/.test(cap));
assert('contact-saving is fire-and-forget (never blocks lead capture)',
  /\} catch \(_\) \{ \/\* never block lead capture on contact-saving \*\/ \}/.test(cap));

// --- admin Leads tab: 🗑 Junk delete ---
assert('each lead has a 🗑 Junk button', /class="leadJunk" data-lead="\$\{esc\(l\.lead_id\)\}"/.test(html));
assert('Junk button is wired to deleteLead', /querySelectorAll\('\.leadJunk'\)\.forEach\(b=>b\.addEventListener\('click',\(\)=>deleteLead\(b\.dataset\.lead\)\)\)/.test(html));
assert('deleteLead permanently DELETEs the booking_leads row', /async function deleteLead\(leadId\)\{[\s\S]{0,260}booking_leads\?lead_id=eq\.\$\{encodeURIComponent\(leadId\)\}`,\{\s*\n?\s*method:'DELETE'/.test(html));
assert('deleteLead confirms first (destructive)', /confirm\('Delete this junk lead for good\? This cannot be undone\.'\)/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
