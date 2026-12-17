// SQL formatting for .rw files. No dependency on the vscode API.
// Engine: sql-formatter 15.10.1, vendored as a single file because the vsix ships without node_modules.
// Its custom-dialect API is documented as unstable between minor versions: re-run test/formatter.test.js when replacing the vendored file.
const { formatDialect, postgresql, expandPhrases } = require('../vendor/sql-formatter.min.cjs');
const data = require('../data/risingwave.json');

const pg = postgresql.tokenizerOptions;

// DEBEZIUM_MONGO, NATIVE and NONE are accepted by the RisingWave parser but are not in the data file.
const formats = [...new Set([...data.formats, 'DEBEZIUM_MONGO', 'NATIVE', 'NONE'])];

// Clauses that start a new line and keep their content on that line.
const onelineClauses = expandPhrases([
  'CREATE SOURCE [IF NOT EXISTS]',
  'CREATE SINK [IF NOT EXISTS]',
  'CREATE CONNECTION [IF NOT EXISTS]',
  'CREATE SECRET [IF NOT EXISTS]',
  'CREATE SUBSCRIPTION [IF NOT EXISTS]',
  'CREATE MATERIALIZED VIEW [IF NOT EXISTS]',
  'ALTER {SOURCE | SINK | CONNECTION | SECRET}',
  'DROP {SOURCE | SINK | CONNECTION | SECRET} [IF EXISTS]',
  // A phrase rather than a bare FORMAT keyword, so the format() function is left alone.
  `FORMAT {${formats.join(' | ')}} ENCODE`,
  'KEY ENCODE',
  'INCLUDE',
  'APPEND ONLY',
  'EMIT ON WINDOW CLOSE',
  'SET {PARALLELISM | BACKFILL_PARALLELISM | SOURCE_RATE_LIMIT | BACKFILL_RATE_LIMIT | SINK_RATE_LIMIT | DML_RATE_LIMIT}',
  'FLUSH',
  'USE',
  // shortcut: this also puts CTE "WITH x AS (" on one line; needed so WITH (connector = ...) is not split as "WITH\n  (\n". Revisit if users want CTE names on their own line.
  'WITH [RECURSIVE]'
]);

const isWord = (token, word) => token && token.text === word && token.type.startsWith('RESERVED');
const asKeyword = (token) => ({ ...token, type: 'RESERVED_KEYWORD' });

// The tokenizer is context-free, so re-type the few tokens whose role depends on where they appear.
function postProcess(tokens) {
  const out = [];
  let head = ''; // first token of the current statement
  let sawSelect = false;
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    const next = tokens[i + 1];
    if (token.type === 'DELIMITER') {
      head = '';
      sawSelect = false;
      out.push(token);
      continue;
    }
    const first = head === '' && !token.type.endsWith('COMMENT');
    if (first) head = token.text;
    if (token.type === 'RESERVED_SELECT') sawSelect = true;

    // STRUCT<a int, b STRUCT<c int>> becomes one opaque token (the bigquery dialect does the same).
    if (token.text.toUpperCase() === 'STRUCT' && next && next.text === '<') {
      let depth = 0;
      let j = i + 1;
      for (; j < tokens.length; j++) {
        const text = tokens[j].text;
        if (text === '<') depth++;
        else if (text === '>') depth--;
        else if (text === '>>') depth -= 2;
        if (depth <= 0) break;
      }
      const raw = tokens.slice(i, j + 1).map((t) => t.raw).join(' ')
        .replace(/\s*<\s*/g, '<').replace(/\s*(>+)/g, '$1').replace(/\s+,/g, ',');
      out.push({ type: 'IDENTIFIER', raw, text: raw, start: token.start });
      i = j;
      continue;
    }

    // WATERMARK ... WITH TTL is not a WITH clause.
    if (isWord(token, 'WITH') && next && next.text.toUpperCase() === 'TTL') token = asKeyword(token);
    // INCLUDE offset / INCLUDE timestamp are metadata column names, not clauses.
    else if (isWord(out[out.length - 1], 'INCLUDE')) token = asKeyword(token);
    // Session "SET x = y" is not the UPDATE ... SET clause.
    else if (isWord(token, 'SET') && first) token = asKeyword(token);
    // CREATE SINK/SUBSCRIPTION x FROM y and CREATE TABLE ... FROM src TABLE '...': FROM is not a query clause.
    else if (isWord(token, 'FROM') && !sawSelect && /^CREATE (SINK|SUBSCRIPTION|TABLE)/.test(head)) token = asKeyword(token);
    out.push(token);
  }
  return out;
}

/** sql-formatter dialect: stock PostgreSQL plus RisingWave clauses, joins and functions. */
const risingwaveDialect = {
  name: 'risingwave',
  tokenizerOptions: {
    ...pg,
    reservedClauses: [...new Set([...pg.reservedClauses, ...onelineClauses])],
    reservedJoins: [...pg.reservedJoins, ...expandPhrases(['ASOF [LEFT] JOIN'])],
    reservedKeywordPhrases: [...pg.reservedKeywordPhrases, 'WATERMARK FOR', 'FOR SYSTEM_TIME AS OF'],
    reservedFunctionNames: [...pg.reservedFunctionNames, 'TUMBLE', 'HOP', 'SESSION', 'PROCTIME', 'MAP'],
    extraParens: ['[]', '{}'], // MAP {'k': 1} literals
    postProcess
  },
  formatOptions: {
    ...postgresql.formatOptions,
    onelineClauses: [...postgresql.formatOptions.onelineClauses, ...onelineClauses],
    tabularOnelineClauses: [...postgresql.formatOptions.tabularOnelineClauses, ...onelineClauses]
  }
};

/**
 * Format RisingWave SQL. Only whitespace changes, plus the case of keywords and data types when asked for.
 * Identifiers and function names keep their case.
 * @param {string} text SQL to format
 * @param {{tabWidth?: number, useTabs?: boolean, keywordCase?: 'preserve'|'upper'|'lower'}} [options]
 * @returns {string} formatted SQL, keeping the input's trailing newline if it had one
 * @throws {Error} with a one-line message when the SQL cannot be tokenized (e.g. unbalanced parentheses)
 */
function formatSql(text, { tabWidth = 2, useTabs = false, keywordCase = 'preserve' } = {}) {
  let formatted;
  try {
    formatted = formatDialect(text, { dialect: risingwaveDialect, tabWidth, useTabs, keywordCase, dataTypeCase: keywordCase });
  } catch (error) {
    // sql-formatter's parse errors can run to over a thousand lines; keep the first.
    throw new Error(String(error.message).split('\n')[0], { cause: error });
  }
  return /\n\s*$/.test(text) ? formatted + '\n' : formatted;
}

module.exports = { formatSql, risingwaveDialect };
