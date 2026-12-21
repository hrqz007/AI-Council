/** Exact US IPA dictionary lookup; no model, remote dictionary, or guessing. */
export type PronunciationStatus = 'found' | 'missing' | 'unsupported' | 'unavailable';
export type Pronunciation = {
  ipa: string;
  status: PronunciationStatus;
  source: string;
  locale: 'en-US';
  bundled: true;
};

const SOURCE = 'ipa-dict / CMU · 美式 IPA';
const MAX_ASSET_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 160000;
const RESULT_CACHE_LIMIT = 256;
const results = new Map<string, Pronunciation>();
let dictionaryPromise: Promise<Map<string, string>> | undefined;
let retryAfter = 0;

/** Accept a single orthographic word, including contractions and hyphens. */
export function normalizePronunciationWord(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const word = value.normalize('NFKC').trim().toLowerCase().replace(/[‘’]/g, "'");
  if (word.length > 80 || !/^'?[a-z]+(?:['-][a-z]+)*$/.test(word)) return null;
  return word;
}

function result(status: PronunciationStatus, ipa = ''): Pronunciation {
  return { ipa, status, source: SOURCE, locale: 'en-US', bundled: true };
}

async function loadDictionary(): Promise<Map<string, string>> {
  if (dictionaryPromise) return dictionaryPromise;
  if (Date.now() < retryAfter) throw new Error('音标词典暂时不可用');
  dictionaryPromise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch('/ipa/en_US.txt.gz?v=2af6f154a5c3', {
        credentials: 'same-origin', cache: 'force-cache', signal: controller.signal,
      });
      if (!response.ok) throw new Error('音标词典加载失败');
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_ASSET_BYTES) throw new Error('音标词典文件过大');
      const bytes = new Uint8Array(buffer);
      // Some static hosts send Content-Encoding: gzip; fetch then already
      // decompresses it. Inspect the bytes to avoid decompressing twice.
      let text: string;
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') throw new Error('浏览器不支持词典解压');
        const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        const expanded = await new Response(stream).arrayBuffer();
        if (expanded.byteLength > MAX_ASSET_BYTES) throw new Error('音标词典展开后过大');
        text = new TextDecoder('utf-8', { fatal: true }).decode(expanded);
      } else {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      }
      const dictionary = new Map<string, string>();
      for (const line of text.split('\n')) {
        const tab = line.indexOf('\t');
        if (tab < 1) continue;
        const word = line.slice(0, tab);
        const ipa = line.slice(tab + 1).trim();
        if (word.length <= 80 && ipa && ipa.length <= 600) dictionary.set(word, ipa);
        if (dictionary.size > MAX_ENTRIES) throw new Error('音标词典条目过多');
      }
      if (dictionary.size < 1000) throw new Error('音标词典格式异常');
      return dictionary;
    } finally {
      clearTimeout(timeout);
    }
  })().catch(error => {
    dictionaryPromise = undefined;
    retryAfter = Date.now() + 60000;
    throw error;
  });
  return dictionaryPromise;
}

/** Shared in-flight download, one bounded dictionary and a 256-word LRU cache. */
export async function lookupPronunciation(value: unknown): Promise<Pronunciation> {
  const word = normalizePronunciationWord(value);
  if (!word) return result('unsupported');
  const cached = results.get(word);
  if (cached) {
    results.delete(word);
    results.set(word, cached);
    return { ...cached };
  }
  try {
    const dictionary = await loadDictionary();
    const ipa = dictionary.get(word);
    const found = result(ipa ? 'found' : 'missing', ipa || '');
    results.set(word, found);
    if (results.size > RESULT_CACHE_LIMIT) results.delete(results.keys().next().value!);
    return { ...found };
  } catch {
    return result('unavailable');
  }
}
