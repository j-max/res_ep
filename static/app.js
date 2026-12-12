import * as db from './db.js';
import { parseNote, splitAmount, scaleAmount, parseIngredientsText, ingredientsToText } from './parser.js';

const app = document.getElementById('app');
const PAGE = 60;

let recipes = [];
const byId = new Map();
const searchText = new Map();
const ui = { q: '', cat: 'All', year: 'All', fav: false, sort: 'newest', limit: PAGE, scrollY: 0 };
let currentView = '';

// ---------- helpers ----------

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const DATE_PATTERN = '\\d{4}(-\\d{2}(-\\d{2})?)?';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Recipe shape. `date` is the ORIGINAL note date ("2020", "2020-03" or "2020-03-14") and is never
// touched by edits; createdAt/updatedAt are the app's own timestamps.
function normalize(r) {
  let groups = Array.isArray(r.ingredientGroups) ? r.ingredientGroups : null;
  if (!groups && Array.isArray(r.ingredients)) groups = [{ name: '', items: r.ingredients }];
  return {
    id: r.id || uid(),
    title: String(r.title || 'Untitled').trim(),
    date: String(r.date || '').trim(),
    category: String(r.category || 'Uncategorized').trim(),
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    ingredientGroups: (groups || []).map(g => ({ name: String(g.name || ''), items: (g.items || []).map(String) })),
    steps: Array.isArray(r.steps) ? r.steps.map(String) : [],
    notes: String(r.notes || ''),
    raw: String(r.raw || ''),
    source: String(r.source || ''),
    favorite: !!r.favorite,
    createdAt: r.createdAt || Date.now(),
    updatedAt: r.updatedAt || Date.now(),
  };
}

const allItems = r => r.ingredientGroups.flatMap(g => g.items);
const yearOf = r => (/^\d{4}/.test(r.date) ? r.date.slice(0, 4) : '');

function haystack(r) {
  return [r.title, r.category, r.date, r.tags.join(' '), allItems(r).join(' '), r.steps.join(' '), r.notes, r.raw]
    .join(' ').toLowerCase();
}

function setAll(list) {
  byId.clear();
  searchText.clear();
  for (const r of list) {
    byId.set(r.id, r);
    searchText.set(r.id, haystack(r));
  }
  recipes = [...byId.values()];
}

function upsert(r) {
  byId.set(r.id, r);
  setAll([...byId.values()]);
}

function formatDate(d) {
  const m = d.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!m) return d;
  const [, y, mo, day] = m;
  if (!mo) return y;
  const month = MONTHS[+mo - 1] || mo;
  return day ? `${month} ${+day}, ${y}` : `${month} ${y}`;
}

function sortList(list) {
  const byTitle = (a, b) => a.title.localeCompare(b.title);
  if (ui.sort === 'az') return list.sort(byTitle);
  const dir = ui.sort === 'oldest' ? 1 : -1;
  return list.sort((a, b) => {
    if (!a.date !== !b.date) return a.date ? -1 : 1; // undated recipes always last
    if (a.date !== b.date) return a.date < b.date ? -dir : dir;
    return byTitle(a, b);
  });
}

// ---------- routing ----------

function render() {
  if (currentView === 'list') ui.scrollY = window.scrollY;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const view = ['recipe', 'new', 'edit', 'data'].includes(parts[0]) ? parts[0] : 'list';
  const id = parts[1];

  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === view));

  if (view === 'recipe') renderDetail(id);
  else if (view === 'new') renderEditor();
  else if (view === 'edit') renderEditor(id);
  else if (view === 'data') renderData();
  else renderList();

  window.scrollTo(0, view === 'list' ? ui.scrollY : 0);
  currentView = view;
}

// ---------- list ----------

