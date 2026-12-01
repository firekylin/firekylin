'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const Model = require('think-model/lib/model');
const ThinkViewEta = require('think-view-eta');
const Widget = require('../../src/widget/base');
const TagCloud = require('../../src/widget/metas/tag/cloud');

global.think = {Model};
global.firekylin = {POST_ARTICLE: 0, POST_PUBLISH: 3, POST_PUBLIC: 1};
const Tag = require('../../src/model/tag');

const dialects = {
  sqlite: require('think-model-sqlite/lib/parser'),
  postgresql: require('think-model-postgresql/lib/parser'),
  mysql: require('think-model-mysql2/lib/parser')
};

function tagModel(Parser, query) {
  return new Tag('tag', {
    prefix: 'custom_',
    handle: class {
      select(options) {
        return query(new Parser().buildSelectSql(options));
      }
    }
  });
}

function renderSitemap(model) {
  return new ThinkViewEta(path.join(__dirname, '../../view/sitemap.xml'), {
    postList: [],
    think: {
      datetime: value => value === null || value === undefined ? 'missing' : new Date(value).toISOString().slice(0, 10)
    },
    widget: async(name, params) => {
      if (name === 'Widget_Options') return {siteUrl: 'https://example.com', row: {postsListSize: 1}};
      if (name === 'Widget_Metas_Category_List') return new Widget({ctx: {}});
      const tags = new TagCloud({ctx: {}, model: () => model}, params);
      await tags.execute();
      return tags;
    }
  }, {options: {varName: 'firekylin'}}).render();
}

test('tag archive selects only qualified tag fields and the post timestamp on all SQL dialects', async() => {
  for (const [dialect, Parser] of Object.entries(dialects)) {
    const model = tagModel(Parser, sql => {
      const normalized = sql.replace(/[`"]/g, '');
      assert.match(normalized, /^SELECT tag\.id,tag\.name,tag\.pathname,article\.update_time FROM custom_post_tag\b/, dialect);
      assert.match(normalized, /JOIN custom_post (?:AS )?article ON/, dialect);
      assert.match(normalized, /JOIN custom_tag (?:AS )?tag ON/, dialect);
      assert.match(normalized, /ORDER BY article\.update_time DESC$/, dialect);
      return [];
    });
    assert.deepEqual(await model.getTagArchive(), []);
  }
});

test('sitemap reads the tag archive once and preserves lastmod, count order, and pagination', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(fs.readFileSync(path.join(__dirname, '../../firekylin.sqlite.sql'), 'utf8').replace(/fk_/g, 'custom_'));
  db.exec(`
    INSERT INTO custom_post
      (id, user_id, type, status, title, summary, markdown_content, content, update_time, is_public)
    VALUES
      (1, 7, 0, 3, 'First', '', 'Full markdown', '<p>Full HTML</p>', '2026-11-01', 1),
      (2, 7, 0, 3, 'Second', '', 'Full markdown', '<p>Full HTML</p>', '2026-11-02', 1),
      (3, 7, 0, 3, 'Latest', '', 'Full markdown', '<p>Full HTML</p>', '2026-11-03', 1),
      (4, 7, 0, 3, 'Private', '', '', '', '2026-11-04', 0),
      (5, 7, 0, 1, 'Draft', '', '', '', '2026-11-05', 1),
      (6, 7, 1, 3, 'Page', '', '', '', '2026-11-06', 1);
    INSERT INTO custom_tag(id, name, pathname)
    VALUES (100, 'Early', '主题 %'), (101, 'Same pathname', '主题 %'), (102, 'Newest', 'newest'), (103, 'Hidden', 'hidden');
    INSERT INTO custom_post_tag(id, post_id, tag_id)
    VALUES (20, 1, 100), (21, 2, 101), (22, 3, 102), (23, 4, 103), (24, 5, 103), (25, 6, 103);
  `);
  const queries = [];
  const model = tagModel(dialects.sqlite, sql => {
    queries.push(sql);
    return db.prepare(sql).all();
  });

  const common = encodeURIComponent('主题 %');
  assert.deepEqual(await model.getTagArchive(), [
    {id: 101, name: 'Same pathname', pathname: common, count: 2, update_time: '2026-11-02'},
    {id: 102, name: 'Newest', pathname: 'newest', count: 1, update_time: '2026-11-03'}
  ]);
  queries.length = 0;
  const xml = await renderSitemap(model);
  assert.equal(queries.length, 1);
  assert.deepEqual([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]), [
    'https://example.com',
    'https://example.com/tags',
    `https://example.com/tag/${common}`,
    `https://example.com/tag/${common}?page=2`,
    'https://example.com/tag/newest'
  ]);
  assert.match(xml, /\/tags<\/loc>\s*<lastmod>2026-11-03<\/lastmod>/);

  db.exec('DELETE FROM custom_post_tag');
  const empty = await renderSitemap(model);
  assert.equal(queries.length, 2);
  assert.doesNotMatch(empty, /\/tags?<\/loc>|\/tag\//);
});

test('sitemap retains the tag widget date ordering for nullable update times', async() => {
  let updateTime = '2026-11-01';
  const model = {
    getTagArchive: async() => [
      {id: 1, pathname: 'undated', count: 2, update_time: null},
      {id: 2, pathname: 'recent', count: 1, update_time: updateTime}
    ]
  };
  const stringDate = await renderSitemap(model);
  assert.match(stringDate, /\/tags<\/loc>\s*<lastmod>missing<\/lastmod>/);

  updateTime = new Date(updateTime);
  const dateObject = await renderSitemap(model);
  assert.match(dateObject, /\/tags<\/loc>\s*<lastmod>2026-11-01<\/lastmod>/);
});
