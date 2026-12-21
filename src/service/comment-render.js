'use strict';

const captcha = require('./captcha');
const {coreTranslator} = require('./i18n-resources');

const CLIENT_VERSION = '3.18.0';
const DEFAULT_RESOURCE_URL = `https://cdn.jsdelivr.net/npm/@waline/client@${CLIENT_VERSION}/dist`;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeClassName(value) {
  return String(value || '').split(/\s+/)
    .filter(name => /^[a-z0-9_-]+$/i.test(name))
    .join(' ');
}

function normalizeResourceURL(value) {
  if (typeof value === 'undefined') return DEFAULT_RESOURCE_URL;
  const url = String(value).trim().replace(/\/+$/, '');
  if (!/^(?:https?:)?\/\//i.test(url) && !/^\/(?!\/)/.test(url)) {
    throw new TypeError('comment resourceURL must be an HTTP(S) or root-relative URL');
  }
  return url;
}

function stringList(value, limit) {
  const list = Array.isArray(value)
    ? value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim())
    : [];
  return typeof limit === 'number' ? list.slice(0, limit) : list;
}

module.exports = class extends think.Service {
  render(controller, options = {}) {
    const archive = controller.archive;
    const post = archive && archive.stack && archive.stack[0];
    const cannotComment = !post || !post.allow_comment || Number(post.status) !== 3 ||
      Number(post.is_public) !== 1 || controller.get('preview');
    if (cannotComment) return '';
    if (controller.commentRendered) return '';

    const locale = controller.ctx?.state?.locale || controller.options.locale;
    const t = coreTranslator(locale);
    const settings = controller.options.comment || {};
    const captchaConfig = captcha.publicSettings(captcha.settings(controller.options));
    const captchaEnabled = captcha.enabled(captchaConfig, 'comment');
    const resourceURL = normalizeResourceURL(options.resourceURL);
    const annotationRoot = settings.annotation === true && typeof options.annotationRoot === 'string'
      ? options.annotationRoot.trim() : '';
    controller.commentRendered = true;
    const config = {
      serverURL: `${controller.options.siteUrl}/api/comment`,
      turnstileKey: captchaEnabled && captchaConfig.provider === 'turnstile' ? captchaConfig.siteKey : '',
      recaptchaV3Key: captchaEnabled && captchaConfig.provider === 'recaptcha-v3' ? captchaConfig.siteKey : '',
      pageSize: Number(settings.pageSize) || 10,
      lang: !settings.locale || settings.locale === 'auto'
        ? (locale === 'en-US' ? 'en' : 'zh-CN') : settings.locale,
      login: settings.forceLogin ? 'force' : 'enable',
      commentSorting: ['latest', 'oldest', 'hottest'].includes(settings.commentSorting)
        ? settings.commentSorting : 'latest',
      dark: settings.dark === 'auto' || (typeof settings.dark === 'string' && settings.dark.trim())
        ? settings.dark : false,
      meta: stringList(settings.meta).filter(item => ['nick', 'mail', 'link'].includes(item)),
      requiredMeta: stringList(settings.requiredMeta).filter(item => ['nick', 'mail', 'link'].includes(item)),
      wordLimit: settings.wordLimit || 0,
      emoji: Array.isArray(settings.emoji) ? stringList(settings.emoji) : settings.emoji !== false,
      reaction: Array.isArray(settings.reaction) ? stringList(settings.reaction, 6) : Boolean(settings.reaction),
      imageUploader: settings.imageUploader !== false,
      highlighter: settings.highlighter !== false,
      texRenderer: settings.texRenderer !== false,
      search: settings.search !== false,
      noCopyright: Boolean(settings.noCopyright),
      noRss: Boolean(settings.noRss),
      loadError: t('评论组件加载失败，请稍后重试。'),
      ...(annotationRoot ? {annotationRoot} : {}),
      resources: {
        ...(annotationRoot ? {annotation: `${resourceURL}/annotation.js`} : {}),
        script: `${resourceURL}/waline.js`,
        style: `${resourceURL}/waline.css`
      }
    };
    const className = ['fk-comments', safeClassName(options.className)].filter(Boolean).join(' ');
    const title = typeof options.title === 'string' ? options.title : 'Comments';
    const loadingText = typeof options.loadingText === 'string' ? options.loadingText : t('评论加载中…');
    const titleHtml = title ? `<h1 class="title">${escapeHtml(title)}</h1>` : '';
    const configJson = escapeHtml(JSON.stringify(config));

    return `<section id="comments" class="${className}">${titleHtml}<div class="fk-comment-container" data-comment-config="${configJson}">${escapeHtml(loadingText)}</div><script>(function(c){
  const options = JSON.parse(c.dataset.commentConfig);
  const {resources, annotationRoot} = options;
  delete options.resources;
  delete options.annotationRoot;

  let root;
  if (annotationRoot) {
    try {
      const matches = document.querySelectorAll(annotationRoot);
      if (matches.length === 1 && !matches[0].contains(c) && !c.contains(matches[0])) {
        root = matches[0];
      }
    } catch {
      // An invalid theme selector must not stop ordinary comments from loading.
    }
  }

  const start = async () => {
    if (c.dataset.loaded) return;
    c.dataset.loaded = '1';
    options.el = c;
    options.path = location.pathname;
    if (!window.__FK_COMMENT_CLIENT__) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = resources.style;
      document.head.appendChild(link);
      window.__FK_COMMENT_CLIENT__ = import(resources.script);
    }

    const session = fetch(options.serverURL + '/api/token', {credentials: 'same-origin'})
      .then(response => response.json())
      .then(result => result.errno === 0 ? result.data : null)
      .catch(() => null);
    const plugin = root
      ? import(resources.annotation)
        .then(({annotation}) => annotation({root, images: false, storage: 'native', exclude: ['.katex', '.mermaid']}))
        .catch(() => null)
      : null;
    try {
      const [client, user, annotation] = await Promise.all([window.__FK_COMMENT_CLIENT__, session, plugin]);
      if (annotation) options.annotation = annotation;
      if (user && user.objectId) {
        user.remember = true;
        localStorage.setItem('WALINE_USER', JSON.stringify(user));
      } else {
        localStorage.removeItem('WALINE_USER');
      }
      c.textContent = '';
      client.init(options);
    } catch {
      c.textContent = options.loadError;
    }
  };

  if (root || !('IntersectionObserver' in window)) {
    start();
  } else {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      start();
    }, {rootMargin: '1000px'});
    observer.observe(c);
  }
})(document.currentScript.previousElementSibling)</script></section>`;
  }
};