function renderList() {
  const cats = [...new Set(recipes.map(r => r.category))].sort((a, b) => a.localeCompare(b));
  const years = [...new Set(recipes.map(yearOf).filter(Boolean))].sort().reverse();
  const hasUndated = recipes.some(r => !yearOf(r));
  if (ui.cat !== 'All' && !cats.includes(ui.cat)) ui.cat = 'All';
  if (ui.year !== 'All' && ui.year !== 'none' && !years.includes(ui.year)) ui.year = 'All';

  const opt = (value, label, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;

  app.innerHTML = `
    <section class="list-view">
      <input id="q" class="search" type="search" placeholder="Search titles, ingredients, notes…" autocomplete="off" aria-label="Search recipes">
      <div class="filters">
        <select id="cat" aria-label="Category">${opt('All', 'All categories', ui.cat)}${cats.map(c => opt(c, c, ui.cat)).join('')}</select>
        <select id="year" aria-label="Year">${opt('All', 'All years', ui.year)}${years.map(y => opt(y, y, ui.year)).join('')}${hasUndated ? opt('none', 'No date', ui.year) : ''}</select>
        <select id="sort" aria-label="Sort">${opt('newest', 'Newest first', ui.sort)}${opt('oldest', 'Oldest first', ui.sort)}${opt('az', 'A–Z', ui.sort)}</select>
        <button id="fav" class="chip" type="button" aria-pressed="${ui.fav}">★ Favorites</button>
      </div>
      <p id="count" class="count"></p>
      <ul id="results" class="cards"></ul>
      <button id="more" class="btn ghost wide" type="button" hidden></button>
    </section>`;

  const q = app.querySelector('#q');
  q.value = ui.q;
  q.addEventListener('input', () => { ui.q = q.value; ui.limit = PAGE; updateResults(); });
  for (const key of ['cat', 'year', 'sort']) {
    app.querySelector('#' + key).addEventListener('change', e => { ui[key] = e.target.value; ui.limit = PAGE; updateResults(); });
  }
  const fav = app.querySelector('#fav');
  fav.addEventListener('click', () => { ui.fav = !ui.fav; fav.setAttribute('aria-pressed', ui.fav); ui.limit = PAGE; updateResults(); });
  app.querySelector('#more').addEventListener('click', () => { ui.limit += PAGE; updateResults(); });
  updateResults();
}

function filtered() {
  const terms = ui.q.toLowerCase().split(/\s+/).filter(Boolean);
  return sortList(recipes.filter(r =>
    (ui.cat === 'All' || r.category === ui.cat) &&
    (ui.year === 'All' || (ui.year === 'none' ? !yearOf(r) : yearOf(r) === ui.year)) &&
    (!ui.fav || r.favorite) &&
    terms.every(t => searchText.get(r.id).includes(t))
  ));
}

function card(r) {
  const snippet = allItems(r).slice(0, 6).map(l => splitAmount(l).name).join(', ') || r.steps[0] || r.notes;
  const meta = [r.date ? formatDate(r.date) : '', r.category].filter(Boolean).join(' · ');
  return `<li><a class="card" href="#/recipe/${encodeURIComponent(r.id)}">
    <div class="card-top"><h2>${esc(r.title)}</h2>${r.favorite ? '<span class="star" aria-label="Favorite">★</span>' : ''}</div>
    <p class="meta">${esc(meta)}</p>
    ${snippet ? `<p class="snippet">${esc(snippet)}</p>` : ''}
  </a></li>`;
}

function updateResults() {
  const list = filtered();
  const shown = list.slice(0, ui.limit);
  app.querySelector('#count').textContent = list.length === recipes.length
    ? `${recipes.length.toLocaleString()} recipes`
    : `${list.length.toLocaleString()} of ${recipes.length.toLocaleString()} recipes`;
  app.querySelector('#results').innerHTML = shown.length
    ? shown.map(card).join('')
    : `<li class="empty">No recipes match. <a href="#/new">Add one</a>?</li>`;
  const more = app.querySelector('#more');
  more.hidden = list.length <= ui.limit;
  more.textContent = `Show more (${(list.length - ui.limit).toLocaleString()} left)`;
}

// ---------- detail ----------

function ingredientsHTML(r, factor) {
  return r.ingredientGroups.map(g => `
    ${g.name ? `<h3>${esc(g.name)}</h3>` : ''}
    <ul class="ingredients">${g.items.map(line => {
      const { name, amount } = splitAmount(line);
      const amt = amount ? scaleAmount(amount, factor) : '';
      return `<li><label><input type="checkbox"><span class="ing-name">${esc(name)}</span>${amt ? `<span class="ing-amt${factor !== 1 ? ' scaled' : ''}">${esc(amt)}</span>` : ''}</label></li>`;
    }).join('')}</ul>`).join('');
}

function renderDetail(id) {
  const r = byId.get(id);
  if (!r) {
    app.innerHTML = `<p class="empty">That recipe wasn't found. <a href="#/">Back to all recipes</a></p>`;
    return;
  }
  const meta = [r.date ? formatDate(r.date) : 'No date', r.category, r.source].filter(Boolean);
  const hasStructure = r.ingredientGroups.length || r.steps.length;

  app.innerHTML = `
    <article class="detail">
      <a href="#/" class="back">← All recipes</a>
      <header class="detail-head">
        <div>
          <h1>${esc(r.title)}</h1>
          <p class="meta">${meta.map(esc).join(' · ')}</p>
          ${r.tags.length ? `<div class="tags">${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
        <button id="fav" class="icon-btn" type="button" aria-pressed="${r.favorite}" aria-label="Favorite">${r.favorite ? '★' : '☆'}</button>
      </header>

      ${r.ingredientGroups.length ? `
      <section>
        <div class="section-head">
          <h2>Ingredients</h2>
          <div class="scale" role="group" aria-label="Scale recipe">
            ${[0.5, 1, 2, 3].map(f => `<button type="button" class="chip" data-f="${f}" aria-pressed="${f === 1}">${f === 0.5 ? '½' : f}×</button>`).join('')}
            <input id="scale" type="number" min="0.1" step="0.25" value="1" aria-label="Custom scale">
          </div>
        </div>
        <div id="ingredients">${ingredientsHTML(r, 1)}</div>
      </section>` : ''}

      ${r.steps.length ? `
      <section>
        <h2>Method</h2>
        <ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      </section>` : ''}

      ${r.notes ? `<section><h2>Notes</h2><p class="notes">${esc(r.notes)}</p></section>` : ''}

      ${r.raw ? `<details class="original"${hasStructure ? '' : ' open'}><summary>Original note</summary><pre>${esc(r.raw)}</pre></details>` : ''}

      <div class="actions">
        <a class="btn" href="#/edit/${encodeURIComponent(r.id)}">Edit</a>
        <button id="del" class="btn danger" type="button">Delete</button>
      </div>
    </article>`;

  const favBtn = app.querySelector('#fav');
  favBtn.addEventListener('click', async () => {
    const updated = { ...r, favorite: !r.favorite, updatedAt: Date.now() };
    try {
      await db.put(updated);
    } catch (ex) {
      alert(`Couldn't save: ${ex.message}`);
      return;
    }
    Object.assign(r, updated);
    favBtn.textContent = r.favorite ? '★' : '☆';
    favBtn.setAttribute('aria-pressed', r.favorite);
  });

  const scaleInput = app.querySelector('#scale');
  if (scaleInput) {
    const setScale = f => {
      if (!(f > 0)) return;
      app.querySelector('#ingredients').innerHTML = ingredientsHTML(r, f);
      app.querySelectorAll('.scale .chip').forEach(b => b.setAttribute('aria-pressed', +b.dataset.f === f));
      scaleInput.value = f;
    };
    app.querySelectorAll('.scale .chip').forEach(b => b.addEventListener('click', () => setScale(+b.dataset.f)));
    scaleInput.addEventListener('input', () => setScale(parseFloat(scaleInput.value)));
  }

  app.querySelector('#del').addEventListener('click', async () => {
    if (!confirm(`Delete "${r.title}"? This can't be undone.`)) return;
    try {
      await db.remove(r.id);
    } catch (ex) {
      alert(`Couldn't delete: ${ex.message}`);
      return;
    }
    byId.delete(r.id);
    setAll([...byId.values()]);
    location.hash = '#/';
  });
}

