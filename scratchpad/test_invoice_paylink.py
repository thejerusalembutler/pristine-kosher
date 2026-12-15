"""Mirror of the invoice pay-link decision. The invoice must NOT present a
$100-deposit button as if it pays an arbitrary balance, and must not trigger a
duplicate deposit email. Rule:
  - show the deposit button ONLY when no deposit has been paid yet
    (deposit stage) and label it clearly "$100 deposit".
  - once a deposit is paid, show NO online button (balance is arranged by staff),
    so the customer is never charged the wrong amount.
Run: python3 scratchpad/test_invoice_paylink.py
"""


def invoice_paylink(deposit_paid, checkout_url):
    # returns (show_button, button_label) — button only at deposit stage
    if (deposit_paid or 0) <= 0 and checkout_url:
        return (True, "Pay $100 deposit")
    return (False, "")


def test_deposit_stage_shows_deposit_button():
    assert invoice_paylink(0, "https://pay/x") == (True, "Pay $100 deposit")


def test_deposit_paid_shows_no_button():
    # a $400 balance after a $100 deposit must NOT show a $100 button
    assert invoice_paylink(100, "https://pay/x") == (False, "")


def test_no_url_no_button():
    assert invoice_paylink(0, "") == (False, "")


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
