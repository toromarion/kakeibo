const DB_NAME = "toshikakeibo";
const STORE = "state";
const KEY = "current";

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}

export function defaultState() {
  const axes = ["費目", "場所", "用途", "支払方法", "対象者"].map((name, index) => ({ id: `axis_${index + 1}`, name, expenseRole: index === 0 }));
  const categories = [
    ["axis_1", "食費"], ["axis_1", "日用品"], ["axis_1", "交通費"], ["axis_1", "住居費"], ["axis_1", "医療・健康"], ["axis_1", "趣味"], ["axis_1", "その他"],
    ["axis_2", "店舗"], ["axis_2", "オンライン"],
    ["axis_3", "生活"], ["axis_3", "仕事"],
    ["axis_4", "現金"], ["axis_4", "クレジットカード"], ["axis_4", "電子マネー"],
    ["axis_5", "自分"]
  ].map(([axisId, name], index) => ({ id: `cat_${index + 1}`, axisId, parentId: null, level: 1, name, active: true }));
  return {
    schemaVersion: 1,
    axes,
    categories,
    incomeCategories: ["給与", "賞与", "その他"].map((name, i) => ({ id: `income_cat_${i + 1}`, name, active: true })),
    expenses: [], incomes: [], recurringRules: [], recurringLogs: [],
    settings: { receiptAxisId: "axis_1" }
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
  db.close();
  return value || defaultState();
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
