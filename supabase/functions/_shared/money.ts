// What a job costs and what has been paid. Same math as the dashboard's discountedTotal(),
// plus `adjustment` (the sum of on-site revisions, see job_revisions).

type Money = Record<string, unknown>;

export function discountedEstimate(b: Money): number {
  let total = Number(b.estimate || 0);
  if (b.discount_type === "percent") total = total * (1 - Number(b.discount_value || 0) / 100);
  else if (b.discount_type === "amount") total = total - Number(b.discount_value || 0);
  return total;
}

// Total the customer owes for the job, whole dollars, never negative.
export function jobTotal(b: Money): number {
  return Math.max(0, Math.round(discountedEstimate(b) + Number(b.adjustment || 0)));
}

export function paidSoFar(b: Money): number {
  return Number(b.deposit_paid || 0) + Number(b.balance_charged || 0) +
    Number(b.cash_collected || 0) + Number(b.offline_paid || 0);
}

export function owedAndRefund(b: Money): { total: number; paid: number; owed: number; refundDue: number } {
  const total = jobTotal(b), paid = paidSoFar(b);
  return { total, paid, owed: Math.max(0, total - paid), refundDue: Math.max(0, paid - total) };
}
