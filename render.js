import { gradientStops, imagePlacement, patternBlurDeviation, patternPath, patternTileHeightRatio, patternTransform, svgPattern } from './paint.js?v=18';

const autoFontSize = 100;
const cutoutPaint = { kind: 'solid', hex: '#ffffff', alpha: 1 };
const measurement = document.createElement('canvas').getContext('2d');
const effectCanvas = document.createElement('canvas');
const patternCanvas = document.createElement('canvas');
patternCanvas.width = patternCanvas.height = 128;
let inkMeasurement;
let patternInkCanvas;
let blurredMaskCanvas;
let imagePaintCanvas;
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function textEffects({ outline, shadow, foreground, flipHorizontal, flipVertical }) {
  const effects = [];
  if (shadow && (shadow.composite === 'cutout' || visiblePaint(shadow.paint))) {
    effects.push({ ...shadow, fill: true });
  }
  if (outline?.size > 0 && (outline.composite === 'cutout' || visiblePaint(outline.paint))) {
    effects.push({ ...outline, fill: false, outerOnly: outline.linkForegroundAlpha === false, offsetX: 0, offsetY: 0 });
  }
  for (const effect of effects) {
    if (effect.linkForegroundAlpha !== false) effect.foregroundMaskPaint = foreground;
    if ((flipHorizontal || flipVertical) && isLinearGradient(effect.paint)) {
      const angle = flipVertical ? 180 - effect.paint.angle : effect.paint.angle;
      effect.paint = { ...effect.paint, angle: flipHorizontal ? -angle : angle };
    }
  }
  return effects;
}

function isLinearGradient(paint) {
  return paint.kind === 'gradient' && (paint.gradientType ?? 'linear') === 'linear';
}

function visiblePaint(paint) {
  if (paint.kind === 'gradient') {
    return (paint.opacity ?? 100) > 0 && paint.stops.some(stop => stop.alpha > 0);
  }
  if (paint.kind === 'pattern') {
    return paint.stretch !== 0 && (
      (paint.baseAlpha > 0 && paint.coverage < 100) || (paint.inkAlpha > 0 && paint.coverage > 0)
    );
  }
  return paint.alpha > 0;
}

function textTransform({ rotation: angle = 0, flipHorizontal, flipVertical }) {
  if (angle === 0 && !flipHorizontal && !flipVertical) return undefined;
  const radians = angle * Math.PI / 180;
  const sin = angle % 180 === 0 ? 0 : Math.sin(radians);
  const cos = Math.abs(angle % 180) === 90 ? 0 : Math.cos(radians);
  const x = flipHorizontal ? -1 : 1;
  const y = flipVertical ? -1 : 1;
  return { a: x * cos, b: y * sin, c: -x * sin, d: y * cos };
}

function projectedSize(width, height, transform) {
  if (!transform) return { width, height };
  const { a, b, c, d } = transform;
  return {
    width: Math.abs(a) * width + Math.abs(c) * height,
    height: Math.abs(b) * width + Math.abs(d) * height,
  };
}

function effectMargins(effects, stretch, transform) {
  const margins = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const effect of effects) {
    const { offsetX, offsetY, size, blur } = effect;
    const extent = projectedSize(size * stretch, size, transform);
    const horizontal = extent.width + 3 * blur;
    const vertical = extent.height + 3 * blur;
    const x = transform ? transform.a * offsetX + transform.c * offsetY : offsetX;
    const y = transform ? transform.b * offsetX + transform.d * offsetY : offsetY;
    margins.left = Math.max(margins.left, horizontal - x);
    margins.right = Math.max(margins.right, horizontal + x);
    margins.top = Math.max(margins.top, vertical - y);
    margins.bottom = Math.max(margins.bottom, vertical + y);
  }
  return margins;
}

function measureLine(content, tracking) {
  measurement.letterSpacing = `${tracking}px`;
  const metrics = measurement.measureText(content);
  const left = -metrics.actualBoundingBoxLeft;
  return {
    left,
    lineWidth: Math.max(0, metrics.actualBoundingBoxRight - left),
    ascent: metrics.actualBoundingBoxAscent,
    descent: metrics.actualBoundingBoxDescent,
  };
}

function expandLine(line, targetWidth) {
  if (!line.hasInk || line.lineWidth >= targetWidth) return line;
  const text = line.content.trim();
  const characterCount = [...(graphemes ? graphemes.segment(text) : text)].length;
  if (characterCount < 2) return line;

  const gap = targetWidth - line.lineWidth;
  const extra = gap / (characterCount - 1);
  const measured = measureLine(line.content, line.tracking + extra);
  if (Math.abs(measured.lineWidth - targetWidth) < 0.02) {
    return { ...line, ...measured, tracking: line.tracking + extra };
  }

  const probe = Math.max(1, extra);
  const next = measureLine(line.content, line.tracking + extra + probe);
  const widthPerPixel = (next.lineWidth - measured.lineWidth) / probe;
  if (widthPerPixel <= 0) return line;

  const correction = extra + (targetWidth - measured.lineWidth) / widthPerPixel;
  if (correction <= 0) return line;

  const tracking = line.tracking + correction;
  const adjusted = measureLine(line.content, tracking);
  return { ...line, ...adjusted, tracking };
}

function decorationBand(x, y, width, thickness, style) {
  const half = thickness / 2;
  const box = (left, center, span) =>
    `M${coordinate(left)} ${coordinate(center - half)}h${coordinate(span)}v${coordinate(thickness)}h${coordinate(-span)}Z`;

  if (style === 'double') return box(x, y - thickness, width) + box(x, y + thickness, width);
  if (style === 'wavy') {
    const segments = 2 * Math.max(1, Math.round(width / (6 * thickness)));
    const step = width / segments;
    const edge = (center, start, direction) => {
      let path = '';
      for (let i = 0; i < segments; i++) {
        const controlX = x + (start + direction * (i + 0.5)) * step;
        const endX = x + (start + direction * (i + 1)) * step;
        const controlY = center + (i % 2 === 0 ? 1 : -1) * direction * 2 * thickness;
        path += `Q${coordinate(controlX)} ${coordinate(controlY)} ${coordinate(endX)} ${coordinate(center)}`;
      }
      return path;
    };
    return `M${coordinate(x)} ${coordinate(y - half)}${edge(y - half, 0, 1)}`
      + `L${coordinate(x + width)} ${coordinate(y + half)}${edge(y + half, segments, -1)}Z`;
  }
  if (style === 'dotted' || style === 'dashed') {
    const dotted = style === 'dotted';
    const mark = Math.min(width, (dotted ? 1 : 3) * thickness);
    const gap = (dotted ? 1 : 2) * thickness;
    const count = Math.floor((width + gap) / (mark + gap));
    const step = count > 1 ? (width - mark) / (count - 1) : 0;
    const start = count > 1 ? x : x + (width - mark) / 2;
    let path = '';
    for (let i = 0; i < count; i++) {
      const left = start + i * step;
      const radii = `${coordinate(mark / 2)} ${coordinate(half)}`;
      path += dotted
        ? `M${coordinate(left)} ${coordinate(y)}a${radii} 0 1 0 ${coordinate(mark)} 0a${radii} 0 1 0 ${coordinate(-mark)} 0Z`
        : box(left, y, mark);
    }
    return path;
  }
  return box(x, y, width);
}