// ---------- editor ----------

function renderEditor(id) {
  const existing = id ? byId.get(id) : null;
  if (id && !existing) {
    app.innerHTML = `<p class="empty">That recipe wasn't found. <a href="#/">Back to all recipes</a></p>`;
    return;
  }
  const cats = [...new Set(recipes.map(r => r.category))].sort();
  let pastedRaw = null;

  app.innerHTML = `
    <form class="editor" novalidate>
      <h1>${existing ? 'Edit recipe' : 'New recipe'}</h1>

      <details class="paste"${existing ? '' : ' open'}>
        <summary>Paste a note from your notes app</summary>
        <p class="hint">Paste the whole note, and the form below fills in. Check it before saving. The original text is kept with the recipe.</p>
        <textarea id="paste" rows="8" placeholder="Mulled Wine&#10;&#10;Wine 750g&#10;Honey 35g&#10;…"></textarea>
        <button type="button" id="parse" class="btn">Fill in form</button>
      </details>

      <label>Title<input name="title" required></label>
      <div class="row">
        <label>Original date <small>YYYY, YYYY-MM or YYYY-MM-DD</small>
          <input name="date" pattern="${DATE_PATTERN}" placeholder="2020-03-14" inputmode="numeric"></label>
        <label>Category<input name="category" list="cat-list" placeholder="Drinks"></label>
      </div>
      <datalist id="cat-list">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Tags <small>comma separated</small><input name="tags" placeholder="sourdough, breakfast"></label>
      <label>Ingredients <small>one per line · a line like "Day 1:" starts a group</small>
        <textarea name="ingredients" rows="10" placeholder="Honey 170g&#10;Ginger (grated) 12g"></textarea></label>
      <label>Method <small>one step per line</small><textarea name="steps" rows="7"></textarea></label>
      <label>Notes<textarea name="notes" rows="3"></textarea></label>
      <p id="form-error" class="error" hidden></p>

      <div class="actions">
        <button class="btn primary" type="submit">Save</button>
        <a class="btn ghost" href="${existing ? '#/recipe/' + encodeURIComponent(existing.id) : '#/'}">Cancel</a>
      </div>
    </form>`;

  const form = app.querySelector('form');
  const f = form.elements;

  const fill = r => {
    f.title.value = r.title || '';
    f.date.value = r.date || '';
    if (r.category) f.category.value = r.category;
    if (r.tags) f.tags.value = r.tags.join(', ');
    f.ingredients.value = ingredientsToText(r.ingredientGroups || []);
    f.steps.value = (r.steps || []).join('\n');
    f.notes.value = r.notes || '';
  };
  if (existing) fill(existing);

  app.querySelector('#parse').addEventListener('click', () => {
    const text = app.querySelector('#paste').value;
    if (!text.trim()) return;
    const parsed = parseNote(text);
    // Keep a date already typed in if the note had none.
    if (!parsed.date && f.date.value) parsed.date = f.date.value;
    fill(parsed);
    pastedRaw = parsed.raw;
    f.title.focus();
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = app.querySelector('#form-error');
    const date = f.date.value.trim();
    if (!f.title.value.trim()) return showError(err, 'Give the recipe a title.');
    if (date && !new RegExp(`^${DATE_PATTERN}$`).test(date)) return showError(err, 'Date should look like 2020, 2020-03 or 2020-03-14.');

    const r = normalize({
      ...(existing || {}),
      title: f.title.value,
      date,
      category: f.category.value.trim() || 'Uncategorized',
      tags: f.tags.value.split(',').map(s => s.trim()).filter(Boolean),
      ingredientGroups: parseIngredientsText(f.ingredients.value),
      steps: f.steps.value.split('\n').map(s => s.trim()).filter(Boolean),
      notes: f.notes.value.trim(),
      raw: pastedRaw ?? existing?.raw ?? '',
      updatedAt: Date.now(),
    });
    try {
      await db.put(r);
      upsert(r);
      location.hash = '#/recipe/' + encodeURIComponent(r.id);
    } catch (ex) {
      showError(err, `Couldn't save: ${ex.message}`);
    }
  });
}

