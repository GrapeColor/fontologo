import { loadLogoFont, releaseLogoFont, restoreLogoFont } from './fonts.js?v=3';
import { createFontPicker } from './font-picker.js?v=11';
import { layoutLogo, drawLogo, createLogoSvg } from './render.js?v=42';
import { createPaintEditor } from './paint-editor.js?v=63';
import { openAssets, readPreference, writePreference } from './settings.js';
import { bindRangeWheel, bindWheelStep, enableNumberSliders, stepSliderValue, updateSliderProgress } from './slider.js?v=10';

const find = (id) => document.getElementById(id);
const form = find('editor');
const inspector = find('inspector');
const inspectorToggle = find('inspector-toggle');
const fields = form.elements;
const decorationControls = [...fields.decorationLine].map(toggle => {
  const options = find('decoration-options').content.firstElementChild.cloneNode(true);
  options.id = toggle.id + '-options';
  toggle.setAttribute('aria-controls', options.id);
  const label = toggle.closest('label');
  label.id = toggle.id + '-label';
  options.setAttribute('aria-labelledby', label.id);
  toggle.closest('.decoration-line').append(options);
  const controls = Object.fromEntries([...options.querySelectorAll('[data-setting]')].map(field => {
    const key = field.dataset.setting;
    field.id = toggle.id + '-' + key;
    if (key !== 'hex') field.name = field.id;
    const label = options.querySelector(`[data-label="${key}"]`);
    if (label) label.htmlFor = field.id;
    return [key, field];
  }));
  return { toggle, options, customColor: options.querySelector('[data-custom-color]'), ...controls };
});
const editableFields = [...form.querySelectorAll('input[name], select[name], textarea[name], #font-url, [data-target]')];
const editorSliders = form.querySelectorAll('input[type="range"]');
const pairedNumbers = new Set(Array.from(editorSliders, slider => slider.dataset.target));
const paddingGroups = [...form.querySelectorAll('[data-padding-mode]')];
const canvas = find('preview');
const artboard = find('artboard');
const viewport = find('viewport');
const zoomSlider = find('zoom-slider');
const zoomInput = find('zoom-value');
const fitButton = find('fit');
const minZoom = 0.001;
const previewPointers = new Map();
const fontUrl = find('font-url');
const resetButton = find('reset');
const undoButton = find('undo');
const redoButton = find('redo');
const copyButton = find('copy');
const saveButton = find('save');
const paintDialog = find('paint-dialog');
const dimensionsOutput = find('dimensions');
const layoutWidth = find('layout-width');
const layoutHeight = find('layout-height');
const layoutFontSize = find('layout-font-size');
const layoutStretch = find('layout-stretch');
const fontStatus = find('font-status');
const fontSearch = find('local-font-search');
const fontPicker = createFontPicker(find('system-panel'), selectSystemFont);
const status = find('status');
const exportStatus = find('export-status');
const noCustomFonts = new Map();
const history = [];
const historyLimit = 50;
const historyMergeInterval = 5000;
const textEffects = ['outline', 'shadow'];
const compositeFields = Object.fromEntries(['foreground', ...textEffects].map(name => [name, fields[name + 'Composite']]));
const foregroundAlphaFields = Object.fromEntries(textEffects.map(name => [name, fields[name + 'LinkForegroundAlpha']]));
const emojiPreset = { format: 'png', layoutMode: 'image', width: 128, height: 128, rasterScale: 4 };
const paints = createPaintEditor({ compositeFields, foregroundAlphaFields }, (name) => {
  recordEdit('paint:' + name);
  refreshPreview();
});

const theme = find('theme');
const themeColor = document.querySelector('meta[name="theme-color"]');
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const tooltip = find('tooltip');
const tooltipObserver = new MutationObserver(updateTooltip);
let tooltipTarget;
let preferredTheme;

function tooltipControl(target) {
  return target.control ?? target.querySelector('button') ?? target;
}

function hideTooltip() {
  if (!tooltipTarget) return;
  tooltipObserver.disconnect();
  tooltipControl(tooltipTarget).removeAttribute('aria-describedby');
  tooltipTarget = undefined;
  tooltip.hidden = true;
}

