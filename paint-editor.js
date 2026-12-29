import { defaultPatternCoverage, gradientStops, patternBaseRotation, svgPattern } from './paint.js?v=18';
import { bindWheelStep } from './slider.js?v=10';

const rainbowColors = {
  '赤': '#E73946',
  'オレンジ': '#FF852C',
  '黄': '#FFE05A',
  '緑': '#35AD64',
  '水色': '#28B7E4',
  '青': '#4C54D6',
  '紫': '#A347C5',
};
const solidPresets = [['白', '#FFFFFF'], ['黒', '#000000'], ...Object.entries(rainbowColors)];
const rainbowPalette = Object.values(rainbowColors);
const gradientPresets = {
  pair: gradientPaint(['#3158D4', '#E44B87']),
  rainbow: gradientPaint(rainbowPalette),
};
const hueWheelPreset = {
  ...gradientPresets.rainbow,
  gradientType: 'conic',
  angle: 0,
};

function gradientPaint(colors) {
  return {
    kind: 'gradient',
    angle: 90,
    stops: colors.map((hex, index) => ({
      hex,
      alpha: 1,
      position: Math.round(index * 10_000 / (colors.length - 1)) / 10_000,
    })),
  };
}

function swatchBackground(paint) {
  const color = ({ hex, alpha }) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0');
  switch (paint.kind) {
    case 'solid':
      return color(paint);
    case 'gradient': {
      const stops = gradientStops(paint).map(stop => color(stop) + ' ' + (stop.position * 100) + '%').join(', ');
      switch (paint.gradientType) {
        case 'radial':
          return `radial-gradient(circle farthest-corner, ${stops})`;
        case 'conic':
          return `conic-gradient(from ${paint.angle}deg, ${stops})`;
        default:
          return `linear-gradient(${paint.angle}deg, ${stops})`;
      }
    }
    case 'pattern': {
      const size = Math.sqrt(8 * paint.size);
      const swatch = `<svg xmlns="http://www.w3.org/2000/svg">${svgPattern(paint, 'swatch', 0, 0, size)}<rect width="100%" height="100%" fill="url(#swatch)"/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(swatch)}") 0 0 / 100% 100% no-repeat`;
    }
    case 'image':
      return paint.underlay.enabled ? color({ hex: paint.underlay.hex, alpha: paint.alpha }) : 'transparent';
  }
}

function updateSwatch(swatch, paint) {
  swatch.style.background = swatchBackground(paint);
  const hasImage = paint.kind === 'image' && Boolean(paint.image);
  swatch.classList.toggle('paint-image-swatch', hasImage);
  if (!hasImage) {
    swatch.replaceChildren();
    return;
  }
  const thumbnail = swatch.firstElementChild ?? swatch.appendChild(new Image());
  if (thumbnail.src !== paint.src) {
    thumbnail.alt = '';
    thumbnail.src = paint.src;
  }
  const aspect = paint.image.naturalWidth / paint.image.naturalHeight;
  const stretch = (paint.stretch ?? 100) / 100;
  const width = paint.zoom * stretch * 100;
  thumbnail.style.width = `max(${width}%, ${width * aspect}cqh)`;
  thumbnail.style.aspectRatio = aspect * stretch;
  thumbnail.style.left = (0.5 + paint.x) * 100 + '%';
  thumbnail.style.top = (0.5 + paint.y) * 100 + '%';
  thumbnail.style.opacity = paint.alpha;
  thumbnail.style.setProperty('--image-rotation', (paint.rotation ?? 0) + 'deg');
}

function readNumber(input) {
  if (!Number.isFinite(input.valueAsNumber)) return Number(input.defaultValue);
  return Math.min(Number(input.max), Math.max(Number(input.min), input.valueAsNumber));
}

function linkColor(picker, hex) {
  picker.addEventListener('input', () => { hex.value = picker.value.toUpperCase(); });
  hex.addEventListener('input', () => {
    if (hex.validity.valid) picker.value = hex.value;
  });
}

