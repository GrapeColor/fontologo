const presets = {
  pair: ['#3158D4', '#E44B87'],
  rainbow: ['#E73946', '#FF852C', '#FFE05A', '#35AD64', '#28B7E4', '#4C54D6', '#A347C5'],
};

function presetPaint(colors) {
  return {
    angle: 180,
    stops: colors.map((hex, index) => ({
      hex,
      alpha: 1,
      position: Math.round(index * 10_000 / (colors.length - 1)) / 10_000,
    })),
  };
}

function paintBackground({ angle, stops }) {
  const color = ({ hex, alpha }) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0');
  if (stops.length === 1) return color(stops[0]);
  const sorted = [...stops].sort((a, b) => a.position - b.position);
  return 'linear-gradient(' + angle + 'deg, ' +
    sorted.map(stop => color(stop) + ' ' + (stop.position * 100) + '%').join(', ') + ')';
}

function readNumber(input) {
  if (!Number.isFinite(input.valueAsNumber)) return Number(input.defaultValue);
  return Math.min(Number(input.max), Math.max(Number(input.min), input.valueAsNumber));
}

export function createPaintEditor(onApply) {
  const dialog = document.getElementById('paint-dialog');
  const form = document.getElementById('paint-form');
  const title = document.getElementById('paint-title');
  const preview = dialog.querySelector('.paint-preview span');
  const angle = document.getElementById('paint-angle');
  const angleSlider = document.getElementById('paint-angle-slider');
  const list = document.getElementById('paint-stops');
  const add = document.getElementById('paint-add');
  const template = document.getElementById('paint-stop-template');
  const buttons = [...document.querySelectorAll('[data-paint]')];
  const paintByTarget = new Map();
  let target;

  function updateButton(button, paint) {
    const first = paint.stops[0];
    button.querySelector('.paint-value').textContent = paint.stops.length === 1
      ? first.hex + ' · ' + Number((first.alpha * 100).toFixed(3)) + '%'
      : paint.stops.length + '色 · ' + paint.angle + '°';
    button.querySelector('.paint-swatch span').style.background = paintBackground(paint);
  }

  function reset() {
    for (const button of buttons) {
      const paint = {
        angle: 180,
        stops: [{ hex: button.dataset.hex, alpha: Number(button.dataset.alpha) / 100, position: 0 }],
      };
      paintByTarget.set(button.dataset.paint, paint);
      updateButton(button, paint);
    }
  }

  function readDraft() {
    return {
      angle: readNumber(angle),
      stops: [...list.children].map(row => {
        const hex = row.querySelector('.stop-hex');
        return {
          hex: hex.validity.valid ? hex.value.toUpperCase() : row.querySelector('input[type="color"]').value.toUpperCase(),
          position: readNumber(row.querySelector('.stop-position')) / 100,
          alpha: readNumber(row.querySelector('.stop-alpha')) / 100,
        };
      }),
    };
  }

  function refreshPreview() {
    preview.style.background = paintBackground(readDraft());
  }

  function refreshStops() {
    const single = list.children.length === 1;
    angle.disabled = single;
    angleSlider.disabled = single;
    [...list.children].forEach((row, index) => {
      const number = index + 1;
      row.querySelector('legend').textContent = '色 ' + number;
      row.querySelector('input[type="color"]').setAttribute('aria-label', '色 ' + number + ' を選択');
      row.querySelector('.stop-hex').setAttribute('aria-label', '色 ' + number + ' の16進数');
      row.querySelector('.stop-position').disabled = single;
      const remove = row.querySelector('.paint-remove');
      remove.setAttribute('aria-label', '色 ' + number + ' を削除');
      remove.disabled = single;
    });
    refreshPreview();
  }

  function addStop(stop) {
    const row = template.content.firstElementChild.cloneNode(true);
    const picker = row.querySelector('input[type="color"]');
    const hex = row.querySelector('.stop-hex');
    const position = row.querySelector('.stop-position');
    const alpha = row.querySelector('.stop-alpha');
    picker.value = stop.hex;
    hex.value = stop.hex;
    position.defaultValue = Number((stop.position * 100).toFixed(8));
    alpha.defaultValue = Number((stop.alpha * 100).toFixed(8));
    picker.addEventListener('input', () => { hex.value = picker.value.toUpperCase(); });
    hex.addEventListener('input', () => {
      if (hex.validity.valid) picker.value = hex.value;
    });
    row.querySelector('.paint-remove').addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      refreshStops();
      (next?.querySelector('.stop-hex') ?? add).focus();
    });
    list.append(row);
    return hex;
  }

  function loadDraft(paint) {
    angle.value = angleSlider.value = paint.angle;
    list.replaceChildren();
    paint.stops.forEach(addStop);
    refreshStops();
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      target = button;
      title.textContent = document.getElementById(button.dataset.paint + '-paint-label').textContent;
      loadDraft(paintByTarget.get(button.dataset.paint));
      dialog.showModal();
      dialog.querySelector('.paint-body').scrollTop = 0;
    });
  }

  dialog.querySelector('[data-preset="solid"]').addEventListener('click', () => {
    const { angle, stops } = readDraft();
    loadDraft({ angle, stops: [{ ...stops[0], position: 0 }] });
  });
  dialog.querySelector('[data-preset="transparent"]').addEventListener('click', () => {
    const { angle, stops } = readDraft();
    loadDraft({ angle, stops: [{ ...stops[0], alpha: 0, position: 0 }] });
  });
  for (const [name, colors] of Object.entries(presets)) {
    const preset = presetPaint(colors);
    const button = dialog.querySelector('[data-preset="' + name + '"]');
    button.querySelector('.paint-swatch span').style.background = paintBackground(preset);
    button.addEventListener('click', () => loadDraft(preset));
  }

  add.addEventListener('click', () => {
    const { stops } = readDraft();
    const positions = [0, ...stops.map(stop => stop.position).sort((a, b) => a - b), 1];
    let start = 0;
    let size = 0;
    for (let index = 1; index < positions.length; index++) {
      const gap = positions[index] - positions[index - 1];
      if (gap > size) {
        start = positions[index - 1];
        size = gap;
      }
    }
    const position = stops.length === 1 ? (stops[0].position < .5 ? 1 : 0) : start + size / 2;
    const hex = stops[stops.length - 1].hex === '#D8ED89' ? '#3158D4' : '#D8ED89';
    const field = addStop({ hex, alpha: 1, position });
    refreshStops();
    field.focus();
  });
  angleSlider.addEventListener('input', () => { angle.value = angleSlider.value; });
  angle.addEventListener('input', () => { angleSlider.value = readNumber(angle); });
  form.addEventListener('input', refreshPreview);
  document.getElementById('paint-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    const paint = readDraft();
    paintByTarget.set(target.dataset.paint, paint);
    updateButton(target, paint);
    dialog.close();
    onApply();
  });
  reset();
  return { read: name => paintByTarget.get(name), reset };
}
