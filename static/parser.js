// Turns a plain-text note into a structured recipe. Written against the real notes:
//   - first line is the title, sometimes with a year: "Master Sourdough Pancake/ Waffles (2020)"
//   - ingredients are "Name amount": "Honey 170g", "Cloves .2g", "Vanilla bean 1?ea"
//   - some list several batch sizes or baker's percentages: "Leaven 140g/280g (15%)"
//   - a section starts with "Day 1:" or just a short line above ingredients: "Final Dough"
//   - the method may follow with or without a blank line, and may have blank lines in it
// Each line is classified by what it says and what is next to it, not by blank lines alone.
// Ingredient lines are kept exactly as written; the original note is always kept too.

const UNIT = '(?:kilograms?|kilos?|kg|grams?|gr|gg|g|mg|ml|liters?|litres?|l|fl ?oz|oz|lbs?|teaspoons?|tsp|tablespoons?|tbsp|t|cups?|quarts?|qts?|pints?|pt|gallons?|gal|ounces?|pounds?|each|ea|pinch(?:es)?|dash(?:es)?|cloves?|slices?|sprigs?|gratings?|strands?|shavings?|beans?|pods?|leaves|sheets?|sticks?|bunch(?:es)?|heads?|strips?|pieces?|drops?|branch(?:es)?|threads?|fillets?|leaf|h)(?![a-z])'; // h: a common slip for g
const NUM = '(?:\\d+ \\d/\\d|\\d/\\d(?!\\d)|\\d*\\.?\\d+)';
const AMT = `${NUM}\\s*\\??\\s*${UNIT}\\.?`;
// The amount may be stuck to the name: "Onion (shaved)75g", "Cream130g" (but not the 20 in H20).
const GLUED = `[a-gi-z)](?=${NUM}k?g(?![a-z]))`;
const FIRST_AMT = new RegExp(`(^|[\\s(]|${GLUED})(${AMT}|${NUM}/${AMT})`, 'i');
const AMT_RUN = new RegExp(`^(?:${NUM}/)?${AMT}(?:\\s*/?\\s*${AMT})*`, 'i');
const BARE_END = new RegExp(`^(.*[a-z)].*?)\\s+(${NUM})$`, 'i'); // "Salt 11"

const words = line => line.trim().split(/\s+/).length;
const tidy = line => line.replace(/\ufffc/g, '').trim(); // \ufffc marks a photo in Apple Notes
const isHeader = line => /:\s*$/.test(line) && words(line) <= 10;
const headerName = line => line.replace(/:\s*$/, '').trim();

// "Honey 170g" -> { name: "Honey", amount: "170g" }; "Zest of 1 orange" -> { name, amount: "" }
// "Cream 230g (reduce by 2/3)" -> { name: "Cream (reduce by 2/3)", amount: "230g" }
export function splitAmount(line) {
  const text = line.trim();
  const m = text.match(FIRST_AMT);
  if (!m) {
    const percent = text.match(/^([a-z][^\d]*)\s(\d*\.?\d+\s*%)$/i);
    if (percent) return { name: percent[1].trim(), amount: percent[2] };
    const bare = text.match(BARE_END);
    if (bare) return { name: bare[1].trim(), amount: bare[2] };
    const count = words(text) <= 5 && text.match(/^([1-9]\d{0,2}) ([a-z].*)$/i); // "8 egg yolks"
    return count ? { name: count[2], amount: count[1] } : { name: text, amount: '' };
  }
  const start = m.index + m[1].length;
  const before = text.slice(0, start).trim();
  const tail = text.slice(start).trim();
  // Everything after the name is amounts, percentages and punctuation: keep it together.
  const leftover = tail.replace(new RegExp(AMT, 'gi'), '').replace(/[\d.%()/+=,\s-]/g, '');
  if (before && !before.endsWith('(') && !leftover) return { name: before, amount: tail };
  const amount = tail.match(AMT_RUN)[0].trim();
  const rest = tail.slice(amount.length).trim().replace(/^of\s+/i, '');
  const name = `${before} ${rest}`.trim();
  return name ? { name, amount } : { name: text, amount: '' };
}