function showError(el, msg) {
  el.textContent = msg;
  el.hidden = false;
}

// ---------- data ----------

const TEST_CATS = ['Drinks', 'Breakfast', 'Baking', 'Dinner', 'Soup', 'Dessert', 'Preserves', 'Sauces'];
const TEST_ADJ = ['Spiced', 'Smoky', 'Brown Butter', 'Roasted', 'Wild', 'Honey', 'Charred', 'Sourdough', 'Lemon', 'Ginger', 'Rye', 'Maple'];
const TEST_BASE = ['Shrub', 'Pancakes', 'Galette', 'Braise', 'Chowder', 'Tart', 'Jam', 'Vinaigrette', 'Focaccia', 'Granola', 'Cordial', 'Stew'];
const TEST_ING = ['Flour', 'Ww', 'Butter', 'Honey', 'Salt', 'Sugar', 'Eggs', 'Yogurt', 'Starter', 'Ginger (grated)', 'Cider vinegar', 'Water', 'Oats', 'Cream', 'Garlic', 'Onion', 'Stock', 'Lemon juice'];
const TEST_STEP = ['Combine dry ingredients', 'Whisk in the wet ingredients', 'Let rest 30 minutes', 'Bake until golden', 'Simmer gently for 1 hour', 'Strain and chill', 'Season to taste', 'Transfer to a jar and seal'];
const pick = a => a[Math.floor(Math.random() * a.length)];

