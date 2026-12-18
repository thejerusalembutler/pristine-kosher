# Mirror of jobBasicsPayload / jobItemsPayload logic to verify payload shapes.
# Mirrors admin2.html exactly (no JS runtime available).

def is_pesach(d):
    if not d: return False
    mo = int(d[5:7])
    return mo in (3, 4)

def job_basics_payload(j):
    out = {}
    for k in ['service_date','time_slot','customer_name','phone','email','address']:
        v = j.get(k)
        if v == '' or v is None:
            v = None
        if k == 'time_slot' and v:
            v = v + ':00' if len(str(v)) == 5 else v
        out[k] = v
    return out

def job_items_payload(j, price):
    dv = j.get('discount_value') or 0
    return {
        'base': j.get('base'),
        'size': j.get('size') if j.get('base')=='counters' else None,
        'sink_count': (int(j.get('sink_count') or 1)) if j.get('base')=='sinks' else None,
        'island': (j.get('island') or None) if (j.get('base')=='counters' and is_pesach(j.get('service_date'))) else None,
        'island_count': (int(j.get('island_count') or 1)) if j.get('island') else None,
        'addons': (j.get('addons') or []) if is_pesach(j.get('service_date')) else [],
        'estimate': price,
        'discount_type': 'amount' if float(dv) > 0 else None,
        'discount_value': float(dv) if float(dv) > 0 else None,
    }

def check(name, cond):
    print(("PASS" if cond else "FAIL"), name)
    assert cond, name

# --- basics: HH:MM gets :00, blanks become None ---
p = job_basics_payload({'service_date':'2026-04-10','time_slot':'09:30','customer_name':'Ad','phone':'','email':None,'address':'5 Main'})
check("basics keys exact", set(p.keys())=={'service_date','time_slot','customer_name','phone','email','address'})
check("time_slot HH:MM->HH:MM:SS", p['time_slot']=='09:30:00')
check("blank phone -> None", p['phone'] is None)
check("None email stays None", p['email'] is None)
check("date passthrough", p['service_date']=='2026-04-10')

# already HH:MM:SS not doubled
p2 = job_basics_payload({'time_slot':'09:30:00'})
check("time_slot HH:MM:SS unchanged", p2['time_slot']=='09:30:00')

# --- items: off-season (flat) drops island/addons ---
oi = job_items_payload({'base':'counters','size':'medium','island':'small','addons':['oven'],'service_date':'2026-07-01','discount_value':0}, 300)
check("off-season island None", oi['island'] is None)
check("off-season addons empty", oi['addons']==[])
check("no discount -> type None", oi['discount_type'] is None and oi['discount_value'] is None)

# --- items: pesach keeps island/addons; discount recorded as amount ---
pi = job_items_payload({'base':'counters','size':'large','island':'large','island_count':2,'addons':['stovetop','stovetop'],'service_date':'2026-04-02','discount_value':50}, 400)
check("pesach island kept", pi['island']=='large')
check("pesach island_count", pi['island_count']==2)
check("pesach addons kept", pi['addons']==['stovetop','stovetop'])
check("discount type amount", pi['discount_type']=='amount')
check("discount value 50", pi['discount_value']==50.0)
check("sinks null when counters", pi['sink_count'] is None)
check("size null when sinks base", job_items_payload({'base':'sinks','sink_count':2,'service_date':'2026-04-02','discount_value':0},155)['size'] is None)

print("\nALL PASS")