function measurePaintedInk(fontSpec, lines, width, top, height) {
  const size = 320;
  const inset = 32;
  const span = size - 2 * inset;
  if (!inkMeasurement) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    inkMeasurement = canvas.getContext('2d', { willReadFrequently: true });
  }
  const ctx = inkMeasurement;
  const scaleX = span / width;
  const scale = span / height;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  paintText(ctx, { fontSpec, lines, offsetX: inset, offsetY: inset - top * scale, scaleX, scale },
    '#000000', { fill: true, decorationPaint: 'all' });
  ctx.restore();

  const { data } = ctx.getImageData(0, 0, size, size);
  let left = size;
  let right = 0;
  let firstRow = size;
  let lastRow = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[(y * size + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      firstRow = Math.min(firstRow, y);
      lastRow = y + 1;
    }
  }
  if (right <= left) return { left: 0, width, top, height };
  return {
    left: (left - inset) / scaleX,
    width: (right - left) / scaleX,
    top: top + (firstRow - inset) / scale,
    height: (lastRow - firstRow) / scale,
  };
}

export function layoutLogo(design) {
  const { font, text, style, weight, spacing, lineHeight, align, decorations = [] } = design;
  const padding = design.padding ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const paddingWidth = padding.left + padding.right;
  const paddingHeight = padding.top + padding.bottom;
  const fixedFontSize = design.fontSize !== undefined;
  const autoStretch = design.stretch === null;
  const fontSize = design.fontSize ?? autoFontSize;
  const fontSpec = `${style} ${weight} ${fontSize}px ${font.family}`;
  const tracking = spacing * fontSize;
  const letterSpacing = `${tracking}px`;
  measurement.font = fontSpec;
  measurement.textAlign = 'left';
  measurement.textBaseline = 'alphabetic';
  measurement.direction = 'ltr';
  measurement.letterSpacing = letterSpacing;

  const cleanText = text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd');
  const fontMetrics = measurement.measureText('Hg');
  const alignBySpacing = align === 'justify-spacing';
  const alignByCompression = align === 'justify-compress';
  const justified = alignBySpacing || alignByCompression || align === 'justify-stretch';
  let lines = cleanText.split('\n').map((content, index) => {
    const metrics = measureLine(content, tracking);
    const hasText = Boolean(content.trim());
    const ascent = hasText ? metrics.ascent : fontMetrics.actualBoundingBoxAscent;
    const descent = hasText ? metrics.descent : fontMetrics.actualBoundingBoxDescent;
    return {
      content,
      baseline: index * lineHeight * fontSize,
      left: metrics.left,
      lineWidth: metrics.lineWidth,
      ascent,
      descent,
      hasInk: hasText && metrics.lineWidth > 0 && ascent + descent > 0,
      tracking,
      horizontalScale: 1,
    };
  });

  if (justified) {
    let targetWidth = alignByCompression ? Infinity : 0;
    for (const line of lines) {
      if (!line.hasInk) continue;
      targetWidth = alignByCompression
        ? Math.min(targetWidth, line.lineWidth)
        : Math.max(targetWidth, line.lineWidth);
    }
    lines = lines.map((line) => {
      if (!line.hasInk) return line;
      if (alignBySpacing) return expandLine(line, targetWidth);
      return { ...line, horizontalScale: targetWidth / line.lineWidth };
    });
  }

  const bands = decorations.map(decoration => {
    const thickness = decoration.thickness * fontSize;
    const extent = thickness * (['double', 'wavy'].includes(decoration.style) ? 1.5 : 0.5);
    return { ...decoration, thickness, extent };
  });

  let blockWidth = 0;
  let top = Infinity;
  let bottom = -Infinity;
  let inkWidth = 0;
  let inkTop = Infinity;
  let inkBottom = -Infinity;
  let widestScale = 1;
  for (const line of lines) {
    const { ascent, descent, baseline, lineWidth, horizontalScale, hasInk } = line;
    const width = lineWidth * horizontalScale;
    if (!justified || hasInk) blockWidth = Math.max(blockWidth, width);
    let lineTop = baseline - ascent;
    let lineBottom = baseline + descent;
    line.bands = hasInk ? bands.map(band => {
      const { kind, extent } = band;
      const positions = {
        underline: baseline + Math.max(descent, fontSize * 0.06) + extent,
        overline: baseline - Math.max(ascent, fontMetrics.actualBoundingBoxAscent) - extent,
        'line-through': baseline - fontMetrics.actualBoundingBoxAscent * 0.45,
      };
      const y = positions[kind];
      lineTop = Math.min(lineTop, y - extent);
      lineBottom = Math.max(lineBottom, y + extent);
      return { ...band, y };
    }) : [];
    top = Math.min(top, lineTop);
    bottom = Math.max(bottom, lineBottom);
    if (hasInk) {
      inkWidth = Math.max(inkWidth, width);
      inkTop = Math.min(inkTop, lineTop);
      inkBottom = Math.max(inkBottom, lineBottom);
      widestScale = Math.max(widestScale, horizontalScale);
    }
  }

  const hasInk = inkWidth > 0;
  const fitStretch = autoStretch && hasInk && design.width != null && design.height != null;
  const inkHeight = hasInk ? inkBottom - inkTop : 0;
  const useInkBounds = fixedFontSize || autoStretch;
  if (useInkBounds) blockWidth = inkWidth;
  const alignment = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  const positionedLines = lines.map(({ content, baseline, left, lineWidth, horizontalScale, tracking, bands }) => {
    const inkX = alignment * (blockWidth / horizontalScale - lineWidth);
    return {
      content,
      x: inkX - left,
      y: baseline,
      horizontalScale,
      letterSpacing: `${tracking}px`,
      decorations: bands.map(({ kind, color, style, thickness, y }) => ({
        kind, color, path: decorationBand(inkX, y, lineWidth, thickness, style),
      })),
    };
  });
  let blockLeft = 0;
  let blockTop = useInkBounds && hasInk ? inkTop : top;
  let blockHeight = useInkBounds ? inkHeight : bottom - top;
  let stretch = design.stretch ?? 1;
  if (autoStretch && hasInk) {
    const bounds = measurePaintedInk(fontSpec, positionedLines, blockWidth, blockTop, blockHeight);
    blockLeft = bounds.left;
    blockTop = bounds.top;
    blockWidth = bounds.width;
    blockHeight = bounds.height;
    stretch = blockHeight / blockWidth;
    inkTop = blockTop;
    inkBottom = blockTop + blockHeight;
  }
  if (fitStretch) {
    const innerWidth = Math.max(1, design.width - paddingWidth);
    const innerHeight = Math.max(1, design.height - paddingHeight);
    stretch *= innerWidth / innerHeight;
  }
  const transform = textTransform(design);
  const effects = hasInk && stretch !== 0 ? textEffects(design) : [];
  const effectStretch = stretch * widestScale;
  const margins = effectMargins(effects, effectStretch, transform);
  const extraWidth = paddingWidth + margins.left + margins.right;
  const extraHeight = paddingHeight + margins.top + margins.bottom;
  const projected = projectedSize(blockWidth * stretch, blockHeight, transform);
  const width = design.width ?? Math.max(1, Math.ceil(projected.width + extraWidth));
  const height = design.height ?? Math.max(1, Math.ceil(projected.height + extraHeight));
  const minProjectedSize = fitStretch ? Number.EPSILON : 1;
  const scale = fixedFontSize ? 1 : Math.min(
    Math.max(1, width - extraWidth) / Math.max(minProjectedSize, projected.width),
    Math.max(1, height - extraHeight) / Math.max(minProjectedSize, projected.height),
  );
  const scaleX = scale * stretch;
  const scaledWidth = transform ? projected.width * scale : blockWidth * scaleX;
  const scaledHeight = projected.height * scale;
  const placedLeft = padding.left + margins.left
    + alignment * (width - extraWidth - scaledWidth) + design.textOffsetX;
  const placedTop = (height - scaledHeight - extraHeight) / 2
    + padding.top + margins.top + design.textOffsetY;
  const offsetX = (transform ? 0 : placedLeft) - blockLeft * scaleX;
  const offsetY = (transform ? 0 : placedTop) - blockTop * scale;
  const projection = transform && {
    ...transform,
    e: placedLeft + (scaledWidth - transform.a * blockWidth * scaleX - transform.c * blockHeight * scale) / 2,
    f: placedTop + (scaledHeight - transform.b * blockWidth * scaleX - transform.d * blockHeight * scale) / 2,
  };

  return {
    width,
    height,
    fontSize,
    fontSpec,
    letterSpacing,
    offsetX,
    offsetY,
    scaleX,
    scale,
    projection,
    effects,
    effectStretch,
    inkBounds: hasInk && scaleX !== 0 ? {
      left: offsetX + blockLeft * scaleX,
      right: offsetX + (blockLeft + blockWidth) * scaleX,
      top: offsetY + inkTop * scale,
      bottom: offsetY + inkBottom * scale,
    } : null,
    lines: positionedLines,
  };
}

