'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {migrate} = require('../../src/service/migration-runner');

function brokenOptions(message) {
  return {where: () => ({field: () => ({select: async() => {throw Error(message)}})})};
}
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-migrations-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const current = {site_url: 'https://example.com'};
  const calls = [];
  const reads = [];
  const runtime = {model: name => name === 'options' ? {
    where: where => ({
      field: fields => ({
        select: async() => {
          reads.push({where, fields});
          return where.key[1].filter(key => Object.hasOwn(current, key)).map(key => ({key, value: current[key]}));
        }
      })
    }),
    updateOptions: async(key, value) => {current[key] = value}
  } : {query: async sql => calls.push(sql)}, config: () => ({}), logger: {error: () => calls.push('error')}};
  const add = (name, source) => fs.writeFileSync(path.join(directory, name + '.js'), source);
  return {directory, runtime, current, calls, reads, add};
}
test('discovers migrations in order, records successes and skips completed versions', async t => {
  const f = fixture(t);
  f.add('020-second', 'module.exports = {version: 1, migrate: async({model}) => model.query(\'second\')}');
  f.add('010-first', 'module.exports = {version: 1, migrate: async({model}) => model.query(\'first\')}');
  await migrate(f); await migrate(f);
  assert.deepEqual(f.calls, ['first', 'second']);
  assert.deepEqual(f.reads, Array.from({length: 2}, () => ({
    where: {key: ['IN', ['site_url', 'migration_010-first', 'migration_020-second']]}, fields: 'key,value'
  })));
  f.current.migration_other = '1';
  f.current.comment = '{';
  f.add('030-new', 'module.exports = {version: 1, migrate: async({model}) => model.query(\'new\')}');
  await migrate(f);
  assert.deepEqual(f.calls, ['first', 'second', 'new']);
  assert.deepEqual(f.reads[2], {
    where: {key: ['IN', ['site_url', 'migration_010-first', 'migration_020-second', 'migration_030-new']]},
    fields: 'key,value'
  });
});
test('does not mark failures; optional failures allow later migrations and retry', async t => {
  const f = fixture(t);
  f.add('010-optional', 'module.exports = {version: 1, optional: true, migrate: async() => {throw Error(\'fail\')}}');
  f.add('020-required', 'module.exports = {version: 1, migrate: async() => {throw Error(\'required\')}}');
  await assert.rejects(migrate(f), /required/);
  assert.equal(f.current['migration_010-optional'], undefined);
  assert.equal(f.current['migration_020-required'], undefined);
  assert.deepEqual(f.calls, ['error']);
});
test('does not migrate uninstalled sites and propagates database outages', async t => {
  const f = fixture(t);
  f.current.site_url = '';
  f.add('010-fail', 'module.exports = {version: 1, migrate: async() => {throw Error(\'should not run\')}}');
  await migrate(f);
  for (const message of ['no such table: fk_options', 'relation "fk_options" does not exist',
    'Table \'blog.fk_options\' doesn\'t exist', 'ER_NO_SUCH_TABLE']) {
    f.runtime.model = () => brokenOptions(message);
    await migrate(f);
  }
  f.runtime.model = () => brokenOptions('connection refused');
  await assert.rejects(migrate(f), /connection refused/);
});
test('installation requires initialized options instead of silently skipping migrations', async t => {
  const f = fixture(t);
  f.current.site_url = '';
  await assert.rejects(migrate({...f, skipIfUninstalled: false}), /initialized/);
  f.runtime.model = () => brokenOptions('no such table: fk_options');
  await assert.rejects(migrate({...f, skipIfUninstalled: false}), /no such table/);
});

test('manual migration treats an optional migration failure as a deployment error', async t => {
  const f = fixture(t);
  f.add('020-optional', 'module.exports = {version: 1, optional: true, migrate: () => {throw Error(\'optional\')}}');
  await assert.rejects(migrate({...f, skipIfUninstalled: false, failOnOptional: true}), /optional/);
  assert.equal(f.current['migration_020-optional'], undefined);
  assert.deepEqual(f.calls, []);
});
