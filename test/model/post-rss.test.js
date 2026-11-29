'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const ThinkViewEta = require('think-view-eta');

const dialects = {
  sqlite: require('think-model-sqlite/lib/parser'),
  postgresql: require('think-model-postgresql/lib/parser'),
  mysql: require('think-model-mysql2/lib/parser'),
  tidb: require('think-model-mysql2/lib/parser')
};

global.think = {
  Model: class {},
  extend: Object.assign,
  datetime: () => '2026-11-29 12:00:00'
};
const Post = require('../../src/model/post');

function model(type, mode, query) {
  const post = new Post();
  post.config = {type};
  post.getFeedFullText = async() => mode;
  const options = {table: 'fk_post'};
  post.field = (field) => {
    options.field = field;
    return post;
  };
  post.where = (where) => {
    options.where = where;
    return post;
  };
  post.order = (order) => {
    options.order = order;
    return post;
  };
  post.setRelation = (enabled) => {
    assert.equal(enabled, false);
    return post;
  };
  post.limit = (limit) => {
    options.limit = limit;
    return post;
  };
  post.select = async() => query(new (dialects[type] || dialects.sqlite)().buildSelectSql(options));
  return post;
}

function render(list) {
  return new ThinkViewEta(path.join(__dirname, '../../view/rss.xml'), {
    list,
    currentTime: '2026-11-29T12:00:00+00:00',
    widget: async() => ({
      siteUrl: 'https://example.com',
      title: () => 'RSS Test',
      description: () => 'Example',
      contentPermalink: post => `/${post.pathname}.html`
    })
  }, {options: {varName: 'firekylin'}}).render();
}

test('RSS summary mode returns only needed bodies and preserves the rendered feed', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE fk_post (
      id INTEGER, title TEXT, pathname TEXT, create_time TEXT, options TEXT,
      summary TEXT COLLATE NOCASE, content TEXT COLLATE NOCASE,
      is_public INTEGER DEFAULT 1, type INTEGER DEFAULT 0, status INTEGER DEFAULT 3
    )
  `);
  const fixtures = [
    ['distinct', 'Short', '<p>LONG_BODY_ONLY_IN_FULL_TEXT</p>'],
    ['equal', 'Same', 'Same'],
    ['empty', '', 'Empty summary fallback'],
    ['missing', null, 'Missing summary fallback'],
    ['spaces', ' ', 'Not blank'],
    ['case', 'Text', 'text'],
    ['padding', 'Text ', 'Text'],
    ['unicode', 'café', 'cafe\u0301'],
    ['null-body', 'Present', null],
    ['protected', 'HIDDEN_SUMMARY', 'HIDDEN_BODY', '{"postPasswordHash":"secret"}']
  ];
  const insert = db.prepare(`
    INSERT INTO fk_post (id,title,pathname,create_time,summary,content,options)
    VALUES (?,?,?,?,?,?,?)
  `);
  for (const [index, [key, summary, content, options = '{}']] of fixtures.entries()) {
    insert.run(index + 1, key, key, `2026-11-29 00:00:${String(index).padStart(2, '0')}`, summary, content, options);
  }
  const query = sql => db.prepare(sql).all();
  const expected = await model('legacy', '0', query).getPostRssList();
  const actual = await model('sqlite', '0', query).getPostRssList();
  assert.equal(actual.filter(item => item.content === null).length, 7);
  assert.equal(actual.find(item => item.pathname === 'equal').rss_has_more, 0);
  assert.equal(actual.find(item => item.pathname === 'case').rss_has_more, 1);
  assert.equal(actual.find(item => item.pathname === 'empty').content, 'Empty summary fallback');
  const xml = await render(actual);
  assert.equal(xml, await render(expected));
  assert.doesNotMatch(xml, /LONG_BODY_ONLY_IN_FULL_TEXT|HIDDEN_SUMMARY|HIDDEN_BODY/);

  const full = await model('sqlite', '1', query).getPostRssList();
  assert.deepEqual(full, await model('legacy', '1', query).getPostRssList());
  assert.match(await render(full), /LONG_BODY_ONLY_IN_FULL_TEXT/);
});

test('RSS projection survives the PostgreSQL and MySQL-compatible ThinkJS SQL parsers', async() => {
  for (const [type, comparison] of [
    ['postgresql', /\(summary COLLATE "C"\) <> \(content COLLATE "C"\)/],
    ['mysql', /CAST\(summary AS BINARY\) <> CAST\(content AS BINARY\)/],
    ['tidb', /CAST\(summary AS BINARY\) <> CAST\(content AS BINARY\)/]
  ]) {
    await model(type, '0', (sql) => {
      assert.match(sql, comparison);
      assert.match(sql, /THEN NULL ELSE content END AS content,/);
      assert.match(sql, /THEN 1 ELSE 0 END AS rss_has_more,/);
      assert.match(sql, /ORDER BY .*create_time.* DESC/);
      assert.match(sql, /LIMIT 10/);
      return [];
    }).getPostRssList();
  }
});
