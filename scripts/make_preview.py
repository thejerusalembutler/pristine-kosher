#!/usr/bin/env python3
"""Preview/test any page with a faked network (no login, no real data).

  make_preview.py <page.html> <fixture.json> <out.html> [--test test.js] [--run] [--token JWT]
  (--token: LIVE mode — no fake network; the page talks to the real backend logged in with that token.
   The fixture argument is ignored, pass "-".)

- Injects a stub for fetch() + fake login tokens at the top of <head>.
- fixture.json: {"user":{...}, "tables":{"bookings":[...],...}, "functions":{"job-file":{...}}}
  The string "TODAY" anywhere in the fixture is replaced by today's date (YYYY-MM-DD).
  GET /rest/v1/<table> understands eq/neq/is.null/not.is.null/in/gt/gte/lt/lte filters, order and limit.
  PATCH/POST /rest/v1/<table> change the in-memory rows. POST /functions/v1/<name> returns fixture.functions[name].
  Every call is recorded in window.__calls.
- --test: a JS file run in the page after load. It gets (assert, wait, $, $$) and may be async.
  Results are written into <pre id="__selftest">.
- --run: open the result in headless Chrome and print the test results (exit 1 on any FAIL).
"""
import json, sys, datetime, subprocess, re, os

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

STUB = r"""
<script>
(function(){
  const F = __FIXTURE__;
  try{ localStorage.setItem('pk_worker_token','preview'); localStorage.setItem('pk_staff_token','preview'); }catch(e){}
  window.__calls = [];
  window.__fixture = F;
  const tables = F.tables || {};
  const json = (body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
  const cmp = (a,b)=>{ const na=Number(a), nb=Number(b); return (!isNaN(na)&&!isNaN(nb)&&a!==''&&b!=='')?na-nb:String(a).localeCompare(String(b)); };
  function match(row,k,v){
    const x=row[k];
    if(v.startsWith('eq.')) return String(x)===v.slice(3);
    if(v.startsWith('neq.')) return String(x)!==v.slice(4);
    if(v==='is.null') return x===null||x===undefined;
    if(v==='not.is.null') return x!==null&&x!==undefined;
    if(v==='is.true') return x===true; if(v==='is.false') return x===false;
    if(v.startsWith('in.(')) return v.slice(4,-1).split(',').includes(String(x));
    if(v.startsWith('gte.')) return x!=null&&cmp(x,v.slice(4))>=0;
    if(v.startsWith('gt.')) return x!=null&&cmp(x,v.slice(3))>0;
    if(v.startsWith('lte.')) return x!=null&&cmp(x,v.slice(4))<=0;
    if(v.startsWith('lt.')) return x!=null&&cmp(x,v.slice(3))<0;
    return true;
  }
  function select(table,u){
    let rows=(tables[table]||[]).slice();
    u.searchParams.forEach((v,k)=>{ if(['select','order','limit','offset'].includes(k)) return; rows=rows.filter(r=>match(r,k,v)); });
    const ord=u.searchParams.get('order');
    if(ord) ord.split(',').reverse().forEach(o=>{ const [c,d]=o.split('.'); rows.sort((a,b)=>(d==='desc'?-1:1)*cmp(a[c]??'',b[c]??'')); });
    const lim=u.searchParams.get('limit'); if(lim) rows=rows.slice(0,+lim);
    return rows;
  }
  window.fetch = async function(url,opts={}){
    const u=new URL(url,location.href), method=(opts.method||'GET').toUpperCase();
    let body=null; try{ body=opts.body?JSON.parse(opts.body):null }catch(e){}
    window.__calls.push({url:String(url),method,body});
    if(u.pathname.endsWith('/auth/v1/user')) return json(F.user||{id:'u1',email:'preview@example.com'});
    if(u.pathname.endsWith('/auth/v1/token')) return json({access_token:'preview'});
    if(u.pathname.includes('/rest/v1/rpc/')){ const fn=u.pathname.split('/rpc/')[1]; return json((F.rpc||{})[fn]??false); }
    let m=u.pathname.match(/\/rest\/v1\/([^/]+)/);
    if(m){
      const t=m[1];
      if(method==='GET') return json(select(t,u));
      if(method==='PATCH'){ const rows=select(t,u); rows.forEach(r=>Object.assign(r,body||{})); return json(rows); }
      if(method==='POST'){ const row=Object.assign({id:'new-'+Math.random().toString(36).slice(2)},body); (tables[t]=tables[t]||[]).push(row); return json([row],201); }
      if(method==='DELETE'){ const rows=select(t,u); tables[t]=(tables[t]||[]).filter(r=>!rows.includes(r)); return json([]); }
    }
    m=u.pathname.match(/\/functions\/v1\/([^/]+)/);
    if(m){ let r=(F.functions||{})[m[1]]; if(Array.isArray(r)) r=r.length>1?r.shift():r[0];
      if(r && r.__status) return json(r.body||{},r.__status);
      return json(r||{ok:true}); }
    return json({});
  };
  __TEST__
})();
</script>
"""

