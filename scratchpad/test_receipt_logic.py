"""Mirror of the balance/heading logic used by send-email's payment_recorded
action. Payment adds to paid; refund subtracts; balance = max(0, total - paid).
Run: python3 scratchpad/test_receipt_logic.py
"""


def receipt_fields(total, paid_before, amount, kind):
    if kind == "refund":
        paid_after = paid_before - amount
        heading = "Refund issued"
    else:
        paid_after = paid_before + amount
        heading = "Payment received"
    balance = max(0, total - paid_after)
    return {"heading": heading, "line_amount": amount, "balance": balance,
            "paid_after": paid_after}


def test_payment_heading_and_balance():
    f = receipt_fields(total=300, paid_before=100, amount=200, kind="payment")
    assert f["heading"] == "Payment received"
    assert f["balance"] == 0


def test_partial_payment_leaves_balance():
    f = receipt_fields(total=300, paid_before=0, amount=100, kind="payment")
    assert f["balance"] == 200


def test_refund_heading_and_balance():
    f = receipt_fields(total=300, paid_before=300, amount=100, kind="refund")
    assert f["heading"] == "Refund issued"
    assert f["balance"] == 100  # owed goes back up by the refund


def test_full_refund_returns_full_balance():
    f = receipt_fields(total=300, paid_before=300, amount=300, kind="refund")
    assert f["balance"] == 300
    assert f["paid_after"] == 0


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