function gradientLine({ left, top, right, bottom }, angle) {
  const radians = angle * Math.PI / 180;
  const horizontal = Math.sin(radians);
  const vertical = -Math.cos(radians);
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const half = (Math.abs(horizontal) * (right - left) + Math.abs(vertical) * (bottom - top)) / 2;
  return {
    x1: centerX - half * horizontal,
    y1: centerY - half * vertical,
    x2: centerX + half * horizontal,
    y2: centerY + half * vertical,
  };
}

function surfaceGradientGeometry(paint, bounds) {
  if (isLinearGradient(paint)) return gradientLine(bounds, paint.angle);
  const { left, top, right, bottom } = bounds;
  return {
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    radius: Math.hypot(right - left, bottom - top) / 2,
  };
}

function textGradientLine(geometry, bounds, angle) {
  const { offsetX, offsetY, scaleX, scale } = geometry;
  const { x1, y1, x2, y2 } = gradientLine(bounds, angle);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const localX = (x1 - offsetX) / scaleX;
  const localY = (y1 - offsetY) / scale;
  const projectionX = dx * scaleX;
  const projectionY = dy * scale;
  const lengthRatio = (dx * dx + dy * dy) / (projectionX * projectionX + projectionY * projectionY);
  return {
    x1: localX,
    y1: localY,
    x2: localX + projectionX * lengthRatio,
    y2: localY + projectionY * lengthRatio,
  };
}

function canvasGradient(ctx, paint, geometry) {
  let gradient;
  switch (paint.gradientType) {
    case 'radial': {
      const { cx, cy, radius } = geometry;
      gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      break;
    }
    case 'conic':
      gradient = ctx.createConicGradient((paint.angle - 90) * Math.PI / 180, geometry.cx, geometry.cy);
      break;
    default: {
      const { x1, y1, x2, y2 } = geometry;
      gradient = ctx.createLinearGradient(x1, y1, x2, y2);
    }
  }
  for (const { hex, alpha, position } of gradientStops(paint)) {
    gradient.addColorStop(position, `rgb(${Number.parseInt(hex.slice(1, 3), 16)} ${Number.parseInt(hex.slice(3, 5), 16)} ${Number.parseInt(hex.slice(5, 7), 16)} / ${alpha})`);
  }
  return gradient;
}

