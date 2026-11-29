const os = require('node:os');
const path = require('node:path');
const Application = require('thinkjs');
const Loader = require('thinkjs/lib/loader');
const {findProjectPath} = require('./lib/project-context');

const handlerKey = Symbol.for('firekylin.vercel.handler');

function createHandler() {
  const projectPath = findProjectPath();
  if (!projectPath) throw new Error('当前目录及其父目录中未找到 firekylin.config.js');
  process.env.FIREKYLIN_PROJECT_PATH = projectPath;

  const app = new Application({
    ROOT_PATH: __dirname,
    asyncLocalStorage: true,
    APP_PATH: path.join(__dirname, 'src'),
    VIEW_PATH: path.join(__dirname, 'view'),
    RUNTIME_PATH: os.tmpdir(),
    proxy: true, // use proxy
    env: 'vercel',
    external: {
      package: path.join(__dirname, 'package.json'),
      qiniu: path.join(__dirname, 'node_modules/qiniu/qiniu'),
      static: {
        www: path.join(__dirname, 'www')
      }
    }
  });

  const loader = new Loader(app.options);
  loader.loadAll('worker');

  // Vercel can supply requests without a socket, including after an await.
  // Keep Koa's proxy-header protocol detection working for Cookie authentication.
  const missingSocket = Object.freeze({encrypted: false});
  Object.defineProperty(think.app.request, 'socket', {
    get() {
      return this.req.socket || missingSocket;
    }
  });

  const ready = think.beforeStartServer().catch(err => {
    think.logger.error(err);
  }).then(() => {
    think.app.emit('appReady');
  });

  return function handler(req, res) {
    return ready.then(() => {
      const callback = think.app.callback();
      return callback(req, res);
    });
  };
}

module.exports = global[handlerKey] || (global[handlerKey] = createHandler());