function readColor(picker, hex) {
  return (hex.validity.valid ? hex.value : picker.value).toUpperCase();
}

function samePaint(a, b) {
  const settings = paint => JSON.stringify({ ...paint, src: undefined, image: undefined });
  return a === b || (a.src === b.src && settings(a) === settings(b));
}

async function decodeImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

async function loadImage(blob, name) {
  const url = URL.createObjectURL(blob);
  try {
    const source = await decodeImage(url);
    const { naturalWidth: width, naturalHeight: height } = source;
    if (!width || !height) throw new Error('Empty image');
    const scale = Math.min(1, 16384 / width, 16384 / height, Math.sqrt(32_000_000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const src = canvas.toDataURL('image/png');
    return { name, src, image: await decodeImage(src) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const clipboardImageName = 'クリップボードの画像';

async function loadClipboardImage() {
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = item.types.find(type => type.startsWith('image/'));
    if (type) return loadImage(await item.getType(type), clipboardImageName);
  }
  throw new Error('Clipboard does not contain an image');
}

async function loadUrlImage(value) {
  let url;
  try {
    url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid image URL');
    }
  } catch {
    throw new Error('HTTP または HTTPS の画像 URL を入力してください。');
  }
  try {
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error('Image request failed');
    const name = url.pathname.split('/').pop() || url.hostname;
    return await loadImage(await response.blob(), name);
  } catch {
    throw new Error('URL から画像を読み込めませんでした。画像の URL と配信元の CORS 設定を確認してください。');
  }
}

export function createPaintEditor({ compositeFields, foregroundAlphaFields }, onApply) {
  const find = id => document.getElementById(id);
  const dialog = find('paint-dialog');
  const form = find('paint-form');
  const title = find('paint-title');
  const preview = dialog.querySelector('.paint-preview span');
  const options = [...form.querySelectorAll('[data-kind]')];
  const submit = form.querySelector('[type="submit"]');
  const compositeRow = find('paint-composite-row');
  const composite = find('paint-composite');
  const linkForegroundAlpha = find('paint-link-foreground-alpha');
  const solidPicker = find('solid-picker');
  const solidHex = find('solid-hex');
  const solidAlpha = find('solid-alpha');
  const gradientType = find('gradient-type');
  const angle = find('paint-angle');
  const angleRow = find('paint-angle-row');
  const angleLabel = find('paint-angle-label');
  const gradientOpacity = find('gradient-opacity');
  const smoothSeam = find('gradient-smooth-seam');
  const rainbowSwatch = dialog.querySelector('[data-preset="rainbow"] .paint-swatch span');
  const stopSlider = find('paint-stop-slider');
  const stopThumbs = new WeakMap();
  const list = find('paint-stops');
  const body = list.closest('.paint-body');
  const add = find('paint-add');
  const template = find('paint-stop-template');
  const patternType = find('pattern-type');
  const patternAngle = find('pattern-angle');
  const patternSize = find('pattern-size');
  const patternCoverage = find('pattern-coverage');
  const patternStretch = find('pattern-stretch');
  const patternBlur = find('pattern-blur');
  const patternBase = find('pattern-base');
  const patternBaseHex = find('pattern-base-hex');
  const patternBaseAlpha = find('pattern-base-alpha');
  const patternInk = find('pattern-ink');
  const patternInkHex = find('pattern-ink-hex');
  const patternInkAlpha = find('pattern-ink-alpha');
  const fileInput = find('paint-file');
  const urlInput = find('paint-url');
  const imageStatus = find('paint-image-status');
  const imageAlpha = find('image-alpha');
  const imageX = find('image-x');
  const imageY = find('image-y');
  const imageZoom = find('image-zoom');
  const imageStretch = find('image-stretch');
  const imageRotation = find('image-rotation');
  const imageBase = find('image-base');
  const imageBaseHex = find('image-base-hex');
  const imageBackgroundEnabled = find('image-background-enabled');
  const imageBaseControls = find('image-base-controls');
  const buttons = [...document.querySelectorAll('[data-paint]')];
  const defaults = new Map(buttons.map(button => [button.dataset.paint, {
    kind: 'solid', hex: button.dataset.hex, alpha: Number(button.dataset.alpha) / 100,
  }]));
  let paintByTarget = new Map();
  let target;
  let gradientDraft;
  let imageDraft;
  let pendingImage;
  let stopDrag;

  function updateButton(button, paint) {
    const value = button.querySelector('.paint-value');
    switch (paint.kind) {
      case 'gradient': {
        const opacity = Number((paint.opacity ?? 100).toFixed(3));
        value.textContent = `${paint.stops.length}色 · ${opacity}%`;
        break;
      }
      case 'pattern': {
        const type = [...patternType.options].find(option => option.value === paint.pattern);
        value.textContent = `${type?.label ?? '模様'} · ${paint.size}px`;
        break;
      }
      default: {
        const percent = Number((paint.alpha * 100).toFixed(3)) + '%';
        value.textContent = (paint.kind === 'solid' ? paint.hex : '画像') + ' · ' + percent;
      }
    }
    updateSwatch(button.querySelector('.paint-swatch span'), paint);
  }

  function restore(paints) {
    for (const button of buttons) {
      const paint = paints.get(button.dataset.paint);
      if (paint !== paintByTarget.get(button.dataset.paint)) updateButton(button, paint);
    }
    paintByTarget = paints;
  }

  function reset() {
    if ([...defaults].some(([name, paint]) => !samePaint(paint, paintByTarget.get(name)))) restore(defaults);
  }

  async function fromStorage(saved) {
    const entries = await Promise.all([...defaults].map(async ([name, fallback]) => {
      const paint = saved.get(name);
      try {
        if (paint?.kind === 'image' && paint.src?.startsWith('data:image/png;base64,')) {
          return [name, {
            ...paint,
            image: await decodeImage(paint.src),
            stretch: paint.stretch ?? Number(imageStretch.defaultValue),
            rotation: paint.rotation ?? 0,
            underlay: {
              hex: paint.underlay?.hex ?? imageBase.defaultValue,
              enabled: paint.underlay?.enabled ?? true,
            },
          }];
        }
        if (paint?.kind === 'pattern') {
          const wasDiamond = paint.pattern === 'diamond';
          const { alpha = 1, baseAlpha = 1, inkAlpha = 1,
            coverage = wasDiamond ? 32 : defaultPatternCoverage[paint.pattern],
            angle: savedAngle = 0, stretch = 100, blur = 0, pattern: savedPattern, ...style } = paint;
          const pattern = wasDiamond ? 'checker' : savedPattern;
          let angle = savedAngle;
          if (wasDiamond) {
            angle -= patternBaseRotation(pattern);
            if (angle < -180) angle += 360;
          }
          return [name, { ...style, pattern, baseAlpha: baseAlpha * alpha, inkAlpha: inkAlpha * alpha, coverage, angle, stretch, blur }];
        }
        if (paint?.kind === 'gradient') {
          const { kind, gradientType: type = 'linear', transparency = 0, smoothSeam = true, ...gradient } = paint;
          const opacity = gradient.opacity ?? Number((100 - transparency).toFixed(12));
          return [name, { kind, gradientType: type, ...gradient, opacity, ...(type === 'conic' ? { smoothSeam } : {}) }];
        }
        if (paint?.kind === 'solid') return [name, paint];
      } catch (error) {
        console.warn('Could not restore image paint', error);
      }
      return [name, fallback];
    }));
    return new Map(entries);
  }

  function readStops() {
    return [...list.children].map(row => ({
      hex: readColor(row.querySelector('input[type="color"]'), row.querySelector('.stop-hex')),
      position: readNumber(row.querySelector('.stop-position')) / 100,
      alpha: readNumber(row.querySelector('.stop-alpha')) / 100,
    }));
  }

  function readDraft() {
    const kind = form.elements.kind.value;
    switch (kind) {
      case 'solid':
        return { kind, hex: readColor(solidPicker, solidHex), alpha: readNumber(solidAlpha) / 100 };
      case 'gradient':
        return {
          kind,
          gradientType: gradientType.value,
          angle: readNumber(angle),
          stops: readStops(),
          opacity: readNumber(gradientOpacity),
          ...(gradientType.value === 'conic' ? { smoothSeam: smoothSeam.checked } : {}),
        };
      case 'pattern':
        return {
          kind,
          pattern: patternType.value,
          size: readNumber(patternSize),
          colors: [patternBase.value, patternInk.value],
          baseAlpha: readNumber(patternBaseAlpha) / 100,
          inkAlpha: readNumber(patternInkAlpha) / 100,
          coverage: readNumber(patternCoverage),
          angle: readNumber(patternAngle),
          stretch: readNumber(patternStretch),
          blur: readNumber(patternBlur),
        };
      case 'image':
        return {
          ...imageDraft,
          kind,
          alpha: readNumber(imageAlpha) / 100,
          x: readNumber(imageX) / 100,
          y: readNumber(imageY) / 100,
          zoom: readNumber(imageZoom) / 100,
          stretch: readNumber(imageStretch),
          rotation: readNumber(imageRotation),
          underlay: { hex: imageBase.value, enabled: imageBackgroundEnabled.checked },
        };
    }
  }

  function refreshPreview() {
    const paint = readDraft();
    if (paint.kind === 'gradient') {
      angleRow.hidden = angle.disabled = paint.gradientType === 'radial';
      angleLabel.textContent = paint.gradientType === 'conic' ? '開始角度' : '向き';
      smoothSeam.parentElement.hidden = smoothSeam.disabled = paint.gradientType !== 'conic';
      stopSlider.style.setProperty('--stop-gradient', swatchBackground({ ...paint, gradientType: 'linear', angle: 90 }));
      for (const [index, stop] of paint.stops.entries()) {
        const thumb = stopSlider.children[index];
        const percent = Number((stop.position * 100).toFixed(8));
        const value = percent + '%';
        thumb.style.left = value;
        thumb.style.backgroundColor = stop.hex;
        thumb.setAttribute('aria-valuenow', percent);
        thumb.setAttribute('aria-valuetext', value);
        if (thumb.dataset.tooltip !== value) thumb.dataset.tooltip = value;
      }
    }
    updateSwatch(preview, paint);
    submit.disabled = paint.kind === 'image' && (!imageDraft || Boolean(pendingImage));
  }

  function refreshKind() {
    for (const panel of options) {
      panel.hidden = panel.disabled = panel.dataset.kind !== form.elements.kind.value;
    }
    refreshPreview();
  }

  function refreshStops() {
    const minimum = list.children.length === 2;
    const rows = [...list.children];
    rows.forEach((row, index) => {
      const number = index + 1;
      row.querySelector('legend').textContent = '色 ' + number;
      row.querySelector('input[type="color"]').setAttribute('aria-label', '色 ' + number + ' を選択');
      row.querySelector('.stop-hex').setAttribute('aria-label', '色 ' + number + ' の16進数');
      row.querySelector('.paint-reorder').setAttribute('aria-label', '色 ' + number + ' を並べ替え');
      const remove = row.querySelector('.paint-remove');
      remove.setAttribute('aria-label', '色 ' + number + ' を削除');
      remove.disabled = minimum;
      stopThumbs.get(row).setAttribute('aria-label', '色 ' + number + ' の位置');
    });
    stopSlider.replaceChildren(...rows.map(row => stopThumbs.get(row)));
  }

  function createStopThumb(position) {
    const thumb = document.createElement('div');
    thumb.className = 'paint-stop-thumb';
    thumb.tabIndex = 0;
    thumb.setAttribute('role', 'slider');
    thumb.setAttribute('aria-valuemin', '0');
    thumb.setAttribute('aria-valuemax', '100');
    let pointerId;
    let grabOffset;

    function setPosition(value) {
      position.value = Math.min(100, Math.max(0, Number(value.toFixed(8))));
      refreshPreview();
    }

    thumb.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointerId !== undefined) return;
      const { left, width } = thumb.getBoundingClientRect();
      grabOffset = event.clientX - (left + width / 2);
      pointerId = event.pointerId;
      event.preventDefault();
      thumb.focus({ preventScroll: true });
      thumb.setPointerCapture(pointerId);
    });
    thumb.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      const { left, width } = stopSlider.getBoundingClientRect();
      if (width) setPosition(Math.round((event.clientX - grabOffset - left) * 100 / width));
    });
    thumb.addEventListener('lostpointercapture', event => {
      if (event.pointerId === pointerId) pointerId = undefined;
    });
    bindWheelStep(thumb, direction => setPosition(readNumber(position) + direction));
    thumb.addEventListener('keydown', event => {
      const value = readNumber(position);
      const moves = {
        ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1,
        PageDown: value - 10, PageUp: value + 10, Home: 0, End: 100,
      };
      if (!Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      setPosition(moves[event.key]);
    });
    return thumb;
  }

  function moveStop(row, before) {
    if (before === row || before === row.nextElementSibling) return;
    const positions = [...list.querySelectorAll('.stop-position')].map(field => field.value);
    list.insertBefore(row, before);
    list.querySelectorAll('.stop-position').forEach((field, index) => { field.value = positions[index]; });
    refreshStops();
    refreshPreview();
    row.querySelector('.paint-reorder').focus();
  }

  function updateStopDrop(drag) {
    drag.marker?.removeAttribute('data-drop');
    drag.marker = undefined;
    const rows = [...list.children];
    drag.before = rows.find(row => {
      const { top, height } = row.getBoundingClientRect();
      return drag.y + drag.centerOffset < top + height / 2;
    }) ?? null;
    if (drag.before === drag.row || drag.before === drag.row.nextElementSibling) return;
    drag.marker = drag.before ?? list.lastElementChild;
    drag.marker.dataset.drop = drag.before ? 'before' : 'after';
  }

  function scrollStopDrag(drag) {
    const { top, bottom } = body.getBoundingClientRect();
    const step = Math.min(0, drag.y - top - 32) + Math.max(0, drag.y - bottom + 32);
    const previous = body.scrollTop;
    if (step) body.scrollTop += Math.max(-16, Math.min(16, step / 2));
    if (body.scrollTop !== previous) updateStopDrop(drag);
    drag.frame = requestAnimationFrame(() => scrollStopDrag(drag));
  }

  function endStopDrag() {
    if (!stopDrag) return;
    const { pointerId, row, marker, frame } = stopDrag;
    stopDrag = undefined;
    cancelAnimationFrame(frame);
    marker?.removeAttribute('data-drop');
    row.classList.remove('is-dragging');
    if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
  }

  function addStop(stop) {
    const row = template.content.firstElementChild.cloneNode(true);
    const picker = row.querySelector('input[type="color"]');
    const hex = row.querySelector('.stop-hex');
    const position = row.querySelector('.stop-position');
    const alpha = row.querySelector('.stop-alpha');
    picker.value = hex.value = stop.hex;
    position.defaultValue = Number((stop.position * 100).toFixed(8));
    alpha.defaultValue = Number((stop.alpha * 100).toFixed(8));
    linkColor(picker, hex);
    stopThumbs.set(row, createStopThumb(position));
    row.querySelector('.paint-remove').addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      refreshStops();
      refreshPreview();
      next.querySelector('.stop-hex').focus();
    });
    list.append(row);
    return hex;
  }

  function loadStops(stops) {
    endStopDrag();
    list.replaceChildren();
    stops.forEach(addStop);
    refreshStops();
  }

  function updateRainbowSwatch() {
    updateSwatch(rainbowSwatch, gradientDraft.conic ? hueWheelPreset : gradientPresets.rainbow);
  }

  function showImageStatus(message, error = false) {
    imageStatus.textContent = message;
    imageStatus.dataset.error = String(error);
  }

  async function importImage(request, failureMessage) {
    pendingImage = request;
    showImageStatus('画像を読み込み中…');
    refreshPreview();
    try {
      const image = await request;
      if (pendingImage !== request || !dialog.open) return;
      imageDraft = image;
      showImageStatus(image.name);
    } catch (error) {
      if (pendingImage !== request || !dialog.open) return;
      const current = imageDraft ? '使用中の画像は「' + imageDraft.name + '」です。' : '';
      showImageStatus((failureMessage ?? error.message) + current, true);
    } finally {
      if (pendingImage === request && dialog.open) {
        pendingImage = undefined;
        refreshPreview();
      }
    }
  }

  function updateImageBaseInputs() {
    const disabled = !imageBackgroundEnabled.checked;
    imageBaseControls.hidden = imageBase.disabled = imageBaseHex.disabled = disabled;
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      target = button;
      title.textContent = find(button.dataset.paint + '-paint-label').textContent;
      const paint = paintByTarget.get(button.dataset.paint);
      const compositeField = compositeFields[button.dataset.paint];
      compositeRow.hidden = composite.disabled = !compositeField;
      composite.checked = compositeField?.value !== 'cutout';
      const foregroundAlphaField = foregroundAlphaFields[button.dataset.paint];
      linkForegroundAlpha.parentElement.hidden = linkForegroundAlpha.disabled = !foregroundAlphaField;
      linkForegroundAlpha.checked = foregroundAlphaField?.checked ?? false;
      const hex = button.dataset.hex;
      const solid = paint.kind === 'solid' ? paint : { hex, alpha: Number(button.dataset.alpha) / 100 };
      const pattern = paint.kind === 'pattern' ? paint : {
        pattern: 'stripes', size: 32, colors: ['#FFFFFF', '#3158D4'], baseAlpha: 1, inkAlpha: 1,
        coverage: defaultPatternCoverage.stripes, angle: 0, blur: 0,
      };
      solidPicker.value = solidHex.value = solid.hex;
      solidAlpha.value = solid.alpha * 100;
      const [first, second] = gradientPresets.pair.stops;
      const gradient = paint.kind === 'gradient' ? paint
        : gradientPaint([solid.hex, solid.hex === second.hex ? first.hex : second.hex]);
      const conic = gradient.gradientType === 'conic';
      gradientDraft = {
        conic,
        alternate: conic ? { stops: gradient.stops, angle: angle.defaultValue } : hueWheelPreset,
      };
      gradientType.value = gradient.gradientType ?? 'linear';
      angle.value = gradient.angle;
      gradientOpacity.value = gradient.opacity ?? 100;
      smoothSeam.checked = gradient.smoothSeam ?? smoothSeam.defaultChecked;
      loadStops(gradient.stops);
      updateRainbowSwatch();
      patternType.value = pattern.pattern;
      patternAngle.value = pattern.angle;
      patternSize.value = pattern.size;
      patternCoverage.defaultValue = defaultPatternCoverage[pattern.pattern];
      patternCoverage.value = pattern.coverage;
      patternStretch.value = pattern.stretch ?? patternStretch.defaultValue;
      patternBlur.value = pattern.blur;
      patternBase.value = patternBaseHex.value = pattern.colors[0].toUpperCase();
      patternInk.value = patternInkHex.value = pattern.colors[1].toUpperCase();
      patternBaseAlpha.value = pattern.baseAlpha * 100;
      patternInkAlpha.value = pattern.inkAlpha * 100;
      imageDraft = paint.kind === 'image' ? paint : undefined;
      pendingImage = undefined;
      fileInput.value = '';
      urlInput.value = '';
      imageAlpha.value = (imageDraft?.alpha ?? 1) * 100;
      imageX.value = (imageDraft?.x ?? 0) * 100;
      imageY.value = (imageDraft?.y ?? 0) * 100;
      imageZoom.value = (imageDraft?.zoom ?? 1) * 100;
      imageStretch.value = imageDraft?.stretch ?? imageStretch.defaultValue;
      imageRotation.value = imageDraft?.rotation ?? 0;
      imageBase.value = imageBaseHex.value = (imageDraft?.underlay.hex ?? imageBase.defaultValue).toUpperCase();
      imageBackgroundEnabled.checked = imageDraft?.underlay.enabled ?? false;
      updateImageBaseInputs();
      showImageStatus(imageDraft?.name ?? '');
      form.elements.kind.value = paint.kind;
      refreshKind();
      dialog.showModal();
      body.scrollTop = 0;
    });
  }

  linkColor(solidPicker, solidHex);
  linkColor(patternBase, patternBaseHex);
  linkColor(patternInk, patternInkHex);
  patternType.addEventListener('input', () => {
    const usesDefault = patternCoverage.valueAsNumber === Number(patternCoverage.defaultValue);
    patternCoverage.defaultValue = defaultPatternCoverage[patternType.value];
    if (usesDefault) patternCoverage.value = patternCoverage.defaultValue;
  });
  linkColor(imageBase, imageBaseHex);
  imageBackgroundEnabled.addEventListener('input', updateImageBaseInputs);
  find('paint-transparent').addEventListener('click', () => {
    solidAlpha.value = 0;
    refreshPreview();
  });

  const solidPresetGroup = find('solid-presets');
  const solidPresetTemplate = find('solid-preset-template');
  for (const [label, hex] of solidPresets) {
    const button = solidPresetTemplate.content.firstElementChild.cloneNode(true);
    button.setAttribute('aria-label', label);
    updateSwatch(button.querySelector('.paint-swatch span'), { kind: 'solid', hex, alpha: 1 });
    button.addEventListener('click', () => {
      solidPicker.value = solidHex.value = hex;
      solidAlpha.value = 100;
      refreshPreview();
    });
    solidPresetGroup.append(button);
  }

  for (const [name, preset] of Object.entries(gradientPresets)) {
    const button = dialog.querySelector('[data-preset="' + name + '"]');
    updateSwatch(button.querySelector('.paint-swatch span'), preset);
    button.addEventListener('click', () => {
      const useHueWheel = name === 'rainbow' && gradientDraft.conic;
      if (!gradientDraft.conic) angle.value = preset.angle;
      loadStops(useHueWheel ? hueWheelPreset.stops : preset.stops);
      refreshPreview();
    });
  }

  gradientType.addEventListener('input', () => {
    const conic = gradientType.value === 'conic';
    if (conic === gradientDraft.conic) return;
    const { alternate } = gradientDraft;
    gradientDraft = { conic, alternate: { stops: readStops(), angle: readNumber(angle) } };
    angle.value = alternate.angle;
    loadStops(alternate.stops);
    updateRainbowSwatch();
  });

  list.addEventListener('keydown', event => {
    const handle = event.target.closest('.paint-reorder');
    if (!handle || stopDrag || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const row = handle.closest('.paint-stop');
    const up = event.key === 'ArrowUp';
    const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
    if (neighbor) moveStop(row, up ? neighbor : neighbor.nextElementSibling);
  });
  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.paint-reorder');
    if (!handle || event.button !== 0 || stopDrag) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    list.setPointerCapture(event.pointerId);
    const row = handle.closest('.paint-stop');
    const { top, height } = row.getBoundingClientRect();
    const startY = event.clientY;
    stopDrag = { pointerId: event.pointerId, row, startY, centerOffset: top + height / 2 - startY };
  });
  list.addEventListener('pointermove', event => {
    const drag = stopDrag;
    if (event.pointerId !== drag?.pointerId) return;
    drag.y = event.clientY;
    if (!drag.frame) {
      if (Math.abs(drag.y - drag.startY) < 4) return;
      drag.row.classList.add('is-dragging');
      drag.frame = requestAnimationFrame(() => scrollStopDrag(drag));
    }
    updateStopDrop(drag);
  });
  list.addEventListener('pointerup', event => {
    const drag = stopDrag;
    if (event.pointerId !== drag?.pointerId) return;
    endStopDrag();
    if (drag.frame) moveStop(drag.row, drag.before);
  });
  list.addEventListener('lostpointercapture', event => {
    if (event.pointerId === stopDrag?.pointerId) endStopDrag();
  });
  dialog.addEventListener('cancel', event => {
    if (!stopDrag) return;
    event.preventDefault();
    endStopDrag();
  });

  add.addEventListener('click', () => {
    const stops = readStops();
    const hex = stops[stops.length - 1].hex === '#D8ED89' ? '#3158D4' : '#D8ED89';
    const field = addStop({ hex, alpha: 1, position: 1 });
    [...list.children].forEach((row, index) => {
      const position = row.querySelector('.stop-position');
      position.value = position.defaultValue = Number((index * 100 / stops.length).toFixed(8));
    });
    refreshStops();
    refreshPreview();
    field.focus();
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    importImage(loadImage(file, file.name), '画像を読み込めませんでした。別のファイルを選んでください。');
  });
  find('paint-paste').addEventListener('click', () => {
    importImage(loadClipboardImage(),
      'クリップボードから画像を読み込めませんでした。画像をコピーして、キーボードで貼り付けてください。');
  });
  dialog.addEventListener('paste', event => {
    if (form.elements.kind.value !== 'image') return;
    const file = [...(event.clipboardData?.files ?? [])].find(file => file.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    importImage(loadImage(file, clipboardImageName),
      '貼り付けた画像を読み込めませんでした。別の画像をコピーしてください。');
  });
  const loadUrl = () => importImage(loadUrlImage(urlInput.value.trim()));
  find('paint-load-url').addEventListener('click', loadUrl);
  urlInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      loadUrl();
    }
  });
  form.addEventListener('input', event => {
    if (event.target.name === 'kind') refreshKind();
    else if (event.target !== fileInput && event.target !== urlInput) refreshPreview();
  });
  find('paint-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    endStopDrag();
    pendingImage = imageDraft = undefined;
    fileInput.value = '';
    urlInput.value = '';
    preview.style.background = '';
    preview.replaceChildren();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (submit.disabled) return;
    const name = target.dataset.paint;
    const paint = readDraft();
    const paintChanged = !samePaint(paint, paintByTarget.get(name));
    const compositeField = compositeFields[name];
    const compositeValue = composite.checked ? 'blend' : 'cutout';
    const compositeChanged = compositeField && compositeField.value !== compositeValue;
    const foregroundAlphaField = foregroundAlphaFields[name];
    const foregroundAlphaChanged = foregroundAlphaField && foregroundAlphaField.checked !== linkForegroundAlpha.checked;
    dialog.close();
    if (!paintChanged && !compositeChanged && !foregroundAlphaChanged) return;
    if (paintChanged) {
      paintByTarget = new Map(paintByTarget).set(name, paint);
      updateButton(target, paint);
    }
    if (compositeChanged) compositeField.value = compositeValue;
    if (foregroundAlphaChanged) foregroundAlphaField.checked = linkForegroundAlpha.checked;
    onApply(name);
  });
  restore(defaults);
  return {
    read: name => paintByTarget.get(name),
    snapshot: () => paintByTarget,
    fromStorage,
    restore,
    reset,
  };
}