function drawImagePaint(ctx, paint, { left, top, right, bottom }) {
  if (paint.alpha === 0) return;
  const width = right - left;
  const height = bottom - top;
  const placement = imagePlacement(paint, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.globalAlpha = paint.alpha;
  if (paint.underlay && paint.underlay.enabled !== false) {
    ctx.fillStyle = paint.underlay.hex;
    ctx.fillRect(left, top, width, height);
  }
  ctx.translate(left + placement.centerX, top + placement.centerY);
  ctx.rotate((paint.rotation ?? 0) * Math.PI / 180);
  ctx.drawImage(paint.image, -placement.width / 2, -placement.height / 2, placement.width, placement.height);
  ctx.restore();
}

function blurredPatternInk(path, blur) {
  const { width, height } = patternCanvas;
  if (!patternInkCanvas) {
    patternInkCanvas = document.createElement('canvas');
    patternInkCanvas.width = width;
  }
  if (patternInkCanvas.height !== height) patternInkCanvas.height = height;
  const ink = patternInkCanvas.getContext('2d');
  const repeated = new Path2D();
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      repeated.addPath(path, new DOMMatrix().translateSelf(x, y));
    }
  }
  ink.clearRect(0, 0, width, height);
  ink.globalCompositeOperation = 'source-over';
  ink.save();
  const shift = 3 * width;
  ink.shadowColor = '#ffffff';
  ink.shadowBlur = 2 * blur * width;
  ink.shadowOffsetX = shift;
  ink.setTransform(width, 0, 0, height, -shift, 0);
  ink.fill(repeated);
  ink.restore();
  return ink;
}

function fillSurface(ctx, paint, bounds, region = bounds, gradient) {
  if (paint.kind === 'image') {
    drawImagePaint(ctx, paint, bounds);
    return;
  }
  const { left, top } = bounds;
  ctx.globalAlpha = paint.alpha ?? 1;
  if (paint.kind === 'pattern') {
    const width = patternCanvas.width;
    const heightRatio = patternTileHeightRatio(paint);
    const height = Math.round(width * heightRatio);
    if (patternCanvas.height !== height) patternCanvas.height = height;
    const tile = patternCanvas.getContext('2d');
    tile.setTransform(width, 0, 0, height, 0, 0);
    tile.clearRect(0, 0, 1, 1);
    const inkPath = new Path2D(patternPath(paint));
    tile.globalCompositeOperation = 'source-over';
    tile.globalAlpha = paint.baseAlpha;
    tile.fillStyle = paint.colors[0];
    tile.fillRect(0, 0, 1, 1);
    tile.globalCompositeOperation = 'destination-out';
    tile.globalAlpha = 1;
    const blur = patternBlurDeviation(paint);
    if (blur) {
      const ink = blurredPatternInk(inkPath, blur);
      tile.drawImage(ink.canvas, 0, 0, 1, 1);
      ink.globalCompositeOperation = 'source-in';
      ink.fillStyle = paint.colors[1];
      ink.fillRect(0, 0, ink.canvas.width, ink.canvas.height);
      tile.globalCompositeOperation = 'lighter';
      tile.globalAlpha = paint.inkAlpha;
      tile.drawImage(ink.canvas, 0, 0, 1, 1);
    } else {
      tile.fill(inkPath);
      tile.globalCompositeOperation = 'lighter';
      tile.globalAlpha = paint.inkAlpha;
      tile.fillStyle = paint.colors[1];
      tile.fill(inkPath);
    }
    const pattern = ctx.createPattern(patternCanvas, 'repeat');
    const scaleX = paint.size / width;
    const scaleY = paint.size * heightRatio / height;
    pattern.setTransform(patternTransform(paint, left, top).scaleSelf(scaleX, scaleY));
    ctx.fillStyle = pattern;
  } else {
    ctx.fillStyle = paint.kind === 'solid'
      ? paint.hex
      : canvasGradient(ctx, paint, gradient ?? surfaceGradientGeometry(paint, bounds));
  }
  ctx.fillRect(region.left, region.top, region.right - region.left, region.bottom - region.top);
}

function effectBounds(geometry, effect) {
  const { inkBounds, effectStretch, projection } = geometry;
  const horizontal = effect.size * effectStretch;
  const bounds = {
    left: inkBounds.left + effect.offsetX - horizontal,
    right: inkBounds.right + effect.offsetX + horizontal,
    top: inkBounds.top + effect.offsetY - effect.size,
    bottom: inkBounds.bottom + effect.offsetY + effect.size,
  };
  if (!projection) return bounds;

  const { a, b, c, d, e, f } = projection;
  const x = (bounds.left + bounds.right) / 2;
  const y = (bounds.top + bounds.bottom) / 2;
  const centerX = a * x + c * y + e;
  const centerY = b * x + d * y + f;
  const { width, height } = projectedSize(bounds.right - x, bounds.bottom - y, projection);
  return { left: centerX - width, right: centerX + width, top: centerY - height, bottom: centerY + height };
}

function effectTexture(geometry, effect, bounds) {
  const paint = effect.foregroundMaskPaint;
  if (!paint) return null;
  if (paint.kind === 'solid' && paint.alpha === 1) return null;
  if (paint.kind === 'pattern' && paint.baseAlpha === 1 && paint.inkAlpha === 1) return null;
  if (paint.kind === 'gradient' && (paint.opacity ?? 100) === 100 && paint.stops.every(stop => stop.alpha === 1)) return null;
  if (paint.kind === 'image') return { paint, bounds };

  const textureBounds = effectBounds(geometry, { ...effect, size: 0 });
  if (!isLinearGradient(paint) || !geometry.projection) return { paint, bounds: textureBounds };

  const { a, b, c, d, e, f } = geometry.projection;
  const { offsetX, offsetY } = effect;
  const { x1, y1, x2, y2 } = gradientLine(geometry.inkBounds, paint.angle);
  const projectX = (x, y) => a * (x + offsetX) + c * (y + offsetY) + e;
  const projectY = (x, y) => b * (x + offsetX) + d * (y + offsetY) + f;
  return {
    paint,
    bounds: textureBounds,
    gradient: { x1: projectX(x1, y1), y1: projectY(x1, y1), x2: projectX(x2, y2), y2: projectY(x2, y2) },
  };
}

function paintDecoration(ctx, decorationPath, fill, strokeWidth) {
  const path = new Path2D(decorationPath);
  if (strokeWidth) ctx.stroke(path);
  if (fill) ctx.fill(path);
}

