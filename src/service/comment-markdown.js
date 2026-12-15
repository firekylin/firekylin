'use strict';

const MarkdownIt = require('markdown-it');
const highlight = require('highlight.js');
const createDOMPurify = require('dompurify');
const {JSDOM} = require('jsdom');

const purifier = createDOMPurify(new JSDOM('').window);
let plugins;

purifier.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A' && node.hasAttribute('href')) {
    node.setAttribute('rel', 'ugc nofollow noreferrer noopener');
  }
  if (node.tagName === 'INPUT') {
    if (node.getAttribute('type') !== 'checkbox') {
      node.remove();
    } else {
      node.setAttribute('disabled', '');
    }
  }
});

async function createCommentMarkdown() {
  if (!plugins) {
    plugins = Promise.all([
      import('@mdit/plugin-emoji'),
      import('@mdit/plugin-sub'),
      import('@mdit/plugin-sup'),
      import('@mdit/plugin-spoiler'),
      import('@mdit/plugin-mathjax'),
      import('@mdit/plugin-tasklist')
    ]);
  }
  const [emoji, sub, sup, spoiler, mathjax, tasklist] = await plugins;
  const markdown = new MarkdownIt({
    html: true,
    breaks: true,
    linkify: true,
    typographer: true,
    highlight(code, language) {
      if (!language || !highlight.getLanguage(language)) {
        return '';
      }
      return highlight.highlight(code, {language, ignoreIllegals: true}).value;
    }
  });
  markdown.use(emoji.fullEmoji);
  markdown.use(sub.sub);
  markdown.use(sup.sup);
  markdown.use(spoiler.spoiler);
  markdown.use(mathjax.mathjax, await mathjax.createMathjaxInstance({output: 'svg', mathFence: true}));
  markdown.use(tasklist.tasklist);
  return {
    markdown,
    sanitize: content => purifier.sanitize(content, {
      FORBID_TAGS: ['form', 'style', 'annotation', 'annotation-xml'],
      FORBID_ATTR: ['style', 'autoplay']
    })
  };
}

function safeMarkdownUrl(value, image = false) {
  let decoded = String(value || '').replace(/&colon;|&#0*58;|&#x0*3a;/ig, ':');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the original URL when it contains invalid percent escapes.
  }
  const normalized = decoded.replace(/[\u0000-\u0020]+/g, '').toLowerCase(); // eslint-disable-line no-control-regex
  const scheme = normalized.match(/^([a-z][a-z0-9+.-]*):/);
  if (!scheme) return true;
  if (image && scheme[1] === 'data') return /^data:image\/(?:gif|png|jpe?g|webp);base64,/i.test(normalized);
  return image ? ['http', 'https'].includes(scheme[1]) : ['http', 'https', 'mailto'].includes(scheme[1]);
}

async function createCommentRenderer() {
  const {markdown, sanitize} = await createCommentMarkdown();
  markdown.validateLink = () => true;
  markdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = tokens[idx].attrGet('href');
    if (!safeMarkdownUrl(href)) {
      env.unsafeLinkDepth++;
      return '';
    }
    return self.renderToken(tokens, idx, options);
  };
  markdown.renderer.rules.link_close = (tokens, idx, options, env) => {
    if (!env.unsafeLinkDepth) return '</a>';
    env.unsafeLinkDepth--;
    return '';
  };
  const renderImage = markdown.renderer.rules.image;
  markdown.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!safeMarkdownUrl(token.attrGet('src'), true)) return markdown.utils.escapeHtml(token.content);
    return renderImage(tokens, idx, options, env, self);
  };
  return value => sanitize(markdown.render(String(value), {unsafeLinkDepth: 0}));
}

async function renderMarkdown(value) {
  const render = await createCommentRenderer();
  return render(value);
}

module.exports = {createCommentMarkdown, createCommentRenderer, renderMarkdown};
