import { allocateRefund, lineAmounts, refundTotal, splitAmount } from '@core/common/sale-math';

/** Small deterministic generator, so a failure can be reproduced. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

describe('lineAmounts', () => {
  it('rounds the discount down, once per line', () => {
    expect(lineAmounts(150, 10, 5)).toEqual({ gross: 1500, discount: 75, net: 1425 });
    expect(lineAmounts(1250, 1, 15)).toEqual({ gross: 1250, discount: 187, net: 1063 });
  });

  it('has no discount by default and clamps odd percentages', () => {
    expect(lineAmounts(1000, 2).net).toBe(2000);
    expect(lineAmounts(1000, 2, null).net).toBe(2000);
    expect(lineAmounts(1000, 1, -5).net).toBe(1000);
    expect(lineAmounts(1000, 1, 150).net).toBe(0);
  });

  it('is not thrown off by binary fractions', () => {
    // 1000 × 32.3 / 100 is 322.99999999999994 in floating point.
    expect(lineAmounts(1000, 1, 32.3).discount).toBe(323);
  });
});

describe('splitAmount', () => {
  it('always adds up to the whole, with no negative parts', () => {
    const rnd = random(1);
    for (let i = 0; i < 2000; i++) {
      const total = rnd(100_000);
      const weights = Array.from({ length: 1 + rnd(8) }, () => 1 + rnd(50));
      const parts = splitAmount(total, weights);
      expect(sum(parts)).toBe(total);
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
    }
  });

  it('does not push a negative remainder onto the last part', () => {
    // Rounding each half up and giving the rest to the last line made it −1.
    expect(splitAmount(2, [1, 1, 1, 1])).toEqual([1, 0, 1, 0]);
  });

  it('handles nothing to split', () => {
    expect(splitAmount(100, [])).toEqual([]);
    expect(splitAmount(100, [0, 0])).toEqual([0, 0]);
  });
});

describe('allocateRefund', () => {
  const box = { id: 1, quantity_base: 30, line_total: 10_000, gross_profit: 5_000 };

  it('refunds a box returned in three lots in full', () => {
    const lots = [0, 10, 20].map((returned) => refundTotal(allocateRefund([box], returned, 10)));
    expect(sum(lots)).toBe(10_000);
  });

  it('takes off the share of the checkout discount', () => {
    // Sold for 809: 1,009 less 200 at checkout.
    const line = { id: 1, quantity_base: 10, line_total: 1009, checkout_discount_allocation: 200 };
    expect(refundTotal(allocateRefund([line], 0, 10))).toBe(809);
  });

  it('prices each unit at the line that sold it, oldest line first', () => {
    // 1 box @800 (10 strips) and 3 loose strips @90 from the same batch.
    const lines = [
      { id: 2, quantity_base: 3, line_total: 270 },
      { id: 1, quantity_base: 10, line_total: 800 },
    ];
    expect(allocateRefund(lines, 0, 13).map((s) => [s.line.id, s.quantityBase, s.refund])).toEqual([[1, 10, 800], [2, 3, 270]]);
    expect(allocateRefund(lines, 10, 1).map((s) => [s.line.id, s.refund])).toEqual([[2, 90]]);
  });

  it('reverses the recorded cost, so a full return leaves no profit behind', () => {
    const slices = [...allocateRefund([box], 0, 7), ...allocateRefund([box], 7, 23)];
    expect(sum(slices.map((s) => s.lineTotal - s.cost))).toBe(box.gross_profit);
  });

  it('never makes a unit cost the customer money', () => {
    // 4 for 8 units, 3 of it discounted: rounding both by themselves gave −1.
    const line = { id: 1, quantity_base: 8, line_total: 4, checkout_discount_allocation: 3 };
    const units = Array.from({ length: 8 }, (_, i) => allocateRefund([line], i, 1)[0]);
    expect(Math.min(...units.map((u) => u.refund))).toBe(0);
    expect(Math.min(...units.map((u) => u.discount))).toBe(0);
    expect(sum(units.map((u) => u.refund))).toBe(1);
    expect(sum(units.map((u) => u.lineTotal))).toBe(4);
  });

  it('covers only what is left when asked for too much', () => {
    expect(sum(allocateRefund([box], 25, 10).map((s) => s.quantityBase))).toBe(5);
    expect(allocateRefund([box], 30, 1)).toEqual([]);
  });

  it('refunds exactly what was paid for any mix of lines, discounts and part returns', () => {
    const rnd = random(7);
    for (let i = 0; i < 1000; i++) {
      const lines = Array.from({ length: 1 + rnd(3) }, (_, k) => {
        const line_total = 1 + rnd(20_000);
        return { id: k + 1, quantity_base: 1 + rnd(60), line_total, checkout_discount_allocation: rnd(line_total) };
      });
      const paid = sum(lines.map((l) => l.line_total - l.checkout_discount_allocation));
      const all = sum(lines.map((l) => l.quantity_base));
      let returned = 0;
      let refunded = 0;
      while (returned < all) {
        const lot = 1 + rnd(all - returned);
        const slices = allocateRefund(lines, returned, lot);
        expect(Math.min(...slices.flatMap((s) => [s.refund, s.discount]))).toBeGreaterThanOrEqual(0);
        refunded += refundTotal(slices);
        returned += lot;
      }
      expect(refunded).toBe(paid);
    }
  });
});
