// Test: a NEW website abandoned-cart lead alerts on-duty staff (via push-notify),
// once (not on every form-step update), and only for website leads. Plus the admin
// app deep-links #leads / #messages from a tapped notification.
// Run: node scripts/tests/lead_alert.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const cap=fs.readFileSync(path.join(root,'supabase','functions','capture-lead','index.ts'),'utf8');
const pn=fs.readFileSync(path.join(root,'supabase','functions','push-notify','index.ts'),'utf8');
const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');
const html=fs.readFileSync(path.join(root,'admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// capture-lead: alert ONCE on first appearance, website-only, fire-and-forget
assert('checks if the lead_id already exists (to alert only once)', /select\("lead_id"\)\.eq\("lead_id", lead_id\)\.maybeSingle\(\)/.test(cap));
assert('computes isNew from existing', /const isNew = !existing;/.test(cap));
assert('alerts only when new AND website AND not dismissed', /if \(isNew && src === "website" && \(row\.status \?\? "open"\) !== "dismissed"/.test(cap));
assert('calls push-notify with kind:lead', /fetch\(`\$\{FN_BASE\}\/push-notify`[\s\S]{0,200}kind: "lead"/.test(cap));
assert('lead alert is fire-and-forget', /push-notify`[\s\S]{0,260}\.catch\(\(\) => \{\}\)/.test(cap));

// push-notify: phrases lead vs text differently and deep-links #leads
assert('push-notify recognizes kind:lead', /const isLead = input\.kind === "lead";/.test(pn));
assert('lead push deep-links to #leads', /url: isLead \? "\/admin\.html#leads" : "\/admin\.html#messages"/.test(pn));
assert('lead SMS body phrased for a lead', /New Pristine lead \u2014 \$\{who\}: \$\{preview\}/.test(pn));

// sw.js already opens data.url (covered elsewhere); admin.html honors the hash
assert('applyHashTab maps #messages/#leads to a tab', /function applyHashTab\(\)\{[\s\S]{0,160}h==='messages'\|\|h==='leads'\) tab=h;/.test(html));
assert('start() applies the hash tab', /applyHashTab\(\);\s*\n\s*await loadAll\(\); render\(\);/.test(html));
assert('hashchange switches tabs live', /addEventListener\('hashchange'[\s\S]{0,200}applyHashTab\(\);/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