function positionTooltip(target) {
  const bounds = target.getBoundingClientRect();
  const scrollArea = target.closest('.inspector, .paint-body')?.getBoundingClientRect();
  const visibleTop = scrollArea?.top ?? 0;
  const visibleBottom = scrollArea?.bottom ?? document.documentElement.clientHeight;
  if (bounds.bottom <= visibleTop || bounds.top >= visibleBottom) {
    hideTooltip();
    return;
  }
  const { offsetWidth: width, offsetHeight: height } = tooltip;
  const center = bounds.left + bounds.width / 2;
  const left = Math.max(8, Math.min(center - width / 2, document.documentElement.clientWidth - width - 8));
  const below = bounds.top < height;
  tooltip.classList.toggle('tooltip-below', below);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${below ? bounds.bottom : bounds.top - height}px`;
  tooltip.style.setProperty('--tooltip-arrow', `${Math.max(9, Math.min(center - left, width - 9))}px`);
}

function updateTooltip() {
  tooltip.firstElementChild.textContent = tooltipTarget.dataset.tooltip;
  positionTooltip(tooltipTarget);
}

function showTooltip(target) {
  hideTooltip();
  tooltipTarget = target;
  const container = target.closest('dialog') ?? document.body;
  if (tooltip.parentElement !== container) container.append(tooltip);
  tooltipObserver.observe(target, { attributeFilter: ['data-tooltip'] });
  tooltip.hidden = false;
  tooltipControl(target).setAttribute('aria-describedby', tooltip.id);
  updateTooltip();
}

document.addEventListener('pointerenter', (event) => {
  if (event.pointerType !== 'touch' && event.target.matches?.('[data-tooltip]')) showTooltip(event.target);
}, true);
document.addEventListener('pointerleave', (event) => {
  if (tooltipTarget !== event.target || tooltip.contains(event.relatedTarget)) return;
  if (!tooltipControl(tooltipTarget).matches(':focus-visible')) hideTooltip();
}, true);
document.addEventListener('focusin', (event) => {
  const target = event.target.closest('[data-tooltip]');
  if (target && event.target.matches(':focus-visible')) showTooltip(target);
});
document.addEventListener('focusout', (event) => {
  const target = event.target.closest('[data-tooltip]');
  if (target && tooltipTarget === target && !target.matches(':hover')) hideTooltip();
});
paintDialog.addEventListener('click', (event) => {
  if (tooltipTarget?.contains(event.target) && event.target.closest('button')) hideTooltip();
}, true);
paintDialog.addEventListener('close', () => {
  if (paintDialog.contains(tooltipTarget)) hideTooltip();
});

tooltip.addEventListener('pointerleave', (event) => {
  if (!tooltipTarget || tooltipTarget.contains(event.relatedTarget)) return;
  if (!tooltipControl(tooltipTarget).matches(':focus-visible')) hideTooltip();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hideTooltip();
});
window.addEventListener('scroll', (event) => {
  if (!tooltipTarget || !event.target.contains?.(tooltipTarget)) return;
  if (tooltipControl(tooltipTarget).matches(':focus-visible')) positionTooltip(tooltipTarget);
  else hideTooltip();
}, { capture: true, passive: true });
window.addEventListener('resize', hideTooltip);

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
  theme.dataset.tooltip = dark ? 'ライトテーマに切り替え' : 'ダークテーマに切り替え';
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
let fonts = noCustomFonts;
let historyIndex = 0;
let lastEdit;
let draftEdit;
let exporting = false;
let manualLayoutMode;
let manualZoom = null;
let displayedZoom = 100;
let maxZoom = Infinity;
let previewCenterX = 0;
let previewCenterY = 0;
let previewGesture;
let renderFrame;
let writeAssets;
let savedPaints;
let savedFonts;

function report(element, message, error = false) {
  element.textContent = message;
  element.dataset.error = error;
}

function updateExportButtons() {
  copyButton.disabled = saveButton.disabled = exporting || Boolean(pendingFont);
}

function fieldProperty(field) {
  return field.type === 'radio' || field.type === 'checkbox' ? 'checked' : 'value';
}

function fieldKey(field) {
  if (field.type === 'radio') return field.name + ':' + field.value;
  return field.id || field.name || 'slider:' + field.dataset.target;
}

function saveSettings(snapshot) {
  writePreference('edits', {
    values: Object.fromEntries(editableFields.map((field, index) => [fieldKey(field), snapshot.values[index]])),
    manualLayoutMode: snapshot.manualLayoutMode,
  });
  if (!writeAssets || (snapshot.paints === savedPaints && snapshot.fonts === savedFonts)) return;
  const changes = {};
  if (snapshot.paints !== savedPaints) {
    changes.paints = new Map([...snapshot.paints].map(([name, { image, ...paint }]) => [name, paint]));
    savedPaints = snapshot.paints;
  }
  if (snapshot.fonts !== savedFonts) {
    changes.fonts = new Map([...snapshot.fonts].map(([type, font]) => [type, font.source]));
    savedFonts = snapshot.fonts;
  }
  writeAssets(changes).catch((error) => {
    if (changes.paints && savedPaints === snapshot.paints) savedPaints = undefined;
    if (changes.fonts && savedFonts === snapshot.fonts) savedFonts = undefined;
    console.warn('Could not save editor settings', error);
  });
}

async function restoreAssets(saved) {
  if (saved.paints instanceof Map) paints.restore(await paints.fromStorage(saved.paints));
  if (saved.fonts instanceof Map) {
    await Promise.all(['system', 'file', 'url'].map(async (type) => {
      if (!saved.fonts.has(type)) return;
      try {
        const font = await restoreLogoFont(saved.fonts.get(type));
        if (fonts === noCustomFonts) fonts = new Map();
        fonts.set(type, font);
      } catch (error) {
        console.warn('Could not restore font', error);
      }
    }));
  }
}

function restorePreferences() {
  const { values, manualLayoutMode: layout } = readPreference('edits') ?? {};
  const previousDecorationKeys = {
    style: 'decoration-style',
    thickness: 'decoration-thickness',
    'color-mode': 'decoration-color-mode',
    color: 'decoration-color',
  };
  const previousSystemFonts = new Map([
    ['Georgia, serif', 'serif'],
    ['Arial, sans-serif', 'sans-serif'],
    ['ui-monospace, monospace', 'monospace'],
  ]);
  for (const field of editableFields) {
    const property = fieldProperty(field);
    const value = values?.[fieldKey(field)] ?? values?.[previousDecorationKeys[field.dataset.setting]];
    if (field === fields.system) {
      const family = previousSystemFonts.get(value) ?? value;
      if ([...field.options].some(option => option.value === family)) field.value = family;
    } else if (typeof value === typeof field[property]) {
      field[property] = value;
    }
  }
  if (['image', 'font', 'both'].includes(layout)) manualLayoutMode = layout;
  const zoom = readPreference('zoom');
  if (Number.isFinite(zoom) && zoom >= minZoom) manualZoom = zoom;
}

function restorePanels() {
  const panels = form.querySelectorAll('details[id]');
  const toggle = find('settings-panels-toggle');
  const canOpen = panel => !panel.querySelector(':scope > summary[tabindex="-1"]');
  const hasOpenPanels = () => Boolean(form.querySelector(':scope > details[open]'));
  const updateToggle = () => {
    const open = hasOpenPanels();
    const label = open ? 'すべて閉じる' : 'すべて開く';
    toggle.dataset.action = open ? 'collapse' : 'expand';
    toggle.setAttribute('aria-label', label);
    toggle.dataset.tooltip = label;
  };

  const observer = new MutationObserver(changes => {
    for (const { target: panel } of changes) {
      writePreference('panel:' + panel.id, panel.open);
    }
    updateToggle();
  });
  for (const panel of panels) {
    const open = readPreference('panel:' + panel.id);
    if (typeof open === 'boolean' && canOpen(panel)) {
      panel.open = open;
    }
    observer.observe(panel, { attributes: true, attributeFilter: ['open'] });
  }
  updateToggle();
  toggle.addEventListener('click', () => {
    const open = !hasOpenPanels();
    for (const panel of panels) {
      const nextOpen = open && canOpen(panel);
      if (panel.open !== nextOpen) panel.open = nextOpen;
    }
  });
}

function captureEdit() {
  return {
    values: editableFields.map(field => field[fieldProperty(field)]),
    manualLayoutMode,
    paints: paints.snapshot(),
    fonts,
  };
}

function sameEdit(a, b) {
  return a.manualLayoutMode === b.manualLayoutMode && a.paints === b.paints && a.fonts === b.fonts
    && a.values.every((value, index) => value === b.values[index]);
}

function updateHistoryButtons() {
  const hasDraft = draftEdit && !sameEdit(draftEdit.snapshot, history[historyIndex]);
  undoButton.disabled = historyIndex === 0 && !hasDraft;
  redoButton.disabled = historyIndex === history.length - 1 || Boolean(hasDraft);
}

function commitEdit({ snapshot, item, time, startedAt = time }) {
  const merge = item !== undefined && item === lastEdit?.item && startedAt - lastEdit.time <= historyMergeInterval;
  let keepGroup = merge;
  if (!sameEdit(snapshot, history[historyIndex])) {
    const backToStart = merge && sameEdit(snapshot, history[historyIndex - 1]);
    const start = merge ? historyIndex : historyIndex + 1;
    const discarded = backToStart ? history.splice(start) : history.splice(start, Infinity, snapshot);
    keepGroup = item !== undefined && !backToStart;
    if (history.length > historyLimit + 1) discarded.push(history.shift());
    historyIndex = history.length - 1;

    if (discarded.length) {
      const retainedFonts = new Set(history.flatMap(edit => [...edit.fonts.values()]));
      const discardedFonts = new Set(discarded.flatMap(edit => [...edit.fonts.values()]));
      for (const font of discardedFonts) {
        if (!retainedFonts.has(font)) releaseLogoFont(font);
      }
    }
  }
  lastEdit = keepGroup ? { item, time } : undefined;
  updateHistoryButtons();
}

function finishEdit(event) {
  if (!draftEdit || (event && event.target !== draftEdit.field)) return;
  const edit = draftEdit;
  draftEdit = undefined;
  commitEdit(edit);
}

function recordEdit(item, field) {
  const time = performance.now();
  if (draftEdit && (draftEdit.field !== field || time - draftEdit.time > historyMergeInterval)) {
    finishEdit();
  }
  const snapshot = captureEdit();
  if (!sameEdit(snapshot, draftEdit?.snapshot ?? history[historyIndex])) {
    const edit = { snapshot, item, time };
    if (field) {
      draftEdit = { ...edit, field, startedAt: draftEdit?.startedAt ?? time };
      updateHistoryButtons();
    } else {
      commitEdit(edit);
    }
  }
  saveSettings(snapshot);
}

function moveHistory(offset) {
  finishEdit();
  const next = historyIndex + offset;
  if (!history[next]) return;
  lastEdit = undefined;
  historyIndex = next;
  const snapshot = history[next];

  cancelFontLoad();
  editableFields.forEach((field, index) => { field[fieldProperty(field)] = snapshot.values[index]; });
  manualLayoutMode = snapshot.manualLayoutMode;
  fonts = snapshot.fonts;
  paints.restore(snapshot.paints);
  refreshEditor();
  updateHistoryButtons();
  saveSettings(snapshot);
}

function readNumber(name) {
  const field = fields[name];
  const number = field.valueAsNumber;
  const min = field.min === '' ? -Infinity : Number(field.min);
  const max = field.max === '' ? Infinity : Number(field.max);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, number))
    : Number(field.defaultValue);
}

function readDecorations() {
  return decorationControls.filter(({ toggle }) => toggle.checked)
    .map(({ toggle, style, color, 'color-mode': colorMode, thickness }) => ({
      kind: toggle.value,
      style: style.value,
      color: colorMode.value === 'foreground' ? null : color.value,
      thickness: readNumber(thickness.name),
    }));
}

function readEffect(name) {
  if (!fields[name + 'Enabled'].checked) return undefined;
  return {
    paint: paints.read(name),
    composite: compositeFields[name].value,
    linkForegroundAlpha: foregroundAlphaFields[name].checked,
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

function outputPreset() {
  return fields.format.value === 'emoji' ? emojiPreset : undefined;
}

function usesAutoStretch(layoutMode) {
  return layoutMode === 'image' && fields.stretchAuto.checked;
}

function readDesign(preset) {
  const layoutMode = preset?.layoutMode ?? fields.layoutMode.value;
  const paddingMode = fields.paddingMode.value;
  const shadow = readEffect('shadow');
  if (shadow) {
    shadow.offsetX = readNumber('shadowOffsetX');
    shadow.offsetY = readNumber('shadowOffsetY');
  }
  return {
    text: fields.text.value,
    decorations: readDecorations(),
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
    stretch: usesAutoStretch(layoutMode) ? null : readNumber('stretch') / 100,
    foreground: paints.read('foreground'),
    foregroundComposite: compositeFields.foreground.value,
    background: paints.read('background'),
    outline: readEffect('outline'),
    shadow,
    font: fonts.get(fields.source.value) ?? { family: fields.system.value, css: '' },
    width: preset?.width ?? (layoutMode === 'font' ? undefined : Math.round(readNumber('width'))),
    height: preset?.height ?? (layoutMode === 'font' ? undefined : Math.round(readNumber('height'))),
    padding: layoutMode === 'both' || paddingMode === 'none' ? undefined : readPadding(paddingMode),
  };
}

function render(syncZoom = false, centerPreview = false) {
  const preset = outputPreset();
  const design = readDesign(preset);
  const geometry = layoutLogo(design);
  const { width, height, fontSize, scale, scaleX } = geometry;
  const dimensions = width + ' × ' + height + ' px';
  if (dimensionsOutput.value !== dimensions) dimensionsOutput.value = dimensions;
  layoutWidth.value = width;
  layoutHeight.value = height;
  layoutFontSize.value = Number((fontSize * scale).toPrecision(4));
  if (design.stretch === null) {
    layoutStretch.value = Number((100 * scaleX / scale).toPrecision(4));
  }

  const offsetX = centerPreview ? 0 : viewport.scrollLeft - previewCenterX;
  const offsetY = centerPreview ? 0 : viewport.scrollTop - previewCenterY;
  const fitting = manualZoom === null;
  fitButton.setAttribute('aria-pressed', String(fitting));
  const viewportStyle = getComputedStyle(viewport);
  const gutter = parseFloat(viewportStyle.getPropertyValue('--preview-gutter')) * 2;
  const fitHeight = viewport.clientHeight - parseFloat(viewportStyle.paddingTop) - parseFloat(viewportStyle.paddingBottom);
  const fit = Math.min(
    Math.max(1, viewport.clientWidth - gutter) / width,
    Math.max(1, fitHeight - gutter) / height,
  );
  maxZoom = 100 * 10_000_000 / Math.max(width, height);
  displayedZoom = fitting ? fit * 100 : Math.min(manualZoom, maxZoom);
  const displayWidth = width * displayedZoom / 100;
  const displayHeight = height * displayedZoom / 100;
  artboard.style.width = Math.max(1, displayWidth) + 'px';
  artboard.style.height = Math.max(1, displayHeight) + 'px';
  previewCenterX = (viewport.scrollWidth - viewport.clientWidth) / 2;
  previewCenterY = (viewport.scrollHeight - viewport.clientHeight) / 2;
  viewport.scrollTo(previewCenterX + offsetX, previewCenterY + offsetY);
  zoomSlider.valueAsNumber = displayedZoom;
  updateSliderProgress(zoomSlider);
  if (syncZoom || document.activeElement !== zoomInput) {
    zoomInput.value = zoomText();
  }

  const displaySide = Math.max(displayWidth, displayHeight);
  const sampleRatio = preset ? preset.width * preset.rasterScale / displaySide : 0;
  const pixelRatio = Math.min(Math.max(devicePixelRatio || 1, sampleRatio), 1800 / displaySide);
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

function refreshPreview() {
  report(exportStatus, '');
  report(status, '');
  scheduleRender();
}

function refreshSource() {
  const source = fields.source.value;
  for (const type of ['system', 'file', 'url']) {
    find(type + '-panel').hidden = source !== type;
  }
  const font = fonts.get(source);
  const localFont = fonts.get('system');
  fontPicker.setSelection(localFont?.source.selection ?? fields.system.value,
    localFont?.label ?? fields.system.selectedOptions[0].textContent);
  const label = font?.label ?? fields.system.selectedOptions[0].textContent;
  report(fontStatus, source === 'system' ? '' : '使用中  ' + label);
}

function cancelFontLoad() {
  pendingFont?.abort();
  pendingFont = undefined;
  updateExportButtons();
}

function selectSystemFont(option) {
  if (option.font) {
    if (fonts.get('system')?.source.selection !== option.value || pendingFont) {
      selectFont({ type: 'system', font: option.font, label: option.label, value: option.value });
    }
    return;
  }

  cancelFontLoad();
  fields.system.value = option.value;
  if (fonts.has('system')) {
    fonts = new Map(fonts);
    fonts.delete('system');
  }
  refreshSource();
  recordEdit(fields.system);
  refreshPreview();
}

async function selectFont(source) {
  cancelFontLoad();
  const request = new AbortController();
  pendingFont = request;
  updateExportButtons();
  report(fontStatus, 'フォントを読み込み中…');

  try {
    const font = await loadLogoFont({ ...source, signal: request.signal });
    if (pendingFont !== request) {
      releaseLogoFont(font);
      return;
    }
    fonts = new Map(fonts);
    fonts.set(source.type, font);
    refreshSource();
    recordEdit(source.type === 'system' ? fields.system : 'font:' + source.type);
    scheduleRender();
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
      updateExportButtons();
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
  const panel = controls.parentElement;
  const summary = panel.querySelector('summary');
  if (!enabled || controls.disabled) panel.open = enabled;
  summary.tabIndex = enabled ? 0 : -1;
  controls.hidden = !enabled;
  controls.disabled = !enabled;
}

function refreshLayoutControls() {
  const preset = outputPreset();
  const fixedImageSize = Boolean(preset);
  if (fixedImageSize) {
    manualLayoutMode ??= fields.layoutMode.value;
    fields.layoutMode.value = preset.layoutMode;
  } else if (manualLayoutMode !== undefined) {
    fields.layoutMode.value = manualLayoutMode;
    manualLayoutMode = undefined;
  }
  for (const option of fields.layoutMode) option.disabled = fixedImageSize;
  const mode = fields.layoutMode.value;
  const derivedImageSize = fixedImageSize || mode === 'font';
  const autoFontSize = mode === 'image';
  const imageFields = find('image-size-fields');
  imageFields.disabled = derivedImageSize;
  imageFields.hidden = derivedImageSize;
  fields.fontSize.disabled = autoFontSize;
  find('font-size-field').hidden = autoFontSize;
  find('auto-font-size').hidden = !autoFontSize;
  find('auto-image-size').hidden = !derivedImageSize;
  const sizeLabel = fixedImageSize ? '固定' : '自動';
  find('width-size-label').textContent = sizeLabel;
  find('height-size-label').textContent = sizeLabel;
  const autoStretch = usesAutoStretch(mode);
  fields.stretchAuto.closest('label').hidden = !autoFontSize;
  find('manual-stretch').hidden = fields.stretch.disabled = autoStretch;
  find('auto-stretch').hidden = !autoStretch;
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

function refreshDecorationControls({ toggle, options, customColor, color, 'color-mode': colorMode, hex }) {
  options.hidden = options.disabled = !toggle.checked;
  customColor.hidden = customColor.disabled = colorMode.value === 'foreground';
  hex.value = color.value.toUpperCase();
}

function refreshEditor() {
  editorSliders.forEach(updateSliderProgress);
  textEffects.forEach(refreshEffectControls);
  decorationControls.forEach(refreshDecorationControls);
  refreshLayoutControls();
  refreshPaddingControls();
  refreshSource();
  refreshPreview();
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
  const checkbox = fields[name + 'Enabled'];
  checkbox.addEventListener('input', () => refreshEffectControls(name));
  checkbox.closest('summary').addEventListener('click', (event) => {
    if (!checkbox.checked && !event.target.closest('.checkbox-label')) event.preventDefault();
  });
}

enableNumberSliders(field => pairedNumbers.has(field.id) || field.matches('.stop-position'));

for (const slider of editorSliders) {
  const number = find(slider.dataset.target);
  bindRangeWheel(slider);
  slider.addEventListener('input', () => {
    number.value = slider.value;
    updateSliderProgress(slider);
  });
  number.addEventListener('input', () => {
    if (!Number.isFinite(number.valueAsNumber)) return;
    slider.value = number.value;
    updateSliderProgress(slider);
  });
}

for (const controls of decorationControls) {
  const { toggle, color, 'color-mode': colorMode, hex } = controls;
  toggle.addEventListener('input', () => refreshDecorationControls(controls));
  colorMode.addEventListener('input', () => refreshDecorationControls(controls));
  color.addEventListener('input', () => { hex.value = color.value.toUpperCase(); });
  hex.addEventListener('input', () => {
    if (hex.validity.valid) color.value = hex.value;
  });
}

form.addEventListener('input', (event) => {
  const field = event.target;
  if (field === fontSearch) return;
  if (field.name === 'layoutMode' || field.name === 'format' || field === fields.stretchAuto) {
    refreshLayoutControls();
  }
  if (field.name === 'paddingMode') changePaddingMode();
  if (field.name === 'source') {
    cancelFontLoad();
    refreshSource();
  }
  if (editableFields.includes(field) || field.dataset.setting === 'hex') {
    const control = field.dataset.target ? find(field.dataset.target) : field;
    const item = field.type === 'radio' ? field.name : field.closest('[data-custom-color]') ?? control;
    const continuous = field.matches('textarea, input[type="text"], input[type="number"], input[type="range"]');
    recordEdit(item, continuous ? field : undefined);
  }
  refreshPreview();
});

form.addEventListener('change', finishEdit);
form.addEventListener('focusout', finishEdit);
function editingFontSearch(event) {
  return event.target === fontSearch && fontSearch.getAttribute('aria-expanded') === 'true';
}

form.addEventListener('beforeinput', (event) => {
  if (!event.cancelable || event.isComposing || editingFontSearch(event)) return;
  if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
  event.preventDefault();
  if (!paintDialog.open && form.contains(document.activeElement)) {
    moveHistory(event.inputType === 'historyUndo' ? -1 : 1);
  }
});

undoButton.addEventListener('click', () => moveHistory(-1));
redoButton.addEventListener('click', () => moveHistory(1));
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return;
  if ((!event.ctrlKey && !event.metaKey) || paintDialog.open) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && (key === 's' || key === 'n')) {
    event.preventDefault();
    if (!event.repeat && !form.inert) (key === 's' ? saveButton : resetButton).click();
    return;
  }

  if (editingFontSearch(event)) return;
  if (!form.contains(event.target) && event.target.matches?.('input, textarea, [contenteditable]')) return;
  if (key !== 'z' && (key !== 'y' || event.shiftKey)) return;
  event.preventDefault();
  moveHistory(key === 'y' || event.shiftKey ? 1 : -1);
});

function setInspectorOpen(open) {
  const label = open ? '設定を隠す' : '設定を表示';
  inspector.hidden = !open;
  inspectorToggle.setAttribute('aria-expanded', String(open));
  inspectorToggle.setAttribute('aria-label', label);
  inspectorToggle.dataset.tooltip = label;
}

inspectorToggle.addEventListener('click', () => {
  const open = inspector.hidden;
  if (!open && inspector.contains(document.activeElement)) inspectorToggle.focus();
  if (!open && inspector.contains(tooltipTarget)) hideTooltip();
  setInspectorOpen(open);
  writePreference('inspector-open', open);
});

form.addEventListener('invalid', (event) => {
  if (inspector.hidden) setInspectorOpen(true);
  for (let panel = event.target.closest('details'); panel; panel = panel.parentElement.closest('details')) {
    panel.open = true;
  }
}, { capture: true });

function zoomText() {
  return String(manualZoom === null ? Number(displayedZoom.toPrecision(4)) : displayedZoom);
}

function setZoom(percent) {
  if (manualZoom !== percent) {
    manualZoom = percent;
    writePreference('zoom', manualZoom);
  }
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
      writePreference('zoom', manualZoom);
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

bindRangeWheel(zoomSlider);
bindWheelStep(zoomInput, direction => {
  const value = Number(zoomInput.value);
  const current = value >= minZoom && value <= maxZoom ? value : displayedZoom;
  const step = current < 1 || (current === 1 && direction < 0) ? 0.1 : 1;
  const next = Math.min(maxZoom, Math.max(minZoom, stepSliderValue(current, direction, step)));
  if (next !== current) setZoom(next);
});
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
fitButton.addEventListener('click', () => setZoom(null));
viewport.addEventListener('dblclick', () => {
  const centered = Math.abs(viewport.scrollLeft - previewCenterX) < 1 &&
    Math.abs(viewport.scrollTop - previewCenterY) < 1;
  setZoom(manualZoom === null && centered ? 100 : null);
});
resetButton.addEventListener('click', () => {
  cancelFontLoad();
  fonts = noCustomFonts;
  manualLayoutMode = undefined;
  form.reset();
  for (const field of Object.values(compositeFields)) field.value = 'blend';
  paints.reset();
  refreshEditor();
  recordEdit();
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

function encodeRaster(design, geometry, type, rasterScale = 1) {
  const output = document.createElement('canvas');
  output.width = geometry.width;
  output.height = geometry.height;
  if (rasterScale === 1) {
    drawLogo(output, design, geometry);
  } else {
    const sample = document.createElement('canvas');
    sample.width = output.width * rasterScale;
    sample.height = output.height * rasterScale;
    drawLogo(sample, design, geometry);
    const ctx = output.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sample, 0, 0, output.width, output.height);
  }
  return new Promise((resolve, reject) => {
    output.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Image data is unavailable.'));
    }, type, 1);
  });
}

async function writeClipboardImage(type, image) {
  return navigator.clipboard.write([new ClipboardItem({ [type]: image })]);
}

async function exportImage(action) {
  if (saveButton.disabled) return;

  const copying = action === 'copy';
  report(exportStatus, '');
  if (copying && (typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem !== 'function')) {
    report(status, 'この環境では画像をコピーできません。ダウンロードを使用してください。', true);
    return;
  }

  const preset = outputPreset();
  const design = readDesign(preset);
  const geometry = layoutLogo(design);
  const format = copying ? 'png' : preset?.format ?? fields.format.value;
  const rasterType = format === 'svg' ? null : 'image/' + format;
  const maxSide = format === 'webp' ? 16383 : 16384;
  const { width, height } = geometry;
  let sizeError;
  if (!rasterType && (width > Number(fields.width.max) || height > Number(fields.height.max))) {
    sizeError = 'SVG は各辺 1,000,000 px 以下で保存できます。';
  } else if (rasterType && (width > maxSide || height > maxSide || width * height > 32_000_000)) {
    const label = format === 'webp' ? 'WebP' : 'PNG';
    const verb = copying ? 'コピー' : '保存';
    sizeError = label + ' は各辺 ' + maxSide.toLocaleString('ja-JP') + ' px 以下、合計 3,200 万画素以下で' + verb + 'できます。';
  }
  if (sizeError) {
    report(exportStatus, sizeError, true);
    report(status, sizeError, true);
    return;
  }

  exporting = true;
  updateExportButtons();
  report(status, '画像を作成中…');
  try {
    if (copying) {
      const image = Promise.resolve().then(() => encodeRaster(design, geometry, rasterType, preset?.rasterScale));
      await Promise.all([image, writeClipboardImage(rasterType, image)]);
      report(status, '画像をクリップボードにコピーしました。');
      return;
    }

    const blob = rasterType
      ? await encodeRaster(design, geometry, rasterType, preset?.rasterScale)
      : new Blob([createLogoSvg(design, geometry)], { type: 'image/svg+xml;charset=utf-8' });
    if (rasterType && blob.type !== rasterType) {
      report(status, 'このブラウザーでは WebP で保存できません。PNG または SVG を選んでください。', true);
      return;
    }
    const prefix = design.text
      .replace(/\r\n?|\n/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .replace(/^[ .]+|[ .]+$/g, '') || 'fontologo';
    const filename = prefix + '-' + width + 'x' + height + '.' + format;
    download(blob, filename);
    report(status, filename + ' を保存しました。');
  } catch (error) {
    console.warn('Export failed', error);
    const message = copying
      ? '画像をコピーできませんでした。再試行するか、ダウンロードしてください。'
      : '画像を作成できませんでした。出力サイズを小さくして再試行してください。';
    report(status, message, true);
  } finally {
    exporting = false;
    updateExportButtons();
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  exportImage('download');
});

copyButton.addEventListener('click', () => {
  if (form.reportValidity()) exportImage('copy');
});

const editingAreas = [form, viewport.closest('.preview'), resetButton.parentElement];
editingAreas.forEach(area => { area.inert = true; });
setInspectorOpen(readPreference('inspector-open') !== false);
restorePreferences();
try {
  const { saved, write } = await openAssets();
  writeAssets = write;
  await restoreAssets(saved);
} catch (error) {
  console.warn('Could not restore editor settings', error);
}
savedPaints = paints.snapshot();
savedFonts = fonts;
refreshEditor();
restorePanels();
history.push(captureEdit());
updateHistoryButtons();
editingAreas.forEach(area => { area.inert = false; });
new ResizeObserver(scheduleRender).observe(viewport);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('./sw.js', import.meta.url)).catch((error) => {
    console.warn('Service worker registration failed', error);
  });
}
