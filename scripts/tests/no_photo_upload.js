// Test: the customer booking page no longer lets anyone upload a photo/video.
// The upload UI, state, handler, summary line, and submit field are all gone,
// and no copy invites a photo.
// Run: node scripts/tests/no_photo_upload.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','index-onepage.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

assert('no file input on the page', !/type="file"/.test(html));
assert('no uploadBlock function or calls', !/uploadBlock/.test(html));
assert('no mediaInput element', !/mediaInput/.test(html));
assert('no media state field', !/\bmedia:\s*\[\]/.test(html));
assert('no media sent in the submit payload', !/media:\s*state\.media/.test(html));
assert('no fileList / file-remove wiring', !/fileList/.test(html) && !/data-rm=/.test(html));
assert('no "Photos / video" summary row', !/Photos \/ video/.test(html));
assert('no copy inviting a photo upload', !/Snap a quick photo/i.test(html) && !/Add a photo/i.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
