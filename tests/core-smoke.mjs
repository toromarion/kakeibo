// Node 24: node tests/core-smoke.mjs . No dependency installation required.
import assert from 'node:assert/strict';
import { allocateIntegers, allocateReceiptTax, allocateReceiptGross, receiptGrossRange, monthlyAllocation, dailyAllocation, expenseAmountInPeriod } from '../dist/finance.js';
import { createZip, readZip, toCSV, parseCSV } from '../dist/csvzip.js';
import { migrateState } from '../dist/db.js';

const lines = [{ netAmount: 333, rate: 8 }, { netAmount: 667, rate: 8 }, { netAmount: 401, rate: 10 }, { netAmount: 599, rate: 10 }];
const receipt = allocateReceiptTax(lines, { 8: 80, 10: 100 });
for (const [rate, total] of [[8, 80], [10, 100]]) assert.equal(receipt.filter(x => x.rate === rate).reduce((s, x) => s + x.taxAmount, 0), total);
assert.equal(receipt.reduce((s, x) => s + x.grossAmount, 0), 2180);
assert.throws(() => allocateReceiptTax([{netAmount: 100, rate: 8}], {8: 8, 10: 10}));
const grossReceipt = allocateReceiptGross([
  { id: 'a', netAmount: 333, rate: 8 },
  { id: 'b', netAmount: 667, rate: 8 },
  { id: 'c', netAmount: 401, rate: 10 },
  { id: 'd', netAmount: 599, rate: 10 }
], 2180);
assert.deepEqual(grossReceipt.map(line => line.grossAmount), [360, 720, 441, 659]);
assert.equal(grossReceipt.reduce((sum, line) => sum + line.grossAmount, 0), 2180);
assert.throws(() => allocateReceiptGross([{netAmount: 100, rate: 8}], 99));
assert.deepEqual(receiptGrossRange([{netAmount: 333, rate: 8}, {netAmount: 667, rate: 8}, {netAmount: 401, rate: 10}, {netAmount: 599, rate: 10}]), { minimum: 2180, maximum: 2180 });
assert.deepEqual(receiptGrossRange([{netAmount: 101, rate: 8}, {netAmount: 101, rate: 10}]), { minimum: 220, maximum: 222 });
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
assert.deepEqual(allocateIntegers(1, [1,1,1], [2,3,10]), [1,0,0]);
const migrated = migrateState({
  schemaVersion: 1,
  axes: [1,2,3,4,5].map(i => ({ id: `a${i}`, name: `軸${i}`, expenseRole: i === 4 })),
  categories: [1,2,3,4,5].map(i => ({ id: `c${i}`, axisId: `a${i}`, parentId: null, level: 1, name: `分類${i}`, active: true })),
  expenses: [{ id: 'e1', categories: ['c1','c2','c3','c4','c5'] }],
  recurringRules: [{ id: 'r1', categories: ['c1','c2','c3','c4','c5'] }],
  periodicExpenses: [{ id: 'p1', name: '家賃', amount: null, cadence: 'monthly', interval: null, dayOfMonth: 27, monthOfYear: null, startDate: null, endDate: null, memo: '', categories: ['c1','c2','c3','c4','c5'] }],
  incomeCategories: [], incomes: [], recurringLogs: [], settings: { receiptAxisId: 'a4' }
});
assert.equal(migrated.schemaVersion, 5);
assert.deepEqual(migrated.axes.map(axis => axis.id), ['a1','a2']);
assert.deepEqual(migrated.categories.map(category => category.id), ['c1','c2']);
assert.deepEqual(migrated.categories.map(category => category.sortOrder), [0,0]);
assert.ok(migrated.categories.every(category => category.taxRate === null));
assert.ok(migrated.categories.every(category => category.reading === ''));
assert.equal(migrateState().categories.find(category => category.name === '食費').reading, 'しょくひ');
assert.deepEqual(migrateState().periodicExpenses, []);
assert.deepEqual(migrated.expenses[0].categories, ['c1','c2']);
assert.deepEqual(migrated.recurringRules[0].categories, ['c1','c2']);
assert.deepEqual(migrated.periodicExpenses[0].categories, ['c1','c2']);
assert.equal(migrated.settings.receiptAxisId, 'a1');
console.log('PASS: tax totals, gross-total receipt allocation, tie order, two-axis migration, partial-month allocation, leap day, period basis, CSV/ZIP value round trip.');
