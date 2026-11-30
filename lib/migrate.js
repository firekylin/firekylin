'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Loader = require('thinkjs/lib/loader');
const {findProjectPath} = require('./project-context');
const {migrate} = require('../src/service/migration-runner');

class MigrationLoader extends Loader {
  // The trace middleware loads theme options during initialization.
  loadMiddleware() {}
}

module.exports = async function migrateProject() {
  const projectPath = findProjectPath();
  if (!projectPath) throw new Error('当前目录及其父目录中未找到 firekylin.config.js');

  const runtimePath = fs.mkdtempSync(path.join(os.tmpdir(), 'firekylin-migrate-'));
  const previousProjectPath = process.env.FIREKYLIN_PROJECT_PATH;
  process.env.FIREKYLIN_PROJECT_PATH = projectPath;
  let socket;
  try {
    const loader = new MigrationLoader({
      ROOT_PATH: path.resolve(__dirname, '..'),
      APP_PATH: path.resolve(__dirname, '../src'),
      RUNTIME_PATH: runtimePath,
      env: 'production'
    });
    // ThinkJS only loads a bootstrap by its exact name; there is no migration bootstrap.
    loader.loadAll('migration', true);
    const options = think.model('options');
    socket = options.db().query.socket();
    await migrate({
      runtime: {
        model: name => name === 'options' ? options : think.model(name),
        config: think.config,
        logger: think.logger
      },
      skipIfUninstalled: false,
      failOnOptional: true
    });
  } finally {
    try {
      if (socket) await socket.close();
    } finally {
      if (previousProjectPath === undefined) delete process.env.FIREKYLIN_PROJECT_PATH;
      else process.env.FIREKYLIN_PROJECT_PATH = previousProjectPath;
      fs.rmSync(runtimePath, {recursive: true, force: true});
    }
  }
};
