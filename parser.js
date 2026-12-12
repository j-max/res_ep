// Turns a plain-text note into a structured recipe. Written against the real notes:
//   - first line is the title, sometimes with a year: "Master Sourdough Pancake/ Waffles (2020)"
//   - ingredients are "Name amount": "Honey 170g", "Cloves .2g", "Vanilla bean 1?ea"
//   - a line ending in ":" starts a group: "Day 1:"
//   - blank lines separate blocks; the first non-ingredient block is the method,
//     anything after that is notes ("Mix 2 oz shrub with 4 oz sparkling water")
// Ingredient lines are kept exactly as written; the original note is always kept too.

const UNITS = 'g|kg|mg|ml|l|oz|fl ?oz|lb|lbs|ea|each|tsp|tbsp|cup|cups|qt|pt|gal|pinch|dash|clove|cloves|slice|slices|sprig|sprigs';
// name, number, "?" or spaces, unit, trailing "."
const AMOUNT_RE = new RegExp(`^(.+?)\\s+(\\d*\\.?\\d+)(\\s*\\??\\s*)(${UNITS})?(\\.?)\\s*$`, 'i');

const words = line => line.trim().split(/\s+/).length;
const isHeader = line => /:\s*$/.test(line) && words(line) <= 4;
const isIngredientLine = line => AMOUNT_RE.test(line) && words(line) <= 7;

// "Honey 170g" -> { name: "Honey", amount: "170g" }; "Zest of 1 orange" -> { name, amount: "" }
export function splitAmount(line) {
  const m = line.trim().match(AMOUNT_RE);
  if (!m) return { name: line.trim(), amount: '' };
  return { name: m[1].trim(), amount: m[2] + m[3].replace(/\s+/g, '') + (m[4] || '') + m[5] };
}

function fmt(n) {
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return String(+n.toFixed(digits));
}

// scaleAmount("170g", 2) -> "340g". Factor 1 returns the text untouched.
export function scaleAmount(amount, factor) {
  if (factor === 1) return amount;
  const m = amount.match(/^(\d*\.?\d+)(.*)$/);
  if (!m) return amount;
  return fmt(parseFloat(m[1]) * factor) + m[2];
}

// Editor textarea <-> ingredient groups. Same syntax as the notes: "Day 1:" lines start groups.
export function parseIngredientsText(text) {
  const groups = [];
  let current = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (isHeader(line)) {
      current = { name: line.replace(/:\s*$/, '').trim(), items: [] };
      groups.push(current);
    } else {
      if (!current) { current = { name: '', items: [] }; groups.push(current); }
      current.items.push(line);
    }
  }
  return groups;
}

export function ingredientsToText(groups) {
  return groups.map(g => (g.name ? g.name + ':\n' : '') + g.items.join('\n')).join('\n\n');
}

export function parseNote(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  let title = (lines[i] || '').trim();
  i++;

  let date = '';
  const year = title.match(/\s*\((\d{4})\)\s*/);
  if (year) {
    date = year[1];
    title = title.replace(year[0], ' ').trim();
  }

  const blocks = [];
  let cur = [];
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) { if (cur.length) { blocks.push(cur); cur = []; } }
    else cur.push(line);
  }
  if (cur.length) blocks.push(cur);

  const ingredientGroups = [];
  const steps = [];
  const notes = [];

  for (const block of blocks) {
    const content = block.filter(l => !isHeader(l));
    const ingredientCount = content.filter(isIngredientLine).length;
    const isIngredientBlock = content.length === 0 || ingredientCount / content.length >= 0.5;

    if (isIngredientBlock) {
      let group = null;
      for (const line of block) {
        if (isHeader(line)) {
          group = { name: line.replace(/:\s*$/, '').trim(), items: [] };
          ingredientGroups.push(group);
        } else {
          if (!group) {
            // A header sitting alone in the previous block owns these lines.
            const last = ingredientGroups[ingredientGroups.length - 1];
            group = last && last.items.length === 0 ? last : { name: '', items: [] };
            if (group !== last) ingredientGroups.push(group);
          }
          group.items.push(line);
        }
      }
    } else if (!steps.length && !notes.length) {
      steps.push(...block);
    } else {
      notes.push(block.join('\n'));
    }
  }

  return {
    title: title || 'Untitled',
    date,
    ingredientGroups: ingredientGroups.filter(g => g.items.length || g.name),
    steps,
    notes: notes.join('\n\n'),
    raw: text.trim(),
  };
}
