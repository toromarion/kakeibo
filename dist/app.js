import { loadState, saveState, uid, defaultState } from "./db.js";
import { todayISO, parseISO, isoDate, addDays, formatYen, parseMoney, allocateReceiptGross, receiptGrossRange, monthlyAllocation, dailyAllocation, periodBounds, expenseAmountInPeriod } from "./finance.js";
import { createZip, readZip, toCSV, parseCSV, downloadBlob } from "./csvzip.js";

let state = await loadState();
const now = todayISO();
const ui = {
  screen: "entry", entryMode: "expense", receiptLines: [], receiptCommon: null,
  calendarMonth: now.slice(0, 7), selectedDay: null, calendarView: "grouped",
  summaryAnchor: now.slice(0, 7), summaryPeriod: "month", summaryBasis: "payment", summaryAxis: state.axes[0]?.id,
  summaryLevel: 1, summaryFilters: {}, summaryDrillPath: [], summaryDetailKey: null, chartMode: "pie", recordsKind: "expense",
  recordsFilters: { start: "", end: "", fee: "", place: "", query: "", minimum: "", maximum: "" }, settingsView: null,
  categoryExpanded: new Set(), dateTarget: null, dateMonth: now.slice(0, 7)
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const yen = formatYen;
const escapeHTML = value => String(value ?? "").replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);

function toast(message) {
  const el = $("#toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}

function formatDateJP(date) {
  if (!date) return "";
  const d = parseISO(date);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

function formatMonthJP(month) {
  const [y, m] = month.split("-").map(Number);
  return `${y}年${m}月`;
}

function formatMoneyInput(input) {
  const n = parseMoney(input.value);
  if (Number.isFinite(n)) input.value = n.toLocaleString("ja-JP");
}

function categoryById(id) { return state.categories.find(c => c.id === id); }
function axisById(id) { return state.axes.find(a => a.id === id); }

function categoryPath(id) {
  const parts = [];
  let current = categoryById(id);
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id); parts.unshift(current.name); current = categoryById(current.parentId);
  }
  return parts.join(" › ");
}

function categoryReadingPath(id) {
  return categoryAncestors(id).map(category => category.reading || "").filter(Boolean).join(" ");
}

function normalizedSearch(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase("ja").replace(/\s+/g, " ").trim();
}

function isFeeAxis(axisId) { return state.axes[0]?.id === axisId; }
function validReading(value) { return value === "" || /^[ぁ-ゖー・\s]+$/.test(value); }

function activeCategories(axisId) {
  return state.categories.filter(c => c.axisId === axisId && c.active !== false)
    .sort((a, b) => a.level - b.level || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, "ja"));
}

function siblingCategories(axisId, parentId, selectedId = null) {
  return state.categories.filter(c => c.axisId === axisId && c.parentId === parentId && (c.active !== false || c.id === selectedId))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, "ja"));
}

function categoryAncestors(id) {
  const path = []; const seen = new Set(); let current = categoryById(id);
  while (current && !seen.has(current.id)) { seen.add(current.id); path.unshift(current); current = categoryById(current.parentId); }
  return path;
}

function inheritedTaxRate(id) {
  for (const category of categoryAncestors(id).reverse()) if ([8, 10].includes(category.taxRate)) return category.taxRate;
  return null;
}

function suggestedReceiptRate(categoryId, common = ui.receiptCommon || []) {
  const roleIndex = state.axes.findIndex(axis => axis.id === expenseAxis()?.id);
  const feeId = roleIndex === 0 ? categoryId : common[0];
  const placeId = roleIndex === 1 ? categoryId : common[1];
  return inheritedTaxRate(feeId) ?? inheritedTaxRate(placeId) ?? 8;
}

function categoryOptions(axisId, selected = "", includeAll = false) {
  const blank = includeAll ? "すべて" : "未分類";
  const choices = state.categories.filter(c => c.axisId === axisId && (c.active !== false || c.id === selected))
    .sort((a, b) => a.level - b.level || categoryPath(a.id).localeCompare(categoryPath(b.id), "ja"));
  return `<option value="">${blank}</option>` + choices.map(c =>
    `<option value="${c.id}" ${selected === c.id ? "selected" : ""}>${escapeHTML(categoryPath(c.id))}</option>`
  ).join("");
}

function expenseAxis() {
  return axisById(state.settings.receiptAxisId) || state.axes.find(a => a.expenseRole) || state.axes[0];
}

function categoryPickerMarkup(axis, index, selectedId, prefix, { maxLevel = null, label = axis.name } = {}) {
  const id = `${prefix}-${index}`;
  return `<div class="category-picker" data-axis-id="${escapeHTML(axis.id)}" data-axis-index="${index}" data-selected="${escapeHTML(selectedId || "")}" ${maxLevel ? `data-max-level="${maxLevel}"` : ""} id="${id}">
    <div class="category-picker-heading"><span>${escapeHTML(label)}</span></div>
    <button type="button" class="category-choice" data-picker-open aria-expanded="false"><span class="category-choice-text">${escapeHTML(selectedId ? categoryPath(selectedId) : "分類なし")}</span></button>
    <button type="button" class="category-clear" data-picker-clear aria-label="${escapeHTML(label)}を消す">×</button>
    <div class="category-picker-panel hidden"></div>
  </div>`;
}

function renderCategoryFields(container, selections = [], { excludeAxisId = null, includeAll = false, prefix = "cat" } = {}) {
  container.innerHTML = state.axes.filter(a => a.id !== excludeAxisId).map((axis, index) => {
    const originalIndex = state.axes.findIndex(a => a.id === axis.id);
    if (includeAll) return `<label>${escapeHTML(axis.name)}<select data-axis-id="${axis.id}" data-axis-index="${originalIndex}" id="${prefix}-${originalIndex}">${categoryOptions(axis.id, selections[originalIndex] || "", true)}</select></label>`;
    return categoryPickerMarkup(axis, originalIndex, selections[originalIndex] || "", prefix);
  }).join("");
}

function readCategoryFields(container) {
  const result = state.axes.map(() => null);
  container.querySelectorAll("[data-axis-index]").forEach(field => { result[Number(field.dataset.axisIndex)] = (field.dataset.selected ?? field.value) || null; });
  return result;
}

function renderPickerPanel(picker, parentId = null, query = "", preserveInput = false, requestedMode = null) {
  const panel = picker.querySelector(".category-picker-panel");
  const axisId = picker.dataset.axisId;
  const selectedId = picker.dataset.selected || null;
  const parent = categoryById(parentId);
  const level = parent ? parent.level + 1 : 1;
  const maxLevel = Number(picker.dataset.maxLevel) || 3;
  const mode = requestedMode || panel.dataset.mode || "search";
  const normalizedQuery = normalizedSearch(query);
  if (!preserveInput) panel.classList.remove("viewing-results");
  const results = mode === "search" && normalizedQuery
    ? activeCategories(axisId).filter(c => c.level <= maxLevel && normalizedSearch(`${categoryPath(c.id)} ${categoryReadingPath(c.id)}`).includes(normalizedQuery))
    : mode === "browse" ? siblingCategories(axisId, parentId, selectedId) : [];
  panel.dataset.parentId = parentId || "";
  panel.dataset.mode = mode;
  const resultButtons = results.map(c => `<button type="button" data-picker-pick="${escapeHTML(c.id)}">${escapeHTML(mode === "search" ? categoryPath(c.id) : c.name)}${mode === "search" && c.reading ? `<small>${escapeHTML(c.reading)}</small>` : ""}</button>`).join("");
  const contents = mode === "search" ? `<div class="category-candidates search-first-results">
    ${normalizedQuery ? `<div class="category-step">検索結果</div><div class="category-results">${resultButtons || `<p class="category-search-empty">一致する分類はありません。</p>`}</div>${isFeeAxis(axisId) ? `<button type="button" class="category-add" data-picker-add>＋「${escapeHTML(query)}」を${["", "大分類", "中分類", "小分類"][level]}に追加</button>` : ""}` : `<p class="category-search-prompt">分類名${isFeeAxis(axisId) ? "・読み仮名" : ""}を入力してください。</p>`}
  </div>` : `<div class="category-candidates">
    <div class="category-step">${parent ? `${escapeHTML(categoryPath(parentId))} › ` : ""}${["", "大分類", "中分類", "小分類"][level]}</div>
    <div class="category-results">${resultButtons}${picker.dataset.maxLevel ? "" : `<button type="button" data-picker-none>分類なし${parent ? "（ここで決定）" : ""}</button>`}</div>
    ${level <= maxLevel ? `<button type="button" class="category-add" data-picker-add>＋ ${["", "大分類", "中分類", "小分類"][level]}を追加</button>` : ""}
  </div>`;
  if (preserveInput && panel.querySelector(".category-candidates")) {
    // Keep the live input node and IME composition intact; replace only candidates.
    panel.querySelector(".category-candidates").outerHTML = contents;
  } else {
    panel.innerHTML = mode === "search" ? `<input class="category-search" type="search" placeholder="${isFeeAxis(axisId) ? "分類名・読み仮名を検索" : "分類名を検索"}" aria-label="${escapeHTML(axisById(axisId)?.name || "分類")}を検索" value="${escapeHTML(query)}"><div class="category-search-controls"><button type="button" class="primary" data-picker-show-results${normalizedQuery ? "" : " disabled"}>候補を見る</button><button type="button" class="secondary" data-picker-browse>一覧から選ぶ</button></div>${contents}` : `<button type="button" class="category-search-launch" data-picker-search>検索する</button>${contents}`;
  }
}

function setPickerSelection(picker, categoryId) {
  picker.dataset.selected = categoryId || "";
  picker.querySelector(".category-choice-text").textContent = categoryId ? categoryPath(categoryId) : "分類なし";
  picker.querySelector(".category-picker-panel").classList.add("hidden");
  picker.querySelector("[data-picker-open]").setAttribute("aria-expanded", "false");
  picker.dispatchEvent(new CustomEvent("categorychange", { bubbles: true, detail: { categoryId: categoryId || null } }));
}

async function addCategoryFromPicker(picker) {
  const panel = picker.querySelector(".category-picker-panel");
  const parentId = panel.dataset.parentId || null;
  const query = picker.querySelector(".category-search")?.value.trim() || "";
  const category = await createCategory(picker.dataset.axisId, parentId, query);
  if (!category) return;
  if (category.level >= (Number(picker.dataset.maxLevel) || 3)) { setPickerSelection(picker, category.id); return; }
  renderPickerPanel(picker, category.id, "", false, "browse");
}

function bindCategoryPickers() {
  document.addEventListener("pointerdown", event => {
    // Choosing a result must not blur the composing input before its click arrives.
    if (event.target.closest(".category-results button")) event.preventDefault();
  });
  document.addEventListener("click", async event => {
    const picker = event.target.closest(".category-picker");
    if (!picker) { document.querySelectorAll(".category-picker-panel").forEach(panel => panel.classList.add("hidden")); return; }
    if (event.target.closest("[data-picker-clear]")) { setPickerSelection(picker, null); return; }
    if (event.target.closest("[data-picker-open]")) {
      const panel = picker.querySelector(".category-picker-panel");
      const opening = panel.classList.contains("hidden");
      document.querySelectorAll(".category-picker-panel").forEach(other => other.classList.add("hidden"));
      if (opening) { renderPickerPanel(picker, null, "", false, "search"); panel.classList.remove("hidden"); panel.querySelector(".category-search").focus(); }
      picker.querySelector("[data-picker-open]").setAttribute("aria-expanded", String(opening));
      return;
    }
    if (event.target.closest("[data-picker-none]")) { setPickerSelection(picker, picker.querySelector(".category-picker-panel").dataset.parentId || null); return; }
    if (event.target.closest("[data-picker-browse]")) { picker.querySelector(".category-search")?.blur(); renderPickerPanel(picker, null, "", false, "browse"); return; }
    if (event.target.closest("[data-picker-search]")) { renderPickerPanel(picker, null, "", false, "search"); picker.querySelector(".category-search").focus(); return; }
    if (event.target.closest("[data-picker-show-results]")) { picker.querySelector(".category-search")?.blur(); picker.querySelector(".category-picker-panel").classList.add("viewing-results"); return; }
    if (event.target.closest("[data-picker-add]")) { await addCategoryFromPicker(picker); return; }
    const picked = event.target.closest("[data-picker-pick]");
    if (picked) {
      const category = categoryById(picked.dataset.pickerPick);
      if (!category) return;
      const query = picker.querySelector(".category-search")?.value.trim();
      const searchMode = picker.querySelector(".category-picker-panel").dataset.mode === "search";
      if ((searchMode && query && !picker.dataset.maxLevel) || category.level >= (Number(picker.dataset.maxLevel) || 3)) setPickerSelection(picker, category.id);
      else renderPickerPanel(picker, category.id, "", false, "browse");
    }
  });
  document.addEventListener("input", event => {
    if (!event.target.matches(".category-search")) return;
    const picker = event.target.closest(".category-picker");
    const query = event.target.value;
    picker.querySelector(".category-picker-panel").classList.remove("viewing-results");
    renderPickerPanel(picker, null, query, true, "search");
    const showResults = picker.querySelector("[data-picker-show-results]");
    if (showResults) showResults.disabled = !normalizedSearch(query);
  });
  document.addEventListener("compositionend", event => {
    if (!event.target.matches(".category-search")) return;
    const picker = event.target.closest(".category-picker");
    renderPickerPanel(picker, null, event.target.value, true, "search");
    const showResults = picker.querySelector("[data-picker-show-results]");
    if (showResults) showResults.disabled = !normalizedSearch(event.target.value);
  });
}

function categorySummary(expense) {
  return expense.categories.map((id, i) => id ? `${state.axes[i]?.name || "分類"}: ${categoryPath(id)}` : "").filter(Boolean).slice(0, 2).join("・") || "未分類";
}