function fmt(n) {
  const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return String(+n.toFixed(digits));
}

function toNumber(s) {
  return s.split(' ').reduce((sum, part) => {
    const [a, b] = part.split('/');
    return sum + (b ? a / b : parseFloat(a));
  }, 0);
}

// scaleAmount("140g/280g (15%)", 2) -> "280g/560g (15%)". Factor 1 returns the text untouched.
export function scaleAmount(amount, factor) {
  if (factor === 1) return amount;
  return amount.replace(new RegExp(`${NUM}(?![\\d.]*\\s*%)`, 'g'), n => fmt(toNumber(n) * factor));
}

// Editor textarea <-> ingredient groups. "Day 1:" lines start a named group, and a blank line
// ends the current one.
export function parseIngredientsText(text) {
  const groups = [];
  let current = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      if (current && current.items.length) current = null;
    } else if (isHeader(line)) {
      current = { name: headerName(line), items: [] };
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

// ---------- reading a whole note ----------

const starts = list => new RegExp(`^(?:${list.trim().split(/\s+/).join('|')})(?![a-z])`, 'i');
const VERB = starts(`add adjust allow autolyse bake beat begin blanch blend bloom boil braise break bring
  brush bulk check chill chop circulate combine continue cook cool cover crumble cure cut deglaze dehydrate
  dimple dissolve divide do drain dredge drizzle drop dust emulsify ferment fill finish fit flash flip fold
  fry gently give gradually heat hold immediately incorporate infuse keep knead kneed ladle
  laminate lay layer let lightly line lower make marinate measure melt mix move once pass pat place poach
  portion pour prebake preheat prepare preshape press proceed process pull pulse purée puree push put raise
  reduce refrigerate reheat remove repeat reserve rest return rewarm rinse roll rotate rub run sauté saute
  scald scale score scoop scrape seal sear season separate serve set shape shear sheer sift simmer slice
  slowly soak spin spray spread sprinkle stand steep stir store strain stretch submerge sweat switch take
  taste temper then tie toss transfer trim truss turn unmold use using vacuum wash weigh when while
  whip whisk work wrap after before next once fit`);
// Also start ingredient names ("Cream 200g", "Brown butter 50g"), so an amount outweighs them.
const SOFT_VERB = starts('brown char confit cream crush cube dry freeze grate grind invert pound proof roast smoke steam toast warm');
const STRONG_AMT = new RegExp(`(^|[\\s(/]|${GLUED})${NUM}\\s*(?:kilos?|kg|grams?|gr|gg|g|ml|liters?|l|ounces?|oz|pounds?|lbs?|teaspoons?|tsp|tablespoons?|tbsp|cups?|quarts?|qts?|gallons?)(?![a-z])`, 'i');
const TIME_TEMP = /\d\s*(?:-\s*\d+\s*)?(?:minutes?|mins?|hours?|hrs?|seconds?|secs?|days?|weeks?|°|degrees|[fc](?![a-z]))/i;
const NOTE = /^(?:notes?|yields?|makes|serves|keeps)(?![a-z])|\bto drink$|^\d+\s*g\s+(?:ea|each|per|portions?)(?![a-z])/i;

const PERCENT_END = /^[a-z][^\d]*\s\d*\.?\d+\s*%$/i; // "Salt 1.5%"
const COUNT = /^[1-9]\d? (?!inch|mm|cm|x |loa[fv])[a-z]/i; // "2 bananas"

function looksLikeIngredient(line) {
  if (VERB.test(line) || NOTE.test(line)) return false;
  // Long lines count only when the amount comes early: "H20 2329g (75%/Autolyse) + 205g (80%) + ..."
  if (words(line) > 10 && !STRONG_AMT.test(line.split(/\s+/).slice(0, 3).join(' '))) return false;
  if (STRONG_AMT.test(line)) return !(TIME_TEMP.test(line) && words(line) > 6);
  if (PERCENT_END.test(line)) return words(line) <= 6;
  if (SOFT_VERB.test(line) || TIME_TEMP.test(line)) return false;
  if (FIRST_AMT.test(line)) return words(line) <= 7;
  return BARE_END.test(line) && words(line) <= 4 && !/^(?:oven|day|step|stage)\b/i.test(line);
}

export function parseNote(text) {
  const lines = text.replace(/\r\n?|\u2028/g, '\n').split('\n').map(tidy);
  while (lines.length && !lines[0]) lines.shift();
  let title = lines[0] || '';
  // A note with no title starts straight in on the ingredients: keep that line as one.
  // ("Galani 2025g" is a title with a slip of the finger, not 2025 grams.)
  const body = STRONG_AMT.test(title) && looksLikeIngredient(title) && !/\b20\d\dg$/.test(title) ? lines : lines.slice(1);

  let date = '';
  const year = title.match(/\s*\((\d{4})\)\s*/);
  if (year) {
    date = year[1];
    title = title.replace(year[0], ' ').trim();
  }

  const isIng = body.map(line => !!line && looksLikeIngredient(line));
  const nextFilled = i => { do i++; while (i < body.length && !body[i]); return i; };

  const ingredientGroups = [];
  const steps = [];
  const notes = [];
  let group = null;      // group that ingredient lines are being added to
  let lastWasItem = false;
  let labelled = null;   // group whose steps were last introduced by name

  const startGroup = name => {
    group = { name, items: [] };
    ingredientGroups.push(group);
    lastWasItem = false;
  };
  const addItem = line => {
    if (!group) startGroup('');
    group.items.push(line);
    lastWasItem = true;
  };
  const addStep = line => {
    // With several components, say which one these steps belong to.
    const latest = ingredientGroups[ingredientGroups.length - 1];
    if (steps.length && latest && latest !== labelled && latest.name) steps.push(`${latest.name}:`);
    labelled = latest;
    steps.push(line);
    group = null;
    lastWasItem = false;
  };

  body.forEach((line, i) => {
    if (!line) {
      if (group && group.items.length) group = null;
      lastWasItem = false;
      return;
    }
    if (!/\d|[a-z].*[a-z]/i.test(line)) return; // stray "I" or "("; still in the original note
    if (isIng[i]) {
      // "Total 1600g" after a blank line belongs to the ingredients above it
      if (!group && /^total/i.test(line) && ingredientGroups.length) group = ingredientGroups[ingredientGroups.length - 1];
      return addItem(line);
    }

    const next = nextFilled(i);
    const beforeIngredient = next < body.length && isIng[next];
    const instruction = VERB.test(line) || (TIME_TEMP.test(line) && !isHeader(line));

    if (NOTE.test(line)) {
      notes.push(line);
      lastWasItem = false;
    } else if (isHeader(line) && (beforeIngredient || !instruction)) {
      if (beforeIngredient) startGroup(headerName(line));
      else addStep(line);
    } else if (instruction) {
      addStep(line);
    } else if (COUNT.test(line) && words(line) <= 8 && (lastWasItem || next === i + 1 && beforeIngredient)) {
      addItem(line);
    } else if (lastWasItem && words(line) <= 6) {
      addItem(line); // "Zest of 1 orange", "Torn herbs"
    } else if (beforeIngredient && words(line) <= 8 && /[a-z]{2}/i.test(line)) {
      startGroup(line); // "Final Dough"
    } else if (!ingredientGroups.length && !steps.length && isIng.includes(true)) {
      notes.push(line); // a remark above the ingredients
    } else {
      addStep(line);
    }
  });

  return {
    title: title || 'Untitled',
    date,
    ingredientGroups: ingredientGroups.filter(g => g.items.length || g.name),
    steps,
    notes: notes.join('\n'),
    raw: text.trim(),
  };
}
