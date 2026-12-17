const test = require('node:test');
const assert = require('node:assert');
const { formatSql } = require('../lib/formatter');

// Whitespace-stripped and lowercased outside literals and comments. A line comment keeps its line end,
// so code pulled up onto a comment line (i.e. silently commented out) shows up as a difference.
function normalize(sql) {
  let out = '';
  let last = 0;
  const literal = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[^"]*"|\$\$[\s\S]*?\$\$/g;
  for (const m of sql.matchAll(literal)) {
    out += sql.slice(last, m.index).replace(/\s+/g, '').toLowerCase();
    out += m[0].startsWith('--') ? m[0].trimEnd() + '\n' : m[0].startsWith('/*') ? m[0].replace(/\s+/g, '') : m[0];
    last = m.index + m[0].length;
  }
  return out + sql.slice(last).replace(/\s+/g, '').toLowerCase();
}

const statements = {
  source: `create source if not exists orders_src (order_id int, amount decimal, ts timestamptz, watermark for ts as ts - interval '5' second with ttl)
include key as kafka_key include offset as kafka_offset include timestamp as kafka_ts
with (connector = 'kafka', topic = 'orders', properties.bootstrap.server = 'broker:9092', scan.startup.mode = 'earliest') format plain encode json;`,
  upsertAvro: `CREATE TABLE t (PRIMARY KEY (rw_key)) INCLUDE KEY AS rw_key WITH (connector='kafka', topic='t') FORMAT UPSERT ENCODE AVRO (schema.registry = 'http://sr:8081');`,
  cdc: `create source pg_src with (connector = 'postgres-cdc', hostname = 'db', port = '5432', database.name = 'app');
create table orders (id int primary key, payload jsonb) from pg_src table 'public.orders';`,
  sinkFrom: `create sink s1 from mv1 with (connector = 'kafka', topic = 'out', primary_key = 'id') format upsert encode json key encode text;`,
  sinkAs: `create sink s2 as select id, payload->>'name' as name, amount::decimal from orders where amount > 10 with (connector = 'jdbc', jdbc.url = 'jdbc:postgresql://db:5432/app', table.name = 't');`,
  sinkInto: `create sink s3 into target_table from mv1;`,
  windowMv: `create materialized view per_minute as select window_start, count(*) as n from tumble(orders, ts, interval '1 minute') group by window_start emit on window close;`,
  hop: `select window_start, window_end, sum(amount) from hop(orders, ts, interval '1 minute', interval '5 minutes') group by window_start, window_end;`,
  asof: `select t.id, p.price from trades t asof left join prices p on t.sym = p.sym and t.ts >= p.ts;`,
  temporal: `select o.id, c.name from orders o join customers for system_time as of proctime() c on o.cid = c.id;`,
  alter: `alter materialized view per_minute set parallelism = 4; alter source orders_src set source_rate_limit to 1000; flush; set streaming_parallelism = 2;`,
  types: `create table x (a struct<k varchar, v struct<n int>>, b int[], c map(varchar, int)); select a.k, b[1], (c)['k'] from x;`,
  udf: `create function gcd(a int, b int) returns int language javascript as $$
  while (b != 0) { let t = b; b = a % b; a = t; }
  return a;
$$;`,
  comments: `-- leading comment
select a, -- trailing a
  /* inline */ b
from t -- trailing t
where a > 1; /* end */`,
  subscription: `create subscription sub from mv1 with (retention = '1D');`,
  secretConnection: `create secret k with (backend = 'meta') as 'value'; create connection c with (type = 'kafka', properties.bootstrap.server = 'b:9092');`
};

for (const [name, sql] of Object.entries(statements)) {
  test(`format keeps every token and is idempotent: ${name}`, () => {
    for (const keywordCase of ['preserve', 'upper']) {
      const out = formatSql(sql, { keywordCase });
      assert.strictEqual(normalize(out), normalize(sql), `tokens changed (${keywordCase}):\n${out}`);
      assert.strictEqual(formatSql(out, { keywordCase }), out, `not idempotent (${keywordCase}):\n${out}`);
    }
  });
}

test('normalize catches split keys, altered values and swallowed code', () => {
  assert.notStrictEqual(normalize("a.b = 'x-y'"), normalize("a.b = 'x - y'"));
  assert.notStrictEqual(normalize('a.b = 1'), normalize('a . b = 1').replace('a.b', 'a_b'));
  assert.notStrictEqual(normalize('a -- c\nb'), normalize('a -- c b'));
  assert.strictEqual(normalize('Select  A.b'), normalize('SELECT\n  a.b'));
});

test('connector DDL layout: INCLUDE, WITH ( ) and FORMAT ... ENCODE each start a line', () => {
  assert.strictEqual(formatSql(statements.source, { keywordCase: 'upper' }), `CREATE SOURCE IF NOT EXISTS orders_src (
  order_id INT,
  amount DECIMAL,
  ts TIMESTAMPTZ,
  WATERMARK FOR ts AS ts - INTERVAL '5' SECOND WITH ttl
)
INCLUDE key AS kafka_key
INCLUDE OFFSET AS kafka_offset
INCLUDE TIMESTAMP AS kafka_ts
WITH (
  connector = 'kafka',
  topic = 'orders',
  properties.bootstrap.server = 'broker:9092',
  scan.startup.mode = 'earliest'
)
FORMAT PLAIN ENCODE JSON;`);
});

test('streaming query layout: EMIT ON WINDOW CLOSE and ASOF JOIN start a line', () => {
  assert.match(formatSql(statements.windowMv), /\nemit on window close;$/);
  assert.match(formatSql(statements.windowMv), /tumble\(orders/);
  assert.match(formatSql(statements.asof), /\n {2}asof left join prices p on /);
  assert.match(formatSql(statements.sinkFrom), /^create sink s1 from mv1\nwith \(/);
});

test('options: indent width, tabs, trailing newline, default leaves keyword case alone', () => {
  assert.match(formatSql('select a from t', { tabWidth: 4 }), /^select\n {4}a\nfrom\n {4}t$/);
  assert.match(formatSql('select a from t', { useTabs: true }), /^select\n\ta\n/);
  assert.ok(formatSql('select 1;\n').endsWith(';\n'));
  assert.ok(!formatSql('select 1;').endsWith('\n'));
  assert.strictEqual(formatSql('SeLeCt 1 FrOm t'), 'SeLeCt\n  1\nFrOm\n  t');
});

test('unformattable SQL throws a one-line error', () => {
  assert.throws(() => formatSql('select (1'), (error) => !error.message.includes('\n') && error.message.length < 300);
});

test('sql-formatter-disable regions are left verbatim', () => {
  const kept = "select   a,b   from   t;";
  assert.ok(formatSql(`/* sql-formatter-disable */\n${kept}\n/* sql-formatter-enable */\nselect 1;`).includes(kept));
});
