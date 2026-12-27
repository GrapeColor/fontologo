import { loadLogoFont, releaseLogoFont } from './fonts.js';
import { layoutLogo, drawLogo, createLogoSvg } from './render.js?v=10';
import { createPaintEditor } from './paint-editor.js?v=5';

const find = (id) => document.getElementById(id);
const form = find('editor');
const fields = form.elements;
const paddingGroups = [...form.querySelectorAll('[data-padding-mode]')];
const canvas = find('preview');
const artboard = find('artboard');
const viewport = find('viewport');
const zoomSlider = find('zoom-slider');
const zoomInput = find('zoom-value');
const minZoom = 0.001;
const previewPointers = new Map();
const fontUrl = find('font-url');
const saveButton = find('save');
const dimensionsOutput = find('dimensions');
const layoutWidth = find('layout-width');
const layoutHeight = find('layout-height');
const layoutFontSize = find('layout-font-size');
const fontStatus = find('font-status');
const status = find('status');
const exportStatus = find('export-status');
const fonts = new Map();
const textEffects = ['outline', 'shadow'];
const paints = createPaintEditor(() => {
  report(exportStatus, '');
  report(status, '');
  scheduleRender();
});

const theme = find('theme');
const themeColor = document.querySelector('meta[name="theme-color"]');
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let preferredTheme;

try {
  const saved = localStorage.getItem('fontologo-theme');
  if (saved === 'light' || saved === 'dark') preferredTheme = saved;
} catch {}

function applyTheme() {
  const system = systemTheme.matches ? 'dark' : 'light';
  const activeTheme = preferredTheme ?? system;
  const dark = activeTheme === 'dark';
  document.documentElement.dataset.theme = activeTheme;
  themeColor.content = dark ? '#252525' : '#fffefa';
  theme.setAttribute('aria-pressed', String(dark));
  theme.title = dark ? 'ライトテーマに切り替え' : 'ダークテーマに切り替え';
}

applyTheme();
systemTheme.addEventListener('change', applyTheme);

theme.addEventListener('click', () => {
  preferredTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  try {
    localStorage.setItem('fontologo-theme', preferredTheme);
  } catch {}
});

let pendingFont;
let exporting = false;
let manualZoom = null;
let displayedZoom = 100;
let maxZoom = Infinity;
let previewCenterX = 0;
let previewCenterY = 0;
let previewGesture;
let renderFrame;

function report(element, message, error = false) {
  element.textContent = message;
  element.dataset.error = error;
}

function updateSaveButton() {
  saveButton.disabled = exporting || Boolean(pendingFont);
}

function readNumber(name) {
  const field = fields[name];
  const number = field.valueAsNumber;
  return Number.isFinite(number)
    ? Math.min(Number(field.max), Math.max(Number(field.min), number))
    : Number(field.defaultValue);
}

function readEffect(name) {
  if (!fields[name + 'Enabled'].checked) return undefined;
  return {
    paint: paints.read(name),
    size: readNumber(name + 'Size'),
    blur: readNumber(name + 'Blur'),
  };
}

function readPadding(mode) {
  if (mode === 'sides') {
    return {
      top: readNumber('paddingTop'),
      bottom: readNumber('paddingBottom'),
      left: readNumber('paddingLeft'),
      right: readNumber('paddingRight'),
    };
  }
  const vertical = readNumber(mode === 'axes' ? 'paddingVertical' : 'padding');
  const horizontal = mode === 'axes' ? readNumber('paddingHorizontal') : vertical;
  return { top: vertical, bottom: vertical, left: horizontal, right: horizontal };
}

function readDesign() {
  const layoutMode = fields.layoutMode.value;
  const paddingMode = fields.paddingMode.value;
  const shadow = readEffect('shadow');
  if (shadow) {
    shadow.offsetX = readNumber('shadowOffsetX');
    shadow.offsetY = readNumber('shadowOffsetY');
  }
  return {
    text: fields.text.value,
    align: fields.align.value,
    textOffsetX: readNumber('textOffsetX'),
    textOffsetY: readNumber('textOffsetY'),
    rotation: readNumber('rotation'),
    flipHorizontal: fields.flipHorizontal.checked,
    flipVertical: fields.flipVertical.checked,
    weight: Number(fields.weight.value),
    style: fields.fontStyle.value,
    fontSize: layoutMode === 'image' ? undefined : readNumber('fontSize'),
    spacing: readNumber('spacing'),
    lineHeight: readNumber('lineHeight'),
    stretch: readNumber('stretch') / 100,
    foreground: paints.read('foreground'),
    background: paints.read('background'),
    outline: readEffect('outline'),
    shadow,
    font: fonts.get(fields.source.value) ?? { family: fields.system.value, css: '' },
    width: layoutMode === 'font' ? undefined : Math.round(readNumber('width')),
    height: layoutMode === 'font' ? undefined : Math.round(readNumber('height')),
    padding: layoutMode === 'both' || paddingMode === 'none' ? undefined : readPadding(paddingMode),
  };
}

