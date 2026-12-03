const os = require('os');
const {mkdirSync, chmodSync} = require('node:fs');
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
const optionsPath = path.join(ROOT_PATH, 'options-cache');
const isVercel = think.env === 'vercel' || process.env.VERCEL === '1';
if (!isVercel) {
  mkdirSync(optionsPath, {recursive: true, mode: 0o700});
  chmodSync(optionsPath, 0o700);
}

module.exports = {
  type: 'file',
  common: {
    timeout: 24 * 60 * 60 * 1000 // millisecond
  },
  optionsFile: {
    handle: fileCache,
    cachePath: optionsPath,
    pathDepth: 2,
    timeout: 60_000
  },
  optionsGlobalConfig: {
    handle: require('../../cache/global-config'),
    connection: process.env.GLOBAL_CONFIG || process.env.EDGE_CONFIG,
    token: process.env.FIREKYLIN_GLOBAL_CONFIG_WRITE_TOKEN,
    teamId: process.env.VERCEL_TEAM_ID,
    secret: process.env.FIREKYLIN_OPTIONS_CACHE_KEY,
    timeout: 60_000
  },
  file: {
    handle: fileCache,
    cachePath: path.join(ROOT_PATH, 'cache'), // absoulte path is necessarily required
    pathDepth: 2,
    gcInterval: 24 * 60 * 60 * 1000 // gc interval
  }
};
