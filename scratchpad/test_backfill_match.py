"""Mirror of the backfill phone/email match rule used by the migration.
Run: python3 scratchpad/test_backfill_match.py
The SQL backfill must follow this exact rule: match on last-10-digits phone
first, then lower(email); set customer_id ONLY on a single candidate, else null.
"""


def normalize(phone):
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    return digits[-10:] if len(digits) >= 10 else ""


def match_customer(booking, customers):
    # phone first
    bp = normalize(booking.get("phone"))
    if bp:
        hits = [c for c in customers if normalize(c.get("phone")) == bp]
        if len(hits) == 1:
            return hits[0]["id"]
        if len(hits) > 1:
            return None  # ambiguous — never guess
    # email fallback (only when phone gave nothing)
    be = (booking.get("email") or "").strip().lower()
    if be:
        hits = [c for c in customers if (c.get("email") or "").strip().lower() == be]
        if len(hits) == 1:
            return hits[0]["id"]
    return None


def test_single_phone_match_returns_id():
    cs = [{"id": "c1", "phone": "(845) 756-7437", "email": "a@x.com"}]
    assert match_customer({"phone": "18457567437", "email": ""}, cs) == "c1"


def test_ambiguous_phone_returns_none():
    cs = [{"id": "c1", "phone": "8457567437"}, {"id": "c2", "phone": "845-756-7437"}]
    assert match_customer({"phone": "8457567437", "email": ""}, cs) is None


def test_email_fallback_when_no_phone():
    cs = [{"id": "c1", "phone": "", "email": "A@X.com"}]
    assert match_customer({"phone": "", "email": "a@x.com"}, cs) == "c1"


def test_no_match_returns_none():
    assert match_customer({"phone": "5550000", "email": "z@z.com"}, []) is None


if __name__ == "__main__":
    import sys
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:
            failed += 1
            print(f"FAIL {fn.__name__}: {e}")
    print(f"\n{len(fns)-failed}/{len(fns)} passed")
    sys.exit(1 if failed else 0)
