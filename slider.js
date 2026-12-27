export function updateSliderProgress(slider) {
  const min = Number(slider.min);
  const progress = (slider.valueAsNumber - min) / (Number(slider.max) - min);
  slider.style.setProperty('--slider-progress', String(progress));
}
