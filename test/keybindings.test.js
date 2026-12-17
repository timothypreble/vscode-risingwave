const test = require('node:test');
const assert = require('node:assert');
const { formatKeybinding, addKeybinding } = require('../lib/keybindings');

const entry = formatKeybinding('win32');

// keybindings.json is JSON with comments and optional trailing commas; strip both to check the result parses.
function parse(text) {
  const withoutComments = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ''));
  return JSON.parse(withoutComments.replace(/,(\s*[\]}])/g, '$1'));
}

test('entry uses cmd on macOS and ctrl elsewhere, and is scoped to .rw and .sql editors', () => {
  assert.strictEqual(formatKeybinding('darwin').key, 'cmd+k cmd+y');
  assert.strictEqual(formatKeybinding('linux').key, 'ctrl+k ctrl+y');
  assert.strictEqual(entry.command, 'editor.action.formatDocument');
  assert.match(entry.when, /risingwave-sql\|sql/);
});

test('the shipped keybinding in package.json matches the one the command installs', () => {
  const shipped = require('../package.json').contributes.keybindings[0];
  assert.deepStrictEqual({ key: shipped.key, command: shipped.command, when: shipped.when }, entry);
  assert.strictEqual(shipped.mac, formatKeybinding('darwin').key);
});

const existing = '{ "key": "ctrl+b", "command": "x" }';
const files = {
  'empty file': '',
  'only the default comment': '// Place your key bindings in this file to override the defaults\n',
  'empty array': '// Place your key bindings in this file to override the defaults\n[\n]',
  'one entry': `[\n    ${existing}\n]\n`,
  'trailing comma': `[\n    ${existing},\n]\n`,
  'comment after the last entry': `[\n    ${existing} // mine, keep ]\n    /* [not, an, array] */\n]\n`,
  'brackets inside strings': '[\n    { "key": "ctrl+]", "command": "x", "when": "a =~ /[,]/" }\n]'
};

for (const [name, text] of Object.entries(files)) {
  test(`addKeybinding keeps existing content and stays valid: ${name}`, () => {
    const out = addKeybinding(text, entry);
    const before = text.includes('[') ? parse(text) : [];
    assert.deepStrictEqual(parse(out), [...before, entry]);
    for (const comment of text.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) || []) assert.ok(out.includes(comment), `lost comment ${comment}`);
    assert.strictEqual(addKeybinding(out, entry), null, 'second run must be a no-op');
  });
}

test('addKeybinding refuses content that is not an array', () => {
  assert.throws(() => addKeybinding('{ "key": "x" }', entry), /not a JSON array/);
  assert.throws(() => addKeybinding('[] trailing', entry), /not a JSON array/);
});

test('an entry for the same key bound to another command does not count as installed', () => {
  const out = addKeybinding('[{ "key": "ctrl+k ctrl+y", "command": "other" }]', entry);
  assert.strictEqual(parse(out).length, 2);
});
