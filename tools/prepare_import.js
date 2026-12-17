// Turns a notes export into a file the app can load with Data > Import JSON, keeping only the
// notes with at least one measured ingredient, minus the few that turned out not to be recipes. Run from the project folder:
//
//   osascript -l JavaScript tools/prepare_import.js import/recipe-notes-....json
//
// Writes import/recipes-ready.json and import/left-out.json (everything else, with the reason).
// Uses the app's own parser, so an import splits a note the same way as pasting it in.

ObjC.import('Foundation');

const read = path => {
  const s = $.NSString.stringWithContentsOfFileEncodingError($(path), $.NSUTF8StringEncoding, null);
  if (s.isNil()) throw new Error(`Couldn't read ${path}`);
  return s.js;
};
const write = (path, data) => {
  const ok = $(JSON.stringify(data, null, 2)).writeToFileAtomicallyEncodingError($(path), true, $.NSUTF8StringEncoding, null);
  if (!ok) throw new Error(`Couldn't save ${path}`);
};

// A measured ingredient: a short line ending in a real amount, like "Butter 300g".
const MEASURED = /\d\s*\??\s*(g|gr|grams?|kg|kilos?|ml|l|liters?|oz|lbs?|tsp|tbsp|cups?|qts?|quarts?)\.?\s*$/i;
const isMeasured = line => MEASURED.test(line) && line.trim().split(/\s+/).length <= 8;
// Found by reading through the titles.
const NOT_RECIPES = new Set(['Hair Gel Recipe', 'Fishwife Menu', 'Menu Notes', 'Calories',
  'Polenta bread and butter 8', 'Country bread and butter 8', 'Gnocchi, sorrel burro']); // the last three are menus
// Recipes and methods that write amounts another way ("20g hay", "Salt 2%"), picked by reading them.
// These are the last part of each note's id in this particular export.
const ALSO_RECIPES = new Set(`p3420 p2385 p2918 p2888 p1341 p3213 p2998 p2946 p2924 p2895 p2861 p2843 p2812
  p1446 p1078 p2751 p2710 p2577 p2498 p2517 p2455 p1810 p1309 p2281 p2182 p2119 p2084 p1803 p1544 p1719
  p1722 p472 p516 p554 p1502 p1533 p490 p1413 p1491 p1420 p496 p973 p971 p979 p491 p346 p739 p376
  p3479 p3343 p3245 p510 p504 p2875 p2731 p124 p2724 p2338 p2256 p1651 p1604 p1625 p1649 p1537 p1278
  p1213 p1225 p849 p727 p603 p348`.split(/\s+/));
// Of those, the ones whose first line is an ingredient or a step rather than a name.
const UNTITLED = new Set(['p1722', 'p1420', 'p971', 'p2338']);
// Copied from websites in a layout the parser can't fully follow.
const REVIEW = new Set(['p2895', 'p2710', 'p2182', 'p1719', 'p1420', 'p973', 'p971', 'p739', 'p124']);

function run(argv) {
  if (!argv.length) return 'Give the path of the notes export.';
  const { parseNote, splitAmount } = new Function(
    read('static/parser.js').replace(/^export /gm, '') + '\nreturn { parseNote, splitAmount };')();

  // Oldest first, so the original is the one kept when a note was duplicated.
  const notes = JSON.parse(read(argv[0])).sort((a, b) => (a.note_created < b.note_created ? -1 : 1));
  const ready = [], leftOut = [], seen = new Set();

  for (const n of notes) {
    const lines = n.raw.split('\n').filter(l => l.trim());
    const key = n.id.split('-').pop();
    let reason = '';
    if (!lines.slice(1).some(isMeasured) && !ALSO_RECIPES.has(key)) reason = 'no measured ingredients';
    else if (NOT_RECIPES.has(n.title.trim())) reason = 'not a recipe';
    else if (seen.has(n.raw)) reason = 'exact duplicate';
    if (reason) { leftOut.push({ reason, ...n }); continue; }
    seen.add(n.raw);

    const parsed = parseNote(n.raw);
    const all = n.raw.split('\n').map(l => l.trim()).filter(l => l.length > 1);
    if (all.length === 1) parsed.steps = all; // the whole method is in the title line
    if (key === 'p124') { // Vignarolla: pasted web page, so stop where the site's own links begin
      parsed.steps = all.slice(1, all.indexOf('Follow Great Italian Chefs'));
      parsed.ingredientGroups = []; parsed.notes = '';
    }
    // Some notes start straight in on the ingredients, or are named by Notes after a photo.
    const untitled = UNTITLED.has(key) || n.title.trim() === 'Saved Photo' || /^h20 \d+$/i.test(n.title.trim()) || (splitAmount(n.title).amount !== '' && isMeasured(n.title) && !/\b20\d\dg$/.test(n.title.trim()));
    ready.push({
      id: n.id,
      title: n.title,
      date: n.date, // the note's creation date, not a year from the title
      category: 'Uncategorized',
      tags: [...(untitled ? ['needs title'] : []), ...(REVIEW.has(key) ? ['needs review'] : [])],
      ingredientGroups: parsed.ingredientGroups,
      steps: parsed.steps,
      notes: parsed.notes,
      raw: n.raw,
      source: 'Apple Notes',
    });
  }

  write('import/recipes-ready.json', ready);
  write('import/left-out.json', leftOut);
  const counts = {};
  leftOut.forEach(n => { counts[n.reason] = (counts[n.reason] || 0) + 1; });
  return `${ready.length} recipes ready, ${leftOut.length} left out\n` +
    Object.entries(counts).map(([k, v]) => `  ${v} ${k}`).join('\n') +
    `\n${ready.filter(r => r.steps.length).length} have a method` +
    `\n${ready.filter(r => r.tags.includes('needs title')).length} tagged "needs title": ` +
    ready.filter(r => r.tags.includes('needs title')).map(r => r.title).join(' | ');
}
