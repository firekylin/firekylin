'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {DatabaseSync} = require('node:sqlite');
const SqliteParser = require('think-model-sqlite/lib/parser');
const Application = require('thinkjs');
const Loader = require('thinkjs/lib/loader');

const app = new Application({ROOT_PATH: process.cwd(), asyncLocalStorage: true});
new Loader(app.options).initPath();
think.Model = class {
  afterUpdate() {}
};
const Options = require('../../src/model/options');

test('public options reuse only allowlisted rows across anonymous HTTP requests', async t => {
  const env = 'FIREKYLIN_PUBLIC_OPTIONS_CACHE_TTL';
  const saved = process.env[env];
  t.after(() => {
    if (saved === undefined) delete process.env[env];
    else process.env[env] = saved;
  });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const parser = new SqliteParser();
  const open = (title) => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.exec('CREATE TABLE fk_options ("key" TEXT PRIMARY KEY, value TEXT, description TEXT)');
    const insert = db.prepare('INSERT INTO fk_options ("key", value) VALUES (?, ?)');
    for (const [key, value] of Object.entries({
      title,
      navigation: '[{"label":"Home","url":"/"}]',
      jwt_secret: 'first-jwt',
      comment: '{"smtpPass":"mail-secret"}',
      upload: '{"secret":"storage-secret"}',
      themeConfig: '{"extensionSecret":"theme-secret"}',
      'plugin:private': 'must stay fresh'
    })) insert.run(key, value);
    return db;
  };
  const databases = {site: open('First'), other: open('other site')};
  const setOption = (key, value) => databases.site.prepare('UPDATE fk_options SET value = ? WHERE "key" = ?').run(value, key);
  let failPublic = false;
  let reads = [];
  const handle = () => {};
  const makeModel = (database = 'site') => {
    const model = new Options();
    model.config = {handle, database};
    model.tableName = 'fk_options';
    model.options = {};
    model.select = async query => {
      const [predicate, keys] = query?.where.key ?? [];
      reads.push(predicate || 'all');
      if (failPublic && predicate === 'IN') {
        failPublic = false;
        throw new Error('test database failure');
      }
      const sql = parser.buildSelectSql({table: model.tableName, ...query});
      const rows = databases[database].prepare(sql).all();
      if (predicate === 'IN') assert.deepEqual(rows.map(row => row.key).sort(), ['navigation', 'title']);
      if (predicate === 'NOT IN') {
        assert.equal(keys.includes('jwt_secret'), false);
        assert.equal(rows.some(row => row.key === 'jwt_secret'), true);
      }
      return rows;
    };
    return model;
  };

  think.app.use(async ctx => {
    if (ctx.path === '/write') {
      setOption('title', 'Saved');
      await makeModel().afterUpdate();
      ctx.body = {written: true};
      return;
    }
    ctx.controller = ctx.path === '/api' ? 'api/comment' : 'index';
    ctx.action = ctx.path === '/install' ? 'install' : 'index';
    const database = ctx.path === '/other' ? 'other' : 'site';
    try {
      const [site, privateOptions] = await Promise.all([
        makeModel(database).getOptions(),
        makeModel(database).getOptions(true)
      ]);
      assert.equal(site.comment.smtpPass, undefined);
      assert.equal(privateOptions.comment.smtpPass, 'mail-secret');
      ctx.body = {title: site.title, jwt: privateOptions.jwt_secret};
    } catch (error) {
      ctx.status = 503;
      ctx.body = {error: error.message};
    }
  });
  const server = think.app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const read = async (path = '/', init) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
    return response.json();
  };
  const checkReads = expected => {
    assert.deepEqual(reads.sort(), expected.sort());
    reads = [];
  };

  delete process.env[env];
  await read();
  await read();
  checkReads(['all', 'all']);

  process.env[env] = '30';
  const [first, concurrent] = await Promise.all([read(), read()]);
  assert.deepEqual(first, concurrent);
  assert.equal(first.title, 'First');
  checkReads(['IN', 'NOT IN', 'NOT IN']);

  setOption('jwt_secret', 'rotated-jwt');
  setOption('title', 'external edit');
  assert.deepEqual(await read(), {title: 'First', jwt: 'rotated-jwt'});
  checkReads(['NOT IN']);
  assert.equal((await read('/?preview=1')).title, 'external edit');
  assert.equal((await read('/', {headers: {cookie: 'thinkjs=signed-in'}})).title, 'external edit');
  assert.equal((await read('/', {headers: {authorization: 'Bearer example'}})).title, 'external edit');
  assert.equal((await read('/', {method: 'POST'})).title, 'external edit');
  assert.equal((await read('/api')).title, 'external edit');
  assert.equal((await read('/install')).title, 'external edit');
  checkReads(['all', 'all', 'all', 'all', 'all', 'all', 'all']);

  now += 30_000;
  assert.equal((await read()).title, 'external edit');
  checkReads(['IN', 'NOT IN']);
  await read('/write', {method: 'POST'});
  assert.equal((await read()).title, 'Saved');
  checkReads(['IN', 'NOT IN']);

  assert.equal((await read('/other')).title, 'other site');
  assert.equal((await read()).title, 'Saved');
  checkReads(['IN', 'IN', 'NOT IN', 'NOT IN']);

  now += 30_000;
  failPublic = true;
  assert.match((await read()).error, /test database failure/);
  assert.equal((await read()).title, 'Saved');
  checkReads(['IN', 'IN', 'NOT IN']);
});
