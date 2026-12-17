// Adds the format keybinding to the text of a user keybindings.json. No dependency on the vscode API.
// Needed for Cursor, whose built-in Ctrl+K outranks keybindings contributed by an extension; only user keybindings win.

const FORMAT_COMMAND = 'editor.action.formatDocument';
const FORMAT_WHEN = 'editorTextFocus && !editorReadonly && editorLangId =~ /^(risingwave-sql|sql)$/';

/**
 * The keybinding entry, as the object written to keybindings.json.
 * @param {string} platform process.platform
 * @returns {{key: string, command: string, when: string}}
 */
function formatKeybinding(platform) {
  return { key: platform === 'darwin' ? 'cmd+k cmd+y' : 'ctrl+k ctrl+y', command: FORMAT_COMMAND, when: FORMAT_WHEN };
}

// keybindings.json allows comments. Blank them out, keeping every index, so brackets and commas inside them are ignored.
function blankComments(text) {
  return text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) => (match.startsWith('"') ? match : match.replace(/[^\n]/g, ' ')));
}

/**
 * Add a keybinding entry to the text of a keybindings.json file, leaving everything already in it untouched.
 * @param {string} text current file content (JSON with comments; may be empty)
 * @param {{key: string, command: string, when: string}} entry
 * @returns {string|null} the new content, or null when an entry with the same key and command is already there
 * @throws {Error} when the content is not a JSON array
 */
function addKeybinding(text, entry) {
  const code = blankComments(text);
  const alreadyThere = (code.match(/\{[^{}]*\}/g) || []).some((object) => object.includes(JSON.stringify(entry.key)) && object.includes(JSON.stringify(entry.command)));
  if (alreadyThere) return null;

  const block = JSON.stringify(entry, null, 4).replace(/^/gm, '    ');
  if (code.trim() === '') return `${text.trimEnd()}${text.trim() ? '\n' : ''}[\n${block}\n]\n`;

  const close = code.lastIndexOf(']');
  if (!code.trimStart().startsWith('[') || close === -1 || code.slice(close + 1).trim() !== '') {
    throw new Error('keybindings.json is not a JSON array');
  }
  const before = code.slice(0, close).trimEnd();
  const last = before.length - 1; // last character of real content before the closing bracket
  const needsComma = before[last] !== '[' && before[last] !== ',';
  return text.slice(0, last + 1) + (needsComma ? ',' : '') + text.slice(last + 1, close).trimEnd() + `\n${block}\n` + text.slice(close);
}

module.exports = { formatKeybinding, addKeybinding };