function render(syncZoom = false, centerPreview = false) {
  const design = readDesign();
  const geometry = layoutLogo(design);
  const { width, height, fontSize, scale } = geometry;
  const dimensions = width + ' × ' + height + ' px';
  if (dimensionsOutput.value !== dimensions) dimensionsOutput.value = dimensions;
  layoutWidth.value = width;
  layoutHeight.value = height;
  layoutFontSize.value = Number((fontSize * scale).toPrecision(4));

  const offsetX = centerPreview ? 0 : viewport.scrollLeft - previewCenterX;
  const offsetY = centerPreview ? 0 : viewport.scrollTop - previewCenterY;
  const gutter = parseFloat(getComputedStyle(viewport).getPropertyValue('--preview-gutter')) * 2;
  const fit = Math.min(
    Math.max(1, viewport.clientWidth - gutter) / width,
    Math.max(1, viewport.clientHeight - gutter) / height,
  );
  maxZoom = 100 * 10_000_000 / Math.max(width, height);
  displayedZoom = manualZoom === null ? fit * 100 : Math.min(manualZoom, maxZoom);
  const displayWidth = width * displayedZoom / 100;
  const displayHeight = height * displayedZoom / 100;
  artboard.style.width = Math.max(1, displayWidth) + 'px';
  artboard.style.height = Math.max(1, displayHeight) + 'px';
  previewCenterX = (viewport.scrollWidth - viewport.clientWidth) / 2;
  previewCenterY = (viewport.scrollHeight - viewport.clientHeight) / 2;
  viewport.scrollTo(previewCenterX + offsetX, previewCenterY + offsetY);
  zoomSlider.valueAsNumber = displayedZoom;
  if (syncZoom || document.activeElement !== zoomInput) {
    zoomInput.value = zoomText();
  }

  const pixelRatio = Math.min(devicePixelRatio || 1, 1800 / Math.max(displayWidth, displayHeight));
  const previewWidth = Math.max(1, Math.round(displayWidth * pixelRatio));
  const previewHeight = Math.max(1, Math.round(displayHeight * pixelRatio));
  if (canvas.width !== previewWidth) canvas.width = previewWidth;
  if (canvas.height !== previewHeight) canvas.height = previewHeight;
  drawLogo(canvas, design, geometry);
}

function scheduleRender() {
  cancelAnimationFrame(renderFrame);
  renderFrame = requestAnimationFrame(() => render());
}

function refreshSource() {
  const source = fields.source.value;
  for (const type of ['system', 'file', 'url']) {
    find(type + '-panel').hidden = source !== type;
  }
  const font = fonts.get(source);
  const label = font?.label ?? fields.system.selectedOptions[0].textContent;
  report(fontStatus, source === 'system' ? '' : '使用中  ' + label);
  scheduleRender();
}

function cancelFontLoad() {
  pendingFont?.abort();
  pendingFont = undefined;
  updateSaveButton();
}

async function selectFont(source) {
  cancelFontLoad();
  const request = new AbortController();
  pendingFont = request;
  updateSaveButton();
  report(fontStatus, 'フォントを読み込み中…');

  try {
    const font = await loadLogoFont({ ...source, signal: request.signal });
    if (pendingFont !== request) {
      releaseLogoFont(font);
      return;
    }
    const previous = fonts.get(source.type);
    if (previous) releaseLogoFont(previous);
    fonts.set(source.type, font);
    refreshSource();
  } catch (error) {
    if (pendingFont === request) {
      console.warn('Font load failed', error);
      const previous = fonts.get(source.type);
      const label = previous?.label ?? fields.system.selectedOptions[0].textContent;
      const message = error.message || 'フォントを読み込めませんでした。';
      report(fontStatus, message + ' 使用中  ' + label, true);
    }
  } finally {
    if (pendingFont === request) {
      pendingFont = undefined;
      updateSaveButton();
    }
  }
}

function loadUrl() {
  const url = fontUrl.value.trim();
  if (!url) {
    report(fontStatus, 'フォントの URL を入力してください。', true);
    fontUrl.focus();
    return;
  }
  selectFont({ type: 'url', url });
}

find('font-file').addEventListener('change', (event) => {
  const file = event.target.files[0];
  if (file) selectFont({ type: 'file', file });
  event.target.value = '';
});
find('load-url').addEventListener('click', loadUrl);
fontUrl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    loadUrl();
  }
});

function refreshEffectControls(name) {
  const enabled = fields[name + 'Enabled'].checked;
  const controls = find(name + '-controls');
  controls.hidden = !enabled;
  controls.disabled = !enabled;
}

