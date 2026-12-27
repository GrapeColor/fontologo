import { patternTile } from './paint.js?v=2';

const presets = {
  pair: ['#3158D4', '#E44B87'],
  rainbow: ['#E73946', '#FF852C', '#FFE05A', '#35AD64', '#28B7E4', '#4C54D6', '#A347C5'],
};

function gradientPaint(colors) {
  return {
    kind: 'gradient',
    angle: 180,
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
      const stops = [...paint.stops].sort((a, b) => a.position - b.position);
      return `linear-gradient(${paint.angle}deg, ${stops.map(stop => color(stop) + ' ' + (stop.position * 100) + '%').join(', ')})`;
    }
    case 'pattern': {
      const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">${patternTile(paint)}</svg>`;
      const size = Math.sqrt(8 * paint.size);
      return `url("data:image/svg+xml,${encodeURIComponent(tile)}") 0 0 / ${size}px ${size}px`;
    }
    case 'image':
      return color(paint.underlay);
  }
}

function updateSwatch(swatch, paint) {
  swatch.style.background = swatchBackground(paint);
  swatch.style.opacity = paint.kind === 'pattern' ? paint.alpha : 1;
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
  thumbnail.style.width = `max(${paint.zoom * 100}%, ${paint.zoom * aspect * 100}cqh)`;
  thumbnail.style.left = (0.5 + paint.x) * 100 + '%';
  thumbnail.style.top = (0.5 + paint.y) * 100 + '%';
  thumbnail.style.opacity = paint.alpha;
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

export function createPaintEditor(onApply) {
  const find = id => document.getElementById(id);
  const dialog = find('paint-dialog');
  const form = find('paint-form');
  const title = find('paint-title');
  const preview = dialog.querySelector('.paint-preview span');
  const options = [...form.querySelectorAll('[data-kind]')];
  const submit = form.querySelector('[type="submit"]');
  const solidPicker = find('solid-picker');
  const solidHex = find('solid-hex');
  const solidAlpha = find('solid-alpha');
  const angle = find('paint-angle');
  const angleSlider = find('paint-angle-slider');
  const list = find('paint-stops');
  const add = find('paint-add');
  const template = find('paint-stop-template');
  const patternType = find('pattern-type');
  const patternSize = find('pattern-size');
  const patternBase = find('pattern-base');
  const patternInk = find('pattern-ink');
  const patternAlpha = find('pattern-alpha');
  const fileInput = find('paint-file');
  const urlInput = find('paint-url');
  const imageStatus = find('paint-image-status');
  const imageAlpha = find('image-alpha');
  const imageX = find('image-x');
  const imageY = find('image-y');
  const imageZoom = find('image-zoom');
  const imageBase = find('image-base');
  const imageBaseAlpha = find('image-base-alpha');
  const buttons = [...document.querySelectorAll('[data-paint]')];
  const defaults = new Map(buttons.map(button => [button.dataset.paint, {
    kind: 'solid', hex: button.dataset.hex, alpha: Number(button.dataset.alpha) / 100,
  }]));
  let paintByTarget = new Map();
  let target;
  let imageDraft;
  let pendingImage;

  function updateButton(button, paint) {
    const percent = Number((paint.alpha * 100).toFixed(3)) + '%';
    const label = paint.kind === 'gradient'
      ? paint.stops.length + '色 · ' + paint.angle + '°'
      : (paint.kind === 'solid' ? paint.hex : paint.kind === 'pattern' ? '模様' : '画像') + ' · ' + percent;
    button.querySelector('.paint-value').textContent = label;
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
          return [name, { ...paint, image: await decodeImage(paint.src) }];
        }
        if (['solid', 'gradient', 'pattern'].includes(paint?.kind)) return [name, paint];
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
        return { kind, angle: readNumber(angle), stops: readStops() };
      case 'pattern':
        return {
          kind,
          pattern: patternType.value,
          size: readNumber(patternSize),
          colors: [patternBase.value, patternInk.value],
          alpha: readNumber(patternAlpha) / 100,
        };
      case 'image':
        return {
          ...imageDraft,
          kind,
          alpha: readNumber(imageAlpha) / 100,
          x: readNumber(imageX) / 100,
          y: readNumber(imageY) / 100,
          zoom: readNumber(imageZoom) / 100,
          underlay: { hex: imageBase.value, alpha: readNumber(imageBaseAlpha) / 100 },
        };
    }
  }

  function refreshPreview() {
    const paint = readDraft();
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
    [...list.children].forEach((row, index) => {
      const number = index + 1;
      row.querySelector('legend').textContent = '色 ' + number;
      row.querySelector('input[type="color"]').setAttribute('aria-label', '色 ' + number + ' を選択');
      row.querySelector('.stop-hex').setAttribute('aria-label', '色 ' + number + ' の16進数');
      const remove = row.querySelector('.paint-remove');
      remove.setAttribute('aria-label', '色 ' + number + ' を削除');
      remove.disabled = minimum;
    });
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

  function loadGradient(paint) {
    angle.value = angleSlider.value = paint.angle;
    list.replaceChildren();
    paint.stops.forEach(addStop);
    refreshStops();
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

  for (const button of buttons) {
    button.addEventListener('click', () => {
      target = button;
      title.textContent = find(button.dataset.paint + '-paint-label').textContent;
      const paint = paintByTarget.get(button.dataset.paint);
      const hex = button.dataset.hex;
      const solid = paint.kind === 'solid' ? paint : { hex, alpha: Number(button.dataset.alpha) / 100 };
      const pattern = paint.kind === 'pattern' ? paint : {
        pattern: 'stripes', size: 32, colors: ['#FFFFFF', '#3158D4'], alpha: 1,
      };
      solidPicker.value = solidHex.value = solid.hex;
      solidAlpha.value = solid.alpha * 100;
      const second = solid.hex === presets.pair[1] ? presets.pair[0] : presets.pair[1];
      loadGradient(paint.kind === 'gradient' ? paint : gradientPaint([solid.hex, second]));
      patternType.value = pattern.pattern;
      patternSize.value = pattern.size;
      patternBase.value = pattern.colors[0];
      patternInk.value = pattern.colors[1];
      patternAlpha.value = pattern.alpha * 100;
      imageDraft = paint.kind === 'image' ? paint : undefined;
      pendingImage = undefined;
      fileInput.value = '';
      urlInput.value = '';
      imageAlpha.value = (imageDraft?.alpha ?? 1) * 100;
      imageX.value = (imageDraft?.x ?? 0) * 100;
      imageY.value = (imageDraft?.y ?? 0) * 100;
      imageZoom.value = (imageDraft?.zoom ?? 1) * 100;
      imageBase.value = imageDraft?.underlay.hex ?? imageBase.defaultValue;
      imageBaseAlpha.value = (imageDraft?.underlay.alpha ?? 0) * 100;
      showImageStatus(imageDraft?.name ?? '');
      form.elements.kind.value = paint.kind;
      refreshKind();
      dialog.showModal();
      dialog.querySelector('.paint-body').scrollTop = 0;
    });
  }

  linkColor(solidPicker, solidHex);
  find('paint-transparent').addEventListener('click', () => {
    solidAlpha.value = 0;
    refreshPreview();
  });

  for (const [name, colors] of Object.entries(presets)) {
    const preset = gradientPaint(colors);
    const button = dialog.querySelector('[data-preset="' + name + '"]');
    updateSwatch(button.querySelector('.paint-swatch span'), preset);
    button.addEventListener('click', () => {
      loadGradient(preset);
      refreshPreview();
    });
  }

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
  angleSlider.addEventListener('input', () => { angle.value = angleSlider.value; });
  angle.addEventListener('input', () => { angleSlider.value = readNumber(angle); });
  imageBase.addEventListener('input', () => {
    if (imageBaseAlpha.valueAsNumber === 0) imageBaseAlpha.value = 100;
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
    dialog.close();
    if (samePaint(paint, paintByTarget.get(name))) return;
    paintByTarget = new Map(paintByTarget);
    paintByTarget.set(name, paint);
    updateButton(target, paint);
    onApply();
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
