// Export Apple Notes folders to a JSON file on the Desktop. Only reads notes; never changes them.
// Needs nothing installed. In Terminal:
//
//   osascript -l JavaScript ~/Downloads/export_notes.js
//
// Pick one or more folders from the list (hold Command to pick several). Subfolders are listed
// separately. Fields match the app's recipes, with the whole note in `raw`.

ObjC.import('Foundation');

const pad = n => String(n).padStart(2, '0');
// Local time, so the day matches what Notes shows.
const day = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function listFolders(notesApp) {
  const folders = [], seen = {};
  for (const account of notesApp.accounts()) {
    for (const folder of account.folders()) {
      const id = folder.id();
      if (seen[id]) continue;
      seen[id] = true;
      folders.push({ name: folder.name(), account: account.name(), count: folder.notes.length, ref: folder });
    }
  }
  return folders;
}

// Reads each property for the whole folder at once, which is far faster than note by note,
// and falls back to one at a time if Notes refuses (or times out on) the bulk read.
function readFolder(f) {
  const notes = f.ref.notes;
  const ids = notes.id();
  const read = prop => {
    try {
      const all = notes[prop]();
      if (all.length === ids.length) return all;
    } catch (e) {}
    return ids.map(id => { try { return notes.byId(id)[prop](); } catch (e) { return null; } });
  };
  const titles = read('name'), texts = read('plaintext'), locked = read('passwordProtected');
  const created = read('creationDate'), modified = read('modificationDate');
  // If iCloud synced mid-read, the lists could be misaligned and dates land on the wrong note.
  if (JSON.stringify(notes.id()) !== JSON.stringify(ids)) {
    throw new Error('Notes changed during the export. Let syncing finish, then run it again.');
  }
  return ids.map((id, i) => ({
    // the same note on the same Mac always gets the same id, so importing twice doesn't duplicate
    id: 'note-' + id.replace(/^x-coredata:\/\//, '').replace(/[^A-Za-z0-9]+/g, '-'),
    title: (titles[i] || '').trim() || 'Untitled',
    date: created[i] ? day(created[i]) : '',
    category: f.name,
    raw: texts[i] === null ? null
      : texts[i].replace(/\r\n?|\u2028/g, '\n').replace(/\u00a0/g, ' ').trim(),
    source: 'Apple Notes',
    note_created: created[i] ? created[i].toISOString() : null,
    note_modified: modified[i] ? modified[i].toISOString() : null,
    locked: locked[i],
  }));
}

function writeFile(path, text) {
  if (!$(text).writeToFileAtomicallyEncodingError($(path), true, $.NSUTF8StringEncoding, null)) {
    throw new Error(`Couldn't save ${path}`);
  }
}

function titleList(label, group) {
  if (!group.length) return '';
  const more = group.length > 10 ? `\n  ...and ${group.length - 10} more` : '';
  return `\n\n${group.length} ${label}:\n` + group.slice(0, 10).map(n => `  - ${n.title}`).join('\n') + more;
}

function run() {
  const ui = Application.currentApplication();
  ui.includeStandardAdditions = true;

  let folders;
  try {
    folders = listFolders(Application('Notes'));
  } catch (e) {
    if (e.errorNumber === -1743) {
      return 'macOS blocked access to Notes. Open System Settings > Privacy & Security > Automation, ' +
        'turn on Notes under Terminal, then run this again.';
    }
    throw e;
  }
  if (!folders.length) return 'No folders found in Notes.';

  // Numbered so folders with the same name can be told apart.
  const labels = folders.map((f, i) => `${i + 1}. ${f.name} (${f.count} notes, ${f.account})`);
  const picked = ui.chooseFromList(labels, {
    withTitle: 'Export Notes',
    withPrompt: 'Which folders have the recipes? Hold Command to pick more than one.',
    multipleSelectionsAllowed: true,
  });
  if (!picked) return 'Cancelled. Nothing was exported.';

  console.log('Reading notes. This can take a few minutes...');
  const all = [];
  folders.forEach((f, i) => { if (picked.includes(labels[i])) all.push(...readFolder(f)); });

  const locked = all.filter(n => n.locked);
  const unreadable = all.filter(n => !n.locked && n.raw === null);
  const recipes = all.filter(n => !n.locked && n.raw !== null);
  recipes.forEach(n => { delete n.locked; });

  const now = new Date();
  const stamp = `${day(now)}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const path = `${ui.pathTo('desktop').toString()}/recipe-notes-${stamp}.json`;
  writeFile(path, JSON.stringify(recipes, null, 2));

  const dates = recipes.map(r => r.date).filter(Boolean).sort();
  return `Exported ${recipes.length} of ${all.length} notes to ${path}` +
    (dates.length ? `\nCreated between ${dates[0]} and ${dates[dates.length - 1]}` : '') +
    titleList('with no creation date', recipes.filter(r => !r.date)) +
    titleList('empty', recipes.filter(r => !r.raw)) +
    titleList('SKIPPED because they are locked', locked) +
    titleList('SKIPPED because they could not be read', unreadable);
}
