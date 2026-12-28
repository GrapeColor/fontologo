export const defaultPatternCoverage = {
  stripes: 50,
  checker: 50,
  dots: 19.635,
};

const patternTilePath = 'M0 0H1V1H0Z';

export function gradientStops({ stops, opacity = 100, gradientType, smoothSeam = true }) {
  const sorted = stops.map(stop => ({ ...stop, alpha: stop.alpha * (opacity / 100) }))
    .sort((a, b) => a.position - b.position);
  if (gradientType !== 'conic' || !smoothSeam || sorted.length < 2) return sorted;

  const next = sorted.findIndex(stop => stop.position > 0);
  if (next === -1) return sorted;
  const first = sorted[Math.max(0, next - 1)];
  const last = sorted[sorted.length - 1];
  const matchesFirst = stop => stop.alpha === first.alpha
    && (first.alpha === 0 || stop.hex.toUpperCase() === first.hex.toUpperCase());
  if (matchesFirst(last) && (last.position < 1 || matchesFirst(sorted.find(stop => stop.position === 1)))) {
    return sorted;
  }

  if (last.position === 1) {
    const scale = (sorted.length - 1) / sorted.length;
    for (const stop of sorted) stop.position *= scale;
  }
  sorted.push({ ...first, position: 1 });
  return sorted;
}

export function patternPath({ pattern, coverage }) {
  const fraction = coverage / 100;
  if (fraction === 0) return '';
  if (fraction === 1) return patternTilePath;
  switch (pattern) {
    case 'stripes': {
      const half = fraction / 2;
      const edge = 1 - half;
      return `M0 0H${half}L0 ${half}Z M${edge} 0H1V${half}L${half} 1H0V${edge}Z M1 ${edge}V1H${edge}Z`;
    }
    case 'checker':
      return `M0 0H${fraction}V.5H0Z M${1 - fraction} .5H1V1H${1 - fraction}Z`;
    case 'dots': {
      if (fraction <= Math.PI / 4) {
        const radius = Math.sqrt(fraction / Math.PI);
        const left = 0.5 - radius;
        const right = 0.5 + radius;
        const arc = `A${radius} ${radius} 0 1 0`;
        return `M${right} .5${arc} ${left} .5${arc} ${right} .5Z`;
      }
      const radius = Math.sqrt((1 - fraction) / (4 - Math.PI));
      const edge = 1 - radius;
      const arc = `A${radius} ${radius} 0 0 1`;
      return `M${radius} 0H${edge}${arc} 1 ${radius}V${edge}${arc} ${edge} 1H${radius}${arc} 0 ${edge}V${radius}${arc} ${radius} 0Z`;
    }
  }
}

export function patternBlurDeviation({ blur = 0, coverage }) {
  return coverage > 0 && coverage < 100 ? blur / 400 : 0;
}

export function svgPattern(paint, id, x, y, size = paint.size) {
  const { colors, baseAlpha, inkAlpha, angle = 0 } = paint;
  const transform = angle ? ` patternTransform="rotate(${angle} ${x} ${y})"` : '';
  const inkPath = patternPath(paint);
  const pattern = `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 1 1"${transform}>`;
  const blur = patternBlurDeviation(paint);
  if (!blur) return `${pattern}
      <path d="${patternTilePath} ${inkPath}" fill-rule="evenodd" fill="${colors[0]}" fill-opacity="${baseAlpha}"/>
      <path d="${inkPath}" fill="${colors[1]}" fill-opacity="${inkAlpha}" style="mix-blend-mode:plus-lighter"/>
    </pattern>`;
  return `<pattern id="${id}-tile" patternUnits="userSpaceOnUse" width="1" height="1">
      <path d="${inkPath}"/>
    </pattern>
    <filter id="${id}-blur" filterUnits="userSpaceOnUse" x="-1" y="-1" width="3" height="3" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${blur}" result="ink-mask"/>
      <feFlood flood-color="${colors[1]}" flood-opacity="${inkAlpha}"/>
      <feComposite in2="ink-mask" operator="in" result="ink"/>
      <feFlood flood-color="${colors[0]}" flood-opacity="${baseAlpha}"/>
      <feComposite in2="ink-mask" operator="out"/>
      <feComposite in2="ink" operator="arithmetic" k2="1" k3="1"/>
    </filter>
    ${pattern}
      <rect x="-1" y="-1" width="3" height="3" fill="url(#${id}-tile)" filter="url(#${id}-blur)"/>
    </pattern>`;
}

export function imagePlacement({ image, zoom = 1, x = 0, y = 0 }, width, height) {
  const scale = zoom * Math.max(width / image.naturalWidth, height / image.naturalHeight);
  return {
    centerX: width * (0.5 + x),
    centerY: height * (0.5 + y),
    width: image.naturalWidth * scale,
    height: image.naturalHeight * scale,
  };
}