function expensePresentation(expense) {
  const feeIndex = state.axes.findIndex(axis => axis.id === expenseAxis()?.id);
  const placeIndex = state.axes.findIndex((axis, index) => index !== feeIndex);
  const fee = categoryPath(expense.categories[feeIndex]) || "分類なし";
  const place = placeIndex >= 0 ? categoryPath(expense.categories[placeIndex]) || "場所なし" : "";
  const detail = [place, expense.memo?.trim()].filter(Boolean).join("・");
  return { fee, place, detail };
}

async function persist(message) {
  await saveState(state);
  if (message) toast(message);
}

function setScreen(name) {
  ui.screen = name;
  $$(".screen").forEach(s => s.classList.toggle("active", s.id === `screen-${name}`));
  $$(".bottom-nav button").forEach(b => b.classList.toggle("active", b.dataset.screen === name));
  if (name === "calendar") renderCalendar();
  if (name === "summary") renderSummary();
  if (name === "records") renderRecords();
  if (name === "settings") renderSettings();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function setEntryMode(mode) {
  ui.entryMode = mode;
  $$("#entry-mode button").forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
  $("#expense-form").classList.toggle("hidden", mode !== "expense");
  $("#income-form").classList.toggle("hidden", mode !== "income");
  $("#receipt-form").classList.toggle("hidden", mode !== "receipt");
  if (mode === "receipt") renderReceipt();
}

function renderEntry() {
  renderCategoryFields($("#expense-categories"));
  $("#income-category").innerHTML = `<option value="">未分類</option>${state.incomeCategories.filter(c => c.active !== false).map(c => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join("")}`;
  if (!ui.receiptLines.length) addReceiptLine(); else renderReceipt();
  enhanceDateInputs();
}

function addReceiptLine(seed = {}) {
  ui.receiptLines.push({ id: uid("line"), amount: seed.amount || "", memo: seed.memo || "", rate: seed.rate ?? suggestedReceiptRate(seed.categoryId || ""), categoryId: seed.categoryId || "", rateManual: false });
  renderReceipt();
}

function receiptLineMarkup(line, index, axis) {
  return `<div class="receipt-line" data-line-id="${line.id}">
    <div class="receipt-line-top"><strong>明細 ${index + 1}</strong><button class="remove-line" type="button" data-remove-line="${line.id}" aria-label="${index + 1}行目を削除">×</button></div>
    ${categoryPickerMarkup(axis, state.axes.findIndex(a => a.id === axis.id), line.categoryId, `receipt-line-${index}`)}
    <label>税抜金額<input data-field="amount" type="text" inputmode="numeric" value="${escapeHTML(line.amount)}" placeholder="0"></label>
    <label>税区分<select data-field="rate"><option value="8" ${line.rate === 8 ? "selected" : ""}>8％</option><option value="10" ${line.rate === 10 ? "selected" : ""}>10％</option></select></label>
    <label class="receipt-line-memo">メモ<input data-field="memo" value="${escapeHTML(line.memo)}" placeholder=""></label>
    <div class="receipt-line-gross" data-gross-for="${line.id}"></div>
  </div>`;
}

function appendEmptyReceiptLineIfNeeded(row) {
  if (!row || row !== $("#receipt-lines .receipt-line:last-child")) return;
  const amount = row.querySelector('[data-field="amount"]').value.trim();
  const categoryId = row.querySelector(".category-picker").dataset.selected;
  if (!amount && !categoryId) return;
  syncReceiptLinesFromDOM();
  const line = { id: uid("line"), amount: "", memo: "", rate: suggestedReceiptRate("", ui.receiptCommon), categoryId: "", rateManual: false };
  ui.receiptLines.push(line);
  $("#receipt-lines").insertAdjacentHTML("beforeend", receiptLineMarkup(line, ui.receiptLines.length - 1, expenseAxis()));
}

function syncReceiptLinesFromDOM() {
  $$(".receipt-line").forEach(row => {
    const line = ui.receiptLines.find(l => l.id === row.dataset.lineId);
    if (!line) return;
    line.amount = row.querySelector("[data-field=amount]").value;
    line.rate = Number(row.querySelector("[data-field=rate]").value);
    line.categoryId = row.querySelector(".category-picker").dataset.selected || null;
    line.memo = row.querySelector('[data-field="memo"]').value;
  });
}

function renderReceipt() {
  const axis = expenseAxis();
  if (!axis) return;
  if ($("#receipt-common-categories .category-picker")) ui.receiptCommon = readCategoryFields($("#receipt-common-categories"));
  renderCategoryFields($("#receipt-common-categories"), ui.receiptCommon || [], { excludeAxisId: axis.id, prefix: "receipt-common" });
  $("#receipt-lines").innerHTML = ui.receiptLines.map((line, index) => receiptLineMarkup(line, index, axis)).join("");
  updateReceiptCheck();
}

function receiptCalculation() {
  syncReceiptLinesFromDOM();
  const lines = ui.receiptLines.filter(line => line.categoryId || String(line.amount).trim() || line.memo.trim()).map(line => ({ ...line, netAmount: parseMoney(line.amount) }));
  if (!lines.length || lines.some(line => !Number.isInteger(line.netAmount) || line.netAmount <= 0)) throw new Error("各明細の金額を入力してください");
  const actual = parseMoney($("#receipt-total").value);
  if (!Number.isInteger(actual)) throw new Error("税込の合計金額を入力してください");
  const range = receiptGrossRange(lines);
  const allocated = allocateReceiptGross(lines, actual);
  const calculated = allocated.reduce((s, l) => s + l.grossAmount, 0);
  return { lines: allocated, calculated, actual, range };
}

function receiptRangeText(range) {
  return range.minimum === range.maximum ? yen(range.minimum) : `${yen(range.minimum)}〜${yen(range.maximum)}`;
}

function confirmReceiptRange(calc) {
  const dialog = $("#receipt-warning-dialog");
  $("#receipt-warning-range").textContent = `入力内容から想定される税込合計は ${receiptRangeText(calc.range)}、入力した合計は ${yen(calc.actual)} です。`;
  return new Promise(resolve => {
    const finish = value => { dialog.close(); resolve(value); };
    $("#receipt-warning-fix").onclick = () => finish(false);
    $("#receipt-warning-ignore").onclick = () => finish(true);
    dialog.oncancel = event => { event.preventDefault(); finish(false); };
    dialog.showModal();
  });
}

function updateReceiptCheck() {
  const box = $("#receipt-check");
  if (!box) return;
  try {
    const { lines, calculated, actual, range } = receiptCalculation();
    lines.forEach(line => {
      const preview = document.querySelector(`[data-gross-for="${line.id}"]`);
      if (preview) preview.innerHTML = `税込 <strong>${yen(line.grossAmount)}</strong>（税 ${yen(line.taxAmount)}）`;
    });
    const outside = actual < range.minimum || actual > range.maximum;
    box.classList.toggle("error", outside);
    box.innerHTML = `<div class="calculation-total"><span>明細合計</span><strong>${yen(calculated)}</strong></div><p>入力内容から想定される税込合計 ${receiptRangeText(range)}</p>${outside ? `<p><strong>入力漏れ・金額・税率を確認してください</strong></p>` : ""}`;
  } catch (error) {
    document.querySelectorAll("[data-gross-for]").forEach(preview => { preview.textContent = ""; });
    const hasInput = $("#receipt-total").value.trim() && ui.receiptLines.some(line => line.categoryId || String(line.amount).trim());
    box.classList.toggle("error", Boolean(hasInput));
    box.textContent = hasInput ? error.message : "";
  }
}

async function submitExpense(event) {
  event.preventDefault();
  if (!$("#expense-date").value) return toast("支払日を選んでください");
  const amount = parseMoney($("#expense-amount").value);
  if (!Number.isInteger(amount) || amount <= 0) return toast("正しい金額を入力してください");
  const start = $("#allocation-start").value, end = $("#allocation-end").value;
  if ((start || end) && (!start || !end || start > end)) return toast("対象期間を確認してください");
  if (start) { try { monthlyAllocation(amount, start, end); } catch (e) { return toast(e.message); } }
  state.expenses.push({ id: uid("exp"), date: $("#expense-date").value, amount, categories: readCategoryFields($("#expense-categories")), memo: $("#expense-memo").value.trim(), allocationStart: start || null, allocationEnd: end || null, sourceRuleId: null, sourceOccurrence: null, createdAt: new Date().toISOString() });
  await persist("支出を登録しました");
  $("#expense-amount").value = ""; $("#expense-memo").value = ""; $("#allocation-start").value = ""; $("#allocation-end").value = "";
  syncDateTrigger($("#allocation-start")); syncDateTrigger($("#allocation-end"));
}

async function submitIncome(event) {
  event.preventDefault();
  if (!$("#income-date").value) return toast("日付を選んでください");
  const amount = parseMoney($("#income-amount").value);
  if (!Number.isInteger(amount) || amount <= 0) return toast("正しい金額を入力してください");
  state.incomes.push({ id: uid("inc"), date: $("#income-date").value, amount, categoryId: $("#income-category").value || null, memo: $("#income-memo").value.trim(), createdAt: new Date().toISOString() });
  await persist("収入を登録しました");
  $("#income-amount").value = ""; $("#income-memo").value = "";
}

async function submitReceipt(event) {
  event.preventDefault();
  if (!$("#receipt-date").value) return toast("支払日を選んでください");
  let calc;
  try { calc = receiptCalculation(); } catch (e) { return toast(e.message); }
  if (calc.calculated !== calc.actual) return toast("計算結果と支払総額が一致していません");
  if ((calc.actual < calc.range.minimum || calc.actual > calc.range.maximum) && !await confirmReceiptRange(calc)) return;
  if (!confirm(`${calc.lines.length}件の明細を税込合計 ${yen(calc.actual)} で登録しますか？`)) return;
  const common = readCategoryFields($("#receipt-common-categories"));
  const roleIndex = state.axes.findIndex(a => a.id === expenseAxis().id);
  const created = calc.lines.map(line => {
    const categories = [...common]; categories[roleIndex] = line.categoryId || null;
    return { id: uid("exp"), date: $("#receipt-date").value, amount: line.grossAmount, categories, memo: line.memo.trim(), allocationStart: null, allocationEnd: null, sourceRuleId: null, sourceOccurrence: null, createdAt: new Date().toISOString() };
  });
  state.expenses.push(...created);
  await persist(`${created.length}件の支出を登録しました`);
  ui.receiptLines = []; addReceiptLine(); $("#receipt-total").value = ""; updateReceiptCheck();
}

function shiftMonth(month, delta) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return isoDate(d).slice(0, 7);
}

function enhanceDateInputs(root = document) {
  root.querySelectorAll('input[type="date"]').forEach(input => {
    if (input.dataset.dateEnhanced) return;
    input.dataset.dateEnhanced = "true";
    input.type = "hidden";
    const button = document.createElement("button");
    button.type = "button"; button.className = "date-trigger";
    button.dataset.dateFor = input.id;
    button.textContent = input.value ? formatDateJP(input.value) : "日付を選択";
    input.after(button);
  });
}

function syncDateTrigger(input) {
  const button = document.querySelector(`[data-date-for="${input.id}"]`);
  if (button) button.textContent = input.value ? formatDateJP(input.value) : "日付を選択";
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function renderDateDialog() {
  $("#date-picker-month").textContent = formatMonthJP(ui.dateMonth);
  const [year, month] = ui.dateMonth.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = Array.from({ length: firstWeekday }, () => "<span></span>");
  for (let day = 1; day <= count; day++) {
    const date = `${ui.dateMonth}-${String(day).padStart(2, "0")}`;
    cells.push(`<button type="button" data-date-choice="${date}" class="${ui.dateTarget?.value === date ? "selected" : ""}">${day}</button>`);
  }
  $("#date-picker-days").innerHTML = cells.join("");
  $("[data-date-clear]").hidden = ui.dateTarget?.required || false;
}

function setPickedDate(value) {
  if (!ui.dateTarget) return;
  ui.dateTarget.value = value;
  syncDateTrigger(ui.dateTarget);
  $("#date-dialog").close();
  ui.dateTarget = null;
}

function bindDatePicker() {
  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-date-for]");
    if (trigger) {
      ui.dateTarget = document.getElementById(trigger.dataset.dateFor);
      ui.dateMonth = (ui.dateTarget.value || todayISO()).slice(0, 7);
      renderDateDialog(); $("#date-dialog").showModal(); return;
    }
    if (event.target.closest("[data-date-shift]")) { ui.dateMonth = shiftMonth(ui.dateMonth, Number(event.target.dataset.dateShift)); renderDateDialog(); return; }
    const choice = event.target.closest("[data-date-choice]"); if (choice) { setPickedDate(choice.dataset.dateChoice); return; }
    if (event.target.closest("[data-date-today]")) { setPickedDate(todayISO()); return; }
    if (event.target.closest("[data-date-clear]")) { setPickedDate(""); return; }
    if (event.target.closest("[data-date-close]")) { $("#date-dialog").close(); ui.dateTarget = null; }
  });
}

function renderCalendar() {
  const month = ui.calendarMonth;
  $("#calendar-month").textContent = formatMonthJP(month);
  const expenses = state.expenses.filter(e => e.date.startsWith(month));
  $("#calendar-total").textContent = yen(expenses.reduce((s, e) => s + e.amount, 0));
  const [year, monthNum] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, monthNum - 1, 1));
  const gridStart = new Date(first); gridStart.setUTCDate(1 - first.getUTCDay());
  const totals = expenses.reduce((map, e) => { (map[e.date] ||= []).push(e); return map; }, {});
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(gridStart); d.setUTCDate(gridStart.getUTCDate() + i);
    const date = isoDate(d), inMonth = date.startsWith(month);
    const total = (totals[date] || []).reduce((s, e) => s + e.amount, 0);
    cells.push(`<button class="calendar-day ${inMonth ? "" : "other"} ${ui.selectedDay === date ? "selected" : ""}" data-day="${date}"><span class="date-num">${d.getUTCDate()}</span>${total ? `<span class="day-amount">${yen(total)}</span>` : ""}</button>`);
  }
  $("#calendar-grid").innerHTML = cells.join("");
  renderDayDetails();
}

