'use strict';

function mediaKind(file = {}) {
  const mime = String(file.mime || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  if (mime.startsWith('image/')) {
    return 'image';
  }
  if (mime.startsWith('audio/')) {
    return 'audio';
  }
  if (mime.startsWith('video/')) {
    return 'video';
  }
  if (/\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(name) || /zip|compressed|archive|tar/.test(mime)) {
    return 'archive';
  }
  if (mime.startsWith('text/') || /pdf|document|sheet|presentation|msword|json|xml/.test(mime) ||
      /\.(pdf|docx?|xlsx?|pptx?|txt|csv|md|odt|ods|odp)$/.test(name)) {
    return 'document';
  }
  return 'other';
}

module.exports = {mediaKind};