function genTestRecipes(n) {
  return Array.from({ length: n }, (_, i) => {
    const y = 2005 + Math.floor(Math.random() * 22);
    const m = String(1 + Math.floor(Math.random() * 12)).padStart(2, '0');
    const d = String(1 + Math.floor(Math.random() * 28)).padStart(2, '0');
    return normalize({
      id: `test-${i}`,
      title: `${pick(TEST_ADJ)} ${pick(TEST_BASE)} #${i + 1}`,
      date: `${y}-${m}-${d}`,
      category: pick(TEST_CATS),
      tags: ['test'],
      ingredientGroups: [{ name: '', items: Array.from({ length: 5 + Math.floor(Math.random() * 7) }, () => `${pick(TEST_ING)} ${Math.round(Math.random() * 300 + 5)}g`) }],
      steps: Array.from({ length: 2 + Math.floor(Math.random() * 4) }, () => pick(TEST_STEP)),
      source: 'Generated test data',
    });
  });
}

function renderData() {
  const testCount = recipes.filter(r => r.id.startsWith('test-')).length;
  app.innerHTML = `
    <section class="data-view">
      <h1>Data</h1>
      <p class="hint">${recipes.length.toLocaleString()} recipes are stored in the shared database. Everyone who signs in sees the same recipes.</p>

      <div class="panel">
        <h2>Backup</h2>
        <p>Download the whole database now and then, to keep a copy somewhere safe.</p>
        <div class="actions">
          <a class="btn" href="/backup" download>Download backup</a>
        </div>
      </div>

      <div class="panel">
        <h2>JSON</h2>
        <p>Download every recipe as a JSON file, or load one in. Recipes with the same ID are replaced.</p>
        <div class="actions">
          <button id="export" class="btn" type="button">Export JSON</button>
          <label class="btn">Import JSON<input id="import" type="file" accept=".json,application/json" hidden></label>
        </div>
      </div>

      <div class="panel">
        <h2>Stress test</h2>
        <p>Add 4,000 generated recipes to see how search and browsing feel at full size.${testCount ? ` ${testCount.toLocaleString()} test recipes are loaded now.` : ''}</p>
        <div class="actions">
          <button id="gen" class="btn" type="button">Add 4,000 test recipes</button>
          <button id="rmtest" class="btn ghost" type="button"${testCount ? '' : ' disabled'}>Remove test recipes</button>
        </div>
      </div>
      <p id="status" class="status" role="status"></p>
    </section>`;

  const status = msg => { app.querySelector('#status').textContent = msg; };

  app.querySelector('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(recipes, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `recipes-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  app.querySelector('#import').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.recipes;
      if (!Array.isArray(list)) throw new Error('Expected a list of recipes.');
      const normalized = list.map(normalize);
      await db.putMany(normalized);
      normalized.forEach(r => byId.set(r.id, r));
      setAll([...byId.values()]);
      renderData();
      app.querySelector('#status').textContent = `Imported ${normalized.length.toLocaleString()} recipes.`;
    } catch (ex) {
      status(`Import failed: ${ex.message}`);
    }
  });

  app.querySelector('#gen').addEventListener('click', async () => {
    status('Adding 4,000 test recipes…');
    try {
      const list = genTestRecipes(4000);
      await db.putMany(list);
      list.forEach(r => byId.set(r.id, r));
      setAll([...byId.values()]);
      renderData();
      app.querySelector('#status').textContent = 'Added 4,000 test recipes.';
    } catch (ex) {
      status(`Couldn't add test recipes: ${ex.message}`);
    }
  });

  app.querySelector('#rmtest').addEventListener('click', async () => {
    const ids = recipes.filter(r => r.id.startsWith('test-')).map(r => r.id);
    try {
      await db.removeMany(ids);
      ids.forEach(id => byId.delete(id));
      setAll([...byId.values()]);
      renderData();
      app.querySelector('#status').textContent = `Removed ${ids.length.toLocaleString()} test recipes.`;
    } catch (ex) {
      status(`Couldn't remove test recipes: ${ex.message}`);
    }
  });
}

// ---------- start ----------

async function init() {
  try {
    const data = await db.load();
    setAll(data.recipes.map(normalize));
    const warn = document.getElementById('storewarn');
    warn.hidden = !data.storage_warning;
    warn.textContent = data.storage_warning ? `Not saved for good: ${data.storage_warning} See DEPLOY.md.` : '';
    document.getElementById('signout').hidden = !data.password;
  } catch (err) {
    app.innerHTML = `<p class="empty">Couldn't load the recipes: ${esc(err.message)}</p>`;
    return;
  }
  window.addEventListener('hashchange', render);
  render();
}

init();
