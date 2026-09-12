// Node 24: node tests/core-smoke.mjs . No dependency installation required.
import assert from 'node:assert/strict';
import { allocateIntegers, allocateReceiptTax, monthlyAllocation, dailyAllocation, expenseAmountInPeriod } from '../dist/finance.js';
import { createZip, readZip, toCSV, parseCSV } from '../dist/csvzip.js';

const lines = [{ netAmount: 333, rate: 8 }, { netAmount: 667, rate: 8 }, { netAmount: 401, rate: 10 }, { netAmount: 599, rate: 10 }];
const receipt = allocateReceiptTax(lines, { 8: 80, 10: 100 });
for (const [rate, total] of [[8, 80], [10, 100]]) assert.equal(receipt.filter(x => x.rate === rate).reduce((s, x) => s + x.taxAmount, 0), total);
assert.equal(receipt.reduce((s, x) => s + x.grossAmount, 0), 2180);
assert.throws(() => allocateReceiptTax([{netAmount: 100, rate: 8}], {8: 8, 10: 10}));
const monthly = monthlyAllocation(12000, '2026-09-15', '2027-09-14');
assert.equal(monthly.length, 13);
assert.equal(monthly[0].amount, 533);
assert.equal(monthly.at(-1).amount, 467);
assert.equal(monthly.reduce((s, m) => s + m.amount, 0), 12000);
assert.ok(monthly.slice(1, -1).every(m => m.amount === 1000));
const leap = dailyAllocation(12000, '2028-02-15', '2028-03-14');
assert.equal(leap.length, 29);
assert.equal(leap.reduce((s, d) => s + d.amount, 0), 12000);
assert.deepEqual(dailyAllocation(1, '2028-02-29', '2028-02-29'), [{date: '2028-02-29', amount: 1}]);
const expense = { date: '2026-04-01', amount: 12000, allocationStart: '2026-04-01', allocationEnd: '2027-03-31' };
assert.equal(expenseAmountInPeriod(expense, '2026-05-01', '2026-05-31', 'accrual'), 1000);
assert.equal(expenseAmountInPeriod(expense, '2026-05-01', '2026-05-31', 'payment'), 0);
const rows = [{a: '日本語,引用"符', b: '2行\nメモ'}, {a: '', b: '空欄あり'}];
const csv = toCSV(rows, ['a','b']);
assert.deepEqual(parseCSV(csv), rows);
const files = await readZip(createZip([{name: 'test.csv', content: csv}]));
assert.deepEqual(parseCSV(files['test.csv']), rows);
console.log('PASS: tax totals, partial-month allocation, leap day, period basis, CSV/ZIP value round trip.');
// Characterization only, not approval of the current ordering: see HANDOFF.md P1.
console.log('Known tie-order probe [keys 2, 3, 10]:', allocateIntegers(1, [1,1,1], [2,3,10]));
