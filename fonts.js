const fontFormats = {
  wOFF: 'font/woff',
  wOF2: 'font/woff2',
  OTTO: 'font/otf',
  '\x00\x01\x00\x00': 'font/ttf',
  true: 'font/ttf',
};

let nextFontId = 0;
const registeredFaces = new WeakMap();

function fontMime(bytes) {
  return fontFormats[String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4)))];
}

function webUrl(value, base) {
  let url;
  try {
    url = new URL(value, base);
  } catch {
    throw new Error('有効なフォント URL を入力してください。');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('HTTP または HTTPS のフォント URL を入力してください。');
  }
  return url;
}

async function fetchFont(url, signal) {
  let response;
  try {
    response = await fetch(url, { credentials: 'omit', signal });
  } catch {
    throw new Error('フォント URL に接続できません。URL と配信元の CORS 設定を確認してください。');
  }
  if (!response.ok) {
    throw new Error(`フォントを取得できませんでした。HTTP ${response.status}`);
  }
  return response;
}

function fontRules(text, base) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  const rules = [...sheet.cssRules].filter(rule => rule.type === CSSRule.FONT_FACE_RULE);
  const fontFamily = rules[0]?.style.getPropertyValue('font-family');
  if (!fontFamily) {
    throw new Error('この URL からフォントファイルまたは @font-face を取得できませんでした。');
  }

  const faces = rules
    .filter(rule => rule.style.getPropertyValue('font-family') === fontFamily)
    .flatMap(({ style }) => {
      const source = style.getPropertyValue('src');
      const urls = [...source.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi)]
        .map(match => webUrl(match[1] ?? match[2] ?? match[3], base));
      if (!urls.length) return [];

      const weight = style.getPropertyValue('font-weight') || 'normal';
      const fontStyle = style.getPropertyValue('font-style') || 'normal';
      const unicodeRange = style.getPropertyValue('unicode-range');
      const descriptors = {};
      if (/^(?:normal|bold|\d{1,4}(?:\s+\d{1,4})?)$/i.test(weight)) descriptors.weight = weight;
      if (/^(?:normal|italic|oblique(?:\s+-?[\d.]+deg){0,2})$/i.test(fontStyle)) descriptors.style = fontStyle;
      if (unicodeRange && /^[u+0-9a-f?\s,-]+$/i.test(unicodeRange)) descriptors.unicodeRange = unicodeRange;
      return [{ urls, descriptors }];
    });

  if (!faces.length) {
    throw new Error('CSS に取得可能なフォントファイルが見つかりません。');
  }
  return { label: fontFamily.replace(/^["']|["']$/g, ''), faces };
}

function makeDataUrl(bytes, type) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('フォントを SVG に埋め込めませんでした。'));
    reader.readAsDataURL(new Blob([bytes], { type }));
  });
}

async function makeFace(family, bytes, descriptors) {
  const mime = fontMime(bytes);
  if (!mime) {
    throw new Error('WOFF2、WOFF、TTF、OTF のフォントファイルを指定してください。');
  }

  let face;
  try {
    face = await new FontFace(family, bytes, descriptors).load();
  } catch {
    throw new Error('フォントを読み込めませんでした。ファイルを確認してください。');
  }
  return { face, mime };
}

function fontData(bytes) {
  const view = new DataView(bytes);
  const descriptors = {};
  if (bytes.byteLength < 12 || !['font/ttf', 'font/otf'].includes(fontMime(bytes))) {
    return descriptors;
  }
  const tables = new Map();
  const tableCount = view.getUint16(4);
  for (let index = 0; index < tableCount; index += 1) {
    const entry = 12 + index * 16;
    if (entry + 16 > bytes.byteLength) break;
    const offset = view.getUint32(entry + 8);
    const length = view.getUint32(entry + 12);
    if (offset + length <= bytes.byteLength) tables.set(view.getUint32(entry), { offset, length });
  }

  const os2 = tables.get(0x4f532f32); // OS/2
  if (os2?.length >= 64) {
    const weight = view.getUint16(os2.offset + 4);
    const selection = view.getUint16(os2.offset + 62);
    if (weight >= 1 && weight <= 1000) descriptors.weight = String(weight);
    if (selection & 1) descriptors.style = 'italic';
    else if (selection & 512) descriptors.style = 'oblique';
  }

  const axes = tables.get(0x66766172); // fvar
  if (axes?.length >= 16) {
    const axisOffset = view.getUint16(axes.offset + 4);
    const axisCount = view.getUint16(axes.offset + 8);
    const axisSize = view.getUint16(axes.offset + 10);
    if (axisSize >= 20) {
      for (let index = 0; index < axisCount; index += 1) {
        const offset = axes.offset + axisOffset + index * axisSize;
        if (offset + 20 > axes.offset + axes.length) break;
        if (view.getUint32(offset) !== 0x77676874) continue; // wght
        const min = view.getInt32(offset + 4) / 65536;
        const max = view.getInt32(offset + 12) / 65536;
        if (min >= 1 && min <= max && max <= 1000) descriptors.weight = `${min} ${max}`;
        break;
      }
    }
  }

  return descriptors;
}

function fontCss(family, data, descriptors) {
  const { weight = 'normal', style = 'normal', unicodeRange } = descriptors;
  const range = unicodeRange ? `unicode-range:${unicodeRange};` : '';
  return `@font-face{font-family:${family};src:url(${data});font-weight:${weight};font-style:${style};${range}}`;
}

export async function loadLogoFont(source) {
  const family = `LogoFont${++nextFontId}`;
  const cachedData = new Map();

  function download(url) {
    if (!cachedData.has(url.href)) {
      cachedData.set(url.href, fetchFont(url, source.signal).then(response => response.arrayBuffer()));
    }
    return cachedData.get(url.href);
  }

  async function buildFace(bytes, descriptors) {
    const { face, mime } = await makeFace(family, bytes, descriptors);
    const data = await makeDataUrl(bytes, mime);
    return { face, css: fontCss(family, data, descriptors) };
  }

  let label;
  let loaded;
  if (source.type === 'file') {
    label = source.file.name;
    const bytes = await source.file.arrayBuffer();
    loaded = [await buildFace(bytes, fontData(bytes))];
  } else {
    const url = webUrl(source.url);
    const response = await fetchFont(url, source.signal);
    const bytes = await response.arrayBuffer();
    if (fontMime(bytes)) {
      label = url.pathname.split('/').pop() || url.hostname;
      try {
        label = decodeURIComponent(label);
      } catch {}
      loaded = [await buildFace(bytes, fontData(bytes))];
    } else {
      const rules = fontRules(new TextDecoder().decode(bytes), response.url || url);
      label = rules.label;
      loaded = await Promise.all(rules.faces.map(async ({ urls, descriptors }) => {
        let error;
        for (const fileUrl of urls) {
          try {
            return await buildFace(await download(fileUrl), descriptors);
          } catch (failure) {
            error = failure;
          }
        }
        throw error;
      }));
    }
  }

  const font = { label, family, css: loaded.map(item => item.css).join('\n') };
  const faces = loaded.map(item => item.face);
  faces.forEach(face => document.fonts.add(face));
  registeredFaces.set(font, faces);
  return font;
}

export function releaseLogoFont(font) {
  registeredFaces.get(font)?.forEach(face => document.fonts.delete(face));
  registeredFaces.delete(font);
}
