import { imagePlacement, patternPaths, patternTile } from './paint.js?v=2';

const autoFontSize = 100;
const measurement = document.createElement('canvas').getContext('2d');
const effectCanvas = document.createElement('canvas');
const patternCanvas = document.createElement('canvas');
patternCanvas.width = patternCanvas.height = 128;
let inkMeasurement;
let blurredMaskCanvas;
let imagePaintCanvas;
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function textEffects({ outline, shadow, flipHorizontal, flipVertical }) {
  const effects = [];
  if (shadow && visiblePaint(shadow.paint)) effects.push({ ...shadow, fill: true });
  if (outline?.size > 0 && visiblePaint(outline.paint)) {
    effects.push({ ...outline, fill: false, offsetX: 0, offsetY: 0 });
  }
  if (flipHorizontal || flipVertical) {
    for (const effect of effects) {
      if (effect.paint.kind !== 'gradient') continue;
      const angle = flipVertical ? 180 - effect.paint.angle : effect.paint.angle;
      effect.paint = { ...effect.paint, angle: flipHorizontal ? -angle : angle };
    }
  }
  return effects;
}

function visiblePaint(paint) {
  if (paint.kind === 'gradient') return paint.stops.some(stop => stop.alpha > 0);
  return paint.alpha > 0 || (paint.kind === 'image' && paint.underlay?.alpha > 0);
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
  paintText(ctx, { fontSpec, lines, offsetX: inset, offsetY: inset - top * scale, scaleX, scale }, '#000000', true, 0);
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
  const { font, text, style, weight, spacing, lineHeight, align } = design;
  const padding = design.padding ?? { top: 0, bottom: 0, left: 0, right: 0 };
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

  let blockWidth = 0;
  let top = Infinity;
  let bottom = -Infinity;
  let inkWidth = 0;
  let inkTop = Infinity;
  let inkBottom = -Infinity;
  let widestScale = 1;
  for (const { ascent, descent, baseline, lineWidth, horizontalScale, hasInk } of lines) {
    const width = lineWidth * horizontalScale;
    if (!justified || hasInk) blockWidth = Math.max(blockWidth, width);
    top = Math.min(top, baseline - ascent);
    bottom = Math.max(bottom, baseline + descent);
    if (hasInk) {
      inkWidth = Math.max(inkWidth, width);
      inkTop = Math.min(inkTop, baseline - ascent);
      inkBottom = Math.max(inkBottom, baseline + descent);
      widestScale = Math.max(widestScale, horizontalScale);
    }
  }

  const hasInk = inkWidth > 0;
  const inkHeight = hasInk ? inkBottom - inkTop : 0;
  const useInkBounds = fixedFontSize || autoStretch;
  if (useInkBounds) blockWidth = inkWidth;
  const alignment = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  const positionedLines = lines.map(({ content, baseline, left, lineWidth, horizontalScale, tracking }) => ({
    content,
    x: alignment * (blockWidth / horizontalScale - lineWidth) - left,
    y: baseline,
    horizontalScale,
    letterSpacing: `${tracking}px`,
  }));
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
  const transform = textTransform(design);
  const effects = hasInk ? textEffects(design) : [];
  const effectStretch = stretch * widestScale;
  const margins = effectMargins(effects, effectStretch, transform);
  const extraWidth = padding.left + padding.right + margins.left + margins.right;
  const extraHeight = padding.top + padding.bottom + margins.top + margins.bottom;
  const projected = projectedSize(blockWidth * stretch, blockHeight, transform);
  const width = design.width ?? Math.max(1, Math.ceil(projected.width + extraWidth));
  const height = design.height ?? Math.max(1, Math.ceil(projected.height + extraHeight));
  const scale = fixedFontSize ? 1 : Math.min(
    Math.max(1, width - extraWidth) / Math.max(1, projected.width),
    Math.max(1, height - extraHeight) / Math.max(1, projected.height),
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
    inkBounds: hasInk ? {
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

function orderedStops(paint) {
  return [...paint.stops].sort((a, b) => a.position - b.position);
}

function canvasGradient(ctx, paint, line) {
  const gradient = ctx.createLinearGradient(line.x1, line.y1, line.x2, line.y2);
  for (const { hex, alpha, position } of orderedStops(paint)) {
    gradient.addColorStop(position, `rgb(${Number.parseInt(hex.slice(1, 3), 16)} ${Number.parseInt(hex.slice(3, 5), 16)} ${Number.parseInt(hex.slice(5, 7), 16)} / ${alpha})`);
  }
  return gradient;
}

function drawImagePaint(ctx, paint, { left, top, right, bottom }) {
  const width = right - left;
  const height = bottom - top;
  const placement = imagePlacement(paint, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  if (paint.underlay?.alpha > 0) {
    ctx.globalAlpha = paint.underlay.alpha;
    ctx.fillStyle = paint.underlay.hex;
    ctx.fillRect(left, top, width, height);
  }
  ctx.globalAlpha = paint.alpha;
  ctx.drawImage(paint.image, left + placement.left, top + placement.top, placement.width, placement.height);
  ctx.restore();
}

function fillSurface(ctx, paint, bounds, region = bounds) {
  if (paint.kind === 'image') {
    drawImagePaint(ctx, paint, bounds);
    return;
  }
  const { left, top } = bounds;
  ctx.globalAlpha = paint.alpha ?? 1;
  if (paint.kind === 'pattern') {
    const tile = patternCanvas.getContext('2d');
    tile.setTransform(patternCanvas.width, 0, 0, patternCanvas.height, 0, 0);
    tile.fillStyle = paint.colors[0];
    tile.fillRect(0, 0, 1, 1);
    tile.fillStyle = paint.colors[1];
    tile.fill(new Path2D(patternPaths[paint.pattern]));
    const pattern = ctx.createPattern(patternCanvas, 'repeat');
    const scale = paint.size / patternCanvas.width;
    pattern.setTransform({ a: scale, d: scale, e: left, f: top });
    ctx.fillStyle = pattern;
  } else {
    ctx.fillStyle = paint.kind === 'solid' ? paint.hex : canvasGradient(ctx, paint, gradientLine(bounds, paint.angle));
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

function paintText(ctx, geometry, color, fill, strokeWidth, gradientBounds) {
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
  for (const { content, x, y, horizontalScale, letterSpacing } of lines) {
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
    if (scaled) ctx.restore();
  }
}

function blurMask(source, blur) {
  blurredMaskCanvas ??= document.createElement('canvas');
  const { width, height } = source;
  if (blurredMaskCanvas.width !== width) blurredMaskCanvas.width = width;
  if (blurredMaskCanvas.height !== height) blurredMaskCanvas.height = height;
  const ctx = blurredMaskCanvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  const shift = width + 1;
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 2 * blur;
  ctx.shadowOffsetX = shift;
  ctx.drawImage(source, -shift, 0);
  ctx.restore();
  return ctx;
}

function maskImagePaint(mask, paint, bounds, transform) {
  imagePaintCanvas ??= document.createElement('canvas');
  if (imagePaintCanvas.width !== mask.width) imagePaintCanvas.width = mask.width;
  if (imagePaintCanvas.height !== mask.height) imagePaintCanvas.height = mask.height;
  const ctx = imagePaintCanvas.getContext('2d');
  ctx.clearRect(0, 0, mask.width, mask.height);
  ctx.save();
  ctx.setTransform(...transform);
  drawImagePaint(ctx, paint, bounds);
  ctx.resetTransform();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0);
  ctx.restore();
  return imagePaintCanvas;
}

function drawEffect(ctx, geometry, effect, ratioX, ratioY) {
  const { canvas } = ctx;
  const bounds = effectBounds(geometry, effect);
  const { paint } = effect;
  const solid = paint.kind === 'solid' ? paint : null;
  const blur = effect.blur * Math.sqrt(ratioX * ratioY);
  const halo = Math.ceil(3 * blur) + 2;
  const blurPaintMask = !solid && blur > 0 && !('filter' in ctx);
  const padding = blurPaintMask ? halo : 2;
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
  layer.setTransform(...paintTransform);
  if (geometry.projection) {
    const { a, b, c, d, e, f } = geometry.projection;
    layer.transform(a, b, c, d, e, f);
  }
  layer.translate(effect.offsetX, effect.offsetY);
  paintText(layer, geometry, solid?.hex ?? '#ffffff', effect.fill, 2 * effect.size);

  const mask = blurPaintMask ? blurMask(effectCanvas, blur * Math.sqrt(sampleX * sampleY)) : layer;
  let colored = mask.canvas;
  if (paint.kind === 'image') {
    const paintBounds = blurPaintMask ? {
      left: bounds.left - halo / ratioX, top: bounds.top - halo / ratioY,
      right: bounds.right + halo / ratioX, bottom: bounds.bottom + halo / ratioY,
    } : bounds;
    colored = maskImagePaint(mask.canvas, paint, paintBounds, paintTransform);
  } else if (!solid) {
    const region = { left: left / ratioX, top: top / ratioY, right: right / ratioX, bottom: bottom / ratioY };
    mask.save();
    mask.setTransform(...paintTransform);
    mask.globalCompositeOperation = 'source-in';
    fillSurface(mask, paint, bounds, region);
    mask.restore();
  }

  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = solid?.alpha ?? 1;
  let drawX = left;
  if (blur > 0) {
    if ('filter' in ctx) {
      ctx.filter = `blur(${blur}px)`;
    } else if (solid) {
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
  return paint.kind === 'pattern' || paint.kind === 'image';
}

function foregroundMask(paint) {
  return { paint, fill: true, size: 0, blur: 0, offsetX: 0, offsetY: 0 };
}

export function drawLogo(canvas, design, geometry) {
  const ctx = canvas.getContext('2d');
  const { width, height, projection } = geometry;
  const { foreground, background } = design;
  const ratioX = canvas.width / width;
  const ratioY = canvas.height / height;

  ctx.save();
  ctx.setTransform(ratioX, 0, 0, ratioY, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const artboard = { left: 0, top: 0, right: width, bottom: height };
  fillSurface(ctx, background, artboard);
  for (const effect of geometry.effects) drawEffect(ctx, geometry, effect, ratioX, ratioY);
  if (usesTextMask(foreground)) {
    if (geometry.inkBounds && visiblePaint(foreground)) {
      drawEffect(ctx, geometry, foregroundMask(foreground), ratioX, ratioY);
    }
  } else {
    if (projection) {
      const { a, b, c, d, e, f } = projection;
      ctx.transform(a, b, c, d, e, f);
    }
    const isGradient = foreground.kind === 'gradient';
    ctx.globalAlpha = foreground.alpha ?? 1;
    paintText(ctx, geometry, isGradient ? foreground : foreground.hex, true, 0,
      isGradient ? geometry.inkBounds ?? artboard : null);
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

function svgGradient(id, paint, line) {
  const { x1, y1, x2, y2 } = line;
  const stops = orderedStops(paint).map(({ hex, alpha, position }) =>
    `      <stop offset="${position}" stop-color="${hex}" stop-opacity="${alpha}"/>`
  ).join('\n');
  return `    <linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${coordinate(x1)}" y1="${coordinate(y1)}" x2="${coordinate(x2)}" y2="${coordinate(y2)}">
${stops}
    </linearGradient>\n`;
}

function svgRegion({ left, top, right, bottom }) {
  return `x="${coordinate(left)}" y="${coordinate(top)}" width="${coordinate(right - left)}" height="${coordinate(bottom - top)}"`;
}

export function createLogoSvg(design, geometry) {
  const { foreground, background, font, style, weight } = design;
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
  function svgFill(paint, id, createLine) {
    if (paint.kind === 'solid') {
      const { hex, alpha } = paint;
      return `fill="${hex}" fill-opacity="${alpha}"`;
    }
    definitions.push(svgGradient(id, paint, createLine()));
    return `fill="url(#${id})"`;
  }

  function svgSurface(paint, id, bounds, region = bounds, mask = '') {
    if (paint.kind === 'image') {
      const placement = imagePlacement(paint, bounds.right - bounds.left, bounds.bottom - bounds.top);
      const base = paint.underlay?.alpha > 0
        ? `<rect width="100%" height="100%" fill="${paint.underlay.hex}" fill-opacity="${paint.underlay.alpha}"/>`
        : '';
      return `<g${mask}><svg ${svgRegion(bounds)} overflow="hidden">${base}<image x="${coordinate(placement.left)}" y="${coordinate(placement.top)}" width="${coordinate(placement.width)}" height="${coordinate(placement.height)}" href="${paint.src}" preserveAspectRatio="none" opacity="${paint.alpha}"/></svg></g>`;
    }
    let fill;
    if (paint.kind === 'pattern') {
      const { size } = paint;
      definitions.push(`    <pattern id="${id}" patternUnits="userSpaceOnUse" x="${coordinate(bounds.left)}" y="${coordinate(bounds.top)}" width="${size}" height="${size}" viewBox="0 0 1 1">${patternTile(paint)}</pattern>\n`);
      fill = `fill="url(#${id})" fill-opacity="${paint.alpha}"`;
    } else {
      fill = svgFill(paint, id, () => gradientLine(bounds, paint.angle));
    }
    return `<rect ${svgRegion(region)} ${fill}${mask}/>`;
  }

  function svgMaskedPaint(paint, id, shape, bounds, region) {
    definitions.push(`    <mask id="mask-${id}" maskUnits="userSpaceOnUse" ${svgRegion(region)}>
      ${shape}
    </mask>\n`);
    return svgSurface(paint, `paint-${id}`, bounds, region, ` mask="url(#mask-${id})"`);
  }

  const backgroundLayer = svgSurface(background, 'paint-background', artboard);
  const foregroundFill = usesTextMask(foreground) ? '' : svgFill(foreground, 'paint-foreground',
    () => textGradientLine(geometry, textBounds, foreground.angle));
  const scaledGradient = foreground.kind === 'gradient' && lines.some(line => line.horizontalScale !== 1);
  const textLines = lines
    .filter(({ content }) => content)
    .map(({ content, x, y, horizontalScale, letterSpacing: lineSpacing }, index) => {
      const spacing = lineSpacing === letterSpacing ? '' : ` letter-spacing="${lineSpacing}"`;
      const transform = horizontalScale === 1 ? '' : ` transform="scale(${coordinate(horizontalScale)} 1)"`;
      let fill = '';
      if (scaledGradient && horizontalScale !== 1) {
        const id = `paint-line-${index}`;
        definitions.push(`    <linearGradient id="${id}" href="#paint-foreground" gradientTransform="scale(${coordinate(1 / horizontalScale)} 1)"/>\n`);
        fill = `; fill: var(--line-paint, url(#${id}))`;
      }
      return `    <text xml:space="preserve" style="white-space: pre${fill}" x="${coordinate(x)}" y="${coordinate(y)}"${spacing}${transform}>${escapeXml(content)}</text>`;
    })
    .join('\n');
  const filters = effects.map((effect, index) => {
    if (!effect.blur) return '';
    const halo = Math.ceil(3 * effect.blur) + 2;
    return `    <filter id="effect-${index}" filterUnits="userSpaceOnUse" x="${-halo}" y="${-halo}" width="${width + 2 * halo}" height="${height + 2 * halo}" color-interpolation-filters="sRGB">
      <feGaussianBlur stdDeviation="${effect.blur}"/>
    </filter>\n`;
  }).join('');
  const effectLayers = effects.map((effect, index) => {
    const filter = effect.blur ? ` filter="url(#effect-${index})"` : '';
    const offset = `translate(${effect.offsetX} ${effect.offsetY})`;
    const { paint } = effect;
    const solid = paint.kind === 'solid' ? paint : null;
    const color = solid?.hex ?? '#ffffff';
    const stroke = effect.size
      ? ` stroke="${color}" stroke-width="${coordinate(2 * effect.size / scale)}" stroke-linejoin="round"`
      : '';
    const fillColor = effect.fill ? color : 'none';
    const paintOverride = scaledGradient ? ` style="--line-paint:${fillColor}"` : '';
    const shape = `<use href="#logo-text" transform="${projectedTransform}${offset} ${transform}" fill="${fillColor}"${stroke}${paintOverride}/>`;
    if (solid) {
      return `  <g opacity="${solid.alpha}"${filter}>
    ${shape}
  </g>
`;
    }

    const halo = Math.ceil(3 * effect.blur) + 2;
    const region = { left: -halo, top: -halo, right: width + halo, bottom: height + halo };
    const layer = svgMaskedPaint(paint, `effect-${index}`, shape, effectBounds(geometry, effect), region);
    return `  <g${filter}>
    ${layer}
  </g>
`;
  }).join('');

  const textShape = `<use href="#logo-text" transform="${projectedTransform}${transform}"`;
  let foregroundLayer = `${textShape} ${foregroundFill}/>`;
  if (usesTextMask(foreground)) {
    foregroundLayer = geometry.inkBounds && visiblePaint(foreground)
      ? svgMaskedPaint(foreground, 'foreground', `${textShape} fill="#ffffff"/>`,
        effectBounds(geometry, foregroundMask(foreground)), artboard)
      : '';
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${fontCss}  <defs>
${filters}${definitions.join('')}
    <g id="logo-text" ${typography}>
${textLines}
    </g>
  </defs>
  ${backgroundLayer}
${effectLayers}  ${foregroundLayer}
</svg>
`;
}
