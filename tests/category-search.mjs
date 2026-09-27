import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../dist/app.js', import.meta.url), 'utf8');
const categories = [
  { id: 'food', name: '食費', reading: 'しょくひ', level: 1, parentId: null },
  { id: 'fish', name: '魚', reading: 'さかな', level: 2, parentId: 'food' },
  { id: 'salmon', name: '鮭', reading: 'さけ', level: 3, parentId: 'fish' }
];
const listeners = {};
const candidates = { outerHTML: '' };
let inputReplaced = false;
const classList = { add() {}, remove() {}, contains() { return false; } };
const panel = { dataset: { parentId: '', mode: 'search' }, classList, querySelector: selector => selector === '.category-candidates' ? candidates : null,
  set innerHTML(value) { inputReplaced = true; this.markup = value; } };
const showResults = { disabled: true };
const picker = { dataset: { axisId: 'fee', selected: '' }, querySelector: selector => selector === '[data-picker-show-results]' ? showResults : panel };
const context = vm.createContext({
  document: { addEventListener: (type, fn) => { listeners[type] = fn; } },
  categoryById: id => categories.find(c => c.id === id),
  activeCategories: () => categories,
  siblingCategories: (_, parentId) => categories.filter(c => c.parentId === parentId),
  categoryPath: id => categories.find(c => c.id === id)?.name || '',
  categoryReadingPath: id => categories.find(c => c.id === id)?.reading || '',
  normalizedSearch: value => value.trim(), isFeeAxis: () => true,
  axisById: () => ({ name: '費目' }), escapeHTML: value => String(value)
});
for (const [start, end] of [
  ['function renderPickerPanel(', 'function setPickerSelection('],
  ['function bindCategoryPickers(', 'function categorySummary(']
]) vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), context);
context.picker = picker;
vm.runInContext('bindCategoryPickers()', context);
const input = { value: 'さ', matches: () => true, closest: () => picker };
listeners.input({ target: input, isComposing: true });
assert.equal(inputReplaced, false, 'IME input must remain attached during composition');
assert.equal(showResults.disabled, false, 'show-results button must enable after input');
assert.match(candidates.outerHTML, /鮭/);
assert.match(candidates.outerHTML, /魚/);
input.value = 'さけ';
listeners.input({ target: input, isComposing: true });
assert.match(candidates.outerHTML, /鮭/);
assert.doesNotMatch(candidates.outerHTML, />魚</);
assert.match(candidates.outerHTML, /data-picker-add/);
assert.match(candidates.outerHTML, /「さけ」を/);
for (const parent of [null, 'food', 'fish']) {
  context.parent = parent;
  vm.runInContext('renderPickerPanel(picker, parent, "", false, "browse")', context);
  assert.ok(panel.markup.lastIndexOf('data-picker-none') > panel.markup.lastIndexOf('data-picker-pick'));
}
vm.runInContext('renderPickerPanel(picker, null, "", false, "search")', context);
assert.match(panel.markup, /data-picker-show-results disabled/);
assert.doesNotMatch(panel.markup, /data-picker-pick/);
assert.match(panel.markup, /data-picker-browse/);
console.log('PASS: search opens first; unconfirmed kana preserves IME input; query add stays available; browse keeps unassigned last.');
