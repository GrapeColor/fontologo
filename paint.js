const shippoLensFraction = Math.PI / 2 - 1;

export const defaultPatternCoverage = {
  stripes: 50,
  dots: 19.635,
  checker: 50,
  grid: 25,
  zigzag: 28,
  wave: 28,
  uroko: 50,
  shippo: 57.08,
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
    case 'checker': {
      if (fraction <= 0.5) {
        const halfDiagonal = Math.sqrt(fraction / 2);
        const near = 0.5 - halfDiagonal;
        const far = 0.5 + halfDiagonal;
        return `M.5 ${near}L${far} .5L.5 ${far}L${near} .5Z`;
      }
      const corner = Math.sqrt((1 - fraction) / 2);
      const edge = 1 - corner;
      return `M${corner} 0H${edge}L1 ${corner}V${edge}L${edge} 1H${corner}L0 ${edge}V${corner}Z`;
    }
    case 'grid': {
      const corner = Math.sqrt(1 - fraction) / 2;
      const edge = 1 - corner;
      return `M${corner} 0H${edge}V${corner}H1V${edge}H${edge}V1H${corner}V${edge}H0V${corner}H${corner}Z`;
    }
    case 'zigzag': {
      const halfBand = fraction / 2;
      const edge = 1 - halfBand;
      return `M0 0H${halfBand}L.5 ${0.5 - halfBand}L${edge} 0H1V${halfBand}L.5 ${0.5 + halfBand}L0 ${halfBand}Z M0 ${edge}L${halfBand} 1H0Z M${edge} 1L1 ${edge}V1Z`;
    }
    case 'wave': {
      const top = (1 - fraction) / 2;
      const bottom = top + fraction;
      const bend = Math.min(0.25, top);
      return `M0 ${top}C.125 ${top - bend} .375 ${top - bend} .5 ${top}
        S.875 ${top + bend} 1 ${top}V${bottom}
        C.875 ${bottom + bend} .625 ${bottom + bend} .5 ${bottom}
        S.125 ${bottom - bend} 0 ${bottom}Z`;
    }
    case 'uroko': {
      const inverse = fraction > 0.5;
      const halfWidth = Math.sqrt(2 * (inverse ? 1 - fraction : fraction)) / 2;
      const tip = (1 - 2 * halfWidth) / 3;
      const base = tip + halfWidth;
      const y = (row, offset) => inverse ? 1 - row - offset : row + offset;
      const triangles = `M.5 ${y(0, tip)}L${0.5 + halfWidth} ${y(0, base)}H${0.5 - halfWidth}Z
        M0 ${y(0.5, tip)}L${halfWidth} ${y(0.5, base)}H0Z
        M1 ${y(0.5, tip)}V${y(0.5, base)}H${1 - halfWidth}Z`;
      return inverse ? `${patternTilePath} ${triangles}` : triangles;
    }
    case 'shippo': {
      if (fraction <= shippoLensFraction) {
        const radius = Math.sqrt(fraction / shippoLensFraction) / 2;
        const halfChord = radius / 2;
        const arc = `A${radius} ${radius} 0 0 1`;
        const lens = (x, y, slope) => {
          const start = `${x - halfChord} ${y - slope * halfChord}`;
          return `M${start}${arc} ${x + halfChord} ${y + slope * halfChord}${arc} ${start}Z`;
        };
        return `${lens(0.25, 0.25, -1)} ${lens(0.75, 0.25, 1)}
          ${lens(0.25, 0.75, 1)} ${lens(0.75, 0.75, -1)}`;
      }
      const radius = Math.sqrt((1 - fraction) / (1 - shippoLensFraction)) / 2;
      const edge = 1 - radius;
      const near = 0.5 - radius;
      const far = 0.5 + radius;
      const arc = `A${radius} ${radius} 0 0 1`;
      return `${patternTilePath}
        M.5 ${near}${arc} ${near} .5${arc} .5 ${far}${arc} ${far} .5${arc} .5 ${near}Z
        M0 0V${radius}${arc} ${radius} 0Z M1 0H${edge}${arc} 1 ${radius}Z
        M1 1V${edge}${arc} ${edge} 1Z M0 1H${radius}${arc} 0 ${edge}Z`;
    }
  }
}

export function patternTileHeightRatio({ pattern }) {
  return pattern === 'uroko' ? Math.sqrt(3) : 1;
}

export function patternBaseRotation(pattern) {
  return pattern === 'checker' ? 45 : 0;
}

export function patternTransform({ pattern, angle = 0, stretch = 100 }, x, y) {
  return new DOMMatrix()
    .translateSelf(x, y)
    .rotateSelf(angle)
    .scaleSelf(stretch / 100, 1)
    .rotateSelf(patternBaseRotation(pattern));
}

export function patternBlurDeviation({ blur = 0, coverage }) {
  return coverage > 0 && coverage < 100 ? blur / 400 : 0;
}

export function svgPattern(paint, id, x, y, size = paint.size) {
  const { colors, baseAlpha, inkAlpha } = paint;
  const matrix = patternTransform(paint, x, y);
  const transform = matrix.isIdentity ? '' : ` patternTransform="${matrix}"`;
  const inkPath = patternPath(paint);
  const heightRatio = patternTileHeightRatio(paint);
  const pattern = `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size * heightRatio}" viewBox="0 0 1 1" preserveAspectRatio="none"${transform}>`;
  const blur = patternBlurDeviation(paint);
  if (!blur) return `${pattern}
      <path d="${patternTilePath} ${inkPath}" fill-rule="evenodd" fill="${colors[0]}" fill-opacity="${baseAlpha}"/>
      <path d="${inkPath}" fill="${colors[1]}" fill-opacity="${inkAlpha}" style="mix-blend-mode:plus-lighter"/>
    </pattern>`;
  return `<pattern id="${id}-tile" patternUnits="userSpaceOnUse" width="1" height="1">
      <path d="${inkPath}"/>
    </pattern>
    <filter id="${id}-blur" filterUnits="userSpaceOnUse" x="-1" y="-1" width="3" height="3" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="${blur} ${blur / heightRatio}" result="ink-mask"/>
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

export function imagePlacement({ image, zoom = 1, stretch = 100, x = 0, y = 0 }, width, height) {
  const scale = zoom * Math.max(width / image.naturalWidth, height / image.naturalHeight);
  return {
    centerX: width * (0.5 + x),
    centerY: height * (0.5 + y),
    width: image.naturalWidth * scale * (stretch / 100),
    height: image.naturalHeight * scale,
  };
}
