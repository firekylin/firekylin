'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const Application = require('thinkjs');
const Loader = require('thinkjs/lib/loader');

// Use the same ThinkJS loader and Koa callback as the HTTP entry points.
const app = new Application({ROOT_PATH: process.cwd(), asyncLocalStorage: true});
new Loader(app.options).initPath();
think.Model = class {};
const OptionsModel = require('../../src/model/options');
const {invalidateOptionsCache} = require('../../src/service/options-cache');

const cache = new Map();
think.cache = async(name, value) => {
  if (value === null) return cache.delete(name);
  if (typeof value !== 'function') return cache.set(name, value);
  if (!cache.has(name)) cache.set(name, await value());
  return cache.get(name);
};

test('getOptions shares one select across requests without sharing returned objects', async t => {
  let selects = 0;
  const model = () => {
    const options = new OptionsModel();
    options.select = async() => {
      return [
        {key: 'title', value: String(++selects)},
        {key: 'comment', value: '{"smtpPass":"secret","meta":["nick"]}'}
      ];
    };
    return options;
  };

  think.app.use(async ctx => {
    if (ctx.path === '/retry') {
      await invalidateOptionsCache();
      const broken = model();
      broken.select = async() => { throw new Error('temporary failure') };
      await assert.rejects(broken.getOptions(), /temporary failure/);
    }
    const [first, privateOptions] = await Promise.all([model().getOptions(), model().getOptions(true)]);
    first.comment.meta.push('changed');
    const last = await model().getOptions();
    ctx.body = {
      titles: [first.title, privateOptions.title, last.title],
      meta: last.comment.meta,
      password: privateOptions.comment.smtpPass,
      publicPassword: last.comment.smtpPass ?? null
    };
  });

  const server = think.app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const read = async(path = '/', method = 'GET') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {method});
    assert.equal(response.status, 200);
    return response.json();
  };

  const responses = await Promise.all([read(), read()]);
  assert.deepEqual(responses.map(response => response.titles[0]).sort(), ['1', '1']);
  for (const {titles, meta, password, publicPassword} of responses) {
    assert.deepEqual(titles, Array(3).fill(titles[0]));
    assert.deepEqual(meta, ['nick']);
    assert.equal(password, 'secret');
    assert.equal(publicPassword, null);
  }
  assert.deepEqual((await read('/retry')).titles, ['2', '2', '2']);
  assert.deepEqual((await read('/', 'POST')).titles, ['2', '2', '2']);
  assert.equal((await model().getOptions()).title, '2');
  assert.equal((await model().getOptions()).title, '2');
});