function refreshLayoutControls() {
  const mode = fields.layoutMode.value;
  const autoImageSize = mode === 'font';
  const autoFontSize = mode === 'image';
  const imageFields = find('image-size-fields');
  imageFields.disabled = autoImageSize;
  imageFields.hidden = autoImageSize;
  fields.fontSize.disabled = autoFontSize;
  find('font-size-field').hidden = autoFontSize;
  find('auto-font-size').hidden = !autoFontSize;
  find('auto-image-size').hidden = !autoImageSize;
  const paddingControls = find('padding-controls');
  paddingControls.hidden = mode === 'both';
  paddingControls.disabled = mode === 'both';
}

function refreshPaddingControls() {
  for (const group of paddingGroups) {
    const inactive = group.dataset.paddingMode !== fields.paddingMode.value;
    group.hidden = inactive;
    group.disabled = inactive;
  }
}

function changePaddingMode() {
  const previousGroup = paddingGroups.find(group => !group.disabled);
  refreshPaddingControls();
  if (!previousGroup) return;
  const { top, bottom, left, right } = readPadding(previousGroup.dataset.paddingMode);
  const vertical = (top + bottom) / 2;
  const horizontal = (left + right) / 2;
  fields.padding.value = (vertical + horizontal) / 2;
  fields.paddingVertical.value = vertical;
  fields.paddingHorizontal.value = horizontal;
  fields.paddingTop.value = top;
  fields.paddingBottom.value = bottom;
  fields.paddingLeft.value = left;
  fields.paddingRight.value = right;
}

for (const name of textEffects) {
  fields[name + 'Enabled'].addEventListener('input', () => refreshEffectControls(name));
  refreshEffectControls(name);
}

for (const slider of form.querySelectorAll('[data-target]')) {
  const number = find(slider.dataset.target);
  slider.addEventListener('input', () => { number.value = slider.value; });
  number.addEventListener('input', () => {
    if (Number.isFinite(number.valueAsNumber)) slider.value = number.value;
  });
}

form.addEventListener('input', (event) => {
  if (event.target.name === 'layoutMode') refreshLayoutControls();
  if (event.target.name === 'paddingMode') changePaddingMode();
  if (event.target.name === 'source') {
    cancelFontLoad();
    refreshSource();
  }
  report(exportStatus, '');
  report(status, '');
  scheduleRender();
});

form.addEventListener('invalid', (event) => {
  for (let panel = event.target.closest('details'); panel; panel = panel.parentElement.closest('details')) {
    panel.open = true;
  }
}, { capture: true });

function zoomText() {
  return String(manualZoom === null ? Number(displayedZoom.toPrecision(4)) : displayedZoom);
}

function setZoom(percent) {
  manualZoom = percent;
  zoomInput.setCustomValidity('');
  render(true, true);
  startPreviewGesture();
}

function previewPointerPosition() {
  const [first, second] = previewPointers.values();
  if (!second) return first;
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.hypot(first.x - second.x, first.y - second.y),
  };
}

function previewAnchor({ x, y }) {
  const bounds = artboard.getBoundingClientRect();
  return { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height };
}

function movePreview(anchor, position, percent = displayedZoom) {
  if (percent !== displayedZoom) {
    const zoom = Math.min(maxZoom, Math.max(minZoom, Number(percent.toPrecision(5))));
    if (zoom !== displayedZoom) {
      manualZoom = zoom;
      zoomInput.setCustomValidity('');
      render(true);
    }
  }
  const bounds = artboard.getBoundingClientRect();
  viewport.scrollBy(
    bounds.left + anchor.x * bounds.width - position.x,
    bounds.top + anchor.y * bounds.height - position.y,
  );
}

function startPreviewGesture() {
  const position = previewPointerPosition();
  previewGesture = position && {
    anchor: previewAnchor(position),
    distance: position.distance,
    zoom: displayedZoom,
  };
  viewport.classList.toggle('is-dragging', Boolean(position));
}

viewport.addEventListener('pointerdown', (event) => {
  const { button, pointerType, pointerId, clientX, clientY } = event;
  const touch = pointerType === 'touch';
  if (button !== 0 || previewPointers.size >= 2) return;
  if (previewPointers.size && (!touch || !previewPointers.values().next().value.touch)) return;

  viewport.setPointerCapture(pointerId);
  previewPointers.set(pointerId, { x: clientX, y: clientY, touch });
  startPreviewGesture();
});

viewport.addEventListener('pointermove', ({ pointerId, clientX, clientY }) => {
  const pointer = previewPointers.get(pointerId);
  if (!pointer) return;
  pointer.x = clientX;
  pointer.y = clientY;

  const position = previewPointerPosition();
  const { anchor, distance, zoom } = previewGesture;
  const percent = distance > 0 ? zoom * position.distance / distance : displayedZoom;
  movePreview(anchor, position, percent);
  if (distance === 0 && position.distance > 0) startPreviewGesture();
});

