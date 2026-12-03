const os = require('os');
const path = require('path');
const fileCache = require('think-cache-file');
const {getContext} = require('../../../lib/project-context');

let ROOT_PATH = getContext().runtimePath;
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
const globalConfig = {
  handle: require('../../cache/global-config'),
  connection: process.env.GLOBAL_CONFIG || process.env.EDGE_CONFIG,
  token: process.env.FIREKYLIN_GLOBAL_CONFIG_WRITE_TOKEN,
  teamId: process.env.VERCEL_TEAM_ID,
  secret: process.env.FIREKYLIN_OPTIONS_CACHE_KEY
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
