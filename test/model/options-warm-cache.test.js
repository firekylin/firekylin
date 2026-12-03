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
  afterAdd() {}
  afterUpdate() {}
  afterDelete() {}
};
const Options = require('../../src/model/options');

test('single-process cache reuses full reads without changing private views or write semantics', async t => {
  let enabled = false;
  think.config = key => key === 'optionsCache' ? enabled : undefined;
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
  let failRead = false;
  let reads = 0;
  let delayRead;
  const handle = () => {};
  const makeModel = (database = 'site') => {
    const model = new Options();
    model.config = {handle, database};
    model.tableName = 'fk_options';
    model.options = {};
    model.select = async () => {
      reads++;
      if (failRead) {
        failRead = false;
        throw new Error('test database failure');
      }
      const rows = databases[database].prepare(parser.buildSelectSql({table: model.tableName})).all();
      if (delayRead) {
        const {started, release} = delayRead;
        delayRead = undefined;
        started();
        await release;
      }
      return rows;
    };
    return model;
  };

  think.app.use(async ctx => {
    if (ctx.path === '/write') {
      const model = makeModel();
      const before = await model.getOptions(true);
      setOption('title', 'Saved');
      setOption('jwt_secret', 'rotated-jwt');
      await model.afterUpdate();
      const after = await model.getOptions(true);
      ctx.body = {before: before.title, after: after.title, jwt: after.jwt_secret};
      return;
    }
    const database = ctx.path === '/other' ? 'other' : 'site';
    try {
      const [site, privateOptions] = await Promise.all([
        makeModel(database).getOptions(),
        makeModel(database).getOptions(true)
      ]);
      assert.equal(site.comment.smtpPass, undefined);
      assert.equal(privateOptions.comment.smtpPass, 'mail-secret');
      assert.equal(site.jwt_secret, undefined);
      site.comment.meta.push('temporary');
      assert.deepEqual((await makeModel(database).getOptions()).comment.meta, ['nick', 'mail', 'link']);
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
    assert.equal(reads, expected);
    reads = 0;
  };

  await read();
  await read();
  checkReads(2);

  enabled = true;
  const env = think.app.env;
  think.app.env = 'vercel';
  const [first, concurrent] = await Promise.all([read(), read()]);
  think.app.env = env;
  assert.deepEqual(first, concurrent);
  assert.equal(first.title, 'First');
  checkReads(1);

  for (const [path, init] of [
    ['/?preview=1'],
    ['/admin', {headers: {cookie: 'thinkjs=signed-in'}}],
    ['/api', {headers: {authorization: 'Bearer example'}}]
  ]) {
    assert.deepEqual(await read(path, init), {title: 'First', jwt: 'first-jwt'});
  }
  const head = await fetch(`http://127.0.0.1:${server.address().port}/`, {method: 'HEAD'});
  assert.equal(head.status, 200);
  checkReads(0);

  assert.deepEqual(await read('/write', {method: 'POST'}), {before: 'First', after: 'Saved', jwt: 'rotated-jwt'});
  checkReads(2);
  assert.deepEqual(await read('/admin'), {title: 'Saved', jwt: 'rotated-jwt'});
  checkReads(1);

  assert.equal((await read('/other')).title, 'other site');
  assert.equal((await read()).title, 'Saved');
  checkReads(2);

  setOption('title', 'external edit');
  now += 24 * 60 * 60 * 1000;
  assert.equal((await read()).title, 'Saved');
  checkReads(0);
  await makeModel().afterDelete();
  failRead = true;
  assert.match((await read()).error, /test database failure/);
  assert.equal((await read()).title, 'external edit');
  checkReads(2);

  // A query already in flight must not populate the cache after a write.
  await makeModel().afterDelete();
  const starting = Promise.withResolvers();
  const finishing = Promise.withResolvers();
  delayRead = {started: starting.resolve, release: finishing.promise};
  const old = read();
  await starting.promise;
  try {
    setOption('title', 'new snapshot');
    await makeModel().afterAdd();
    assert.equal((await read()).title, 'new snapshot');
  } finally {
    finishing.resolve();
  }
  assert.equal((await old).title, 'external edit');
  assert.equal((await read()).title, 'new snapshot');
  checkReads(2);

  setOption('title', 'after delete');
  await makeModel().afterDelete();
  assert.equal((await read()).title, 'after delete');
  checkReads(1);

  const records = new Map();
  const events = [];
  let offline = false;
  let failInvalidation = false;
  enabled = async ({action, key, load}) => {
    assert.match(key, /^firekylin-options-[a-f0-9]{64}$/);
    events.push({action, key});
    if (action === 'invalidate') {
      assert.equal(load, undefined);
      if (failInvalidation) throw new Error('shared cache invalidation unavailable');
      records.delete(key);
      return;
    }
    if (offline) {
      await load();
      throw new Error('shared cache unavailable after load');
    }
    if (!records.has(key)) {
      const both = await Promise.all([load(), load()]);
      assert.equal(both[0], both[1]);
      records.set(key, both[0]);
    }
    return records.get(key);
  };

  assert.equal((await read()).title, 'after delete');
  assert.equal((await read()).title, 'after delete');
  checkReads(1);
  assert.equal(events[0].key, events[1].key);
  await makeModel().afterUpdate();
  assert.deepEqual(events.at(-1), {action: 'invalidate', key: events[0].key});
  setOption('title', 'custom updated');
  assert.equal((await read()).title, 'custom updated');
  checkReads(1);
  assert.equal((await read('/other')).title, 'other site');
  assert.notEqual(events.at(-1).key, events[0].key);
  checkReads(1);

  offline = true;
  assert.equal((await read()).title, 'custom updated');
  checkReads(1);
  failInvalidation = true;
  await assert.rejects(makeModel().afterDelete(), /Options were changed, but cache invalidation failed/);
});
