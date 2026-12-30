// The money rules of Kharcha, with no database: equal shares, net balances and who pays whom. All amounts are integer paise.
export type LedgerExpense = { payerId: string; amountPaise: number; sharerIds: string[] };
export type LedgerSettlement = { fromUserId: string; toUserId: string; amountPaise: number };
export type Suggestion = { fromUserId: string; toUserId: string; amountPaise: number };

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Each sharer pays floor(amount / n); the first amount % n sharers in ascending id order pay one paisa more.
export function shares(amountPaise: number, sharerIds: string[]): Map<string, number> {
  const ids = [...sharerIds].sort(byId);
  const base = Math.floor(amountPaise / ids.length);
  const extra = amountPaise % ids.length;
  return new Map(ids.map((id, index) => [id, base + (index < extra ? 1 : 0)]));
}

// Positive means the person is owed money: paid - own shares + payments made - payments received.
export function balancesOf(expenses: LedgerExpense[], settlements: LedgerSettlement[]): Map<string, number> {
  const net = new Map<string, number>();
  const add = (id: string, paise: number) => net.set(id, (net.get(id) ?? 0) + paise);
  for (const expense of expenses) {
    add(expense.payerId, expense.amountPaise);
    for (const [id, share] of shares(expense.amountPaise, expense.sharerIds)) add(id, -share);
  }
  for (const settlement of settlements) {
    add(settlement.fromUserId, settlement.amountPaise);
    add(settlement.toUserId, -settlement.amountPaise);
  }
  return net;
}

// Greedy: the largest debtor pays the largest creditor, then the next, so there are at most n - 1 payments and the same input always gives the same list.
export function suggestionsFor(net: Map<string, number>): Suggestion[] {
  const largestFirst = (a: [string, number], b: [string, number]) => b[1] - a[1] || byId(a[0], b[0]);
  const creditors = [...net].filter(([, paise]) => paise > 0).sort(largestFirst);
  const debtors = [...net].filter(([, paise]) => paise < 0).map(([id, paise]): [string, number] => [id, -paise]).sort(largestFirst);

  const result: Suggestion[] = [];
  let [c, d] = [0, 0];
  while (c < creditors.length && d < debtors.length) {
    const amountPaise = Math.min(creditors[c][1], debtors[d][1]);
    result.push({ fromUserId: debtors[d][0], toUserId: creditors[c][0], amountPaise });
    creditors[c][1] -= amountPaise;
    debtors[d][1] -= amountPaise;
    if (creditors[c][1] === 0) c++;
    if (debtors[d][1] === 0) d++;
  }
  return result;
}
