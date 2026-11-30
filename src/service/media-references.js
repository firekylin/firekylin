'use strict';

function parseOptions(value) {
  if (value && typeof value === 'object') {
    return value;
  }
  try {
    return JSON.parse(value || '{}') || {};
  } catch {
    return {};
  }
}

// Match whole references rather than prefixes (a.zip must not match a.zip.old).
function containsUrl(value, url) {
  if (!url) {
    return false;
  }
  const text = String(value || '').replace(/&amp;/g, '&').replace(/\\\//g, '/');
  let offset = text.indexOf(url);
  while (offset !== -1) {
    const after = text[offset + url.length];
    if (!after || /[\s"'<>\])}?#]/.test(after)) {
      return true;
    }
    offset = text.indexOf(url, offset + 1);
  }
  return false;
}

function referencesFor(attachment, posts, comments, constants) {
  const urls = [attachment.attachment.url, attachment.url].filter(Boolean);
  const referencesUrl = value => urls.some(url => containsUrl(value, url));
  const references = [];
  for (const post of posts) {
    const options = parseOptions(post.options);
    const ids = Array.isArray(options.attachmentIds) ? options.attachmentIds.map(Number) : [];
    if (!ids.includes(Number(attachment.id)) &&
        ![post.markdown_content, post.content, post.summary, JSON.stringify(options)]
          .some(referencesUrl)) {
      continue;
    }
    references.push({
      id: Number(post.id),
      type: Number(post.type) === constants.POST_ARTICLE ? 'article' :
        Number(post.type) === constants.POST_PAGE ? 'page' : 'other',
      title: post.title || `#${post.id}`,
      href: Number(post.type) === constants.POST_ARTICLE ? `/admin/post/edit/${post.id}` :
        Number(post.type) === constants.POST_PAGE ? `/admin/page/edit/${post.id}` :
          options.say ? `/says/${post.id}` : `/post/${encodeURIComponent(post.pathname || '')}.html`,
      ownerId: Number(post.user_id)
    });
  }
  for (const comment of comments) {
    if (!referencesUrl(comment.comment)) {
      continue;
    }
    references.push({id: Number(comment.id), type: 'comment', title: `评论 #${comment.id}`,
      href: '/admin/comment', postId: Number(comment.post_id)});
  }
  return references;
}

async function loadReferences(getModel, attachments, constants) {
  if (!attachments.length) {
    return;
  }
  const posts = await getModel('post').setRelation(false)
    .where({type: ['!=', constants.POST_ATTACHMENT]})
    .field('id,type,user_id,title,pathname,markdown_content,content,summary,options')
    .select();
  const comments = await getModel('comment').field('id,post_id,comment').select();
  for (const attachment of attachments) {
    attachment.references = referencesFor(attachment, posts, comments, constants);
  }
}

module.exports = {containsUrl, referencesFor, loadReferences};
