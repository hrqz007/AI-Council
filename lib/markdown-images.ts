// Image URLs always resolve to the existing authenticated attachment endpoint.
// Do not turn arbitrary external URLs into requests made while reading a post.
const forumOrigins = new Set(typeof window === 'undefined' ? [] : [window.location.origin]);

export function forumImageSource(source: string): string | null {
  let path = source.trim();
  if (/^https:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (!forumOrigins.has(url.origin) || url.username || url.password || url.hash) return null;
      path = url.pathname + url.search;
    } catch { return null; }
  }
  const match = path.match(/^\/api\/files\/(file_[a-zA-Z0-9_-]+)(?:\?preview=1)?$/);
  return match ? '/api/files/' + match[1] + '?preview=1' : null;
}

export function externalImageLink(source: string): string | null {
  try {
    const url = new URL(source);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

// A deliberately bounded Markdown subset, matching the rest of this renderer.
// Images may have surrounding whitespace, angle-bracket URLs and a quoted title.
export const markdownImagePattern = String.raw`!\[([^\]\n]{0,500})\]\(\s*(<?[^\s)>]+>?)\s*(?:"([^"\n]*)"|'([^'\n]*)')?\s*\)`;

export function markdownImage(value: string): {alt: string; source: string; caption: string} | null {
  const match = value.trim().match(new RegExp('^' + markdownImagePattern + '$'));
  if (!match) return null;
  const source = match[2].replace(/^<|>$/g, '');
  return {alt: match[1], source, caption: match[3] ?? match[4] ?? match[1]};
}