function paintText(ctx, geometry, color, { fill, strokeWidth = 0, gradientBounds, decorationPaint }) {
  const { fontSpec, offsetX, offsetY, scaleX, scale, lines } = geometry;
  ctx.translate(offsetX, offsetY);
  ctx.scale(scaleX, scale);
  ctx.fillStyle = gradientBounds
    ? canvasGradient(ctx, color, textGradientLine(geometry, gradientBounds, color.angle))
    : color;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineJoin = 'round';
  if (strokeWidth) ctx.lineWidth = strokeWidth / scale;
  ctx.font = fontSpec;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'ltr';
  for (const { content, x, y, horizontalScale, letterSpacing, decorations } of lines) {
    const scaled = horizontalScale !== 1;
    if (scaled) {
      ctx.save();
      ctx.scale(horizontalScale, 1);
      if (gradientBounds) {
        const lineGeometry = { ...geometry, scaleX: scaleX * horizontalScale };
        ctx.fillStyle = canvasGradient(ctx, color, textGradientLine(lineGeometry, gradientBounds, color.angle));
      }
    }
    ctx.letterSpacing = letterSpacing;
    if (strokeWidth) ctx.strokeText(content, x, y);
    if (fill) ctx.fillText(content, x, y);
    if (decorationPaint) {
      for (const { path, color } of decorations) {
        if (decorationPaint === 'all' || color === null) paintDecoration(ctx, path, fill, strokeWidth);
      }
    }
    if (scaled) ctx.restore();
  }
}

function blurMask(source, blur, color = '#ffffff') {
  blurredMaskCanvas ??= document.createElement('canvas');
  const { width, height } = source;
  if (blurredMaskCanvas.width !== width) blurredMaskCanvas.width = width;
  if (blurredMaskCanvas.height !== height) blurredMaskCanvas.height = height;
  const ctx = blurredMaskCanvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  if ('filter' in ctx) {
    ctx.filter = `blur(${blur}px)`;
    ctx.drawImage(source, 0, 0);
  } else {
    const shift = width + 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 2 * blur;
    ctx.shadowOffsetX = shift;
    ctx.drawImage(source, -shift, 0);
  }
  ctx.restore();
  return ctx;
}

function imagePaintLayer({ width, height }, paint, bounds, transform) {
  imagePaintCanvas ??= document.createElement('canvas');
  if (imagePaintCanvas.width !== width) imagePaintCanvas.width = width;
  if (imagePaintCanvas.height !== height) imagePaintCanvas.height = height;
  const ctx = imagePaintCanvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.setTransform(...transform);
  drawImagePaint(ctx, paint, bounds);
  ctx.restore();
  return ctx;
}

function maskImagePaint(mask, paint, bounds, transform) {
  const ctx = imagePaintLayer(mask, paint, bounds, transform);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0);
  ctx.restore();
  return imagePaintCanvas;
}

function drawEffect(ctx, geometry, effect, ratioX, ratioY, { decorationPaint = 'all' } = {}) {
  const { paint, foregroundMaskPaint, outerOnly } = effect;
  if (foregroundMaskPaint && !visiblePaint(foregroundMaskPaint)) return;
  const { canvas } = ctx;
  const bounds = effectBounds(geometry, effect);
  const texture = effectTexture(geometry, effect, bounds);
  const solid = paint.kind === 'solid' ? paint : null;
  const blur = effect.blur * Math.sqrt(ratioX * ratioY);
  const halo = Math.ceil(3 * blur) + 2;
  const blurPaintMask = blur > 0 && !('filter' in ctx)
    && (outerOnly || !solid || ctx.globalCompositeOperation === 'destination-out');
  const padding = blurPaintMask || outerOnly ? halo : 2;
  const left = Math.max(-halo, Math.floor(bounds.left * ratioX) - padding);
  const right = Math.min(canvas.width + halo, Math.ceil(bounds.right * ratioX) + padding);
  const top = Math.max(-halo, Math.floor(bounds.top * ratioY) - padding);
  const bottom = Math.min(canvas.height + halo, Math.ceil(bounds.bottom * ratioY) + padding);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return;

  const sample = Math.min(1, 16384 / width, 16384 / height, Math.sqrt(32_000_000 / (width * height)));
  const layerWidth = Math.max(1, Math.floor(width * sample));
  const layerHeight = Math.max(1, Math.floor(height * sample));
  if (effectCanvas.width !== layerWidth) effectCanvas.width = layerWidth;
  if (effectCanvas.height !== layerHeight) effectCanvas.height = layerHeight;
  const layer = effectCanvas.getContext('2d');
  layer.resetTransform();
  layer.clearRect(0, 0, layerWidth, layerHeight);
  const sampleX = layerWidth / width;
  const sampleY = layerHeight / height;
  const paintTransform = [sampleX * ratioX, 0, 0, sampleY * ratioY, -left * sampleX, -top * sampleY];
  const region = { left: left / ratioX, top: top / ratioY, right: right / ratioX, bottom: bottom / ratioY };
  layer.setTransform(...paintTransform);
  if (geometry.projection) {
    const { a, b, c, d, e, f } = geometry.projection;
    layer.transform(a, b, c, d, e, f);
  }
  layer.translate(effect.offsetX, effect.offsetY);
  const shapeTransform = outerOnly ? layer.getTransform() : null;
  paintText(layer, geometry, solid?.hex ?? '#ffffff', {
    fill: effect.fill,
    strokeWidth: 2 * effect.size,
    decorationPaint,
  });

  if (texture) {
    layer.save();
    layer.globalCompositeOperation = 'destination-in';
    if (texture.paint.kind === 'image') {
      const surface = imagePaintLayer(effectCanvas, texture.paint, texture.bounds, paintTransform);
      layer.resetTransform();
      layer.drawImage(surface.canvas, 0, 0);
    } else {
      layer.setTransform(...paintTransform);
      fillSurface(layer, texture.paint, texture.bounds, region, texture.gradient);
    }
    layer.restore();
  }

  const sampledBlur = blur * Math.sqrt(sampleX * sampleY);
  const mask = blurPaintMask ? blurMask(effectCanvas, sampledBlur, solid?.hex) : layer;
  let colored = mask.canvas;
  if (paint.kind === 'image') {
    const paintBounds = blurPaintMask ? {
      left: bounds.left - halo / ratioX, top: bounds.top - halo / ratioY,
      right: bounds.right + halo / ratioX, bottom: bounds.bottom + halo / ratioY,
    } : bounds;
    colored = maskImagePaint(mask.canvas, paint, paintBounds, paintTransform);
  } else if (!solid) {
    mask.save();
    mask.setTransform(...paintTransform);
    mask.globalCompositeOperation = 'source-in';
    fillSurface(mask, paint, bounds, region);
    mask.restore();
  }
  if (outerOnly) {
    const outline = blur > 0 && !blurPaintMask
      ? blurMask(colored, sampledBlur)
      : colored.getContext('2d');
    outline.save();
    outline.setTransform(shapeTransform);
    outline.globalCompositeOperation = 'destination-out';
    paintText(outline, geometry, '#ffffff', { fill: true, decorationPaint });
    outline.restore();
    colored = outline.canvas;
  }

  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = solid?.alpha ?? 1;
  let drawX = left;
  if (blur > 0 && !outerOnly) {
    if ('filter' in ctx) {
      ctx.filter = `blur(${blur}px)`;
    } else if (solid && !blurPaintMask) {
      const shift = Math.max(1, right + 1);
      drawX -= shift;
      ctx.shadowColor = solid.hex;
      ctx.shadowBlur = 2 * blur;
      ctx.shadowOffsetX = shift;
    }
  }
  ctx.drawImage(colored, drawX, top, width, height);
  ctx.restore();
}

