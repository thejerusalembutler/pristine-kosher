"""Mirror of the DB rule enforced by the `payments_one_deposit` partial unique
index: at most one row with method='deposit' per booking_id. A Stripe retry
that tries to insert a second deposit row must be rejected (so no 2nd receipt).
Run: python3 scratchpad/test_deposit_idempotent.py
"""


def make_store():
    rows = []

    def insert(row):
        if row.get("method") == "deposit" and any(
            r["booking_id"] == row["booking_id"] and r.get("method") == "deposit"
            for r in rows
        ):
            return {"ok": False, "error": "duplicate key value violates unique constraint"}
        rows.append(row)
        return {"ok": True, "error": None}

    return insert, rows


def test_second_deposit_is_rejected():
    insert, rows = make_store()
    assert insert({"booking_id": "b1", "method": "deposit"})["ok"] is True
    assert insert({"booking_id": "b1", "method": "deposit"})["ok"] is False
    assert sum(1 for r in rows if r["method"] == "deposit") == 1


def test_different_bookings_both_ok():
    insert, rows = make_store()
    assert insert({"booking_id": "b1", "method": "deposit"})["ok"] is True
    assert insert({"booking_id": "b2", "method": "deposit"})["ok"] is True


def test_non_deposit_methods_not_limited():
    insert, rows = make_store()
    assert insert({"booking_id": "b1", "method": "zelle"})["ok"] is True
    assert insert({"booking_id": "b1", "method": "zelle"})["ok"] is True
    assert insert({"booking_id": "b1", "method": "deposit"})["ok"] is True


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
