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

function sfntTables(view, directory = 0) {
  const tables = new Map();
  if (directory + 12 > view.byteLength) return tables;
  const tableCount = view.getUint16(directory + 4);
  for (let index = 0; index < tableCount; index += 1) {
    const entry = directory + 12 + index * 16;
    if (entry + 16 > view.byteLength) break;
    const offset = view.getUint32(entry + 8);
    const length = view.getUint32(entry + 12);
    if (offset + length <= view.byteLength) tables.set(view.getUint32(entry), { entry, offset, length });
  }
  return tables;
}

function* fontNames(view, table, id) {
  if (!table || table.length < 6) return;
  const end = table.offset + table.length;
  const count = view.getUint16(table.offset + 2);
  const strings = table.offset + view.getUint16(table.offset + 4);
  for (let index = 0; index < count; index += 1) {
    const record = table.offset + 6 + index * 12;
    if (record + 12 > end) break;
    if (view.getUint16(record + 6) !== id) continue;
    const platform = view.getUint16(record);
    const length = view.getUint16(record + 8);
    const start = strings + view.getUint16(record + 10);
    if (start + length > end) continue;
    const decoder = new TextDecoder(platform === 0 || platform === 3 ? 'utf-16be' : 'macintosh');
    yield decoder.decode(new Uint8Array(view.buffer, start, length));
  }
}

function localFontBytes(bytes, localFont) {
  const view = new DataView(bytes);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x74746366) return bytes; // ttcf
  const count = view.getUint32(8);
  const raw = new Uint8Array(bytes);
  for (let index = 0; index < count; index += 1) {
    const pointer = 12 + index * 4;
    if (pointer + 4 > view.byteLength) break;
    const directory = view.getUint32(pointer);
    const tables = sfntTables(view, directory);
    const names = tables.get(0x6e616d65); // name
    if (![...fontNames(view, names, 6)].includes(localFont.postscriptName) &&
        namedVariation(view, names, tables.get(0x66766172), localFont, true) === undefined) continue;
    const head = tables.get(0x68656164); // head
    if (tables.size !== view.getUint16(directory + 4) || !head || head.length < 12) break;

    // A collection's table offsets are relative to the collection, not the selected font.
    const directorySize = 12 + tables.size * 16;
    const alignedSize = length => Math.ceil(length / 4) * 4;
    const size = [...tables.values()].reduce((total, { length }) => total + alignedSize(length), directorySize);
    if (size > bytes.byteLength + tables.size * 3) break;
    const extracted = new Uint8Array(size);
    extracted.set(raw.subarray(directory, directory + directorySize));
    const font = new DataView(extracted.buffer);
    let position = directorySize;
    let checksumOffset;
    for (const table of tables.values()) {
      const { entry, offset, length } = table;
      extracted.set(raw.subarray(offset, offset + length), position);
      font.setUint32(entry - directory + 8, position);
      if (table === head) checksumOffset = position + 8;
      position += alignedSize(length);
    }
    font.setUint32(checksumOffset, 0);
    let checksum = 0;
    for (let offset = 0; offset < size; offset += 4) checksum = (checksum + font.getUint32(offset)) >>> 0;
    font.setUint32(checksumOffset, 0xb1b0afba - checksum);
    return extracted.buffer;
  }
  throw new Error('フォントコレクションから選択した書体を読み込めませんでした。');
}

function namedVariation(view, names, axes, localFont, matchFamily = false) {
  if (!axes || axes.length < 16) return;
  const { offset, length } = axes;
  const axisOffset = view.getUint16(offset + 4);
  const axisCount = view.getUint16(offset + 8);
  const axisSize = view.getUint16(offset + 10);
  const instanceCount = view.getUint16(offset + 12);
  const instanceSize = view.getUint16(offset + 14);
  const coordinatesSize = 4 + axisCount * 4;
  if (axisOffset < 16 || axisSize < 20 || instanceSize < coordinatesSize) return;

  const normalizeStyle = style => style.normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '');
  const style = normalizeStyle(localFont.style);
  const familyMatches = !matchFamily || [
    ...fontNames(view, names, 1),
    ...fontNames(view, names, 16),
  ].includes(localFont.family) || [...fontNames(view, names, 25)]
    .some(prefix => localFont.postscriptName.startsWith(prefix + '-'));
  const instances = offset + axisOffset + axisCount * axisSize;
  for (let index = 0; index < instanceCount; index += 1) {
    const instance = instances + index * instanceSize;
    if (instance + instanceSize > offset + length) break;
    const nameId = instanceSize >= coordinatesSize + 2 ? view.getUint16(instance + coordinatesSize) : 0xffff;
    const matches = nameId === 0xffff
      ? familyMatches && [...fontNames(view, names, view.getUint16(instance))].some(name => normalizeStyle(name) === style)
      : [...fontNames(view, names, nameId)].includes(localFont.postscriptName);
    if (!matches) continue;

    const settings = [];
    for (let axis = 0; axis < axisCount; axis += 1) {
      const entry = offset + axisOffset + axis * axisSize;
      const tag = String.fromCharCode(...new Uint8Array(view.buffer, entry, 4));
      if (tag === 'wght' || !/^[\x20-\x7e]{4}$/.test(tag)) continue;
      const value = view.getInt32(instance + 4 + axis * 4);
      if (value !== view.getInt32(entry + 12)) settings.push(`${JSON.stringify(tag)} ${value / 65536}`);
    }
    return settings.join(',');
  }
}

