"""Mirror of the refund eligibility + cap guard used by the stripe-refund
function (and the admin UI). Decides stripe vs manual vs error.
Run: python3 scratchpad/test_refundable.py
"""


def refund_check(payment, already_refunded, amount):
    # amount must be positive and within what's still refundable on THIS payment
    paid = abs(float(payment["amount"]))
    refundable = paid - already_refunded
    if amount <= 0 or amount > refundable:
        return ("error", "amount exceeds refundable")
    if payment.get("is_stripe"):
        if payment.get("stripe_payment_intent"):
            return ("ok", "stripe")
        return ("error", "stripe payment missing payment intent")
    return ("ok", "manual")


def test_stripe_refund_within_cap():
    p = {"is_stripe": True, "stripe_payment_intent": "pi_1", "amount": 100}
    assert refund_check(p, already_refunded=0, amount=100) == ("ok", "stripe")


def test_partial_stripe_within_cap():
    p = {"is_stripe": True, "stripe_payment_intent": "pi_1", "amount": 100}
    assert refund_check(p, already_refunded=40, amount=50) == ("ok", "stripe")


def test_over_cap_rejected():
    p = {"is_stripe": True, "stripe_payment_intent": "pi_1", "amount": 100}
    assert refund_check(p, already_refunded=60, amount=50)[0] == "error"


def test_non_stripe_is_manual():
    p = {"is_stripe": False, "stripe_payment_intent": None, "amount": 200}
    assert refund_check(p, already_refunded=0, amount=50) == ("ok", "manual")


def test_stripe_flag_but_no_pi_is_error():
    p = {"is_stripe": True, "stripe_payment_intent": None, "amount": 100}
    assert refund_check(p, already_refunded=0, amount=100)[0] == "error"


def test_zero_amount_rejected():
    p = {"is_stripe": False, "stripe_payment_intent": None, "amount": 100}
    assert refund_check(p, already_refunded=0, amount=0)[0] == "error"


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
