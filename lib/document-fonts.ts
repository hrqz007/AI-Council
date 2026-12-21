/** Shared font bytes keep browser layout and embedded PDF glyphs consistent. */
export type FontKey = 'song' | 'times' | 'times-bold' | 'times-italic' | 'times-bolditalic' | 'math';
export type DocumentFonts = Record<FontKey, Uint8Array>;

const assets: Record<FontKey, { file: string; revision: string }> = {
  song: { file: 'NotoSerifSC-Regular.ttf', revision: '18ae2bb9c108' },
  times: { file: 'Tinos-Regular.ttf', revision: '60a0e8ef0c04' },
  'times-bold': { file: 'Tinos-Bold.ttf', revision: '393269dbab88' },
  'times-italic': { file: 'Tinos-Italic.ttf', revision: '5942266ed398' },
  'times-bolditalic': { file: 'Tinos-BoldItalic.ttf', revision: 'a5de79f0fe86' },
  math: { file: 'STIXTwoMath-Regular.ttf', revision: '562551b15b83' },
};
const loadedFaces = new Map<FontKey, Promise<Uint8Array>>();
let pending: Promise<DocumentFonts> | undefined;
let embeddedCSS: Promise<string> | undefined;

function fontDetails(key: FontKey) {
  return {
    family: key === 'song' ? 'Owner Song' : key === 'math' ? 'Owner Math' : 'Owner Times',
    style: key.includes('italic') ? 'italic' : 'normal',
    weight: key.includes('bold') ? '700' : '400',
  };
}

function loadFace(key: FontKey): Promise<Uint8Array> {
  let loaded = loadedFaces.get(key);
  if (!loaded) {
    loaded = (async () => {
      const asset = assets[key];
      const response = await fetch(`/document-fonts/${asset.file}?v=${asset.revision}`, {
        credentials: 'same-origin', cache: 'force-cache',
      });
      if (!response.ok) throw new Error(`文档字体加载失败：${asset.file}（${response.status}）`);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < 1024 || buffer.byteLength > 25 * 1024 * 1024) {
        throw new Error(`文档字体文件异常：${asset.file}`);
      }
      const { family, style, weight } = fontDetails(key);
      const face = new FontFace(family, buffer, { style, weight });
      await face.load();
      document.fonts.add(face);
      return new Uint8Array(buffer);
    })().catch(error => {
      loadedFaces.delete(key);
      throw error;
    });
    loadedFaces.set(key, loaded);
  }
  return loaded;
}

/** Load bundled open fonts once; this function is called only in the browser. */
export function documentFonts(): Promise<DocumentFonts> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') {
    return Promise.reject(new Error('文档字体需要在浏览器中加载'));
  }
  if (!pending) {
    pending = Promise.all((Object.keys(assets) as FontKey[]).map(async key => {
      return [key, await loadFace(key)] as const;
    })).then(entries => Object.fromEntries(entries) as DocumentFonts).catch(error => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
}

/**
 * FontFace objects are not stylesheet rules. Embed the same bytes in the SVG
 * snapshot so even transparent text preserves its layout around equations.
 */
export function documentFontCSS(): Promise<string> {
  if (!embeddedCSS) {
    embeddedCSS = documentFonts().then(fonts => {
      return (Object.keys(assets) as FontKey[]).map(key => {
        const bytes = fonts[key];
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 32768) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
        }
        const { family, style, weight } = fontDetails(key);
        return `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};src:url(data:font/ttf;base64,${btoa(binary)}) format('truetype')}`;
      }).join('\n');
    }).catch(error => {
      embeddedCSS = undefined;
      throw error;
    });
  }
  return embeddedCSS;
}
