// invoked in worker
/**
 * this file will be loaded before server started
 * you can define global functions used in controllers, models, templates
 */
const path = require('path');
const widget = require('../widget/registry');
const widgets = require('../widget');
const {getContext} = require('../../lib/project-context');
const {PluginManager} = require('../plugin/manager');
const {PluginStateStore} = require('../plugin/state-store');
const {ExtensionGitHub} = require('../service/extension-github');
const {registerContentAbilities} = require('../ability/content');
const {registerManagementAbilities} = require('../ability/management');
const {registerMediaAbilities} = require('../ability/media/upload');
const pack = require('../../package.json');
const {PackageCatalog} = require('../service/package-catalog');
const {ThemeInstaller} = require('../service/theme-installer');
const {PluginInstaller} = require('../service/plugin-installer');
const {installPlugin} = require('../service/plugin-live-install');
const {AIStore} = require('../ai/store');
const {Audit} = require('../service/ai-audit');
const {subscribeOptionsCache} = require('../service/options-cache');
const {createPluginMediaApi} = require('../service/plugin-media');

const existingPluginManager = global.firekylin && global.firekylin.plugins instanceof PluginManager
  ? global.firekylin.plugins
  : null;

global.firekylin = {
  POST_PUBLIC: 1,
  POST_ALLOW_COMMENT: 1,
  POST_ARTICLE: 0,
  POST_PAGE: 1,
  POST_ATTACHMENT: 2,
  POST_DRAFT: 0,
  POST_AUDITING: 1,
  POST_REJECT: 2,
  POST_PUBLISH: 3,
  USER_ADMIN: 1,
  USER_EDITOR: 2,
  USER_CONTRIBUTOR: 3,
  USER_COMMENTER: 4,
  USER_AVAILABLE: 1,
  USER_DISABLED: 2,
  Widget: widget.Widget,
  registerWidget: widget.registerWidget
};

subscribeOptionsCache();
widget.ensureWidgetMap(widgets);
widget.loadProjectWidgets(getContext());

const projectContext = getContext();
const packageRuntime = {
  themeInstaller: new ThemeInstaller({
    themesPath: projectContext.themesPath || path.join(projectContext.projectPath, 'themes'),
    backupPath: path.join(projectContext.projectPath, '.firekylin', 'theme-backups'),
    firekylinVersion: pack.version,
    readOnly: Boolean(process.env.VERCEL)
  }),
  pluginInstaller: new PluginInstaller({
    projectPath: projectContext.projectPath,
    readOnly: Boolean(process.env.VERCEL)
  })
};
async function requireLocalPackageManagement() {
  if (await new ExtensionGitHub(think.model('options')).connection()) {
    throw new Error('GITHUB_OPERATION_NOT_SUPPORTED');
  }
}
const packageApi = {
  list: async() => {
    const options = await think.model('options').getOptions();
    return new PackageCatalog({pluginManager: global.firekylin.plugins,
      themesPath: projectContext.themesPath || path.join(projectContext.projectPath, 'themes'),
      firekylinVersion: pack.version}).installed(options.theme);
  },
  check: manifest => new PackageCatalog({pluginManager: global.firekylin.plugins,
    themesPath: projectContext.themesPath || path.join(projectContext.projectPath, 'themes'),
    firekylinVersion: pack.version}).check(manifest),
  installPlugin: async(name, version) => {
    await requireLocalPackageManagement();
    return installPlugin(packageRuntime.pluginInstaller, global.firekylin.plugins, name, version);
  },
  uninstallPlugin: async name => {
    await requireLocalPackageManagement();
    return packageRuntime.pluginInstaller.uninstall(name);
  },
  installTheme: async(archive, options) => {
    await requireLocalPackageManagement();
    return packageRuntime.themeInstaller.install(archive, options);
  },
  themeBackups: () => packageRuntime.themeInstaller.backups(),
  rollbackTheme: async backup => {
    await requireLocalPackageManagement();
    return packageRuntime.themeInstaller.rollback(backup);
  }
};
const mediaApi = createPluginMediaApi({
  getUploadConfig: async() => (await think.model('options').getOptions()).upload,
  getUser: id => think.model('user').where({id}).field('id,type,status')
    .setRelation(false)
    .find(),
  canOwnMedia: user => Number(user.status) === firekylin.USER_AVAILABLE &&
    [firekylin.USER_ADMIN, firekylin.USER_EDITOR, firekylin.USER_CONTRIBUTOR].includes(Number(user.type)),
  audit: entry => think.logger.info('[media] ' + JSON.stringify(entry))
});
const pluginManager = existingPluginManager || new PluginManager({
  projectPath: projectContext.projectPath,
  config: projectContext.config || {},
  version: pack.version,
  logger: console,
  packageApi,
  mediaApi,
  getLocale: async() => {
    const {SETTINGS_KEY, decode} = require('../service/i18n-settings');
    return decode(await think.model('options').getCredentialValue(SETTINGS_KEY));
  },
  stateStore: new PluginStateStore({
    getOptionValues: keys => think.model('options').getOptionValues(keys),
    getCredentialValue: key => think.model('options').getCredentialValue(key),
    setCredentialValue: (key, value) => think.model('options').setCredentialValue(key, value)
  }),
  aiAudit: new Audit({model: () => think.model('ai_audit_log')}),
  aiStore: new AIStore({
    getOptionValues: keys => think.model('options').getOptionValues(keys),
    updateOptions: (key, value) => think.model('options').updateOptions(key, value),
    getCredentialValue: key => think.model('options').getCredentialValue(key),
    setCredentialValue: (key, value) => think.model('options').setCredentialValue(key, value),
    deleteCredentialValue: key => think.model('options').deleteCredentialValue(key)
  })
});
pluginManager.packageApi = packageApi;
pluginManager.mediaApi = mediaApi;
global.firekylin.plugins = pluginManager;
registerContentAbilities(pluginManager.abilities, {
  getModel: () => think.model('post'),
  now: () => think.datetime()
});
registerManagementAbilities(pluginManager.abilities, {
  getModel: name => think.model(name),
  now: () => think.datetime(),
  getCommentService: () => think.service('comment')
});
registerMediaAbilities(pluginManager.abilities, {
  getUploadConfig: async() => (await think.model('options').getOptions()).upload,
  getUploader: type => think.service('upload/' + type),
  createAttachment: input => require('../service/media-attachment').createAttachment(input, {
    getModel: () => think.model('post'),
    now: () => think.datetime(),
    uuid: () => think.uuid(20)
  })
});
if (!existingPluginManager) {
  pluginManager.load().then(() => pluginManager.events.emit('app.ready', {version: pack.version})).catch(error => {
    console.error(`[plugin] app.bootstrap failed: ${error.stack || error.message}`);
  });
}

/**
 * is installed
 * @type {Boolean}
 */
firekylin.isInstalled = undefined;

/**
 * set app is installed
 * @return {[type]} [description]
 */
firekylin.setInstalled = () => {
  firekylin.isInstalled = true;
};

firekylin.require = name => {
  const pkgName = path.join(think.ROOT_PATH, 'package.json');
  const reg = new RegExp(`firekylin-${name}-\\w+$`, 'i');
  try {
    const {dependencies} = require(pkgName);
    for (const depName in dependencies) {
      if (!reg.test(depName)) {
        continue;
      }
      return require(depName);
    }
  } catch (e) {
    return false;
  }
};

const migrationKey = Symbol.for('firekylin.schemaMigrations');
if (projectContext.config?.migrations !== 'external' && !global[migrationKey]) {
  global[migrationKey] = true;
  think.beforeStartServer(() => require('../service/migration-runner').migrate());
}
