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
const panel = { dataset: { parentId: '' }, querySelector: () => candidates,
  set innerHTML(value) { inputReplaced = true; this.markup = value; } };
const picker = { dataset: { axisId: 'fee', selected: '' }, querySelector: () => panel };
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
  vm.runInContext('renderPickerPanel(picker, parent)', context);
  assert.ok(panel.markup.lastIndexOf('data-picker-none') > panel.markup.lastIndexOf('data-picker-pick'));
}
console.log('PASS: unconfirmed kana search preserves IME input; search add stays available; unassigned choice is last at every level.');
