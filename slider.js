export function updateSliderProgress(slider) {
  const min = Number(slider.min);
  const progress = (slider.valueAsNumber - min) / (Number(slider.max) - min);
  slider.style.setProperty('--slider-progress', String(progress));
}

export function bindSliderWheel(slider, move) {
  slider.addEventListener('wheel', (event) => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || !event.deltaY || slider.matches(':disabled')) return;
    event.preventDefault();
    move(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
}

export function enableRangeWheel(slider) {
  bindSliderWheel(slider, (direction) => {
    const previous = slider.value;
    slider.stepUp(direction);
    if (slider.value === previous) return;
    slider.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
