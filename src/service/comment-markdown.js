'use strict';

const MarkdownIt = require('markdown-it');
const prism = require('prismjs');
const loadLanguages = require('prismjs/components');
const languageComponents = require('prismjs/components.json').languages;

loadLanguages.silent = true;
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
      import('@mdit/plugin-katex'),
      import('@mdit/plugin-tasklist')
    ]);
  }
  const [emoji, sub, sup, spoiler, katex, tasklist] = await plugins;
  const markdown = new MarkdownIt({
    html: true,
    breaks: true,
    linkify: true,
    typographer: true,
    highlight(code, language) {
      const knownLanguage = Object.keys(languageComponents).some(name => {
        const component = languageComponents[name];
        return name !== 'meta' && (name === language ||
          [].concat(component.alias || []).includes(language));
      });
      if (!knownLanguage) {
        return '';
      }
      if (!Object.hasOwn(prism.languages, language)) {
        loadLanguages([language]);
      }
      const grammar = prism.languages[language];
      return grammar ? prism.highlight(code, grammar, language) : '';
    }
  });
  markdown.use(emoji.fullEmoji);
  markdown.use(sub.sub);
  markdown.use(sup.sup);
  markdown.use(spoiler.spoiler);
  markdown.use(katex.katex, {output: 'mathml', trust: false, throwOnError: false});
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
