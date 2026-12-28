export function updateSliderProgress(slider) {
  const min = Number(slider.min);
  const progress = (slider.valueAsNumber - min) / (Number(slider.max) - min);
  slider.style.setProperty('--slider-progress', String(progress));
}

function wheelDirection(event) {
  if (!event.cancelable || event.defaultPrevented || event.ctrlKey || !event.deltaY) return 0;
  return event.deltaY < 0 ? 1 : -1;
}

export function bindWheelStep(control, move) {
  control.addEventListener('wheel', (event) => {
    const direction = wheelDirection(event);
    if (!direction || control.matches(':disabled, [readonly]')) return;
    event.preventDefault();
    move(direction);
  }, { passive: false });
}

export function stepSliderValue(value, direction, step) {
  const decimals = String(step).split('.')[1]?.length ?? 0;
  return Number(((Math.round(value / step) + direction) * step).toFixed(decimals));
}

function dispatchValueChange(control) {
  control.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

export function bindRangeWheel(slider) {
  bindWheelStep(slider, (direction) => {
    const previous = slider.value;
    slider.stepUp(direction);
    if (slider.value !== previous) dispatchValueChange(slider);
  });
}

export function enableNumberSliders(hasSlider) {
  const popup = document.createElement('span');
  popup.className = 'number-slider-popup';
  const slider = document.createElement('input');
  slider.type = 'range';
  popup.append(slider);
  let active;
  let touchStart;
  let lastPointerType;
  bindRangeWheel(slider);

  function isNumberField(field) {
    return field.matches?.('input[type="number"]:not(:disabled, [readonly])');
  }

  document.addEventListener('wheel', event => {
    const field = event.target;
    const direction = wheelDirection(event);
    if (!direction || !isNumberField(field)) return;
    event.preventDefault();
    const min = field.min === '' ? -Infinity : Number(field.min);
    const max = field.max === '' ? Infinity : Number(field.max);
    const defaultStep = Math.ceil(min) < Math.floor(max) ? 1 : 0.01;
    const step = field.step === 'any' ? defaultStep : Number(field.step || 1);
    const previous = field.valueAsNumber;
    const current = Number.isFinite(previous) ? previous : Number(field.defaultValue);
    const stepped = stepSliderValue(Math.min(max, Math.max(min, current)), direction, step);
    const next = Math.min(max, Math.max(min, stepped));
    if (!Number.isFinite(next) || next === previous) return;
    field.valueAsNumber = next;
    dispatchValueChange(field);
  }, { passive: false });

  function commit() {
    if (!active?.pendingChange) return;
    active.pendingChange = false;
    active.field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const { field, timer, restoreFieldFocus } = active;
    clearTimeout(timer);
    commit();
    active = undefined;
    if (restoreFocus && restoreFieldFocus && document.activeElement === slider) field.focus({ preventScroll: true });
    popup.remove();
  }

  function restartTimer() {
    clearTimeout(active.timer);
    active.timer = setTimeout(() => close(true), 2000);
  }

  function position() {
    const field = active.field;
    const { top, right, bottom } = field.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const scroller = field.closest('.inspector, .paint-body')?.getBoundingClientRect();
    if (bottom <= Math.max(0, scroller?.top ?? 0) || top >= Math.min(clientHeight, scroller?.bottom ?? clientHeight)) {
      close();
      return;
    }
    const { offsetWidth: width, offsetHeight: height } = popup;
    popup.style.left = `${Math.max(4, Math.min(right - width, clientWidth - width - 4))}px`;
    popup.style.top = `${bottom + height + 8 <= clientHeight ? bottom + 4 : Math.max(4, top - height - 4)}px`;
  }

  function syncSlider(resetRange = false) {
    const { field } = active;
    const fieldMin = Number(field.min || 0);
    const fieldMax = Number(field.max || 100);
    const wholeNumbers = Math.ceil(fieldMin) < Math.floor(fieldMax);
    const min = wholeNumbers ? Math.ceil(fieldMin) : fieldMin;
    const max = wholeNumbers ? Math.floor(fieldMax) : fieldMax;
    const value = Math.max(min, Math.min(max, Number(field.value || field.defaultValue || min)));
    if (resetRange) {
      const radius = Math.max(100, Math.round(Math.abs(value) / 4));
      slider.min = max - min > 1000 ? Math.max(min, Math.floor(value) - radius) : min;
      slider.max = max - min > 1000 ? Math.min(max, Math.ceil(value) + radius) : max;
      slider.step = wholeNumbers ? '1' : '0.01';
    }
    slider.valueAsNumber = value;
    updateSliderProgress(slider);
  }

  function isPopupField(field) {
    return isNumberField(field) && !hasSlider(field);
  }

  function open(field, restoreFieldFocus) {
    if (field !== active?.field) {
      close();
      active = {
        field,
        timer: undefined,
        pendingChange: false,
        lastTap: -Infinity,
      };
      const anchor = field.closest('label') ?? field.closest('.unit') ?? field;
      anchor.after(popup);
      const label = field.getAttribute('aria-label') ?? field.labels?.[0]?.textContent.trim();
      slider.setAttribute('aria-label', label ? label + 'のスライダー' : '数値のスライダー');
      syncSlider(true);
      position();
    }
    if (active) {
      active.restoreFieldFocus = restoreFieldFocus;
      restartTimer();
    }
  }

  document.addEventListener('dblclick', event => {
    if (lastPointerType !== 'touch' && isPopupField(event.target)) open(event.target, true);
  });
  document.addEventListener('touchstart', event => {
    touchStart = undefined;
    if (event.touches.length !== 1 || event.target === document.activeElement || !isPopupField(event.target)) return;
    touchStart = event.touches[0];
  }, { passive: true });
  document.addEventListener('touchmove', event => {
    if (!touchStart) return;
    const { clientX, clientY } = event.touches[0];
    if (Math.hypot(clientX - touchStart.clientX, clientY - touchStart.clientY) > 10) {
      touchStart = undefined;
      if (active) active.lastTap = -Infinity;
    }
  }, { passive: true });
  document.addEventListener('touchcancel', () => {
    touchStart = undefined;
    if (active) active.lastTap = -Infinity;
  });
  document.addEventListener('touchend', event => {
    if (!touchStart) return;
    touchStart = undefined;
    const field = event.target;
    if (!event.cancelable || !isPopupField(field)) return;
    event.preventDefault();
    if (active?.field === field && event.timeStamp - active.lastTap <= 350) {
      close();
      field.focus({ preventScroll: true });
      return;
    }
    if (document.activeElement !== slider) document.activeElement?.blur?.();
    open(field, false);
    if (active) active.lastTap = event.timeStamp;
  }, { passive: false });

  document.addEventListener('focusout', event => {
    if (!active || (event.target !== active.field && event.target !== slider)) return;
    if (event.relatedTarget !== active.field && event.relatedTarget !== slider) close();
  });
  document.addEventListener('pointerdown', event => {
    lastPointerType = event.pointerType;
    if (!active) return;
    if (event.target !== active.field || lastPointerType !== 'touch') active.lastTap = -Infinity;
    if (event.target === active.field || popup.contains(event.target)) restartTimer();
    else close();
  }, true);
  document.addEventListener('keydown', event => {
    if (active && (event.target === active.field || event.target === slider)) restartTimer();
  });
  document.addEventListener('input', event => {
    if (active && event.target === active.field) {
      syncSlider();
      restartTimer();
    }
  });
  slider.addEventListener('pointerdown', () => slider.focus({ preventScroll: true }));
  slider.addEventListener('pointermove', event => {
    if (active && event.buttons) restartTimer();
  });
  slider.addEventListener('wheel', () => {
    if (active) restartTimer();
  });
  slider.addEventListener('input', event => {
    event.stopPropagation();
    if (!active) return;
    const { field } = active;
    active.pendingChange = true;
    field.value = slider.value;
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  });
  slider.addEventListener('change', event => {
    event.stopPropagation();
    commit();
  });
  window.addEventListener('scroll', event => {
    if (active && event.target.contains?.(active.field)) position();
  }, { capture: true, passive: true });
  window.addEventListener('resize', () => {
    if (active) position();
  });
  window.addEventListener('blur', () => close());
}