TESTRUN = r"""
window.addEventListener('load',function(){ setTimeout(async function(){
  const out=[]; let fails=0;
  const assert=(name,cond,detail)=>{ if(cond) out.push('PASS: '+name); else { fails++; out.push('FAIL: '+name+(detail!==undefined?'  ('+detail+')':'')); } };
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
  try{ await (async function(assert,wait,$,$$){ __TESTBODY__ })(assert,wait,$,$$); }
  catch(e){ fails++; out.push('FAIL: test crashed: '+e+' '+(e&&e.stack||'')); }
  out.push('== '+(out.filter(x=>x.startsWith('PASS')).length)+' passed, '+fails+' failed');
  const pre=document.createElement('pre'); pre.id='__selftest'; pre.textContent=out.join('\n'); document.body.appendChild(pre);
},900); });
"""

def main():
    a = [x for x in sys.argv[1:] if not x.startswith('--')]
    page, fixture, out = a[0], a[1], a[2]
    test = sys.argv[sys.argv.index('--test')+1] if '--test' in sys.argv else None
    if test: a = [x for x in a if x != test]
    html = open(page).read()
    live = sys.argv[sys.argv.index('--token')+1] if '--token' in sys.argv else None
    if live: a = [x for x in a if x != live]
    fx = '{}' if live else open(fixture).read().replace('TODAY', datetime.date.today().isoformat())
    json.loads(fx)
    testjs = ''
    if test:
        testjs = TESTRUN.replace('__TESTBODY__', open(test).read())
    stub = STUB.replace('__FIXTURE__', fx).replace('__TEST__', testjs)
    if live:  # real network: drop the fetch stub, keep fake-nothing; just set the tokens and run the test
        stub = ("<script>try{localStorage.setItem('pk_worker_token','%s');localStorage.setItem('pk_staff_token','%s');}catch(e){}\n"
                "window.__calls=[];var __rf=window.fetch;window.fetch=function(u,o){window.__calls.push({url:String(u),method:(o&&o.method)||'GET',body:(o&&o.body)?JSON.parse(o.body):null});return __rf.apply(this,arguments)};\n"
                "window.__fixture={};%s</script>") % (live, live, testjs)
    # hide the login gates of the pages (token is faked, but gates should never flash)
    stub += '<style>#wLogin,#pkLoginGate{display:none !important}</style>\n'
    html = html.replace('<head>', '<head>\n' + stub, 1)
    open(out, 'w').write(html)
    print('wrote', out)
    if '--run' in sys.argv:
        r = subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=30000',
                            '--dump-dom', 'file://' + os.path.abspath(out)], capture_output=True, text=True, timeout=120)
        m = re.search(r'<pre id="__selftest">(.*?)</pre>', r.stdout, re.S)
        if not m:
            print('no test output; stderr tail:', r.stderr[-500:]); sys.exit(2)
        import html as H
        txt = H.unescape(m.group(1)); print(txt)
        sys.exit(1 if 'FAIL' in txt else 0)

main()