function renderDayDetails() {
  const box = $("#day-details");
  $$("#calendar-display-mode button").forEach(button => button.classList.toggle("active", button.dataset.calendarView === ui.calendarView));
  if (!ui.selectedDay) { box.innerHTML = `<div class="empty-state">日付をタップすると、その日の支出が表示されます。</div>`; return; }
  const expenses = state.expenses.filter(e => e.date === ui.selectedDay);
  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const roleIndex = state.axes.findIndex(axis => axis.id === expenseAxis().id);
  let contents = "";
  if (ui.calendarView === "individual") {
    contents = expenses.map(e => { const view = expensePresentation(e); return `<button class="expense-row" data-edit-expense="${e.id}"><span class="expense-row-main">${escapeHTML(view.fee)}</span><strong>${yen(e.amount)}</strong><small class="expense-row-detail">${escapeHTML(view.detail)}</small></button>`; }).join("");
  } else {
    const groups = new Map();
    for (const expense of expenses) {
      const root = categoryAtLevel(expense.categories[roleIndex], 1);
      const key = root?.id || "unassigned";
      const group = groups.get(key) || { name: root?.name || "未分類", amount: 0 };
      group.amount += expense.amount; groups.set(key, group);
    }
    contents = [...groups.values()].sort((a, b) => b.amount - a.amount).map(group => `<div class="expense-row grouped-row"><span>${escapeHTML(group.name)}</span><strong>${yen(group.amount)}</strong></div>`).join("");
  }
  box.innerHTML = `<div class="day-header"><h3>${formatDateJP(ui.selectedDay)}</h3><strong>${yen(total)}</strong></div>` + (contents || `<div class="empty-state">支出はありません。</div>`);
}

function categoryMatches(selectedId, actualId) {
  if (!selectedId) return true;
  let current = categoryById(actualId);
  while (current) { if (current.id === selectedId) return true; current = categoryById(current.parentId); }
  return false;
}

function categoryAtLevel(actualId, level) {
  let current = categoryById(actualId);
  if (!current) return null;
  while (current && current.level > level) current = categoryById(current.parentId);
  return current?.level === level ? current : null;
}

function summaryBounds() {
  return periodBounds(ui.summaryPeriod, ui.summaryAnchor, $("#summary-start")?.value || `${now.slice(0,7)}-01`, $("#summary-end")?.value || now);
}

