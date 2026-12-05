const os = require('os');
const {createHash} = require('node:crypto');
const path = require('path');
const fileCache = require('think-cache-file');
const {getContext} = require('../../../lib/project-context');

const context = getContext();
let ROOT_PATH = context.runtimePath;
if (think.env === 'vercel') {
  ROOT_PATH = os.tmpdir();
} else if (think.env === 'pkg') {
  ROOT_PATH = think.RUNTIME_PATH;
}
/**
 * cache adapter config
 * @type {Object}
 */
const isVercel = think.env === 'vercel' || process.env.VERCEL === '1';
const settings = context.config?.cache?.globalConfig || {};
const {writeToken} = settings;
const derivedSecret = writeToken && createHash('sha256')
  .update('firekylin:global-config-cache:v1\0')
  .update(writeToken)
  .digest('hex');
const globalConfig = {
  handle: require('../../cache/global-config'),
  connection: settings.connection || process.env.GLOBAL_CONFIG || process.env.EDGE_CONFIG,
  token: writeToken,
  teamId: settings.teamId,
  secret: settings.encryptionKey || derivedSecret
};
const hasGlobalConfig = globalConfig.connection && globalConfig.token && globalConfig.secret?.length >= 16;

module.exports = {
  type: isVercel ? (hasGlobalConfig ? 'globalConfig' : 'memory') : 'file',
  common: {
    timeout: 24 * 60 * 60 * 1000 // millisecond
  },
  memory: {handle: require('../../cache/memory')},
  globalConfig,
  file: {
    handle: fileCache,
    cachePath: path.join(ROOT_PATH, 'cache'), // absoulte path is necessarily required
    pathDepth: 2,
    gcInterval: 24 * 60 * 60 * 1000 // gc interval
  }
};
