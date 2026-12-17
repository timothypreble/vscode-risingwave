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

// ---------- USX Data Team style ----------
// Right-aligned clause keywords and leading commas, after Red Gate SQL Prompt:
//   SELECT      a
//             , b
//     FROM      t
//    INNER JOIN u ON ...
// sql-formatter's own tabular styles break on DDL, so this re-lays-out its standard output, which is purely
// indentation-based: a clause keyword alone on a line, its content one level deeper.

const RIVER = 6; // clause keywords end here ('SELECT'.length)
const CONTENT = 12; // clause content starts here when the keyword phrase leaves room

// Strings, comments and disabled regions are swapped for placeholders so the line logic never looks inside them.
const LITERAL = /\/\*\s*sql-formatter-disable\s*\*\/[\s\S]*?(?:\/\*\s*sql-formatter-enable\s*\*\/|$)|--[^\n]*|\/\*[\s\S]*?\*\/|[eE]'(?:[^'\\]|\\.|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$/g;
// eslint-disable-next-line no-control-regex
const PLACEHOLDER = /\u0000[cs](\d+)\u0000/g;
// eslint-disable-next-line no-control-regex
const COMMENT_ONLY = /^(\u0000c\d+\u0000\s*)+$/;
// eslint-disable-next-line no-control-regex
const TRAILING_COMMA = /^([\s\S]*),((?:\s*\u0000c\d+\u0000)*)$/;
// eslint-disable-next-line no-control-regex
const TRAILING_COMMENTS = /((?:\s*\u0000c\d+\u0000)*)$/;
const CLAUSE_HEAD = /^[A-Za-z]+( [A-Za-z]+)*$/;
const JOIN = /^((NATURAL|ASOF|BROADCAST) )?((INNER|LEFT|RIGHT|FULL|CROSS)( OUTER)? )?JOIN\b */i;

const isClauseHead = (node) => node.children.length > 0 && CLAUSE_HEAD.test(node.text) && !/^(CASE|ELSE|BEGIN)$/i.test(node.text);
// Right-align the first word of a keyword phrase to the river: '  FROM', ' GROUP BY', ' INNER JOIN'.
const toRiver = (phrase) => ' '.repeat(Math.max(0, RIVER - phrase.split(' ')[0].length)) + phrase;

// Lines of sql-formatter output (formatted with a 1-space indent) as a tree: children are the deeper lines that follow.
function toTree(lines) {
  const root = { children: [] };
  const stack = [{ level: -1, node: root }];
  for (const line of lines) {
    const level = line.length - line.trimStart().length;
    const node = { text: line.trim(), children: [] };
    while (stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ level, node });
  }
  return root.children;
}

// Emit sibling lines at `col`. When they are the content of a clause, `river` is the clause's own column,
// `width` its content offset, and `lead` the padded keyword that shares the first line.
function renderSiblings(nodes, col, tab, out, river = null, width = 0, lead = null) {
  let leadingComma = false;
  nodes.forEach((node, index) => {
    let text = node.text;
    const comma = leadingComma && !COMMENT_ONLY.test(text);
    if (comma) leadingComma = false;
    const trailing = TRAILING_COMMA.exec(text);
    // Only move a comma when a later item exists to carry it (RisingWave allows a trailing comma in column lists).
    if (trailing && nodes.slice(index + 1).some((later) => later.text && !COMMENT_ONLY.test(later.text))) {
      text = trailing[1] + trailing[2];
      leadingComma = true;
    }
    const join = river !== null && !comma && JOIN.exec(text);
    if (index === 0 && lead !== null) {
      out.push(' '.repeat(river) + lead + text);
    } else if (join) {
      out.push(' '.repeat(river) + (toRiver(join[0].trim()) + ' ').padEnd(width) + text.slice(join[0].length));
    } else if (!comma && isClauseHead(node)) {
      const head = toRiver(node.text);
      const headWidth = Math.max(CONTENT, head.length + 1);
      renderSiblings(node.children, col + headWidth, tab, out, col, headWidth, head.padEnd(headWidth));
      return;
    } else {
      out.push((comma ? ' '.repeat(Math.max(0, col - 2)) + ', ' : ' '.repeat(col)) + text);
    }
    renderSiblings(node.children, col + tab, tab, out);
  });
}

