export const DAY_MS = 86400000;

export function todayISO() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

export function parseISO(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

export function daysInclusive(start, end) {
  return Math.floor((parseISO(end) - parseISO(start)) / DAY_MS) + 1;
}

export function formatYen(value) {
  return `¥${Math.round(Number(value) || 0).toLocaleString("ja-JP")}`;
}

export function parseMoney(value) {
  const normalized = String(value ?? "").replace(/[¥￥,，\s]/g, "");
  if (!/^\d+$/.test(normalized)) return NaN;
  return Number(normalized);
}

export function allocateIntegers(total, weights, tieBreakers = []) {
  if (!Number.isInteger(total) || total < 0) throw new Error("配分額が不正です");
  const clean = weights.map(w => Number(w));
  if (!clean.length || clean.some(w => !Number.isFinite(w) || w < 0)) throw new Error("配分比率が不正です");
  const sum = clean.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error("配分対象がありません");
  const exact = clean.map(w => total * w / sum);
  const values = exact.map(Math.floor);
  let remainder = total - values.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, fraction: v - Math.floor(v), tie: tieBreakers[i] ?? i }))
    .sort((a, b) => {
      const fractionOrder = b.fraction - a.fraction;
      if (fractionOrder) return fractionOrder;
      if (typeof a.tie === "number" && typeof b.tie === "number") return a.tie - b.tie;
      return String(a.tie).localeCompare(String(b.tie), "ja");
    });
  for (let n = 0; n < remainder; n += 1) values[order[n % order.length].i] += 1;
  return values;
}

export function allocateReceiptGross(lines, grossTotal) {
  if (!lines.length || lines.some(line => !Number.isInteger(line.netAmount) || line.netAmount <= 0 || ![8, 10].includes(line.rate))) {
    throw new Error("明細の税抜金額と税区分を確認してください");
  }
  if (!Number.isInteger(grossTotal) || grossTotal <= 0) throw new Error("税込の合計金額を入力してください");

  const netTotal = lines.reduce((sum, line) => sum + line.netAmount, 0);
  if (grossTotal < netTotal) throw new Error("税込の合計金額は税抜金額の合計以上にしてください");

  const taxTotal = grossTotal - netTotal;
  const result = lines.map(line => ({ ...line, taxAmount: 0, grossAmount: line.netAmount }));
  if (taxTotal === 0) return result;

  const rates = [8, 10].filter(rate => lines.some(line => line.rate === rate));
  const taxByRate = allocateIntegers(
    taxTotal,
    rates.map(rate => lines.filter(line => line.rate === rate).reduce((sum, line) => sum + line.netAmount * rate, 0)),
    rates
  );

  rates.forEach((rate, rateIndex) => {
    const indices = lines.map((line, index) => line.rate === rate ? index : -1).filter(index => index >= 0);
    const allocated = allocateIntegers(taxByRate[rateIndex], indices.map(index => lines[index].netAmount), indices);
    indices.forEach((lineIndex, index) => {
      result[lineIndex].taxAmount = allocated[index];
      result[lineIndex].grossAmount = result[lineIndex].netAmount + allocated[index];
    });
  });

  return result;
}

export function receiptGrossRange(lines) {
  if (!lines.length || lines.some(line => !Number.isInteger(line.netAmount) || line.netAmount <= 0 || ![8, 10].includes(line.rate))) {
    throw new Error("明細の税抜金額と税区分を確認してください");
  }
  const netTotal = lines.reduce((sum, line) => sum + line.netAmount, 0);
  const taxBounds = [8, 10].filter(rate => lines.some(line => line.rate === rate)).reduce((bounds, rate) => {
    const subtotal = lines.filter(line => line.rate === rate).reduce((sum, line) => sum + line.netAmount, 0);
    const taxNumerator = subtotal * rate;
    bounds.minimum += Math.floor(taxNumerator / 100);
    bounds.maximum += Math.floor((taxNumerator + 99) / 100);
    return bounds;
  }, { minimum: 0, maximum: 0 });
  return { minimum: netTotal + taxBounds.minimum, maximum: netTotal + taxBounds.maximum };
}

export function allocateReceiptTax(lines, taxByRate) {
  const result = lines.map(line => ({ ...line, taxAmount: 0, grossAmount: line.netAmount }));
  for (const rate of [8, 10]) {
    const indices = lines.map((line, i) => line.rate === rate ? i : -1).filter(i => i >= 0);
    const enteredTax = Number(taxByRate[rate] || 0);
    if (!Number.isInteger(enteredTax) || enteredTax < 0) throw new Error(`${rate}％の税額が不正です`);
    if (!indices.length && enteredTax !== 0) throw new Error(`${rate}％の明細がありません`);
    if (!indices.length) continue;
    const allocated = allocateIntegers(enteredTax, indices.map(i => lines[i].netAmount), indices);
    indices.forEach((lineIndex, i) => {
      result[lineIndex].taxAmount = allocated[i];
      result[lineIndex].grossAmount = result[lineIndex].netAmount + allocated[i];
    });
  }
  return result;
}

export function monthlyAllocation(total, start, end) {
  if (!start || !end || start > end) throw new Error("対象期間を確認してください");
  const cursor = parseISO(start);
  cursor.setUTCDate(1);
  const last = parseISO(end);
  last.setUTCDate(1);
  const months = [];
  while (cursor <= last) {
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth();
    const monthStart = `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const monthEnd = `${y}-${String(m + 1).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
    const activeStart = start > monthStart ? start : monthStart;
    const activeEnd = end < monthEnd ? end : monthEnd;
    const activeDays = daysInclusive(activeStart, activeEnd);
    months.push({ month: monthStart.slice(0, 7), start: activeStart, end: activeEnd, activeDays, daysInMonth, weight: activeDays / daysInMonth });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const amounts = allocateIntegers(total, months.map(m => m.weight), months.map(m => m.month));
  return months.map((m, i) => ({ ...m, amount: amounts[i] }));
}

export function dailyAllocation(total, start, end) {
  const monthly = monthlyAllocation(total, start, end);
  const days = [];
  for (const month of monthly) {
    const keys = [];
    for (let d = month.start; d <= month.end; d = addDays(d, 1)) keys.push(d);
    const values = allocateIntegers(month.amount, keys.map(() => 1), keys);
    keys.forEach((date, i) => days.push({ date, amount: values[i] }));
  }
  return days;
}

export function periodBounds(mode, anchor, customStart, customEnd) {
  const [year, month] = anchor.split("-").map(Number);
  if (mode === "year") return { start: `${year}-01-01`, end: `${year}-12-31` };
  if (mode === "custom") return { start: customStart, end: customEnd };
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${year}-${String(month).padStart(2, "0")}-01`, end: `${year}-${String(month).padStart(2, "0")}-${last}` };
}

export function expenseAmountInPeriod(expense, start, end, basis) {
  if (basis === "payment" || !expense.allocationStart || !expense.allocationEnd) {
    return expense.date >= start && expense.date <= end ? expense.amount : 0;
  }
  return dailyAllocation(expense.amount, expense.allocationStart, expense.allocationEnd)
    .filter(day => day.date >= start && day.date <= end)
    .reduce((sum, day) => sum + day.amount, 0);
}