function fontData(bytes, localFont) {
  const view = new DataView(bytes);
  const descriptors = {};
  if (bytes.byteLength < 12 || !['font/ttf', 'font/otf'].includes(fontMime(bytes))) {
    return descriptors;
  }
  const tables = sfntTables(view);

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
    if (localFont) {
      const settings = namedVariation(view, tables.get(0x6e616d65), axes, localFont);
      if (settings) descriptors.variationSettings = settings;
    }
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
  const { weight = 'normal', style = 'normal', unicodeRange, variationSettings } = descriptors;
  const range = unicodeRange ? `unicode-range:${unicodeRange};` : '';
  const variations = variationSettings ? `font-variation-settings:${variationSettings};` : '';
  return `@font-face{font-family:${family};src:url(${data});font-weight:${weight};font-style:${style};${range}${variations}}`;
}

export async function loadLogoFont(source) {
  const cachedData = new Map();

  function download(url) {
    if (!cachedData.has(url.href)) {
      cachedData.set(url.href, fetchFont(url, source.signal).then(response => response.arrayBuffer()));
    }
    return cachedData.get(url.href);
  }

  if (source.type === 'file') {
    const bytes = await source.file.arrayBuffer();
    return restoreLogoFont({ label: source.file.name, faces: [{ bytes, descriptors: fontData(bytes) }] });
  }

  if (source.type === 'system') {
    const blob = await source.font.blob();
    const bytes = localFontBytes(await blob.arrayBuffer(), source.font);
    return restoreLogoFont({
      label: source.label,
      selection: source.value,
      faces: [{ bytes, descriptors: fontData(bytes, source.font) }],
    });
  }

  const url = webUrl(source.url);
  const response = await fetchFont(url, source.signal);
  const bytes = await response.arrayBuffer();
  if (fontMime(bytes)) {
    let label = url.pathname.split('/').pop() || url.hostname;
    try {
      label = decodeURIComponent(label);
    } catch {}
    return restoreLogoFont({ label, faces: [{ bytes, descriptors: fontData(bytes) }] });
  }

  const rules = fontRules(new TextDecoder().decode(bytes), response.url || url);
  const family = `LogoFont${++nextFontId}`;
  const faces = await Promise.all(rules.faces.map(async ({ urls, descriptors }) => {
    let error;
    for (const fileUrl of urls) {
      try {
        const data = { bytes: await download(fileUrl), descriptors };
        return await buildFace(family, data);
      } catch (failure) {
        error = failure;
      }
    }
    throw error;
  }));
  return registerFont(rules.label, family, faces);
}

async function buildFace(family, source) {
  const { bytes, descriptors } = source;
  const { face, mime } = await makeFace(family, bytes, descriptors);
  const data = await makeDataUrl(bytes, mime);
  return { face, css: fontCss(family, data, descriptors), source };
}

export async function restoreLogoFont({ label, faces, selection }) {
  const family = `LogoFont${++nextFontId}`;
  return registerFont(label, family, await Promise.all(faces.map(face => buildFace(family, face))), selection);
}

function registerFont(label, family, loaded, selection) {
  const font = {
    label,
    family,
    css: loaded.map(item => item.css).join('\n'),
    source: { label, faces: loaded.map(item => item.source), ...(selection && { selection }) },
  };
  const faces = loaded.map(item => item.face);
  faces.forEach(face => document.fonts.add(face));
  registeredFaces.set(font, faces);
  return font;
}

export function releaseLogoFont(font) {
  registeredFaces.get(font)?.forEach(face => document.fonts.delete(face));
  registeredFaces.delete(font);
}