// Re-lay-out standard sql-formatter output (1-space indent) in the USX Data Team style.
function toUsxDataTeamStyle(standard, tab) {
  const literals = [];
  const masked = standard.replace(LITERAL, (literal) => {
    literals.push(literal);
    return `\u0000${/^(--|\/\*)/.test(literal) ? 'c' : 's'}${literals.length - 1}\u0000`;
  });
  // After a line comment the engine puts the comma alone on the next line; hand it back to the item it follows.
  const lines = [];
  for (const line of masked.split('\n')) {
    if (line.trim() === ',' && lines.length) {
      const previous = lines.pop();
      const indent = previous.length - previous.trimStart().length;
      lines.push(previous.slice(0, indent) + previous.slice(indent).replace(TRAILING_COMMENTS, ',$1'));
    } else {
      lines.push(line);
    }
  }
  const out = [];
  renderSiblings(toTree(lines), 0, tab, out);
  return out.map((line) => line.trimEnd()).join('\n').replace(PLACEHOLDER, (_, index) => literals[index]);
}

// Everything a re-layout must keep: the code with whitespace removed (so a comma may only move across whitespace
// and comments), then the comments in order (so nothing can be pulled into or out of one).
function fingerprint(sql) {
  const comments = [];
  const code = sql.replace(LITERAL, (literal) => {
    if (!/^(--|\/\*)/.test(literal)) return literal;
    comments.push(literal.trimEnd());
    return '';
  });
  return code.replace(/\s/g, '') + '\u0000' + comments.join('\n');
}

/** sql-formatter dialect for .sql files: stock PostgreSQL, except that a session "SET x = y" is not laid out as an UPDATE ... SET clause. */
const postgresqlDialect = {
  ...postgresql,
  name: 'postgresql-usx',
  tokenizerOptions: {
    ...pg,
    postProcess(tokens) {
      let first = true; // next non-comment token starts a statement
      return tokens.map((token) => {
        const out = first && isWord(token, 'SET') ? asKeyword(token) : token;
        if (token.type === 'DELIMITER') first = true;
        else if (!token.type.endsWith('COMMENT')) first = false;
        return out;
      });
    }
  }
};

// .rw files use the RisingWave dialect; .sql files are plain PostgreSQL. No other DBMS is supported.
const dialects = { risingwave: risingwaveDialect, postgresql: postgresqlDialect };

/**
 * Format SQL. Only whitespace and comma placement change, plus the case of keywords and data types
 * unless keywordCase is 'preserve'. Identifiers and function names keep their case.
 * @param {string} text SQL to format
 * @param {{tabWidth?: number, useTabs?: boolean, keywordCase?: 'preserve'|'upper'|'lower', style?: 'usx-data-team'|'standard', dialect?: 'risingwave'|'postgresql'}} [options]
 *   dialect 'risingwave': PostgreSQL plus RisingWave clauses; 'postgresql': stock PostgreSQL.
 *   style 'usx-data-team': right-aligned clause keywords and leading commas (always indents with spaces);
 *   style 'standard': one clause keyword per line, trailing commas.
 * @returns {string} formatted SQL, keeping the input's trailing newline if it had one
 * @throws {Error} with a one-line message when the SQL cannot be tokenized (e.g. unbalanced parentheses)
 */
function formatSql(text, { tabWidth = 3, useTabs = false, keywordCase = 'upper', style = 'usx-data-team', dialect = 'risingwave' } = {}) {
  const run = (layout) => formatDialect(text, { dialect: dialects[dialect], keywordCase, dataTypeCase: keywordCase, ...layout });
  let formatted;
  try {
    if (style === 'usx-data-team') {
      const standard = run({ tabWidth: 1, useTabs: false });
      formatted = toUsxDataTeamStyle(standard, tabWidth);
      // Safety net: if the re-layout changed anything but whitespace and comma placement, use the standard layout.
      if (fingerprint(formatted) !== fingerprint(standard)) formatted = null;
    }
    formatted ??= run({ tabWidth, useTabs });
  } catch (error) {
    // sql-formatter's parse errors can run to over a thousand lines; keep the first.
    throw new Error(String(error.message).split('\n')[0], { cause: error });
  }
  return /\n\s*$/.test(text) ? formatted + '\n' : formatted;
}

module.exports = { formatSql, risingwaveDialect, postgresqlDialect };
