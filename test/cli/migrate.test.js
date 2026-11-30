'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const cli = path.join(root, 'bin/firekylin.js');

function project(t, migrations) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'firekylin-migrate-test-'));
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  fs.mkdirSync(path.join(cwd, 'data'));
  const config = {migrations, database: {type: 'sqlite', path: 'data/firekylin.sqlite', prefix: 'fk_'}};
  fs.writeFileSync(path.join(cwd, 'firekylin.config.js'), `module.exports = ${JSON.stringify(config)}`);
  return {cwd, dbPath: path.join(cwd, config.database.path)};
}

function run(cwd, args) {
  const result = spawnSync(process.execPath, args, {cwd, encoding: 'utf8', timeout: 15000});
  assert.ifError(result.error);
  return result;
}

test('migrate upgrades the configured database and is safe to rerun', t => {
  const {cwd, dbPath} = project(t, 'external');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec(fs.readFileSync(path.join(root, 'firekylin.sqlite.sql'), 'utf8'));
  const args = [cli, 'migrate'];
  const markers = db.prepare('SELECT key, value FROM fk_options WHERE key GLOB ? ORDER BY key');
  const directory = path.join(root, 'src/service/migration');
  const files = fs.readdirSync(directory).filter(file => file.endsWith('.js')).sort();
  const expected = files.map(file => ({
    key: 'migration_' + path.basename(file, '.js'),
    value: String(require(path.join(directory, file)).version)
  }));

  for (let i = 0; i < 2; i++) {
    const result = run(path.join(cwd, 'data'), args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /数据库迁移检查已完成/);
    assert.deepEqual(markers.all('migration_*').map(row => ({...row})), expected);
  }
  assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get('fk_chat_session'));
});

test('migrate returns a non-zero status for an uninstalled project', t => {
  const {cwd, dbPath} = project(t, 'external');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE fk_options (key TEXT PRIMARY KEY, value TEXT)');
  db.close();
  const result = run(cwd, [cli, 'migrate']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Site options must be initialized/);
  assert.doesNotMatch(result.stdout, /数据库迁移检查已完成/);
});

test('external Vercel startup reaches appReady without opening the database', t => {
  const {cwd, dbPath} = project(t, 'external');
  const entry = path.join(root, 'index.js');
  const script = `
    require(${JSON.stringify(entry)});
    think.app.once('appReady', () => console.log('appReady'));
  `;
  const result = run(cwd, ['-e', script]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /appReady/);
  assert.equal(fs.existsSync(dbPath), false);
});

test('local startup skips the installation probe only in external mode', t => {
  const start = path.join(root, 'lib/start.js');
  const installer = path.join(root, 'lib/installer.js');
  const thinkjs = require.resolve('thinkjs');
  for (const mode of ['external', undefined]) {
    const {cwd} = project(t, mode);
    const script = `
      require(${JSON.stringify(installer)}).isInstalled = async () => {
        console.log('probed');
        return true;
      };
      require(${JSON.stringify(thinkjs)}).prototype.run = () => console.log('started');
      require(${JSON.stringify(start)})().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    const result = run(cwd, ['-e', script]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /started/);
    assert.equal(result.stdout.includes('probed'), mode !== 'external');
  }
});