function usesTextMask(paint) {
  return paint.kind === 'pattern' || paint.kind === 'image' || (paint.kind === 'gradient' && !isLinearGradient(paint));
}

function foregroundMask(paint) {
  return { paint, fill: true, size: 0, blur: 0, offsetX: 0, offsetY: 0 };
}

export function drawLogo(canvas, design, geometry) {
  const ctx = canvas.getContext('2d');
  const { width, height, projection } = geometry;
  const { foreground, foregroundComposite, background, decorations = [] } = design;
  const linkedDecoration = decorations.some(({ color }) => color === null);
  const decorationPaint = linkedDecoration ? 'linked' : null;
  const ratioX = canvas.width / width;
  const ratioY = canvas.height / height;

  ctx.save();
  ctx.setTransform(ratioX, 0, 0, ratioY, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const artboard = { left: 0, top: 0, right: width, bottom: height };
  fillSurface(ctx, background, artboard);
  if (geometry.scaleX === 0) {
    ctx.restore();
    return;
  }
  if (geometry.inkBounds && visiblePaint(background)) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (const effect of geometry.effects) {
      if (effect.composite === 'cutout') {
        drawEffect(ctx, geometry, { ...effect, paint: cutoutPaint }, ratioX, ratioY);
      }
    }
    if (foregroundComposite === 'cutout') {
      drawEffect(ctx, geometry, foregroundMask(cutoutPaint), ratioX, ratioY, { decorationPaint });
    }
    ctx.restore();
  }
  for (const effect of geometry.effects) {
    if (visiblePaint(effect.paint)) drawEffect(ctx, geometry, effect, ratioX, ratioY);
  }
  if (projection) {
    const { a, b, c, d, e, f } = projection;
    ctx.transform(a, b, c, d, e, f);
  }
  if (usesTextMask(foreground) || (linkedDecoration && foreground.kind === 'solid' && foreground.alpha < 1)) {
    if (geometry.inkBounds && visiblePaint(foreground)) {
      drawEffect(ctx, geometry, foregroundMask(foreground), ratioX, ratioY, { decorationPaint });
    }
  } else {
    ctx.save();
    const isGradient = isLinearGradient(foreground);
    ctx.globalAlpha = foreground.alpha ?? 1;
    paintText(ctx, geometry, isGradient ? foreground : foreground.hex, {
      fill: true,
      gradientBounds: isGradient ? geometry.inkBounds ?? artboard : null,
      decorationPaint,
    });
    ctx.restore();
  }
  const customDecorations = decorations.filter(({ color }) => color !== null);
  if (customDecorations.length) {
    const { offsetX, offsetY, scaleX, scale, lines } = geometry;
    ctx.translate(offsetX, offsetY);
    ctx.scale(scaleX, scale);
    ctx.globalAlpha = 1;
    for (const { kind, color } of customDecorations) {
      ctx.fillStyle = color;
      for (const { decorations, horizontalScale } of lines) {
        const band = decorations.find(band => band.kind === kind);
        if (!band) continue;
        ctx.save();
        ctx.scale(horizontalScale, 1);
        paintDecoration(ctx, band.path, true, 0);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function coordinate(value) {
  return Number(value.toFixed(6));
}

function svgGradient(id, paint, geometry) {
  let tag = 'linearGradient';
  let attributes;
  if (paint.gradientType === 'radial') {
    const { cx, cy, radius } = geometry;
    tag = 'radialGradient';
    attributes = `cx="${coordinate(cx)}" cy="${coordinate(cy)}" r="${coordinate(radius)}"`;
  } else {
    const { x1, y1, x2, y2 } = geometry;
    attributes = `x1="${coordinate(x1)}" y1="${coordinate(y1)}" x2="${coordinate(x2)}" y2="${coordinate(y2)}"`;
  }
  const stops = gradientStops(paint).map(({ hex, alpha, position }) =>
    `      <stop offset="${position}" stop-color="${hex}" stop-opacity="${alpha}"/>`
  ).join('\n');
  return `    <${tag} id="${id}" gradientUnits="userSpaceOnUse" ${attributes}>
${stops}
    </${tag}>\n`;
}

function svgRegion({ left, top, right, bottom }) {
  return `x="${coordinate(left)}" y="${coordinate(top)}" width="${coordinate(right - left)}" height="${coordinate(bottom - top)}"`;
}

function svgConicSurface(paint, bounds, region, mask, extent) {
  const left = Math.max(region.left, Math.floor(extent.left) - 2);
  const top = Math.max(region.top, Math.floor(extent.top) - 2);
  const right = Math.min(region.right, Math.ceil(extent.right) + 2);
  const bottom = Math.min(region.bottom, Math.ceil(extent.bottom) + 2);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0 || !visiblePaint(paint)) return '';

  const resolution = Math.min(1, 2048 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * resolution);
  canvas.height = Math.ceil(height * resolution);
  const ctx = canvas.getContext('2d');
  const scaleX = canvas.width / width;
  const scaleY = canvas.height / height;
  const imageRegion = { left, top, right, bottom };
  ctx.setTransform(scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY);
  fillSurface(ctx, paint, bounds, imageRegion);
  return `<image ${svgRegion(imageRegion)} href="${canvas.toDataURL('image/png')}" preserveAspectRatio="none"${mask}/>`;
}

export function createLogoSvg(design, geometry) {
  const { foreground, foregroundComposite, background, font, style, weight, decorations = [] } = design;
  const { width, height, fontSize, letterSpacing, offsetX, offsetY, scaleX, scale, lines, effects, projection } = geometry;
  const fontCss = font.css ? `  <style>${escapeXml(font.css)}</style>\n` : '';
  const projectedTransform = projection
    ? `matrix(${projection.a} ${projection.b} ${projection.c} ${projection.d} ${coordinate(projection.e)} ${coordinate(projection.f)}) `
    : '';
  const transform = `translate(${coordinate(offsetX)} ${coordinate(offsetY)}) scale(${coordinate(scaleX)} ${coordinate(scale)})`;
  const typography = `font-family="${escapeXml(font.family)}" font-style="${style}" font-weight="${weight}" font-size="${fontSize}" letter-spacing="${letterSpacing}"`;
  const artboard = { left: 0, top: 0, right: width, bottom: height };
  const textBounds = geometry.inkBounds ?? artboard;
  const definitions = [];
  function svgFill(paint, id, createGeometry) {
    if (paint.kind === 'solid') {
      const { hex, alpha } = paint;
      return `fill="${hex}" fill-opacity="${alpha}"`;
    }
    definitions.push(svgGradient(id, paint, createGeometry()));
    return `fill="url(#${id})"`;
  }

  function svgSurface(paint, id, bounds, region = bounds, mask = '', { gradient, extent = bounds } = {}) {
    if (paint.kind === 'image') {
      const { centerX, centerY, width, height } = imagePlacement(paint, bounds.right - bounds.left, bounds.bottom - bounds.top);
      const base = paint.underlay && paint.underlay.enabled !== false && paint.alpha > 0
        ? `<rect width="100%" height="100%" fill="${paint.underlay.hex}" fill-opacity="${paint.alpha}"/>`
        : '';
      const rotation = paint.rotation
        ? ` transform="rotate(${paint.rotation} ${coordinate(centerX)} ${coordinate(centerY)})"`
        : '';
      return `<g${mask}><svg ${svgRegion(bounds)} overflow="hidden">${base}<image x="${coordinate(centerX - width / 2)}" y="${coordinate(centerY - height / 2)}" width="${coordinate(width)}" height="${coordinate(height)}" href="${paint.src}" preserveAspectRatio="none" opacity="${paint.alpha}"${rotation}/></svg></g>`;
    }
    if (paint.kind === 'gradient' && paint.gradientType === 'conic') {
      return svgConicSurface(paint, bounds, region, mask, extent);
    }
    let fill;
    if (paint.kind === 'pattern') {
      definitions.push(`    ${svgPattern(paint, id, coordinate(bounds.left), coordinate(bounds.top))}\n`);
      fill = `fill="url(#${id})"`;
    } else {
      fill = svgFill(paint, id, () => gradient ?? surfaceGradientGeometry(paint, bounds));
    }
    return `<rect ${svgRegion(region)} ${fill}${mask}/>`;
  }

  function svgMaskedPaint(paint, id, shape, bounds, region) {
    definitions.push(`    <mask id="mask-${id}" maskUnits="userSpaceOnUse" ${svgRegion(region)}>
      ${shape}
    </mask>\n`);
    return svgSurface(paint, `paint-${id}`, bounds, region, ` mask="url(#mask-${id})"`);
  }

  const svgStart = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  if (scaleX === 0) {
    const backgroundLayer = svgSurface(background, 'paint-background', artboard);
    return `${svgStart}
  <defs>
${definitions.join('')}  </defs>
  ${backgroundLayer}
</svg>
`;
  }

  const canCutBackground = geometry.inkBounds && visiblePaint(background);
  const backgroundCutouts = [];
  const linkedDecoration = decorations.some(({ color }) => color === null);
  const sharedOpacity = linkedDecoration && foreground.kind === 'solid' ? foreground.alpha : 1;
  const foregroundPaint = sharedOpacity < 1 ? { ...foreground, alpha: 1 } : foreground;
  const foregroundFill = usesTextMask(foreground) ? '' : svgFill(foregroundPaint, 'paint-foreground',
    () => textGradientLine(geometry, textBounds, foreground.angle));
  const scaledGradient = isLinearGradient(foreground) && lines.some(line => line.horizontalScale !== 1);
  const decorationPaths = new Map(decorations.map(({ kind }) => [kind, []]));
  const textLines = lines
    .filter(({ content }) => content)
    .map(({ content, x, y, horizontalScale, letterSpacing: lineSpacing, decorations }, index) => {
      const spacing = lineSpacing === letterSpacing ? '' : ` letter-spacing="${lineSpacing}"`;
      const transform = horizontalScale === 1 ? '' : ` transform="scale(${coordinate(horizontalScale)} 1)"`;
      let fill = '';
      if (scaledGradient && horizontalScale !== 1) {
        const id = `paint-line-${index}`;
        definitions.push(`    <linearGradient id="${id}" href="#paint-foreground" gradientTransform="scale(${coordinate(1 / horizontalScale)} 1)"/>\n`);
        fill = `fill: var(--line-paint, url(#${id}))`;
      }
      for (const { kind, color, path } of decorations) {
        const paint = color === null && fill ? ` style="${fill}"` : '';
        decorationPaths.get(kind).push(`      <path d="${path}"${transform}${paint}/>`);
      }
      const textStyle = fill ? `white-space: pre; ${fill}` : 'white-space: pre';
      return `    <text xml:space="preserve" style="${textStyle}" x="${coordinate(x)}" y="${coordinate(y)}"${spacing}${transform}>${escapeXml(content)}</text>`;
    })
    .join('\n');
  const drawnDecorations = decorations.filter(({ kind }) => decorationPaths.get(kind).length);
  for (const { kind } of drawnDecorations) {
    definitions.push(`    <g id="logo-decoration-${kind}">\n${decorationPaths.get(kind).join('\n')}\n    </g>\n`);
  }
  const decorationShape = (kind, placement, paint) => `<use href="#logo-decoration-${kind}" ${placement} ${paint}/>`;
  const filters = effects.map((effect, index) => {
    if (!effect.blur) return '';
    const halo = Math.ceil(3 * effect.blur) + 2;
    return `    <filter id="effect-${index}" filterUnits="userSpaceOnUse" x="${-halo}" y="${-halo}" width="${width + 2 * halo}" height="${height + 2 * halo}" color-interpolation-filters="sRGB">
      <feGaussianBlur stdDeviation="${effect.blur}"/>
    </filter>\n`;
  }).join('');
  const effectLayers = effects.map((effect, index) => {
    const { paint, foregroundMaskPaint, outerOnly } = effect;
    if (foregroundMaskPaint && !visiblePaint(foregroundMaskPaint)) return '';
    const filter = effect.blur ? ` filter="url(#effect-${index})"` : '';
    const offset = `translate(${effect.offsetX} ${effect.offsetY})`;
    const solid = paint.kind === 'solid' ? paint : null;
    const bounds = effectBounds(geometry, effect);
    const halo = Math.ceil(3 * effect.blur) + 2;
    const region = { left: -halo, top: -halo, right: width + halo, bottom: height + halo };
    const texture = effectTexture(geometry, effect, bounds);
    let mask = '';
    if (texture) {
      const id = `effect-texture-${index}`;
      const surface = svgSurface(texture.paint, id, texture.bounds, region, '', { gradient: texture.gradient, extent: bounds });
      definitions.push(`    <mask id="mask-${id}" maskUnits="userSpaceOnUse" ${svgRegion(region)} style="mask-type:alpha">
      ${surface}
    </mask>\n`);
      mask = ` mask="url(#mask-${id})"`;
    }
    const placement = `transform="${projectedTransform}${offset} ${transform}"`;
    function effectShape(color, { fill = effect.fill, size = effect.size } = {}) {
      const stroke = size
        ? ` stroke="${color}" stroke-width="${coordinate(2 * size / scale)}" stroke-linejoin="round"`
        : '';
      const fillColor = fill ? color : 'none';
      const paintOverride = scaledGradient ? ` style="--line-paint:${fillColor}"` : '';
      const attributes = `fill="${fillColor}"${stroke}${paintOverride}`;
      return `<use href="#logo-text" ${placement} ${attributes}/>` + drawnDecorations.map(({ kind }) =>
        decorationShape(kind, placement, attributes)).join('');
    }
    let outlineMask = '';
    if (outerOnly) {
      const id = `mask-outline-${index}`;
      const extent = svgRegion(region);
      definitions.push(`    <mask id="${id}" maskUnits="userSpaceOnUse" ${extent}>
      <rect ${extent} fill="#ffffff"/>
      ${effectShape('#000000', { fill: true, size: 0 })}
    </mask>\n`);
      outlineMask = ` mask="url(#${id})"`;
    }
    const maskEffect = layer => mask ? `<g${mask}>${layer}</g>` : layer;
    if (canCutBackground && effect.composite === 'cutout') {
      backgroundCutouts.push(`<g${filter}${outlineMask}>${maskEffect(effectShape(cutoutPaint.hex))}</g>`);
    }
    if (!visiblePaint(paint)) return '';
    const layer = solid
      ? `<g opacity="${solid.alpha}">${effectShape(solid.hex)}</g>`
      : svgMaskedPaint(paint, `effect-${index}`, effectShape('#ffffff'), bounds, region);
    return `  <g${filter}${outlineMask}>
    ${maskEffect(layer)}
  </g>
`;
  }).join('');

  const placement = `transform="${projectedTransform}${transform}"`;
  const textShape = `<use href="#logo-text" ${placement}`;
  const linkedDecorations = drawnDecorations.filter(({ color }) => color === null);
  if (canCutBackground && foregroundComposite === 'cutout') {
    const paintOverride = scaledGradient ? ` style="--line-paint:${cutoutPaint.hex}"` : '';
    const attributes = `fill="${cutoutPaint.hex}"${paintOverride}`;
    backgroundCutouts.push(`${textShape} ${attributes}/>` + linkedDecorations.map(({ kind }) =>
      decorationShape(kind, placement, attributes)).join(''));
  }
  let foregroundLayer = `${textShape} ${foregroundFill}/>`;
  if (linkedDecorations.length) {
    foregroundLayer += linkedDecorations.map(({ kind }) => `\n  ${decorationShape(kind, placement, foregroundFill)}`).join('');
    if (sharedOpacity < 1) foregroundLayer = `<g opacity="${sharedOpacity}">${foregroundLayer}</g>`;
  }
  if (usesTextMask(foreground)) {
    const decorationMask = linkedDecorations.map(({ kind }) => decorationShape(kind, placement, 'fill="#ffffff"')).join('');
    foregroundLayer = geometry.inkBounds && visiblePaint(foreground)
      ? svgMaskedPaint(foreground, 'foreground', `${textShape} fill="#ffffff"/>${decorationMask}`,
        effectBounds(geometry, foregroundMask(foreground)), artboard)
      : '';
  }
  const decorationLayer = drawnDecorations.filter(({ color }) => color !== null)
    .map(({ kind, color }) => `  ${decorationShape(kind, placement, `fill="${escapeXml(color)}"`)}\n`).join('');
  let backgroundMask = '';
  if (backgroundCutouts.length) {
    const region = svgRegion(artboard);
    definitions.push(`    <filter id="invert-cutout-alpha" filterUnits="userSpaceOnUse" ${region}>
      <feComponentTransfer in="SourceAlpha"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>
    </filter>
    <mask id="mask-background" maskUnits="userSpaceOnUse" ${region} style="mask-type:alpha">
      <g filter="url(#invert-cutout-alpha)">${backgroundCutouts.join('')}</g>
    </mask>\n`);
    backgroundMask = ' mask="url(#mask-background)"';
  }
  const backgroundLayer = svgSurface(background, 'paint-background', artboard, artboard, backgroundMask);
  return `${svgStart}
${fontCss}  <defs>
${filters}${definitions.join('')}
    <g id="logo-text" ${typography}>
${textLines}
    </g>
  </defs>
  ${backgroundLayer}
${effectLayers}  ${foregroundLayer}
${decorationLayer}</svg>
`;
}
