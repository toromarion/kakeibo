const DB_NAME = "toshikakeibo";
const STORE = "state";
const KEY = "current";
const SCHEMA_VERSION = 5;
const ACTIVE_AXIS_COUNT = 2;
const DEFAULT_READINGS = { "食費": "しょくひ", "日用品": "にちようひん", "交通費": "こうつうひ", "住居費": "じゅうきょひ", "医療・健康": "いりょう けんこう", "趣味": "しゅみ", "その他": "そのた" };

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}

export function defaultState() {
  const axes = ["費目", "場所"].map((name, index) => ({ id: `axis_${index + 1}`, name, expenseRole: index === 0 }));
  const categories = [
    ["axis_1", "食費"], ["axis_1", "日用品"], ["axis_1", "交通費"], ["axis_1", "住居費"], ["axis_1", "医療・健康"], ["axis_1", "趣味"], ["axis_1", "その他"],
    ["axis_2", "店舗"], ["axis_2", "オンライン"]
  ].map(([axisId, name], index) => ({ id: `cat_${index + 1}`, axisId, parentId: null, level: 1, name, reading: axisId === "axis_1" ? DEFAULT_READINGS[name] || "" : "", active: true, sortOrder: index, taxRate: null }));
  return {
    schemaVersion: SCHEMA_VERSION,
    axes,
    categories,
    incomeCategories: ["給与", "賞与", "その他"].map((name, i) => ({ id: `income_cat_${i + 1}`, name, active: true })),
    expenses: [], incomes: [], recurringRules: [], recurringLogs: [], periodicExpenses: [],
    settings: { receiptAxisId: "axis_1" }
  };
}

export function migrateState(value) {
  const source = structuredClone(value || defaultState());
  const fallback = defaultState();
  const sourceAxes = Array.isArray(source.axes) ? source.axes : [];
  const axes = sourceAxes.slice(0, ACTIVE_AXIS_COUNT);
  for (const axis of fallback.axes) {
    if (axes.length >= ACTIVE_AXIS_COUNT) break;
    if (!axes.some(item => item.id === axis.id)) axes.push(axis);
  }

  const axisIds = new Set(axes.map(axis => axis.id));
  const siblingPositions = new Map();
  const categories = (Array.isArray(source.categories) ? source.categories : []).filter(category => axisIds.has(category.axisId)).map(category => {
    const key = `${category.axisId}:${category.parentId || "root"}`;
    const position = siblingPositions.get(key) || 0;
    siblingPositions.set(key, position + 1);
    const reading = typeof category.reading === "string" ? category.reading : (category.axisId === axes[0]?.id ? DEFAULT_READINGS[category.name] || "" : "");
    return { ...category, reading, sortOrder: Number.isInteger(category.sortOrder) ? category.sortOrder : position, taxRate: [8, 10].includes(category.taxRate) ? category.taxRate : null };
  });
  const normalizeSelections = selections => axes.map((_, index) => Array.isArray(selections) ? selections[index] ?? null : null);
  const requestedReceiptAxis = source.settings?.receiptAxisId;
  const receiptAxisId = axisIds.has(requestedReceiptAxis) ? requestedReceiptAxis : axes.find(axis => axis.expenseRole)?.id || axes[0].id;

  return {
    ...source,
    schemaVersion: SCHEMA_VERSION,
    axes: axes.map(axis => ({ ...axis, expenseRole: axis.id === receiptAxisId })),
    categories,
    expenses: (Array.isArray(source.expenses) ? source.expenses : []).map(expense => ({ ...expense, categories: normalizeSelections(expense.categories) })),
    recurringRules: (Array.isArray(source.recurringRules) ? source.recurringRules : []).map(rule => ({ ...rule, categories: normalizeSelections(rule.categories) })),
    periodicExpenses: (Array.isArray(source.periodicExpenses) ? source.periodicExpenses : []).map(item => ({ ...item, categories: normalizeSelections(item.categories) })),
    incomeCategories: Array.isArray(source.incomeCategories) ? source.incomeCategories : fallback.incomeCategories,
    incomes: Array.isArray(source.incomes) ? source.incomes : [],
    recurringLogs: Array.isArray(source.recurringLogs) ? source.recurringLogs : [],
    settings: { ...(source.settings || {}), receiptAxisId }
  };
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadState() {
  const db = await openDB();
  const value = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const migrated = migrateState(value || defaultState());
  if (value && JSON.stringify(value) !== JSON.stringify(migrated)) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(structuredClone(migrated), KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  db.close();
  return migrated;
}

export async function saveState(state) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(structuredClone(state), KEY);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}
