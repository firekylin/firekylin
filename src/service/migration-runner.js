'use strict';
const fs = require('fs');
const path = require('path');

// Migration modules are ordered by filename. Only successful versions are marked.
async function migrate({
  runtime = think, directory = path.join(__dirname, 'migration'), skipIfUninstalled = true, failOnOptional = false
} = {}) {
  const options = runtime.model('options');
  const files = fs.readdirSync(directory).filter(file => file.endsWith('.js')).sort();
  const migrations = files.map(file => ({file, key: `migration_${path.basename(file, '.js')}`}));
  const keys = ['site_url', ...migrations.map(({key}) => key)];
  let rows;
  try {
    rows = await options.where({key: ['IN', keys]}).field('key,value').select();
  } catch (error) {
    if (skipIfUninstalled && /no such table.*options|relation .*options.*does not exist|table .*options.*doesn't exist|ER_NO_SUCH_TABLE/i.test(error.message)) return;
    throw error;
  }
  const current = Object.fromEntries(rows.map(({key, value}) => [key, value]));
  if (!current.site_url) {
    if (skipIfUninstalled) return;
    throw new Error('Site options must be initialized before migrations');
  }
  for (const {file, key} of migrations) {
    const migration = require(path.join(directory, file));
    if (Number(current[key]) >= migration.version) continue;
    try {
      await migration.migrate({model: runtime.model('user'), getModel: name => runtime.model(name),
        config: runtime.config('model')});
      await options.updateOptions(key, String(migration.version));
    } catch (error) {
      if (!migration.optional || failOnOptional) throw error;
      runtime.logger.error(`[migration] ${file} failed`);
    }
  }
}
module.exports = {migrate};
