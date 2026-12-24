import { Money } from '@core/common/money';

describe('Money', () => {
  // ─── format ─────────────────────────────────────────────────────────────────
  describe('format', () => {
    it('formats with default currency (no decimals)', () => {
      const result = Money.format(1050);
      expect(result).toContain('1,050');
      expect(result).toContain('SDG');
    });
    it('formats zero', () => {
      const result = Money.format(0);
      expect(result).toContain('0');
      expect(result).toContain('SDG');
    });
    it('formats negative', () => {
      const result = Money.format(-525);
      expect(result).toContain('525');
      expect(result).toContain('SDG');
    });
    it('does not include decimals', () => {
      const result = Money.format(500);
      expect(result).not.toContain('.00');
    });
  });

  describe('subtract', () => {
    it('subtracts correctly', () => {
      expect(Money.subtract(1050, 250)).toBe(800);
    });
    it('produces negative', () => {
      expect(Money.subtract(100, 300)).toBe(-200);
    });
  });

  // ─── round ──────────────────────────────────────────────────────────────────
  describe('round', () => {
    it('rounds down', () => {
      expect(Money.round(10.3)).toBe(10);
    });
    it('rounds up', () => {
      expect(Money.round(10.7)).toBe(11);
    });
    it('rounds 0.5 up (Math.round)', () => {
      expect(Money.round(10.5)).toBe(11);
    });
    it('handles already-integer', () => {
      expect(Money.round(42)).toBe(42);
    });
  });

  // ─── divideToChild ──────────────────────────────────────────────────────────
  describe('divideToChild', () => {
    it('divides evenly', () => {
      expect(Money.divideToChild(1000, 10)).toBe(100);
    });
    it('floors on uneven division (prevents ghost inventory)', () => {
      const result = Money.divideToChild(1000, 3);
      // FLOOR: 1000 / 3 = 333.33… → 333
      expect(result).toBe(333);
    });
    it('handles cf=1', () => {
      expect(Money.divideToChild(500, 1)).toBe(500);
    });
    it('prevents divide by zero', () => {
      expect(() => Money.divideToChild(1000, 0)).not.toThrow();
    });
  });

  // ─── costs, the only amounts with decimals ──────────────────────────────────
  describe('roundCost', () => {
    it('keeps three decimals', () => {
      expect([12.3456, '7.5', 0.0004, 1200].map(Money.roundCost)).toEqual([12.346, 7.5, 0, 1200]);
    });
    it('is 0 for what is not a number', () => {
      expect([NaN, 'abc', ''].map(Money.roundCost)).toEqual([0, 0, 0]);
    });
  });

  describe('costPerChild', () => {
    it('keeps three decimals, rounded down', () => {
      expect(Money.costPerChild(1000, 3)).toBe(333.333);
      expect(Money.costPerChild(20, 3)).toBe(6.666);
    });
    it('loses nothing when the cost can be shared out evenly', () => {
      for (const count of [1, 2, 3, 6, 7, 10, 12, 30]) {
        for (let thousandths = 1; thousandths <= 3000; thousandths++) {
          expect(Money.costPerChild(thousandths * count / 1000, count)).toBe(thousandths / 1000);
        }
      }
    });
    it('is the cost itself for goods without a small unit', () => {
      expect([1.005, 4.35, 1200].map(c => Money.costPerChild(c, 1))).toEqual([1.005, 4.35, 1200]);
      expect(Money.costPerChild(1200, 0)).toBe(1200);
    });
  });
});
