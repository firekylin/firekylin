'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const Model = require('think-model/lib/model');
const SQLite = require('think-model-sqlite');

global.think = {
  Model,
  isEmpty: value => value === undefined || value === null || value === '',
  extend: Object.assign,
  datetime: () => '2026-11-29 12:00:00'
};

const Post = require('../../src/model/post');

test('tag and category lists use the article projection and retain filtering and pagination', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'firekylin-post-list-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const db = new DatabaseSync(path.join(dir, 'fixture.sqlite'));
  try {
    db.exec(fs.readFileSync(path.join(__dirname, '../../firekylin.sqlite.sql'), 'utf8'));
    db.exec(`
      INSERT INTO fk_tag(id, pathname) VALUES (20, 'topic');
      INSERT INTO fk_cate(id, name, pathname) VALUES (30, 'Topic', 'topic');
      INSERT INTO fk_post
        (id, user_id, status, title, pathname, summary, markdown_content, content, create_time, update_time, is_public, options)
      VALUES
        (1, 7, 3, 'First', 'first', 'Summary', 'Full markdown', '<p>Full HTML</p>', '2026-11-01', '2026-11-01', 1, '{}'),
        (2, 7, 3, 'Second', 'second', 'Summary', 'Full markdown', '<p>Full HTML</p>', '2026-11-02', '2026-11-02', 1, '{"postPasswordHash":"secret"}'),
        (3, 7, 3, 'Private', 'private', 'Summary', 'Full markdown', '<p>Full HTML</p>', '2026-11-03', '2026-11-03', 0, '{}');
      INSERT INTO fk_post_tag(id, post_id, tag_id) VALUES (101, 1, 20), (102, 2, 20), (103, 3, 20);
      INSERT INTO fk_post_cate(id, post_id, cate_id) VALUES (201, 1, 30), (202, 2, 30), (203, 3, 30);
    `);
  } finally {
    db.close();
  }

  const post = new Post('post', {
    handle: SQLite, path: dir, database: 'fixture', prefix: 'fk_', logConnect: false
  });
  for (const taxonomy of ['tag', 'cate']) {
    const first = await post.getPostList(1, {[taxonomy]: 'topic', pageSize: 1});
    assert.equal(Number(first.count), 2);
    assert.equal(first.totalPages, 2);
    assert.equal(first.data[0].id, 2);
    assert.equal(first.data[0].title, '此内容被密码保护');
    assert.equal(first.data[0].options.postPasswordHash, undefined);

    const second = await post.getPostList(2, {[taxonomy]: 'topic', pageSize: 1});
    assert.equal(second.data[0].id, 1);
    assert.equal(second.data[0].summary, 'Summary');
    assert.equal(Object.hasOwn(second.data[0], 'content'), false);
    assert.equal(Object.hasOwn(second.data[0], 'markdown_content'), false);

    const custom = await post.getPostList(2, {[taxonomy]: 'topic', pageSize: 1, field: 'id,title'});
    assert.equal(custom.data[0].id, 1);
    assert.equal(custom.data[0].title, 'First');
    assert.equal(custom.data[0].user_id, 7);
    assert.equal(Object.hasOwn(custom.data[0], 'summary'), false);

    const protectedCustom = await post.getPostList(1, {[taxonomy]: 'topic', pageSize: 1, field: 'id,title'});
    assert.equal(protectedCustom.data[0].title, '此内容被密码保护');
    assert.equal(protectedCustom.data[0].options.postPasswordHash, undefined);
  }
});
