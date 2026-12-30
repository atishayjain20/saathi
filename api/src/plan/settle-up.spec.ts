import { balancesOf, shares, suggestionsFor } from './settle-up';

const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

describe('settle-up', () => {
  describe('shares', () => {
    it('splits 10000 paise three ways as 3334, 3333, 3333, the extra paisa to the lowest id', () => {
      expect(shares(10000, ['c', 'a', 'b'])).toEqual(
        new Map([
          ['a', 3334],
          ['b', 3333],
          ['c', 3333],
        ]),
      );
    });

    it('hands out one extra paisa each to the first amount % n ids', () => {
      expect([...shares(5, ['a', 'b', 'c']).values()]).toEqual([2, 2, 1]);
    });
  });

  describe('balancesOf', () => {
    it('adds up to zero, and pays minus own share', () => {
      const net = balancesOf([{ payerId: 'a', amountPaise: 10000, sharerIds: ['a', 'b', 'c'] }], []);
      expect(net.get('a')).toBe(6666);
      expect(net.get('b')).toBe(-3333);
      expect(net.get('c')).toBe(-3333);
      expect(sum(net.values())).toBe(0);
    });

    it('lets the payer leave themself out of the split', () => {
      const net = balancesOf([{ payerId: 'a', amountPaise: 1000, sharerIds: ['b'] }], []);
      expect(net.get('a')).toBe(1000);
      expect(net.get('b')).toBe(-1000);
    });

    it('a settlement offsets the balance', () => {
      const expenses = [{ payerId: 'a', amountPaise: 100000, sharerIds: ['a', 'b'] }];
      const net = balancesOf(expenses, [{ fromUserId: 'b', toUserId: 'a', amountPaise: 50000 }]);
      expect([net.get('a'), net.get('b')]).toEqual([0, 0]);
    });
  });

  describe('suggestionsFor', () => {
    it('is empty when everyone is settled', () => {
      expect(suggestionsFor(new Map([['a', 0], ['b', 0]]))).toEqual([]);
    });

    it('is the same on every run and needs at most n-1 payments', () => {
      const net = new Map([['a', 700], ['b', -300], ['c', -300], ['d', 100], ['e', -200]]);
      const first = suggestionsFor(net);
      expect(suggestionsFor(new Map([...net].reverse()))).toEqual(first);
      expect(first.length).toBeLessThanOrEqual(net.size - 1);
      const after = new Map(net);
      for (const { fromUserId, toUserId, amountPaise } of first) {
        after.set(fromUserId, after.get(fromUserId)! + amountPaise);
        after.set(toUserId, after.get(toUserId)! - amountPaise);
      }
      expect([...after.values()]).toEqual([0, 0, 0, 0, 0]);
    });

    it('pairs the largest creditor with the largest debtor, ties by id', () => {
      const net = new Map([['a', 500], ['b', -300], ['c', -200]]);
      expect(suggestionsFor(net)).toEqual([
        { fromUserId: 'b', toUserId: 'a', amountPaise: 300 },
        { fromUserId: 'c', toUserId: 'a', amountPaise: 200 },
      ]);
    });
  });
});
