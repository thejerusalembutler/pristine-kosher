// Worker pay for one filed job. Pure function, no network.
//
// Pay is TIME ONLY: kitchen time + driving time, each at the worker's hourly rate. No gas or tolls.
// Worked example: 60 kitchen min @ $30/h + 15 drive min @ $25/h
//   payKitchen = 30.00, payDrive = 6.25, payTotal = 36.25
//
// Each hourly part is rounded to cents.
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function computePay(i: {
  kitchenMin: number; driveMin: number; kitchenRate: number; driveRate: number;
}): { payKitchen: number; payDrive: number; payTotal: number } {
  const payKitchen = cents((i.kitchenMin / 60) * i.kitchenRate);
  const payDrive = cents((i.driveMin / 60) * i.driveRate);
  const payTotal = cents(payKitchen + payDrive);
  return { payKitchen, payDrive, payTotal };
}
