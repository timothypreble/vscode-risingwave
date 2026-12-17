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
  /* inline */ b, c,
  /* own line */
  d
from t -- trailing t
where a > 1; /* end */`,
  trailingComma: `create table tc (a int, -- first
  b varchar, c int,);`,
  dml: `insert into t (a, b) values (1, 'x,y'), (2, 'z'); update t set a = 1, b = 2 where c in (select c from d); delete from t where a = 1;`,
  cte: `with a as (select 1 as x), b as (select 2 as y) select case when x = 1 then 'a' else 'b' end, (select max(y) from b) from a union all select 'c', 3;`,
  subscription: `create subscription sub from mv1 with (retention = '1D');`,
  secretConnection: `create secret k with (backend = 'meta') as 'value'; create connection c with (type = 'kafka', properties.bootstrap.server = 'b:9092');`
};

// A comma may legitimately move across whitespace and comments (trailing -> leading), so compare commas separately.
const withoutCommas = (sql) => normalize(sql).replace(/,/g, '');
const commas = (sql) => normalize(sql).split(',').length;

for (const [name, sql] of Object.entries(statements)) {
  for (const style of ['usx-data-team', 'standard']) {
    test(`${style} format keeps every token and is idempotent: ${name}`, () => {
      for (const keywordCase of ['preserve', 'upper']) {
        const out = formatSql(sql, { style, keywordCase });
        if (style === 'standard') assert.strictEqual(normalize(out), normalize(sql), `tokens changed (${keywordCase}):\n${out}`);
        assert.strictEqual(withoutCommas(out), withoutCommas(sql), `tokens changed (${keywordCase}):\n${out}`);
        assert.strictEqual(commas(out), commas(sql), `comma count changed (${keywordCase}):\n${out}`);
        assert.strictEqual(formatSql(out, { style, keywordCase }), out, `not idempotent (${keywordCase}):\n${out}`);
        // Switching styles must not lose anything either.
        assert.strictEqual(formatSql(formatSql(out, { style: 'standard', keywordCase }), { style, keywordCase }), out);
      }
    });
  }
}

test('normalize catches split keys, altered values and swallowed code', () => {
  assert.notStrictEqual(normalize("a.b = 'x-y'"), normalize("a.b = 'x - y'"));
  assert.notStrictEqual(normalize('a.b = 1'), normalize('a . b = 1').replace('a.b', 'a_b'));
  assert.notStrictEqual(normalize('a -- c\nb'), normalize('a -- c b'));
  assert.strictEqual(normalize('Select  A.b'), normalize('SELECT\n  a.b'));
});

test('connector DDL layout: INCLUDE, WITH ( ) and FORMAT ... ENCODE each start a line', () => {
  assert.strictEqual(formatSql(statements.source, { style: 'standard', tabWidth: 2 }), `CREATE SOURCE IF NOT EXISTS orders_src (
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
  const standard = (sql) => formatSql(sql, { style: 'standard', tabWidth: 2, keywordCase: 'preserve' });
  assert.match(standard(statements.windowMv), /\nemit on window close;$/);
  assert.match(standard(statements.windowMv), /tumble\(orders/);
  assert.match(standard(statements.asof), /\n {2}asof left join prices p on /);
  assert.match(standard(statements.sinkFrom), /^create sink s1 from mv1\nwith \(/);
});

test('options: indent width, tabs, trailing newline, keyword case', () => {
  const standard = { style: 'standard', keywordCase: 'preserve' };
  assert.match(formatSql('select a from t', { ...standard, tabWidth: 4 }), /^select\n {4}a\nfrom\n {4}t$/);
  assert.match(formatSql('select a from t', { ...standard, useTabs: true }), /^select\n\ta\n/);
  assert.ok(formatSql('select 1;\n').endsWith(';\n'));
  assert.ok(!formatSql('select 1;').endsWith('\n'));
  assert.strictEqual(formatSql('SeLeCt 1 FrOm t', { ...standard, tabWidth: 2 }), 'SeLeCt\n  1\nFrOm\n  t');
  assert.strictEqual(formatSql('SeLeCt 1 FrOm t', { keywordCase: 'preserve' }), 'SeLeCt      1\n  FrOm      t');
  assert.strictEqual(formatSql('select 1 from t'), 'SELECT      1\n  FROM      t');
});

test('usx-data-team layout: right-aligned clause keywords, leading commas, nested blocks (after red-gate-sqlprompt-style)', () => {
  const sql = `select staffId as id, staffName as name, a from dbo.personnel inner join (select longname from b) as ab on personnel.a = ab.a
    left join c on c.id = ab.id where length(empType) = 1 and empType in ('a', 'b') group by a, b having count(*) > 1 order by a limit 5;`;
  assert.strictEqual(formatSql(sql), `SELECT      staffId AS id
          , staffName AS name
          , a
  FROM      dbo.personnel
 INNER JOIN (
               SELECT      longname
                 FROM      b
            ) AS ab ON personnel.a = ab.a
  LEFT JOIN c ON c.id = ab.id
 WHERE      length(empType) = 1
            AND empType IN ('a', 'b')
 GROUP BY   a
          , b
HAVING      count(*) > 1
 ORDER BY   a
 LIMIT      5;`);
});

test('usx-data-team layout: connector DDL keeps its block shape, with leading commas', () => {
  assert.strictEqual(formatSql(statements.source), `CREATE SOURCE IF NOT EXISTS orders_src (
   order_id INT
 , amount DECIMAL
 , ts TIMESTAMPTZ
 , WATERMARK FOR ts AS ts - INTERVAL '5' SECOND WITH ttl
)
INCLUDE key AS kafka_key
INCLUDE OFFSET AS kafka_offset
INCLUDE TIMESTAMP AS kafka_ts
WITH (
   connector = 'kafka'
 , topic = 'orders'
 , properties.bootstrap.server = 'broker:9092'
 , scan.startup.mode = 'earliest'
)
FORMAT PLAIN ENCODE JSON;`);
  assert.strictEqual(formatSql(statements.windowMv), `CREATE MATERIALIZED VIEW per_minute AS
SELECT      window_start
          , count(*) AS n
  FROM      tumble(orders, ts, INTERVAL '1 minute')
 GROUP BY   window_start
EMIT ON WINDOW CLOSE;`);
});

test('usx-data-team layout: a trailing comma with no item after it stays where it is; comments keep their commas apart', () => {
  assert.strictEqual(formatSql(statements.trailingComma), `CREATE TABLE tc (
   a INT -- first
 , b VARCHAR
 , c INT,
);`);
  assert.strictEqual(formatSql('select a, -- x\n b, /* y */ c from t'), `SELECT      a -- x
          , b
            /* y */
          , c
  FROM      t`);
});

test('usx-data-team layout leaves multi-line literals and disabled regions verbatim', () => {
  const body = "$$\n  let x = [1,\n      2];\n  return x;\n$$";
  assert.ok(formatSql(`create function f() returns int language javascript as ${body};`).includes(body));
  const kept = 'select   a,\n      b   from   t;';
  assert.ok(formatSql(`/* sql-formatter-disable */\n${kept}\n/* sql-formatter-enable */\nselect 1, 2;`).includes(kept));
});

const postgres = {
  cte: statements.cte,
  dml: statements.dml,
  comments: statements.comments,
  ddl: `create table t (id int primary key, name text not null, created timestamptz default now()); create index i on t (a) include (b); alter table t add column c jsonb;`,
  upsert: `insert into t (a, b) values (1, 2), (3, 4) on conflict (a) do update set b = excluded.b returning a;`,
  session: `set search_path = public; begin; select payload->>'k', arr[1], x::numeric(10, 2) from t where ts > now() - interval '1 day' for update; commit;`,
  plpgsql: `create function f(a int) returns int language plpgsql as $body$
begin
  return a + 1, 2;
end;
$body$;`
};

for (const [name, sql] of Object.entries(postgres)) {
  for (const style of ['usx-data-team', 'standard']) {
    test(`postgresql dialect, ${style}: keeps every token and is idempotent: ${name}`, () => {
      const options = { dialect: 'postgresql', style };
      const out = formatSql(sql, options);
      assert.strictEqual(withoutCommas(out), withoutCommas(sql), `tokens changed:\n${out}`);
      assert.strictEqual(commas(out), commas(sql), `comma count changed:\n${out}`);
      assert.strictEqual(formatSql(out, options), out, `not idempotent:\n${out}`);
    });
  }
}

test('postgresql dialect (.sql files): same layout, no RisingWave clauses', () => {
  const options = { dialect: 'postgresql' };
  assert.strictEqual(formatSql('set search_path = public; update t set a = 1, b = 2 where c = 3;', options), `SET search_path = public;

UPDATE t
   SET      a = 1
          , b = 2
 WHERE      c = 3;`);
  // INCLUDE is a RisingWave clause only: in PostgreSQL it stays inside CREATE INDEX.
  assert.strictEqual(formatSql('create index i on t (a) include (b);', options), 'CREATE INDEX i ON t (a) include (b);');
  assert.match(formatSql('create index i on t (a) include (b);'), /\nINCLUDE \(b\);$/);
});

test('unformattable SQL throws a one-line error', () => {
  assert.throws(() => formatSql('select (1'), (error) => !error.message.includes('\n') && error.message.length < 300);
});

test('sql-formatter-disable regions are left verbatim', () => {
  const kept = "select   a,b   from   t;";
  assert.ok(formatSql(`/* sql-formatter-disable */\n${kept}\n/* sql-formatter-enable */\nselect 1;`).includes(kept));
});
