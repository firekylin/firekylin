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

module.exports = {createCommentMarkdown};