function endPreviewPointer({ pointerId }) {
  if (previewPointers.delete(pointerId)) startPreviewGesture();
}

viewport.addEventListener('pointerup', endPreviewPointer);
viewport.addEventListener('pointercancel', endPreviewPointer);
viewport.addEventListener('lostpointercapture', endPreviewPointer);

viewport.addEventListener('wheel', (event) => {
  if (!event.cancelable) return;
  const unit = [1, 16, viewport.clientHeight][event.deltaMode] ?? 1;
  if (!event.deltaY && !event.ctrlKey) return;
  event.preventDefault();
  if (!event.deltaY) return;
  const position = { x: event.clientX, y: event.clientY };
  const sensitivity = event.ctrlKey ? 0.01 : 0.002;
  const percent = displayedZoom * Math.exp(-event.deltaY * unit * sensitivity);
  movePreview(previewAnchor(position), position, percent);
}, { passive: false });

function commitZoom() {
  const value = zoomInput.value.trim();
  if (value === zoomText()) return true;
  const percent = Number(value);
  if (!/^\d*\.?\d+$/.test(value) || percent < minZoom || percent > maxZoom) {
    zoomInput.setCustomValidity(minZoom + '〜' + Math.floor(maxZoom) + '% の数値を入力してください。');
    return false;
  }
  setZoom(percent);
  return true;
}

zoomSlider.addEventListener('input', () => setZoom(zoomSlider.valueAsNumber));
zoomInput.addEventListener('input', () => {
  zoomInput.setCustomValidity('');
});
zoomInput.addEventListener('blur', () => {
  if (!commitZoom()) {
    zoomInput.value = zoomText();
    zoomInput.setCustomValidity('');
  }
});
zoomInput.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!commitZoom()) zoomInput.reportValidity();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    zoomInput.value = zoomText();
    zoomInput.setCustomValidity('');
  }
});
find('fit').addEventListener('click', () => setZoom(null));
viewport.addEventListener('dblclick', () => setZoom(null));
find('reset').addEventListener('click', () => {
  cancelFontLoad();
  for (const font of fonts.values()) releaseLogoFont(font);
  fonts.clear();
  form.reset();
  paints.reset();
  textEffects.forEach(refreshEffectControls);
  refreshLayoutControls();
  refreshPaddingControls();
  report(status, '');
  report(exportStatus, '');
  refreshSource();
  setZoom(null);
});

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function encodeRaster(design, geometry, type) {
  const output = document.createElement('canvas');
  output.width = geometry.width;
  output.height = geometry.height;
  drawLogo(output, design, geometry);
  return new Promise((resolve) => output.toBlob(resolve, type, 1));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveButton.disabled) return;

  const design = readDesign();
  const geometry = layoutLogo(design);
  const format = fields.format.value;
  const rasterType = format === 'svg' ? null : 'image/' + format;
  const maxSide = format === 'webp' ? 16383 : 16384;
  const { width, height } = geometry;
  let sizeError;
  if (!rasterType && (width > Number(fields.width.max) || height > Number(fields.height.max))) {
    sizeError = 'SVG は各辺 1,000,000 px 以下で保存できます。';
  } else if (rasterType && (width > maxSide || height > maxSide || width * height > 32_000_000)) {
    const label = format === 'webp' ? 'WebP' : 'PNG';
    sizeError = label + ' は各辺 ' + maxSide.toLocaleString('ja-JP') + ' px 以下、合計 3,200 万画素以下で保存できます。';
  }
  if (sizeError) {
    report(exportStatus, sizeError, true);
    report(status, sizeError, true);
    return;
  }

  exporting = true;
  updateSaveButton();
  report(status, '画像を作成中…');
  try {
    const blob = rasterType
      ? await encodeRaster(design, geometry, rasterType)
      : new Blob([createLogoSvg(design, geometry)], { type: 'image/svg+xml;charset=utf-8' });
    if (!blob) throw new Error('Image data is unavailable.');
    if (rasterType && blob.type !== rasterType) {
      report(status, 'このブラウザーでは WebP で保存できません。PNG または SVG を選んでください。', true);
      return;
    }
    const filename = 'fontologo-' + width + 'x' + height + '.' + format;
    download(blob, filename);
    report(status, filename + ' をダウンロードしました。');
  } catch (error) {
    console.warn('Export failed', error);
    report(status, '画像を作成できませんでした。出力サイズを小さくして再試行してください。', true);
  } finally {
    exporting = false;
    updateSaveButton();
  }
});

new ResizeObserver(scheduleRender).observe(viewport);
refreshLayoutControls();
refreshPaddingControls();
refreshSource();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('./sw.js', import.meta.url)).catch((error) => {
    console.warn('Service worker registration failed', error);
  });
}