function renderSummaryControls() {
  $("#summary-axis").innerHTML = state.axes.map(a => `<option value="${a.id}" ${ui.summaryAxis === a.id ? "selected" : ""}>${escapeHTML(a.name)}</option>`).join("");
  $("#summary-level").value = String(ui.summaryLevel);
  $("#summary-filters").innerHTML = state.axes.map(axis => {
    const selected = categoryById(ui.summaryFilters[axis.id]);
    const path = selected?.axisId === axis.id ? categoryAncestors(selected.id) : [];
    const major = path[0]?.id || "", middle = path[1]?.id || "", minor = path[2]?.id || "";
    const options = (parentId, chosen, blank) => `<option value="">${blank}</option>${siblingCategories(axis.id, parentId, chosen).map(c => `<option value="${escapeHTML(c.id)}" ${chosen === c.id ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}`;
    return `<div class="summary-filter-axis"><strong>${escapeHTML(axis.name)}</strong>
      <label>大分類<select data-filter-axis="${axis.id}" data-filter-level="1">${options(null, major, "すべて")}</select></label>
      ${major ? `<label>中分類<select data-filter-axis="${axis.id}" data-filter-level="2">${options(major, middle, "ここまで")}</select></label>` : ""}
      ${middle ? `<label>小分類<select data-filter-axis="${axis.id}" data-filter-level="3">${options(middle, minor, "ここまで")}</select></label>` : ""}
    </div>`;
  }).join("");
}

function renderSummary() {
  renderSummaryControls();
  $$("#summary-chart-mode button").forEach(button => button.classList.toggle("active", button.dataset.chart === ui.chartMode));
  $$("#summary-period-mode button").forEach(b => b.classList.toggle("active", b.dataset.period === ui.summaryPeriod));
  $$("#summary-basis button").forEach(b => b.classList.toggle("active", b.dataset.basis === ui.summaryBasis));
  $("#custom-range").classList.toggle("hidden", ui.summaryPeriod !== "custom");
  const bounds = summaryBounds();
  if (ui.summaryPeriod === "month") $("#summary-period-title").textContent = formatMonthJP(ui.summaryAnchor);
  else if (ui.summaryPeriod === "year") $("#summary-period-title").textContent = `${ui.summaryAnchor.slice(0, 4)}年`;
  else $("#summary-period-title").textContent = bounds.start && bounds.end ? `${bounds.start.replaceAll("-", "/")}〜${bounds.end.replaceAll("-", "/")}` : "期間を選択";
  if (!bounds.start || !bounds.end || bounds.start > bounds.end) { $("#summary-total").textContent = yen(0); $("#summary-chart").innerHTML = `<div class="empty-state">集計期間を確認してください。</div>`; $("#summary-expense-details").innerHTML = ""; return; }
  const axisIndex = state.axes.findIndex(a => a.id === ui.summaryAxis);
  const rows = new Map();
  let total = 0;
  for (const expense of state.expenses) {
    const passes = state.axes.every((axis, i) => categoryMatches(ui.summaryFilters[axis.id], expense.categories[i]));
    if (!passes) continue;
    const amount = expenseAmountInPeriod(expense, bounds.start, bounds.end, ui.summaryBasis);
    if (!amount) continue;
    total += amount;
    const group = categoryAtLevel(expense.categories[axisIndex], ui.summaryLevel);
    const key = group?.id || "unassigned";
    const label = group?.name || (ui.summaryLevel === 1 ? "未分類" : `${["", "", "中", "小"][ui.summaryLevel]}分類未指定`);
    const row = rows.get(key) || { key, categoryId: group?.id || null, label, amount: 0, expenses: [] };
    row.amount += amount;
    row.expenses.push({ expense, amount });
    rows.set(key, row);
  }
  $("#summary-total").textContent = yen(total);
  $("#summary-basis-label").textContent = ui.summaryBasis === "payment" ? "支払額の合計" : "期間配分した経費";
  const sorted = [...rows.values()].sort((a, b) => b.amount - a.amount);
  ui.summaryRows = sorted;
  const max = sorted[0]?.amount || 1;
  const colors = ["#e36d35", "#1f6886", "#efb44c", "#5f8f76", "#7c6aa9", "#b65f70", "#6699ad", "#a67b53"];
  $("#summary-drill-navigation").innerHTML = ui.summaryDrillPath.length ? `<div class="summary-drill-nav"><span>${ui.summaryDrillPath.map(item => escapeHTML(item.label)).join(" › ")}</span><button type="button" class="text-button" id="summary-drill-back">一つ上に戻る</button></div>` : "";
  if (!sorted.length) { $("#summary-chart").innerHTML = `<div class="empty-state">この期間の支出はありません。</div>`; $("#summary-expense-details").innerHTML = ""; return; }
  const canDrill = ui.summaryLevel < 3;
  if (ui.chartMode === "pie") {
    let offset = 0;
    const segments = sorted.map((row, index) => { const start = offset; offset += row.amount / total * 100; return `${colors[index % colors.length]} ${start}% ${offset}%`; });
    $("#summary-chart").innerHTML = `<button type="button" class="pie-chart" aria-label="分類別の割合${canDrill ? "。押すと下の分類を表示" : ""}" style="background:conic-gradient(${segments.join(",")})" ${canDrill ? "data-summary-pie-drill" : "disabled"}></button><div class="pie-legend">${sorted.map((row, index) => `<button type="button" class="pie-legend-row" data-summary-list="${escapeHTML(row.key)}"><span class="pie-swatch" style="background:${colors[index % colors.length]}"></span><span>${escapeHTML(row.label)}</span><strong>${yen(row.amount)}</strong></button>`).join("")}</div>`;
  } else {
    $("#summary-chart").innerHTML = sorted.map(r => `<div class="chart-row"><button type="button" class="chart-label-button chart-label" data-summary-list="${escapeHTML(r.key)}">${escapeHTML(r.label)}</button><button type="button" class="bar-drill" ${canDrill && r.categoryId ? `data-summary-drill="${escapeHTML(r.categoryId)}"` : "disabled"} aria-label="${escapeHTML(r.label)}${canDrill ? "の下の分類を表示" : ""}"><span class="bar-track"><span class="bar" style="display:block;width:${Math.max(1, r.amount / max * 100)}%"></span></span></button><strong class="chart-value">${yen(r.amount)}</strong></div>`).join("");
  }
  renderSummaryExpenseDetails();
}

function renderSummaryExpenseDetails() {
  const row = (ui.summaryRows || []).find(item => item.key === ui.summaryDetailKey);
  if (!row) { $("#summary-expense-details").innerHTML = ""; return; }
  $("#summary-expense-details").innerHTML = `<section class="panel summary-detail-list"><h3>${escapeHTML(row.label)}の支出</h3>${row.expenses.sort((a, b) => b.expense.date.localeCompare(a.expense.date)).map(({ expense, amount }) => { const view = expensePresentation(expense); return `<button class="expense-row" data-edit-expense="${expense.id}"><span class="expense-row-main">${escapeHTML(view.fee)}</span><strong>${yen(amount)}</strong><small class="expense-row-detail">${escapeHTML(view.detail)}</small><small class="record-card-date">${expense.date.replaceAll("-", "/")}</small></button>`; }).join("")}</section>`;
}

function drillSummary(categoryId) {
  const category = categoryById(categoryId);
  if (!category || category.axisId !== ui.summaryAxis || ui.summaryLevel >= 3) return;
  ui.summaryDrillPath.push({ label: category.name, previousFilter: ui.summaryFilters[ui.summaryAxis] || null, previousLevel: ui.summaryLevel });
  ui.summaryFilters[ui.summaryAxis] = category.id;
  ui.summaryLevel += 1;
  ui.summaryDetailKey = null;
  renderSummary();
}

function resetSummaryDrill() {
  ui.summaryDrillPath = [];
  ui.summaryDetailKey = null;
}

function renderRecordFilters() {
  const feeAxis = expenseAxis();
  const placeAxis = state.axes.find(axis => axis.id !== feeAxis?.id);
  $("#records-fee").innerHTML = feeAxis ? categoryOptions(feeAxis.id, ui.recordsFilters.fee, true) : `<option value="">すべて</option>`;
  $("#records-place").innerHTML = placeAxis ? categoryOptions(placeAxis.id, ui.recordsFilters.place, true) : `<option value="">すべて</option>`;
  $("#records-start").value = ui.recordsFilters.start;
  $("#records-end").value = ui.recordsFilters.end;
  $("#records-query").value = ui.recordsFilters.query;
  $("#records-min").value = ui.recordsFilters.minimum;
  $("#records-max").value = ui.recordsFilters.maximum;
  $("#records-expense-filters").classList.toggle("hidden", ui.recordsKind !== "expense");
}

function filteredExpenseRecords() {
  const filters = ui.recordsFilters;
  const feeIndex = state.axes.findIndex(axis => axis.id === expenseAxis()?.id);
  const placeIndex = state.axes.findIndex((axis, index) => index !== feeIndex);
  const minimum = filters.minimum ? parseMoney(filters.minimum) : null;
  const maximum = filters.maximum ? parseMoney(filters.maximum) : null;
  const query = normalizedSearch(filters.query);
  return state.expenses.filter(expense => {
    if (filters.start && expense.date < filters.start) return false;
    if (filters.end && expense.date > filters.end) return false;
    if (filters.fee && !categoryMatches(filters.fee, expense.categories[feeIndex])) return false;
    if (filters.place && !categoryMatches(filters.place, expense.categories[placeIndex])) return false;
    if (Number.isInteger(minimum) && expense.amount < minimum) return false;
    if (Number.isInteger(maximum) && expense.amount > maximum) return false;
    if (query) {
      const categoryText = expense.categories.map(id => id ? `${categoryPath(id)} ${categoryReadingPath(id)}` : "").join(" ");
      if (!normalizedSearch(`${categoryText} ${expense.memo || ""}`).includes(query)) return false;
    }
    return true;
  });
}

function renderRecords() {
  $$("#record-kind button").forEach(b => b.classList.toggle("active", b.dataset.kind === ui.recordsKind));
  $("#records-filter-toggle").classList.toggle("hidden", ui.recordsKind !== "expense");
  if (ui.recordsKind !== "expense") { $("#records-filter-panel").classList.add("hidden"); $("#records-filter-toggle").setAttribute("aria-expanded", "false"); }
  renderRecordFilters();
  renderRecordList();
}

function renderRecordList() {
  const records = (ui.recordsKind === "expense" ? filteredExpenseRecords() : state.incomes).sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
  $("#records-list").innerHTML = records.length ? records.map(r => {
    if (ui.recordsKind === "expense") {
      const view = expensePresentation(r);
      const period = r.allocationStart ? `・配分 ${r.allocationStart}〜${r.allocationEnd}` : "";
      return `<button class="record-card" data-edit-expense="${r.id}"><span class="record-card-main">${escapeHTML(view.fee)}</span><strong>${yen(r.amount)}</strong><small class="record-card-detail">${escapeHTML(view.detail)}${escapeHTML(period)}</small><small class="record-card-date">${r.date.replaceAll("-", "/")}</small></button>`;
    }
    const category = state.incomeCategories.find(c => c.id === r.categoryId)?.name || "未分類";
    return `<button class="record-card" data-edit-income="${r.id}"><span class="record-card-main">${escapeHTML(category)}</span><strong>${yen(r.amount)}</strong><small class="record-card-detail">${escapeHTML(r.memo || "")}</small><small class="record-card-date">${r.date.replaceAll("-", "/")}</small></button>`;
  }).join("") : `<div class="panel empty-state">条件に合う記録はありません。</div>`;
}

function openExpenseDialog(id) {
  const expense = state.expenses.find(e => e.id === id); if (!expense) return;
  const dialog = $("#record-dialog"); dialog.dataset.kind = "expense"; dialog.dataset.id = id; dialog.dataset.mode = "edit"; delete dialog.dataset.periodicId;
  $("#delete-record").classList.remove("hidden");
  $("#dialog-title").textContent = "支出を編集";
  $("#dialog-fields").innerHTML = `<label>支払日<input id="edit-date" type="date" value="${expense.date}"></label><label>金額<input id="edit-amount" type="text" inputmode="numeric" value="${expense.amount.toLocaleString("ja-JP")}"></label><div id="edit-categories" class="category-fields"></div><label>メモ<textarea id="edit-memo" rows="2">${escapeHTML(expense.memo)}</textarea></label><div class="two-col"><label>配分開始<input id="edit-allocation-start" type="date" value="${expense.allocationStart || ""}"></label><label>配分終了<input id="edit-allocation-end" type="date" value="${expense.allocationEnd || ""}"></label></div>`;
  renderCategoryFields($("#edit-categories"), expense.categories, { prefix: "edit" });
  enhanceDateInputs(dialog);
  dialog.showModal();
}

function periodicExpenseDate(item) {
  const current = todayISO();
  if (item.cadence === "monthly" && Number.isInteger(item.dayOfMonth)) {
    const [year, month] = current.slice(0, 7).split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${current.slice(0, 7)}-${String(Math.min(item.dayOfMonth, lastDay)).padStart(2, "0")}`;
  }
  return current;
}

function openPeriodicExpenseRegistration(id) {
  const item = state.periodicExpenses.find(entry => entry.id === id); if (!item) return;
  const dialog = $("#record-dialog"); dialog.dataset.kind = "expense"; dialog.dataset.id = ""; dialog.dataset.mode = "create"; dialog.dataset.periodicId = id;
  $("#delete-record").classList.add("hidden");
  $("#dialog-title").textContent = `${item.name}を登録`;
  $("#dialog-fields").innerHTML = `<label>支払日<input id="edit-date" type="date" value="${periodicExpenseDate(item)}"></label><label>金額<input id="edit-amount" type="text" inputmode="numeric" value="${item.amount ? item.amount.toLocaleString("ja-JP") : ""}"></label><div id="edit-categories" class="category-fields"></div><label>メモ<textarea id="edit-memo" rows="2">${escapeHTML(item.memo || item.name)}</textarea></label><div class="two-col"><label>配分開始<input id="edit-allocation-start" type="date" value=""></label><label>配分終了<input id="edit-allocation-end" type="date" value=""></label></div>`;
  renderCategoryFields($("#edit-categories"), item.categories, { prefix: "periodic-register" });
  enhanceDateInputs(dialog);
  dialog.showModal();
}

function openIncomeDialog(id) {
  const income = state.incomes.find(e => e.id === id); if (!income) return;
  const dialog = $("#record-dialog"); dialog.dataset.kind = "income"; dialog.dataset.id = id; dialog.dataset.mode = "edit"; delete dialog.dataset.periodicId;
  $("#delete-record").classList.remove("hidden");
  $("#dialog-title").textContent = "収入を編集";
  $("#dialog-fields").innerHTML = `<label>日付<input id="edit-date" type="date" value="${income.date}"></label><label>金額<input id="edit-amount" type="text" inputmode="numeric" value="${income.amount.toLocaleString("ja-JP")}"></label><label>分類<select id="edit-income-category"><option value="">未分類</option>${state.incomeCategories.filter(c => c.active !== false || c.id === income.categoryId).map(c => `<option value="${c.id}" ${c.id === income.categoryId ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}</select></label><label>メモ<textarea id="edit-memo" rows="2">${escapeHTML(income.memo)}</textarea></label>`;
  enhanceDateInputs(dialog);
  dialog.showModal();
}

async function saveDialogRecord(event) {
  event.preventDefault();
  if (event.submitter?.value === "cancel") return $("#record-dialog").close();
  if (!$("#edit-date").value) return toast("日付を選んでください");
  const dialog = $("#record-dialog"), kind = dialog.dataset.kind, id = dialog.dataset.id, mode = dialog.dataset.mode || "edit";
  const amount = parseMoney($("#edit-amount").value);
  if (!Number.isInteger(amount) || amount <= 0) return toast("正しい金額を入力してください");
  if (kind === "expense") {
    const start = $("#edit-allocation-start").value, end = $("#edit-allocation-end").value;
    if ((start || end) && (!start || !end || start > end)) return toast("対象期間を確認してください");
    const values = { date: $("#edit-date").value, amount, categories: readCategoryFields($("#edit-categories")), memo: $("#edit-memo").value.trim(), allocationStart: start || null, allocationEnd: end || null };
    if (mode === "create") state.expenses.push({ id: uid("exp"), ...values, sourceRuleId: null, sourceOccurrence: null, createdAt: new Date().toISOString() });
    else Object.assign(state.expenses.find(r => r.id === id), values);
  } else {
    Object.assign(state.incomes.find(r => r.id === id), { date: $("#edit-date").value, amount, categoryId: $("#edit-income-category").value || null, memo: $("#edit-memo").value.trim() });
  }
  await persist(mode === "create" ? "支出を登録しました" : "記録を更新しました"); dialog.close(); renderRecords(); if (ui.screen === "calendar") renderCalendar(); if (ui.settingsView === "periodic-expenses") renderPeriodicExpenseSettings();
}

async function deleteDialogRecord() {
  const dialog = $("#record-dialog"), kind = dialog.dataset.kind, id = dialog.dataset.id;
  if (!confirm("この記録を削除しますか？")) return;
  if (kind === "expense") {
    state.expenses = state.expenses.filter(r => r.id !== id);
    const log = state.recurringLogs.find(l => l.expenseId === id); if (log) { log.expenseId = null; log.status = "deleted"; }
  } else state.incomes = state.incomes.filter(r => r.id !== id);
  await persist("記録を削除しました"); dialog.close(); renderRecords(); if (ui.screen === "calendar") renderCalendar(); if (ui.settingsView === "periodic-expenses") renderPeriodicExpenseSettings();
}

function ruleOccurrences(rule, through = now) {
  const end = rule.endDate && rule.endDate < through ? rule.endDate : through;
  if (!rule.startDate || rule.startDate > end) return [];
  const dates = [];
  if (rule.cadence === "weekly") {
    for (let date = rule.startDate, count = 0; date <= end && count < 10000; date = addDays(date, 7 * rule.interval), count += 1) dates.push(date);
  } else if (rule.cadence === "yearly") {
    const startYear = Number(rule.startDate.slice(0, 4));
    for (let year = startYear, count = 0; year <= Number(end.slice(0,4)) && count < 1000; year += rule.interval, count += 1) {
      const month = Number(rule.monthOfYear || rule.startDate.slice(5, 7));
      const max = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const day = Math.min(Number(rule.dayOfMonth || rule.startDate.slice(8, 10)), max);
      const date = `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
      if (date >= rule.startDate && date <= end) dates.push(date);
    }
  } else {
    const [sy, sm] = rule.startDate.slice(0, 7).split("-").map(Number);
    for (let offset = 0, count = 0; count < 10000; offset += rule.interval, count += 1) {
      const base = new Date(Date.UTC(sy, sm - 1 + offset, 1));
      const year = base.getUTCFullYear(), month = base.getUTCMonth() + 1;
      const max = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const day = Math.min(Number(rule.dayOfMonth || rule.startDate.slice(8, 10)), max);
      const date = `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
      if (date > end) break;
      if (date >= rule.startDate) dates.push(date);
    }
  }
  return dates;
}

async function processRecurring() {
  let added = 0;
  for (const rule of state.recurringRules.filter(r => r.active !== false)) {
    for (const date of ruleOccurrences(rule)) {
      if (state.recurringLogs.some(log => log.ruleId === rule.id && log.occurrenceDate === date)) continue;
      const expenseId = uid("exp");
      state.expenses.push({ id: expenseId, date, amount: rule.amount, categories: [...rule.categories], memo: rule.memo || rule.name, allocationStart: null, allocationEnd: null, sourceRuleId: rule.id, sourceOccurrence: date, createdAt: new Date().toISOString() });
      state.recurringLogs.push({ ruleId: rule.id, occurrenceDate: date, expenseId, status: "generated" });
      added += 1;
    }
  }
  if (added) { await persist(); toast(`定額支出を${added}件補完しました`); }
}

function renderSettings() {
  if (!ui.settingsView) { $(".settings-menu").classList.remove("hidden"); $("#settings-detail").innerHTML = ""; return; }
  $(".settings-menu").classList.add("hidden");
  const renderers = { categories: renderCategorySettings, "periodic-expenses": renderPeriodicExpenseSettings, recurring: renderRecurringSettings, "income-categories": renderIncomeCategorySettings, data: renderDataSettings, install: renderInstallSettings };
  renderers[ui.settingsView]?.();
}

function settingsHeader(title) {
  return `<div class="panel-inline"><button class="text-button" data-settings-back>‹ 戻る</button><strong>${escapeHTML(title)}</strong><span></span></div>`;
}

function renderCategorySettings() {
  const detail = $("#settings-detail");
  detail.innerHTML = settingsHeader("分類軸と項目") + `<div class="panel compact-controls"><label>レシート明細で変える軸<select id="receipt-axis-setting">${state.axes.map(a => `<option value="${a.id}" ${a.id === expenseAxis()?.id ? "selected" : ""}>${escapeHTML(a.name)}</option>`).join("")}</select></label><p class="hint">レシート入力で、明細ごとに選ぶ分類軸です。</p></div><button type="button" class="secondary bulk-category-launch" id="open-bulk-categories">＋ 費目の小分類を一括登録</button>` + state.axes.map(axis => {
    return `<div class="panel axis-card" data-axis-card="${axis.id}"><label>分類軸の名前<input data-axis-name="${axis.id}" value="${escapeHTML(axis.name)}"></label>${renderCategoryTree(axis.id)}<button class="secondary" data-add-root="${axis.id}">＋ 大分類を追加</button></div>`;
  }).join("");
}

function renderCategoryTree(axisId, parentId = null) {
  const children = siblingCategories(axisId, parentId);
  return `<ul class="tree-list" data-tree-parent="${parentId || ""}">${children.map(category => {
    const hasChildren = siblingCategories(axisId, category.id).length > 0;
    const expanded = ui.categoryExpanded.has(category.id);
    return `<li class="tree-item" data-category-id="${category.id}"><div class="tree-row"><span class="drag-handle" draggable="true" data-drag-category="${category.id}" aria-label="${escapeHTML(category.name)}を並べ替え">☰</span>${category.level < 3 ? `<button type="button" class="tree-toggle" data-expand-category="${category.id}" aria-expanded="${expanded}">${expanded ? "−" : "+"}</button>` : `<span class="tree-spacer"></span>`}<span class="tree-name">${escapeHTML(category.name)}${isFeeAxis(axisId) && category.reading ? `<small class="tree-reading">${escapeHTML(category.reading)}</small>` : ""}</span><span class="tree-tax">${category.taxRate ? `${category.taxRate}％` : ""}</span><div class="category-actions"><button type="button" class="mini-button category-actions-button" data-category-actions="${category.id}" aria-expanded="false" aria-label="${escapeHTML(category.name)}の操作">操作</button><div class="category-actions-menu hidden"><button type="button" data-category-add="${category.id}" ${category.level >= 3 ? "disabled" : ""}>追加</button><button type="button" data-category-edit="${category.id}">編集</button><button type="button" class="danger-text" data-category-delete="${category.id}">削除</button></div></div></div>${hasChildren && expanded ? renderCategoryTree(axisId, category.id) : ""}</li>`;
  }).join("")}</ul>`;
}

let bulkCategoryPending = [];
let bulkCategoryRowNumber = 0;
let bulkCategorySaving = false;
let pendingCategoryCreate = null;

function bulkCategoryRowMarkup(parentId = "") {
  const number = ++bulkCategoryRowNumber;
  return `<div class="bulk-category-row" data-bulk-row="${number}">
    <div class="form-heading"><strong>小分類 ${number}</strong><button type="button" class="text-button bulk-category-remove" data-bulk-remove="${number}" aria-label="小分類 ${number} を削除">×</button></div>
    ${categoryPickerMarkup(state.axes[0], 0, parentId, `bulk-parent-${number}`, { maxLevel: 2, label: "大分類・中分類" })}
    <label>小分類名<input data-bulk-field="name" autocomplete="off" placeholder="例：鮭"></label>
    <label>読み仮名（ひらがな）<input data-bulk-field="reading" autocomplete="off" placeholder="例：さけ"></label>
    <label>消費税率<select data-bulk-field="tax"><option value="8">8％</option><option value="10">10％</option></select></label>
  </div>`;
}

function openBulkCategories() {
  bulkCategoryPending = [];
  bulkCategoryRowNumber = 0;
  $("#bulk-category-rows").innerHTML = bulkCategoryRowMarkup();
  showBulkCategoryPhase("edit");
  $("#bulk-category-dialog").showModal();
}

function showBulkCategoryPhase(phase) {
  $("#bulk-category-form").classList.toggle("hidden", phase !== "edit");
  $("#bulk-category-warning").classList.toggle("hidden", phase !== "warning");
  $("#bulk-category-review").classList.toggle("hidden", phase !== "review");
  $("#bulk-category-dialog .dialog-card").scrollTop = 0;
}

function appendBulkCategoryRowIfNeeded(input) {
  const row = input.closest(".bulk-category-row");
  if (!input.value.trim() || row !== $("#bulk-category-rows .bulk-category-row:last-child")) return;
  const parentId = row.querySelector(".category-picker").dataset.selected;
  $("#bulk-category-rows").insertAdjacentHTML("beforeend", bulkCategoryRowMarkup(parentId));
}

function collectBulkCategories() {
  const entries = [];
  for (const row of $$("#bulk-category-rows .bulk-category-row")) {
    const parentId = row.querySelector(".category-picker").dataset.selected;
    const name = row.querySelector('[data-bulk-field="name"]').value.trim();
    const reading = row.querySelector('[data-bulk-field="reading"]').value.trim();
    const taxRate = Number(row.querySelector('[data-bulk-field="tax"]').value);
    if (!name && !reading) continue;
    if (!name) throw new Error("読み仮名を入力した行には小分類名も入力してください");
    const parent = categoryById(parentId);
    if (!parent || parent.axisId !== state.axes[0].id || parent.level !== 2 || parent.active === false) throw new Error(`「${name}」の大分類・中分類を選択してください`);
    if (!validReading(reading)) throw new Error(`「${name}」の読み仮名はひらがなで入力してください`);
    if (![8, 10].includes(taxRate)) throw new Error(`「${name}」の消費税率を確認してください`);
    entries.push({ parentId, name, reading, taxRate });
  }
  if (!entries.length) throw new Error("小分類名を入力してください");
  return entries;
}

function bulkCategoryDuplicates(entries) {
  const seen = new Set();
  const existing = new Set(state.categories.filter(category => category.axisId === state.axes[0].id && category.level === 3).map(category => category.name.normalize("NFKC").trim()));
  return entries.filter(entry => {
    const name = entry.name.normalize("NFKC").trim();
    const duplicate = existing.has(name) || seen.has(name);
    seen.add(name);
    return duplicate;
  });
}

function showBulkCategoryReview() {
  $("#bulk-category-review-list").innerHTML = bulkCategoryPending.map(entry => `<li><strong>${escapeHTML(categoryPath(entry.parentId))} › ${escapeHTML(entry.name)}</strong><small>${escapeHTML(entry.reading || "読み仮名なし")}・${entry.taxRate}％</small></li>`).join("");
  $("#bulk-category-review-count").textContent = `${bulkCategoryPending.length}件の小分類を登録しますか？`;
  showBulkCategoryPhase("review");
}

function submitBulkCategoryDraft(event) {
  event.preventDefault();
  try { bulkCategoryPending = collectBulkCategories(); }
  catch (error) { toast(error.message); return; }
  const duplicates = bulkCategoryDuplicates(bulkCategoryPending);
  if (duplicates.length) {
    const existingNames = new Set(state.categories.filter(category => category.axisId === state.axes[0].id && category.level === 3).map(category => category.name.normalize("NFKC").trim()));
    $("#bulk-category-warning-title").textContent = duplicates.some(entry => existingNames.has(entry.name.normalize("NFKC").trim()))
      ? "登録済みのものがありそうですが、登録しますか？"
      : "登録予定の一覧に同じ名前があります。登録しますか？";
    $("#bulk-category-duplicate-list").innerHTML = duplicates.map(entry => `<li>${escapeHTML(entry.name)}</li>`).join("");
    showBulkCategoryPhase("warning");
  } else showBulkCategoryReview();
}

async function registerBulkCategories() {
  if (!bulkCategoryPending.length || bulkCategorySaving) return;
  bulkCategorySaving = true;
  $("#bulk-review-register").disabled = true;
  const previousCategories = state.categories;
  const previousExpanded = new Set(ui.categoryExpanded);
  state.categories = [...state.categories];
  for (const entry of bulkCategoryPending) {
    const siblings = siblingCategories(state.axes[0].id, entry.parentId);
    state.categories.push({ id: uid("cat"), axisId: state.axes[0].id, parentId: entry.parentId, level: 3,
      name: entry.name, reading: entry.reading, active: true,
      sortOrder: siblings.length ? Math.max(...siblings.map(category => category.sortOrder ?? 0)) + 1 : 0,
      taxRate: entry.taxRate });
    ui.categoryExpanded.add(entry.parentId);
  }
  try { await persist(`${bulkCategoryPending.length}件の小分類を登録しました`); }
  catch (error) { state.categories = previousCategories; ui.categoryExpanded = previousExpanded; toast(`登録できません: ${error.message}`); return; }
  finally { bulkCategorySaving = false; $("#bulk-review-register").disabled = false; }
  bulkCategoryPending = [];
  $("#bulk-category-dialog").close();
  renderCategorySettings();
  renderEntry();
}

async function createCategory(axisId, parentId = null, initialName = "") {
  const parent = parentId ? categoryById(parentId) : null;
  const values = await new Promise(resolve => {
    pendingCategoryCreate = resolve;
    $("#category-create-title").textContent = parent ? `${categoryPath(parent.id)}に${["", "", "中分類", "小分類"][parent.level + 1]}を追加` : "大分類を追加";
    $("#category-create-name").value = initialName;
    $("#category-create-reading").value = "";
    $("#category-create-reading-field").classList.toggle("hidden", !isFeeAxis(axisId));
    $("#category-create-tax").value = String(parent ? inheritedTaxRate(parent.id) ?? 8 : 8);
    $("#category-create-dialog").showModal();
    $("#category-create-name").focus();
  });
  if (!values) return null;
  const siblings = siblingCategories(axisId, parentId);
  const category = { id: uid("cat"), axisId, parentId: parent?.id || null, level: parent ? parent.level + 1 : 1, name: values.name, reading: values.reading, active: true, sortOrder: siblings.length ? Math.max(...siblings.map(item => item.sortOrder ?? 0)) + 1 : 0, taxRate: values.taxRate };
  state.categories.push(category);
  if (parent) ui.categoryExpanded.add(parent.id);
  await persist("分類を追加しました");
  if (ui.settingsView === "categories") renderCategorySettings();
  return category;
}

function finishCategoryCreate(values = null) {
  $("#category-create-dialog").close();
  const resolve = pendingCategoryCreate;
  pendingCategoryCreate = null;
  resolve?.(values);
}

function submitCategoryCreate(event) {
  event.preventDefault();
  const name = $("#category-create-name").value.trim();
  const reading = $("#category-create-reading-field").classList.contains("hidden") ? "" : $("#category-create-reading").value.trim();
  if (!name) return toast("分類名を入力してください");
  if (!validReading(reading)) return toast("読み仮名はひらがなで入力してください");
  const tax = $("#category-create-tax").value;
  finishCategoryCreate({ name, reading, taxRate: tax ? Number(tax) : null });
}

async function addCategory(axisId, parentId = null) {
  await createCategory(axisId, parentId);
}

function closeCategoryMenus(except = null) {
  document.querySelectorAll(".category-actions-menu").forEach(menu => { if (menu !== except) menu.classList.add("hidden"); });
  document.querySelectorAll("[data-category-actions]").forEach(button => { if (!except || !button.parentElement.contains(except)) button.setAttribute("aria-expanded", "false"); });
}

function openCategoryEditor(id) {
  const category = categoryById(id); if (!category) return;
  const dialog = $("#category-dialog"); dialog.dataset.categoryId = id;
  $("#category-edit-name").value = category.name;
  $("#category-edit-reading").value = category.reading || "";
  $("#category-edit-reading-field").classList.toggle("hidden", !isFeeAxis(category.axisId));
  $("#category-edit-tax").value = category.taxRate == null ? "" : String(category.taxRate);
  dialog.showModal();
}

async function submitCategoryEdit(event) {
  event.preventDefault();
  const category = categoryById($("#category-dialog").dataset.categoryId); if (!category) return;
  const name = $("#category-edit-name").value.trim();
  const reading = isFeeAxis(category.axisId) ? $("#category-edit-reading").value.trim() : "";
  if (!name) return toast("分類名を入力してください");
  if (!validReading(reading)) return toast("読み仮名はひらがなで入力してください");
  const tax = $("#category-edit-tax").value;
  category.name = name; category.reading = reading; category.taxRate = tax ? Number(tax) : null;
  await persist("分類を更新しました");
  $("#category-dialog").close(); renderCategorySettings(); renderEntry();
}

async function deleteCategory(id) {
  const category = categoryById(id); if (!category) return;
  if (state.categories.some(c => c.parentId === id && c.active !== false)) return toast("先に子分類を削除してください");
  const used = state.expenses.some(e => e.categories.includes(id)) || state.recurringRules.some(r => r.categories.includes(id)) || state.periodicExpenses.some(item => item.categories.includes(id));
  if (!confirm(used ? "この分類を一覧から非表示にします。既存の記録は分類名を保ったまま集計されます。" : "この分類を削除しますか？")) return;
  category.active = false; await persist("分類を非表示にしました"); renderCategorySettings(); renderEntry();
}

async function moveCategory(sourceId, targetId) {
  if (!sourceId || sourceId === targetId) return;
  const source = categoryById(sourceId), target = categoryById(targetId);
  if (!source || !target || source.axisId !== target.axisId || source.parentId !== target.parentId) return;
  const siblings = siblingCategories(source.axisId, source.parentId);
  const from = siblings.findIndex(item => item.id === sourceId);
  const to = siblings.findIndex(item => item.id === targetId);
  if (from < 0 || to < 0) return;
  siblings.splice(from, 1);
  siblings.splice(to, 0, source);
  siblings.forEach((item, index) => { item.sortOrder = index; });
  await persist("表示順を変更しました");
  renderCategorySettings();
}

function bindCategorySorting() {
  let draggedId = null;
  let floating = null;
  let dropTarget = null;
  const settings = $("#screen-settings");
  const validTarget = (sourceId, target) => {
    const source = categoryById(sourceId), targetCategory = categoryById(target?.dataset.categoryId);
    return source && targetCategory && source.id !== targetCategory.id && source.axisId === targetCategory.axisId && source.parentId === targetCategory.parentId;
  };
  const markTarget = target => {
    dropTarget?.classList.remove("drop-target");
    dropTarget = target;
    dropTarget?.classList.add("drop-target");
  };
  const clearVisuals = () => {
    floating?.remove(); floating = null;
    markTarget(null);
    settings.querySelectorAll(".sorting-source").forEach(row => row.classList.remove("sorting-source"));
    document.body.classList.remove("category-dragging");
  };
  settings.addEventListener("dragstart", event => {
    const handle = event.target.closest("[data-drag-category]");
    if (!handle) return;
    draggedId = handle.dataset.dragCategory;
    handle.closest(".tree-row")?.classList.add("sorting-source");
    document.body.classList.add("category-dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedId);
  });
  settings.addEventListener("dragover", event => {
    const target = event.target.closest(".tree-item");
    if (draggedId && validTarget(draggedId, target)) { event.preventDefault(); markTarget(target); }
    else markTarget(null);
  });
  settings.addEventListener("drop", event => {
    const target = event.target.closest(".tree-item");
    if (!draggedId || !validTarget(draggedId, target)) { clearVisuals(); return; }
    event.preventDefault();
    const sourceId = draggedId; draggedId = null; clearVisuals(); moveCategory(sourceId, target.dataset.categoryId);
  });
  settings.addEventListener("dragend", () => { draggedId = null; clearVisuals(); });
  let pointerStart = null;
  settings.addEventListener("pointerdown", event => {
    const handle = event.target.closest("[data-drag-category]");
    if (!handle || event.pointerType === "mouse") return;
    const row = handle.closest(".tree-row"), rect = row.getBoundingClientRect();
    floating = row.cloneNode(true); floating.classList.add("drag-floating");
    floating.style.width = `${rect.width}px`; floating.style.left = `${rect.left}px`; floating.style.top = `${rect.top}px`;
    document.body.appendChild(floating); row.classList.add("sorting-source"); document.body.classList.add("category-dragging");
    pointerStart = { id: handle.dataset.dragCategory, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    handle.setPointerCapture(event.pointerId);
  });
  settings.addEventListener("pointermove", event => {
    if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
    event.preventDefault();
    floating.style.transform = `translate3d(${event.clientX - pointerStart.x}px, ${event.clientY - pointerStart.y}px, 0)`;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tree-item");
    markTarget(validTarget(pointerStart.id, target) ? target : null);
  });
  settings.addEventListener("pointerup", event => {
    if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
    const start = pointerStart; pointerStart = null;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tree-item");
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 8;
    clearVisuals();
    if (moved && validTarget(start.id, target)) moveCategory(start.id, target.dataset.categoryId);
  });
  settings.addEventListener("pointercancel", () => { pointerStart = null; clearVisuals(); });
}

function renderIncomeCategorySettings() {
  $("#settings-detail").innerHTML = settingsHeader("収入の分類") + `<div class="panel"><ul class="tree-list">${state.incomeCategories.filter(c => c.active !== false).map(c => `<li><span>${escapeHTML(c.name)}</span><button class="mini-button" data-rename-income-cat="${c.id}">変更</button><button class="mini-button" data-delete-income-cat="${c.id}">削除</button></li>`).join("")}</ul><button class="secondary" id="add-income-category">＋ 分類を追加</button></div>`;
}

function ruleCadenceLabel(rule) {
  if (rule.cadence === "weekly") return rule.interval === 1 ? "毎週" : `${rule.interval}週ごと`;
  if (rule.cadence === "yearly") return rule.interval === 1 ? "毎年" : `${rule.interval}年ごと`;
  return rule.interval === 1 ? "毎月" : `${rule.interval}か月ごと`;
}

function optionalNumber(value) {
  if (String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : NaN;
}

function periodicScheduleLabel(item) {
  const parts = [];
  if (item.cadence) parts.push(ruleCadenceLabel({ ...item, interval: item.interval || 1 }));
  if (item.dayOfMonth) parts.push(`${item.dayOfMonth}日`);
  if (item.monthOfYear) parts.push(`${item.monthOfYear}月`);
  return parts.join("・") || "繰り返し未設定";
}

function periodicMatches(item) {
  const feeId = item.categories?.[0];
  if (!feeId) return [];
  const currentMonth = todayISO().slice(0, 7);
  return state.expenses.filter(expense => expense.date.startsWith(currentMonth) && expense.categories?.[0] === feeId)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

function renderPeriodicExpenseSettings() {
  const items = [...state.periodicExpenses].sort((a, b) => a.name.localeCompare(b.name, "ja"));
  $("#settings-detail").innerHTML = settingsHeader("定期支出の登録") + `<div class="panel"><button class="primary large" id="new-periodic-expense">新しい定期支出を作る</button></div><div id="periodic-expense-editor"></div><div class="periodic-expense-list">${items.length ? items.map(item => {
    const matches = periodicMatches(item);
    const templateDetail = [item.amount ? yen(item.amount) : "金額未設定", item.categories?.[0] ? categoryPath(item.categories[0]) : "費目未設定", periodicScheduleLabel(item)].join("・");
    return `<section class="periodic-expense-card"><div class="form-heading"><strong>${escapeHTML(item.name)}</strong><button type="button" class="mini-button" data-edit-periodic="${item.id}">設定を編集</button></div><p class="rule-meta">${escapeHTML(templateDetail)}</p>${matches.length ? `<div class="periodic-match-list">${matches.map(expense => `<button type="button" class="periodic-match" data-edit-expense="${expense.id}"><span><small>${escapeHTML(expense.date.replaceAll("-", "/"))}</small><strong>${escapeHTML(expense.memo || categorySummary(expense))}</strong></span><b>${yen(expense.amount)}</b><em>編集</em></button>`).join("")}</div>` : `<button type="button" class="primary periodic-register" data-register-periodic="${item.id}">登録</button>`}</section>`;
  }).join("") : `<div class="panel empty-state">登録済みの定期支出はありません。</div>`}</div>`;
}

function showPeriodicExpenseEditor(id = null) {
  const item = id ? state.periodicExpenses.find(entry => entry.id === id) : null;
  const seed = item || { name: "", amount: null, cadence: null, interval: null, dayOfMonth: null, monthOfYear: null, startDate: null, endDate: null, categories: state.axes.map(() => null), memo: "" };
  $("#periodic-expense-editor").innerHTML = `<form id="periodic-expense-form" class="panel form-stack" data-periodic-id="${item?.id || ""}"><h2>${item ? "定期支出を編集" : "定期支出を作成"}</h2><label>名前<input id="periodic-name" value="${escapeHTML(seed.name)}" required placeholder="例：家賃"></label><label>金額<input id="periodic-amount" type="text" inputmode="numeric" value="${seed.amount || ""}" placeholder="未入力でも保存できます"></label><div class="two-col"><label>繰り返し<select id="periodic-cadence"><option value="">未設定</option><option value="monthly" ${seed.cadence === "monthly" ? "selected" : ""}>月ごと</option><option value="weekly" ${seed.cadence === "weekly" ? "selected" : ""}>週ごと</option><option value="yearly" ${seed.cadence === "yearly" ? "selected" : ""}>年ごと</option></select></label><label>間隔<input id="periodic-interval" type="number" min="1" max="120" value="${seed.interval || ""}"></label></div><div class="two-col"><label>毎月・毎年の日<input id="periodic-day" type="number" min="1" max="31" value="${seed.dayOfMonth || ""}"></label><label>毎年の月<input id="periodic-month" type="number" min="1" max="12" value="${seed.monthOfYear || ""}"></label></div><div class="two-col"><label>開始日<input id="periodic-start" type="date" value="${seed.startDate || ""}"></label><label>終了日<input id="periodic-end" type="date" value="${seed.endDate || ""}"></label></div><div id="periodic-categories" class="category-fields"></div><label>メモ<textarea id="periodic-memo" rows="2">${escapeHTML(seed.memo || "")}</textarea></label><div class="dialog-actions">${item ? `<button type="button" class="danger" data-delete-periodic="${item.id}">削除</button>` : `<span></span>`}<button type="button" class="secondary" id="cancel-periodic-expense">キャンセル</button><button type="submit" class="primary">保存</button></div></form>`;
  renderCategoryFields($("#periodic-categories"), seed.categories, { prefix: "periodic" });
  enhanceDateInputs($("#periodic-expense-editor"));
  $("#periodic-expense-editor").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitPeriodicExpense(event) {
  event.preventDefault();
  const form = event.target.closest("#periodic-expense-form"); if (!form) return;
  const name = $("#periodic-name").value.trim();
  if (!name) return toast("名前を入力してください");
  const amountText = $("#periodic-amount").value.trim();
  const amount = amountText ? parseMoney(amountText) : null;
  const interval = optionalNumber($("#periodic-interval").value), day = optionalNumber($("#periodic-day").value), month = optionalNumber($("#periodic-month").value);
  const startDate = $("#periodic-start").value || null, endDate = $("#periodic-end").value || null;
  if (amount !== null && (!Number.isInteger(amount) || amount <= 0)) return toast("金額を確認してください");
  if (Number.isNaN(interval) || (interval !== null && (interval < 1 || interval > 120))) return toast("間隔を確認してください");
  if (Number.isNaN(day) || (day !== null && (day < 1 || day > 31))) return toast("日を確認してください");
  if (Number.isNaN(month) || (month !== null && (month < 1 || month > 12))) return toast("月を確認してください");
  if (startDate && endDate && endDate < startDate) return toast("終了日は開始日以降にしてください");
  const id = form.dataset.periodicId;
  const data = { id: id || uid("periodic"), name, amount, cadence: $("#periodic-cadence").value || null, interval, dayOfMonth: day, monthOfYear: month, startDate, endDate, categories: readCategoryFields($("#periodic-categories")), memo: $("#periodic-memo").value.trim() };
  if (id) Object.assign(state.periodicExpenses.find(entry => entry.id === id), data); else state.periodicExpenses.push(data);
  await persist("定期支出を保存しました");
  renderPeriodicExpenseSettings();
}

async function deletePeriodicExpense(id) {
  const item = state.periodicExpenses.find(entry => entry.id === id); if (!item) return;
  if (!confirm(`「${item.name}」を削除しますか？`)) return;
  state.periodicExpenses = state.periodicExpenses.filter(entry => entry.id !== id);
  await persist("定期支出を削除しました");
  renderPeriodicExpenseSettings();
}

function renderRecurringSettings() {
  $("#settings-detail").innerHTML = settingsHeader("定額支出の自動登録") + `<div class="panel"><button class="primary large" id="new-rule">新しい自動登録を作る</button></div><div id="rule-editor"></div>` + state.recurringRules.sort((a,b) => a.name.localeCompare(b.name,"ja")).map(rule => `<div class="panel rule-card ${rule.active === false ? "inactive" : ""}"><div class="form-heading"><strong>${escapeHTML(rule.name)}</strong><strong>${yen(rule.amount)}</strong></div><p class="rule-meta">${ruleCadenceLabel(rule)}・${rule.startDate}から${rule.endDate ? ` ${rule.endDate}まで` : " 継続"}</p><div class="two-col"><button class="secondary" data-edit-rule="${rule.id}">編集</button><button class="${rule.active === false ? "secondary" : "danger"}" data-toggle-rule="${rule.id}">${rule.active === false ? "再開" : "停止"}</button></div></div>`).join("");
}

function showRuleEditor(id = null) {
  const rule = id ? state.recurringRules.find(r => r.id === id) : null;
  const seed = rule || { name: "", amount: "", cadence: "monthly", interval: 1, dayOfMonth: Number(now.slice(8,10)), monthOfYear: Number(now.slice(5,7)), startDate: now, endDate: "", categories: state.axes.map(() => null), memo: "", active: true };
  $("#rule-editor").innerHTML = `<form id="rule-form" class="panel form-stack" data-rule-id="${rule?.id || ""}"><h2>${rule ? "自動登録を編集" : "自動登録を作成"}</h2><label>名前<input id="rule-name" value="${escapeHTML(seed.name)}" required placeholder="例：家賃"></label><label>金額<input id="rule-amount" type="text" inputmode="numeric" value="${escapeHTML(seed.amount)}" required></label><div class="two-col"><label>繰り返し<select id="rule-cadence"><option value="monthly" ${seed.cadence === "monthly" ? "selected" : ""}>月ごと</option><option value="weekly" ${seed.cadence === "weekly" ? "selected" : ""}>週ごと</option><option value="yearly" ${seed.cadence === "yearly" ? "selected" : ""}>年ごと</option></select></label><label>間隔<input id="rule-interval" type="number" min="1" max="120" value="${seed.interval}" required></label></div><div class="two-col"><label>毎月・毎年の日<input id="rule-day" type="number" min="1" max="31" value="${seed.dayOfMonth}"></label><label>毎年の月<input id="rule-month" type="number" min="1" max="12" value="${seed.monthOfYear}"></label></div><div class="two-col"><label>開始日<input id="rule-start" type="date" value="${seed.startDate}" required></label><label>終了日（任意）<input id="rule-end" type="date" value="${seed.endDate || ""}"></label></div><div id="rule-categories" class="category-fields"></div><label>メモ<textarea id="rule-memo" rows="2">${escapeHTML(seed.memo)}</textarea></label><div class="two-col"><button type="button" class="secondary" id="cancel-rule">キャンセル</button><button type="submit" class="primary">保存</button></div></form>`;
  renderCategoryFields($("#rule-categories"), seed.categories, { prefix: "rule" });
  enhanceDateInputs($("#rule-editor"));
  $("#rule-editor").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitRule(event) {
  event.preventDefault();
  if (!$("#rule-start").value) return toast("開始日を選んでください");
  const form = event.target.closest("#rule-form"), id = form.dataset.ruleId;
  const amount = parseMoney($("#rule-amount").value), interval = Number($("#rule-interval").value), day = Number($("#rule-day").value), month = Number($("#rule-month").value);
  const start = $("#rule-start").value, end = $("#rule-end").value;
  if (!Number.isInteger(amount) || amount <= 0 || !Number.isInteger(interval) || interval < 1) return toast("金額と間隔を確認してください");
  if (end && end < start) return toast("終了日は開始日以降にしてください");
  if (day < 1 || day > 31 || month < 1 || month > 12) return toast("日と月を確認してください");
  const data = { id: id || uid("rule"), name: $("#rule-name").value.trim(), amount, cadence: $("#rule-cadence").value, interval, dayOfMonth: day, monthOfYear: month, startDate: start, endDate: end || null, categories: readCategoryFields($("#rule-categories")), memo: $("#rule-memo").value.trim(), active: true };
  if (id) Object.assign(state.recurringRules.find(r => r.id === id), data); else state.recurringRules.push(data);
  await persist("自動登録を保存しました"); await processRecurring(); renderRecurringSettings();
}

function exportRows() {
  const expenseCols = ["id","date","amount","memo",...state.axes.flatMap((a,i) => [`axis${i+1}_id`,`axis${i+1}_name`]),"allocation_start","allocation_end","source_rule_id","source_occurrence","created_at"];
  const expenses = state.expenses.map(e => ({ id:e.id,date:e.date,amount:e.amount,memo:e.memo,...Object.fromEntries(state.axes.flatMap((a,i)=>[[`axis${i+1}_id`,e.categories[i]||""],[`axis${i+1}_name`,e.categories[i]?categoryPath(e.categories[i]):""]])),allocation_start:e.allocationStart||"",allocation_end:e.allocationEnd||"",source_rule_id:e.sourceRuleId||"",source_occurrence:e.sourceOccurrence||"",created_at:e.createdAt||"" }));
  return [
    { name:"manifest.csv", content:toCSV([{format:"toshikakeibo",schema_version:state.schemaVersion,exported_at:new Date().toISOString()}],["format","schema_version","exported_at"]) },
    { name:"README.csv", content:toCSV([{item:"文字コード",value:"UTF-8（BOM付き）"},{item:"日付形式",value:"YYYY-MM-DD"},{item:"金額",value:"日本円・整数"},{item:"復元方式",value:"全体置き換え"},{item:"レシート情報",value:"登録後は保持しない"}],["item","value"]) },
    { name:"axes.csv", content:toCSV(state.axes.map((a,i)=>({id:a.id,position:i+1,name:a.name,receipt_axis:a.id===expenseAxis()?.id})),["id","position","name","receipt_axis"]) },
    { name:"categories.csv", content:toCSV(state.categories.map(c=>({id:c.id,axis_id:c.axisId,parent_id:c.parentId||"",level:c.level,name:c.name,reading:c.reading||"",active:c.active!==false,sort_order:c.sortOrder??0,tax_rate:c.taxRate??""})),["id","axis_id","parent_id","level","name","reading","active","sort_order","tax_rate"]) },
    { name:"expenses.csv", content:toCSV(expenses,expenseCols) },
    { name:"income_categories.csv", content:toCSV(state.incomeCategories.map(c=>({id:c.id,name:c.name,active:c.active!==false})),["id","name","active"]) },
    { name:"incomes.csv", content:toCSV(state.incomes.map(i=>({id:i.id,date:i.date,amount:i.amount,category_id:i.categoryId||"",category_name:state.incomeCategories.find(c=>c.id===i.categoryId)?.name||"",memo:i.memo,created_at:i.createdAt||""})),["id","date","amount","category_id","category_name","memo","created_at"]) },
    { name:"periodic_expenses.csv", content:toCSV(state.periodicExpenses.map(item=>({id:item.id,name:item.name,amount:item.amount??"",cadence:item.cadence||"",interval:item.interval??"",day_of_month:item.dayOfMonth??"",month_of_year:item.monthOfYear??"",start_date:item.startDate||"",end_date:item.endDate||"",memo:item.memo||"",...Object.fromEntries(state.axes.map((a,i)=>[`axis${i+1}_id`,item.categories[i]||""]))})),["id","name","amount","cadence","interval","day_of_month","month_of_year","start_date","end_date","memo",...state.axes.map((a,i)=>`axis${i+1}_id`)]) },
    { name:"recurring_rules.csv", content:toCSV(state.recurringRules.map(r=>({id:r.id,name:r.name,amount:r.amount,cadence:r.cadence,interval:r.interval,day_of_month:r.dayOfMonth,month_of_year:r.monthOfYear,start_date:r.startDate,end_date:r.endDate||"",memo:r.memo,active:r.active!==false,...Object.fromEntries(state.axes.map((a,i)=>[`axis${i+1}_id`,r.categories[i]||""]))})),["id","name","amount","cadence","interval","day_of_month","month_of_year","start_date","end_date","memo","active",...state.axes.map((a,i)=>`axis${i+1}_id`)]) },
    { name:"recurring_logs.csv", content:toCSV(state.recurringLogs.map(l=>({rule_id:l.ruleId,occurrence_date:l.occurrenceDate,expense_id:l.expenseId||"",status:l.status})),["rule_id","occurrence_date","expense_id","status"]) }
  ];
}

function renderDataSettings() {
  $("#settings-detail").innerHTML = settingsHeader("データの書き出し・復元") + `<div class="panel form-stack"><h2>完全バックアップ</h2><p class="hint">記録、分類、固定費の期間、定期支出、自動登録と実行済み情報をCSV一式に保存します。レシートのまとまりは含みません。</p><div class="data-actions"><button class="primary" id="export-data">ZIPを書き出す</button><label>ZIPから復元<input id="import-data" type="file" accept=".zip,application/zip"></label></div></div><div class="panel"><h2>復元時の動作</h2><p class="hint">読み込んだファイルを検証した後、現在のデータをすべて置き換えます。途中で失敗した場合は置き換えません。</p></div>`;
}

function exportData() {
  const blob = createZip(exportRows());
  downloadBlob(blob, `家計簿バックアップ_${todayISO().replaceAll("-","")}.zip`);
  toast("バックアップを書き出しました");
}

const bool = value => value === "true" || value === "1";
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && isoDate(parseISO(value)) === value;

function validateImported(next) {
  if (next.axes.length !== 2) throw new Error("分類軸は2つ必要です");
  const unique = list => new Set(list).size === list.length;
  if (!unique(next.axes.map(a=>a.id)) || !unique(next.categories.map(c=>c.id)) || !unique(next.expenses.map(e=>e.id)) || !unique(next.periodicExpenses.map(item=>item.id))) throw new Error("識別子が重複しています");
  const axisIds = new Set(next.axes.map(a=>a.id)), categoryIds = new Set(next.categories.map(c=>c.id)), ruleIds = new Set(next.recurringRules.map(r=>r.id)), incomeCategoryIds = new Set(next.incomeCategories.map(c=>c.id)), expenseIds = new Set(next.expenses.map(e=>e.id));
  for (const c of next.categories) {
    if (!axisIds.has(c.axisId) || ![1,2,3].includes(c.level)) throw new Error("分類データの参照が不正です");
    if (!Number.isInteger(c.sortOrder) || c.sortOrder < 0 || (c.taxRate !== null && ![8,10].includes(c.taxRate)) || typeof c.reading !== "string" || !validReading(c.reading)) throw new Error("分類の並び順、税率、または読み仮名が不正です");
    if (c.parentId && !categoryIds.has(c.parentId)) throw new Error("親分類が見つかりません");
    if (c.parentId) { const parent=next.categories.find(p=>p.id===c.parentId); if(parent.axisId!==c.axisId || parent.level!==c.level-1) throw new Error("分類の階層が不正です"); }
  }
  for (const e of next.expenses) {
    if (!validDate(e.date) || !Number.isInteger(e.amount) || e.amount <= 0) throw new Error("支出データが不正です");
    if (e.categories.length !== 2 || e.categories.some((id,index)=>id && (!categoryIds.has(id) || next.categories.find(c=>c.id===id)?.axisId!==next.axes[index].id))) throw new Error("支出の分類が不正です");
    if ((e.allocationStart || e.allocationEnd) && (!validDate(e.allocationStart) || !validDate(e.allocationEnd) || e.allocationStart > e.allocationEnd)) throw new Error("配分期間が不正です");
  }
  for (const i of next.incomes) if (!validDate(i.date) || !Number.isInteger(i.amount) || i.amount<=0 || (i.categoryId && !incomeCategoryIds.has(i.categoryId))) throw new Error("収入データが不正です");
  for (const r of next.recurringRules) if (!ruleIds.has(r.id) || !Number.isInteger(r.amount) || r.amount <= 0 || !["weekly","monthly","yearly"].includes(r.cadence) || r.categories.length !== 2 || r.categories.some((id,index)=>id && (!categoryIds.has(id) || next.categories.find(c=>c.id===id)?.axisId!==next.axes[index].id))) throw new Error("自動登録データが不正です");
  for (const item of next.periodicExpenses) {
    if (!item.id || !item.name || (item.amount !== null && (!Number.isInteger(item.amount) || item.amount <= 0)) || (item.cadence !== null && !["weekly","monthly","yearly"].includes(item.cadence))) throw new Error("定期支出データが不正です");
    if ((item.interval !== null && (!Number.isInteger(item.interval) || item.interval < 1 || item.interval > 120)) || (item.dayOfMonth !== null && (!Number.isInteger(item.dayOfMonth) || item.dayOfMonth < 1 || item.dayOfMonth > 31)) || (item.monthOfYear !== null && (!Number.isInteger(item.monthOfYear) || item.monthOfYear < 1 || item.monthOfYear > 12))) throw new Error("定期支出の周期が不正です");
    if ((item.startDate && !validDate(item.startDate)) || (item.endDate && !validDate(item.endDate)) || (item.startDate && item.endDate && item.startDate > item.endDate)) throw new Error("定期支出の期間が不正です");
    if (item.categories.length !== 2 || item.categories.some((id,index)=>id && (!categoryIds.has(id) || next.categories.find(c=>c.id===id)?.axisId!==next.axes[index].id))) throw new Error("定期支出の分類が不正です");
  }
  for (const l of next.recurringLogs) if (!ruleIds.has(l.ruleId) || !validDate(l.occurrenceDate) || !["generated","deleted"].includes(l.status) || (l.expenseId && !expenseIds.has(l.expenseId))) throw new Error("自動登録の履歴が不正です");
}

async function importData(file) {
  if (!file) return;
  try {
    const files = await readZip(file);
    const required = ["manifest.csv","axes.csv","categories.csv","expenses.csv","income_categories.csv","incomes.csv","recurring_rules.csv","recurring_logs.csv"];
    if (required.some(name => !(name in files))) throw new Error("必要なCSVが不足しています");
    const manifest = parseCSV(files["manifest.csv"])[0];
    const importedSchema=Number(manifest?.schema_version);
    if (manifest?.format !== "toshikakeibo" || ![1,2,3,4,5].includes(importedSchema)) throw new Error("対応していないバックアップ形式です");
    if (importedSchema >= 5 && !("periodic_expenses.csv" in files)) throw new Error("定期支出のCSVが不足しています");
    const axesRows=parseCSV(files["axes.csv"]).sort((a,b)=>Number(a.position)-Number(b.position)).slice(0,2);
    const axes=axesRows.map(a=>({id:a.id,name:a.name,expenseRole:bool(a.receipt_axis)}));
    const importedAxisIds=new Set(axes.map(axis=>axis.id));
    const siblingPositions = new Map();
    const cats=parseCSV(files["categories.csv"]).map(c=>{
      const key=`${c.axis_id}:${c.parent_id||"root"}`;
      const position=siblingPositions.get(key)||0;
      siblingPositions.set(key,position+1);
      return {id:c.id,axisId:c.axis_id,parentId:c.parent_id||null,level:Number(c.level),name:c.name,reading:importedSchema>=4?c.reading||"":"",active:bool(c.active),sortOrder:importedSchema>=3?Number(c.sort_order):position,taxRate:importedSchema>=3&&c.tax_rate!==""?Number(c.tax_rate):null};
    }).filter(c=>importedAxisIds.has(c.axisId));
    const expenses=parseCSV(files["expenses.csv"]).map(e=>({id:e.id,date:e.date,amount:Number(e.amount),memo:e.memo,categories:axes.map((a,i)=>e[`axis${i+1}_id`]||null),allocationStart:e.allocation_start||null,allocationEnd:e.allocation_end||null,sourceRuleId:e.source_rule_id||null,sourceOccurrence:e.source_occurrence||null,createdAt:e.created_at||""}));
    const incomeCategories=parseCSV(files["income_categories.csv"]).map(c=>({id:c.id,name:c.name,active:bool(c.active)}));
    const incomes=parseCSV(files["incomes.csv"]).map(i=>({id:i.id,date:i.date,amount:Number(i.amount),categoryId:i.category_id||null,memo:i.memo,createdAt:i.created_at||""}));
    const optionalInteger=value=>value===""||value===undefined?null:Number(value);
    const periodicExpenses=importedSchema>=5?parseCSV(files["periodic_expenses.csv"]).map(item=>({id:item.id,name:item.name,amount:optionalInteger(item.amount),cadence:item.cadence||null,interval:optionalInteger(item.interval),dayOfMonth:optionalInteger(item.day_of_month),monthOfYear:optionalInteger(item.month_of_year),startDate:item.start_date||null,endDate:item.end_date||null,memo:item.memo||"",categories:axes.map((a,i)=>item[`axis${i+1}_id`]||null)})):[];
    const recurringRules=parseCSV(files["recurring_rules.csv"]).map(r=>({id:r.id,name:r.name,amount:Number(r.amount),cadence:r.cadence,interval:Number(r.interval),dayOfMonth:Number(r.day_of_month),monthOfYear:Number(r.month_of_year),startDate:r.start_date,endDate:r.end_date||null,memo:r.memo,active:bool(r.active),categories:axes.map((a,i)=>r[`axis${i+1}_id`]||null)}));
    const recurringLogs=parseCSV(files["recurring_logs.csv"]).map(l=>({ruleId:l.rule_id,occurrenceDate:l.occurrence_date,expenseId:l.expense_id||null,status:l.status}));
    const next={schemaVersion:5,axes,categories:cats,incomeCategories,expenses,incomes,recurringRules,recurringLogs,periodicExpenses,settings:{receiptAxisId:axes.find(a=>a.expenseRole)?.id||axes[0].id}};
    validateImported(next);
    if (!confirm(`支出${expenses.length}件、収入${incomes.length}件を復元し、現在の全データを置き換えます。よろしいですか？`)) return;
    await saveState(next); state=next; await processRecurring(); renderEntry(); renderSettings(); toast("データを復元しました");
  } catch (error) { toast(`復元できません: ${error.message}`); }
}

function renderInstallSettings() {
  $("#settings-detail").innerHTML = settingsHeader("iPhoneへの追加方法") + `<div class="panel"><ol><li>Safariでこのアプリを開きます。</li><li>画面下の共有ボタンをタップします。</li><li>「ホーム画面に追加」を選びます。</li><li>追加した「家計簿」アイコンから一度起動します。</li></ol><p class="hint">初回表示後は、インターネットがない場所でも入力・閲覧できます。データはこのiPhoneのこのアプリ内に保存されます。</p></div>`;
}

function bindEvents() {
  bindCategoryPickers(); bindDatePicker(); bindCategorySorting();
  $$(".bottom-nav button").forEach(b => b.addEventListener("click", () => setScreen(b.dataset.screen)));
  $$("#entry-mode button").forEach(b => b.addEventListener("click", () => setEntryMode(b.dataset.mode)));
  $("#expense-form").addEventListener("submit", submitExpense); $("#income-form").addEventListener("submit", submitIncome); $("#receipt-form").addEventListener("submit", submitReceipt);
  $("#add-receipt-line").addEventListener("click", () => { syncReceiptLinesFromDOM(); addReceiptLine(); });
  $("#receipt-lines").addEventListener("click", e => { const id=e.target.closest("[data-remove-line]")?.dataset.removeLine; if(!id)return; syncReceiptLinesFromDOM(); ui.receiptLines=ui.receiptLines.filter(l=>l.id!==id); if(!ui.receiptLines.length)ui.receiptLines.push({id:uid("line"),amount:"",memo:"",rate:8,categoryId:"",rateManual:false}); renderReceipt(); });
  $("#receipt-lines").addEventListener("input", e => { if (e.target.matches('[data-field="amount"]')) { appendEmptyReceiptLineIfNeeded(e.target.closest(".receipt-line")); updateReceiptCheck(); } else if (e.target.matches('[data-field="memo"]')) syncReceiptLinesFromDOM(); });
  $("#receipt-lines").addEventListener("change", e => { if (!e.target.matches('[data-field="rate"]')) return; const line=ui.receiptLines.find(l=>l.id===e.target.closest(".receipt-line").dataset.lineId); if(line)line.rateManual=true; updateReceiptCheck(); });
  $("#receipt-tax-panel").addEventListener("input", updateReceiptCheck);
  document.addEventListener("categorychange", e => {
    const picker=e.target;
    const row=picker.closest(".receipt-line");
    if (row) {
      const line=ui.receiptLines.find(l=>l.id===row.dataset.lineId);
      if (line) { line.categoryId=e.detail.categoryId; line.rateManual=false; line.rate=suggestedReceiptRate(line.categoryId, ui.receiptCommon); row.querySelector('[data-field="rate"]').value=String(line.rate); }
      appendEmptyReceiptLineIfNeeded(row);
    } else if (picker.closest("#receipt-common-categories")) {
      ui.receiptCommon=readCategoryFields($("#receipt-common-categories"));
      ui.receiptLines.forEach(line => { if (!line.rateManual) line.rate=suggestedReceiptRate(line.categoryId,ui.receiptCommon); });
      $("#receipt-lines").querySelectorAll(".receipt-line").forEach(row => { const line=ui.receiptLines.find(l=>l.id===row.dataset.lineId); if(line)row.querySelector('[data-field="rate"]').value=String(line.rate); });
    }
    updateReceiptCheck();
  });
  document.addEventListener("blur", e => { if (e.target.matches('input[inputmode="numeric"]')) formatMoneyInput(e.target); }, true);
  $$('[data-cal-shift]').forEach(b=>b.addEventListener("click",()=>{ui.calendarMonth=shiftMonth(ui.calendarMonth,Number(b.dataset.calShift));ui.selectedDay=null;renderCalendar();}));
  $("#calendar-month").addEventListener("click",()=>{ui.calendarMonth=now.slice(0,7);ui.selectedDay=null;renderCalendar();});
  $("#calendar-grid").addEventListener("click",e=>{const b=e.target.closest("[data-day]");if(!b)return;ui.selectedDay=b.dataset.day;if(!ui.selectedDay.startsWith(ui.calendarMonth))ui.calendarMonth=ui.selectedDay.slice(0,7);renderCalendar();});
  $$("#calendar-display-mode button").forEach(b=>b.addEventListener("click",()=>{ui.calendarView=b.dataset.calendarView;renderDayDetails();}));
  document.addEventListener("click",e=>{const exp=e.target.closest("[data-edit-expense]");const inc=e.target.closest("[data-edit-income]");if(exp)openExpenseDialog(exp.dataset.editExpense);if(inc)openIncomeDialog(inc.dataset.editIncome);});
  $$("#summary-period-mode button").forEach(b=>b.addEventListener("click",()=>{ui.summaryPeriod=b.dataset.period;resetSummaryDrill();renderSummary();}));
  $$("#summary-basis button").forEach(b=>b.addEventListener("click",()=>{ui.summaryBasis=b.dataset.basis;resetSummaryDrill();renderSummary();}));
  $$("#summary-chart-mode button").forEach(b=>b.addEventListener("click",()=>{ui.chartMode=b.dataset.chart;renderSummary();}));
  $$('[data-summary-shift]').forEach(b=>b.addEventListener("click",()=>shiftSummary(Number(b.dataset.summaryShift))));
  $("#summary-filter-toggle").addEventListener("click",e=>{const panel=$("#summary-filter-panel");const opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);e.currentTarget.setAttribute("aria-expanded",String(opening));});
  $("#summary-filter-clear").addEventListener("click",()=>{ui.summaryAnchor=todayISO().slice(0,7);ui.summaryPeriod="month";ui.summaryBasis="payment";ui.summaryAxis=expenseAxis()?.id||state.axes[0]?.id;ui.summaryLevel=1;ui.summaryFilters={};resetSummaryDrill();$("#summary-start").value=`${todayISO().slice(0,7)}-01`;$("#summary-end").value=todayISO();syncDateTrigger($("#summary-start"));syncDateTrigger($("#summary-end"));renderSummary();});
  $("#summary-axis").addEventListener("change",e=>{ui.summaryAxis=e.target.value;ui.summaryLevel=1;resetSummaryDrill();renderSummary();}); $("#summary-level").addEventListener("change",e=>{ui.summaryLevel=Number(e.target.value);resetSummaryDrill();renderSummary();});
  $("#summary-filters").addEventListener("change",e=>{
    const select=e.target.closest("[data-filter-axis]"); if(!select)return;
    const axisId=select.dataset.filterAxis;
    const level=Number(select.dataset.filterLevel);
    const fallback=level>1?select.closest(".summary-filter-axis").querySelector(`[data-filter-level="${level-1}"]`)?.value:null;
    resetSummaryDrill();
    ui.summaryFilters[axisId]=select.value||fallback||null;
    renderSummary();
  });
  $("#custom-range").addEventListener("change",()=>{resetSummaryDrill();renderSummary();});
  $("#summary-chart").addEventListener("click",event=>{
    const list=event.target.closest("[data-summary-list]");if(list){ui.summaryDetailKey=list.dataset.summaryList;renderSummaryExpenseDetails();return;}
    const drill=event.target.closest("[data-summary-drill]");if(drill){drillSummary(drill.dataset.summaryDrill);return;}
    const pie=event.target.closest("[data-summary-pie-drill]");if(!pie)return;
    const rect=pie.getBoundingClientRect(),x=event.clientX-(rect.left+rect.width/2),y=event.clientY-(rect.top+rect.height/2);
    const ratio=((Math.atan2(x,-y)+Math.PI*2)%(Math.PI*2))/(Math.PI*2);
    const total=(ui.summaryRows||[]).reduce((sum,row)=>sum+row.amount,0);let offset=0;
    const row=(ui.summaryRows||[]).find(item=>{offset+=item.amount/total;return ratio<=offset;});
    if(row?.categoryId)drillSummary(row.categoryId);
  });
  $("#summary-drill-navigation").addEventListener("click",event=>{if(!event.target.closest("#summary-drill-back"))return;const step=ui.summaryDrillPath.pop();if(!step)return;ui.summaryFilters[ui.summaryAxis]=step.previousFilter;ui.summaryLevel=step.previousLevel;ui.summaryDetailKey=null;renderSummary();});
  let touchX=null; $("#summary-swipe-area").addEventListener("touchstart",e=>touchX=e.changedTouches[0].clientX,{passive:true}); $("#summary-swipe-area").addEventListener("touchend",e=>{if(touchX===null)return;const dx=e.changedTouches[0].clientX-touchX;touchX=null;if(Math.abs(dx)>55)shiftSummary(dx<0?1:-1);},{passive:true});
  $$("#record-kind button").forEach(b=>b.addEventListener("click",()=>{ui.recordsKind=b.dataset.kind;renderRecords();}));
  $("#records-filter-toggle").addEventListener("click",e=>{const panel=$("#records-filter-panel");const opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);e.currentTarget.setAttribute("aria-expanded",String(opening));});
  $("#records-filter-panel").addEventListener("input",event=>{const fields={"records-query":"query","records-min":"minimum","records-max":"maximum"};const key=fields[event.target.id];if(!key)return;ui.recordsFilters[key]=event.target.value;renderRecordList();});
  $("#records-filter-panel").addEventListener("change",event=>{const fields={"records-start":"start","records-end":"end","records-fee":"fee","records-place":"place"};const key=fields[event.target.id];if(!key)return;ui.recordsFilters[key]=event.target.value;renderRecordList();});
  $("#records-filter-clear").addEventListener("click",()=>{ui.recordsFilters={start:"",end:"",fee:"",place:"",query:"",minimum:"",maximum:""};renderRecords();syncDateTrigger($("#records-start"));syncDateTrigger($("#records-end"));});
  $("#record-dialog-form").addEventListener("submit",saveDialogRecord); $("#delete-record").addEventListener("click",deleteDialogRecord);
  $("#category-dialog-form").addEventListener("submit",submitCategoryEdit); $("#cancel-category-edit").addEventListener("click",()=>$("#category-dialog").close());
  $("#category-create-form").addEventListener("submit", submitCategoryCreate);
  $("#cancel-category-create").addEventListener("click", () => finishCategoryCreate());
  $("#category-create-dialog").addEventListener("cancel", event => { event.preventDefault(); finishCategoryCreate(); });
  $("#bulk-category-form").addEventListener("submit", submitBulkCategoryDraft);
  $("#bulk-category-dialog").addEventListener("input", event => {
    if (event.target.matches('[data-bulk-field="name"]')) appendBulkCategoryRowIfNeeded(event.target);
  });
  $("#bulk-category-dialog").addEventListener("categorychange", event => {
    const row = event.target.closest(".bulk-category-row");
    const next = row?.nextElementSibling;
    if (!next || next.querySelector('[data-bulk-field="name"]').value.trim() || next.querySelector('[data-bulk-field="reading"]').value.trim()) return;
    setPickerSelection(next.querySelector(".category-picker"), event.detail.categoryId);
  });
  $("#bulk-category-dialog").addEventListener("click", event => {
    const id = event.target.id;
    if (["close-bulk-categories", "cancel-bulk-categories"].includes(id)) $("#bulk-category-dialog").close();
    else if (id === "bulk-duplicate-cancel" || id === "bulk-review-cancel") showBulkCategoryPhase("edit");
    else if (id === "bulk-duplicate-ok") showBulkCategoryReview();
    else if (id === "bulk-review-register") registerBulkCategories();
    else if (event.target.closest("[data-bulk-remove]")) {
      event.target.closest(".bulk-category-row").remove();
      if (!$("#bulk-category-rows .bulk-category-row")) $("#bulk-category-rows").innerHTML = bulkCategoryRowMarkup();
    }
  });
  $("#screen-settings").addEventListener("click",handleSettingsClick); $("#screen-settings").addEventListener("change",handleSettingsChange); $("#screen-settings").addEventListener("submit",e=>{if(e.target.id==="rule-form")submitRule(e);if(e.target.id==="periodic-expense-form")submitPeriodicExpense(e);});
}

function shiftSummary(delta) {
  if (ui.summaryPeriod === "custom") return;
  ui.summaryAnchor = ui.summaryPeriod === "year" ? `${Number(ui.summaryAnchor.slice(0,4))+delta}-${ui.summaryAnchor.slice(5)}` : shiftMonth(ui.summaryAnchor,delta);
  ui.summaryDetailKey = null;
  renderSummary();
}

async function handleSettingsClick(e) {
  const actions=e.target.closest("[data-category-actions]");if(actions){const menu=actions.nextElementSibling;const opening=menu.classList.contains("hidden");closeCategoryMenus(opening?menu:null);menu.classList.toggle("hidden",!opening);actions.setAttribute("aria-expanded",String(opening));return;}
  if(!e.target.closest(".category-actions-menu"))closeCategoryMenus();
  const view=e.target.closest("[data-settings-view]"); if(view){ui.settingsView=view.dataset.settingsView;renderSettings();return;}
  if(e.target.closest("[data-settings-back]")){ui.settingsView=null;renderSettings();return;}
  if(e.target.id==="open-bulk-categories"){openBulkCategories();return;}
  const expand=e.target.closest("[data-expand-category]");if(expand){const id=expand.dataset.expandCategory;ui.categoryExpanded.has(id)?ui.categoryExpanded.delete(id):ui.categoryExpanded.add(id);renderCategorySettings();return;}
  const root=e.target.closest("[data-add-root]");if(root)return addCategory(root.dataset.addRoot);
  const child=e.target.closest("[data-category-add]");if(child){const c=categoryById(child.dataset.categoryAdd);return addCategory(c.axisId,c.id);}
  const edit=e.target.closest("[data-category-edit]");if(edit){closeCategoryMenus();return openCategoryEditor(edit.dataset.categoryEdit);}
  const del=e.target.closest("[data-category-delete]");if(del)return deleteCategory(del.dataset.categoryDelete);
  if(e.target.id==="add-income-category"){
    const name=prompt("収入の分類名");if(name?.trim()){state.incomeCategories.push({id:uid("income_cat"),name:name.trim(),active:true});await persist("分類を追加しました");renderIncomeCategorySettings();renderEntry();}return;
  }
  const ri=e.target.closest("[data-rename-income-cat]");if(ri){const c=state.incomeCategories.find(x=>x.id===ri.dataset.renameIncomeCat);const name=prompt("分類名を変更",c.name);if(name?.trim()){c.name=name.trim();await persist("分類名を変更しました");renderIncomeCategorySettings();renderEntry();}return;}
  const di=e.target.closest("[data-delete-income-cat]");if(di){const c=state.incomeCategories.find(x=>x.id===di.dataset.deleteIncomeCat);if(confirm("この分類を非表示にしますか？")){c.active=false;await persist("分類を非表示にしました");renderIncomeCategorySettings();renderEntry();}return;}
  if(e.target.id==="new-periodic-expense")return showPeriodicExpenseEditor();
  const periodicEdit=e.target.closest("[data-edit-periodic]");if(periodicEdit)return showPeriodicExpenseEditor(periodicEdit.dataset.editPeriodic);
  const periodicRegister=e.target.closest("[data-register-periodic]");if(periodicRegister)return openPeriodicExpenseRegistration(periodicRegister.dataset.registerPeriodic);
  const periodicDelete=e.target.closest("[data-delete-periodic]");if(periodicDelete)return deletePeriodicExpense(periodicDelete.dataset.deletePeriodic);
  if(e.target.id==="cancel-periodic-expense"){$("#periodic-expense-editor").innerHTML="";return;}
  if(e.target.id==="new-rule")return showRuleEditor();
  const er=e.target.closest("[data-edit-rule]");if(er)return showRuleEditor(er.dataset.editRule);
  const tr=e.target.closest("[data-toggle-rule]");if(tr){const r=state.recurringRules.find(x=>x.id===tr.dataset.toggleRule);r.active=!r.active;await persist(r.active?"自動登録を再開しました":"自動登録を停止しました");if(r.active)await processRecurring();renderRecurringSettings();return;}
  if(e.target.id==="cancel-rule"){$("#rule-editor").innerHTML="";return;}
  if(e.target.id==="export-data")return exportData();
}

async function handleSettingsChange(e) {
  if(e.target.id==="receipt-axis-setting"){
    state.settings.receiptAxisId=e.target.value;state.axes.forEach(a=>a.expenseRole=a.id===e.target.value);await persist("レシートの分類軸を変更しました");renderEntry();return;
  }
  if(e.target.dataset.axisName){const a=axisById(e.target.dataset.axisName);const value=e.target.value.trim();if(value){a.name=value;await persist("分類軸名を変更しました");renderCategorySettings();renderEntry();}return;}
  if(e.target.id==="import-data")return importData(e.target.files[0]);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
}

async function init() {
  ["#expense-date","#income-date","#receipt-date"].forEach(id=>$(id).value=now);
  $("#summary-start").value=`${now.slice(0,7)}-01`;$("#summary-end").value=now;
  await processRecurring(); renderEntry(); bindEvents(); setScreen("entry"); registerServiceWorker();
}

init().catch(error => { console.error(error); toast("データの読み込みに失敗しました"); });
