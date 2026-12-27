const autoFontSize = 100;
const fitPadding = 1;
const measurement = document.createElement('canvas').getContext('2d');
const effectCanvas = document.createElement('canvas');
let blurredMaskCanvas;
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function textEffects({ outline, shadow }) {
  const effects = [];
  if (shadow?.paint.stops.some(stop => stop.alpha > 0)) effects.push({ ...shadow, fill: true });
  if (outline?.size > 0 && outline.paint.stops.some(stop => stop.alpha > 0)) {
    effects.push({ ...outline, fill: false, offsetX: 0, offsetY: 0 });
  }
  return effects;
}

function effectMargins(effects, stretch) {
  const margins = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const effect of effects) {
    const horizontal = effect.size * stretch + 3 * effect.blur;
    const vertical = effect.size + 3 * effect.blur;
    margins.left = Math.max(margins.left, horizontal - effect.offsetX);
    margins.right = Math.max(margins.right, horizontal + effect.offsetX);
    margins.top = Math.max(margins.top, vertical - effect.offsetY);
    margins.bottom = Math.max(margins.bottom, vertical + effect.offsetY);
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

function layout(design) {
  const { width, height, font, text, style, weight, spacing, lineHeight, stretch, align } = design;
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

  const ink = inkWidth > 0 ? { width: inkWidth, height: inkBottom - inkTop } : null;
  const fitted = design.fittedScale !== undefined && ink;
  const effects = ink ? textEffects(design) : [];
  const effectStretch = stretch * widestScale;
  const margins = effectMargins(effects, effectStretch);
  const extraWidth = margins.left + margins.right;
  const extraHeight = margins.top + margins.bottom;
  let scale = 1;
  if (design.fontSize === undefined) {
    scale = fitted ? Math.min(
      design.fittedScale,
      Math.max(1, width - 2 * fitPadding - extraWidth) / (ink.width * stretch),
      Math.max(1, height - 2 * fitPadding - extraHeight) / ink.height,
    ) : Math.min(
      Math.max(0.76, width * 0.76 - extraWidth) / Math.max(1, blockWidth * stretch),
      Math.max(0.76, height * 0.76 - extraHeight) / Math.max(1, bottom - top),
    );
  }
  const scaleX = scale * stretch;
  const alignment = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  const inset = fitted ? fitPadding : width * 0.1;
  const offsetX = inset + margins.left
    + alignment * (width - 2 * inset - extraWidth - blockWidth * scaleX) + (design.textOffsetX ?? 0);
  const blockHeight = (fitted ? ink.height : bottom - top) * scale;
  const offsetY = (height - blockHeight - extraHeight) / 2
    + margins.top - (fitted ? inkTop : top) * scale + (design.textOffsetY ?? 0);

  return {
    fontSize,
    fontSpec,
    letterSpacing,
    offsetX,
    offsetY,
    scaleX,
    scale,
    ink,
    effects,
    effectStretch,
    extraWidth,
    extraHeight,
    inkBounds: {
      left: offsetX,
      right: offsetX + blockWidth * scaleX,
      top: offsetY + inkTop * scale,
      bottom: offsetY + inkBottom * scale,
    },
    lines: lines.map(({ content, baseline, left, lineWidth, horizontalScale, tracking }) => ({
      content,
      x: alignment * (blockWidth / horizontalScale - lineWidth) - left,
      y: baseline,
      horizontalScale,
      letterSpacing: `${tracking}px`,
    })),
  };
}

export function fitLogoToText(design) {
  const { ink, scale, scaleX, extraWidth, extraHeight } = layout(design);
  if (!ink) return null;
  return {
    width: Math.ceil(ink.width * scaleX + extraWidth) + 2 * fitPadding,
    height: Math.ceil(ink.height * scale + extraHeight) + 2 * fitPadding,
    scale,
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

function effectBounds(geometry, effect) {
  const { inkBounds, effectStretch } = geometry;
  const horizontal = effect.size * effectStretch;
  return {
    left: inkBounds.left + effect.offsetX - horizontal,
    right: inkBounds.right + effect.offsetX + horizontal,
    top: inkBounds.top + effect.offsetY - effect.size,
    bottom: inkBounds.bottom + effect.offsetY + effect.size,
  };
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

function drawEffect(ctx, geometry, effect, ratioX, ratioY) {
  const { canvas } = ctx;
  const bounds = effectBounds(geometry, effect);
  const { paint } = effect;
  const solid = paint.stops.length === 1 ? paint.stops[0] : null;
  const blur = effect.blur * Math.sqrt(ratioX * ratioY);
  const halo = Math.ceil(3 * blur) + 2;
  const blurGradientMask = !solid && blur > 0 && !('filter' in ctx);
  const padding = blurGradientMask ? halo : 2;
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
  layer.setTransform(sampleX * ratioX, 0, 0, sampleY * ratioY, -left * sampleX, -top * sampleY);
  layer.translate(effect.offsetX, effect.offsetY);
  paintText(layer, geometry, solid?.hex ?? '#ffffff', effect.fill, 2 * effect.size);

  const colored = blurGradientMask ? blurMask(effectCanvas, blur * Math.sqrt(sampleX * sampleY)) : layer;
  if (!solid) {
    colored.save();
    colored.setTransform(sampleX * ratioX, 0, 0, sampleY * ratioY, -left * sampleX, -top * sampleY);
    colored.globalCompositeOperation = 'source-in';
    colored.fillStyle = canvasGradient(colored, paint, gradientLine(bounds, paint.angle));
    colored.fillRect(left / ratioX, top / ratioY, width / ratioX, height / ratioY);
    colored.restore();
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
  ctx.drawImage(colored.canvas, drawX, top, width, height);
  ctx.restore();
}

export function drawLogo(canvas, design) {
  const ctx = canvas.getContext('2d');
  const { width, height, foreground, background } = design;
  const geometry = layout(design);
  const ratioX = canvas.width / width;
  const ratioY = canvas.height / height;

  ctx.save();
  ctx.setTransform(ratioX, 0, 0, ratioY, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const artboard = { left: 0, top: 0, right: width, bottom: height };
  const backgroundSolid = background.stops.length === 1 ? background.stops[0] : null;
  ctx.fillStyle = backgroundSolid?.hex ?? canvasGradient(ctx, background, gradientLine(artboard, background.angle));
  ctx.globalAlpha = backgroundSolid?.alpha ?? 1;
  ctx.fillRect(0, 0, width, height);
  for (const effect of geometry.effects) drawEffect(ctx, geometry, effect, ratioX, ratioY);
  const foregroundSolid = foreground.stops.length === 1 ? foreground.stops[0] : null;
  ctx.globalAlpha = foregroundSolid?.alpha ?? 1;
  const textBounds = geometry.ink ? geometry.inkBounds : artboard;
  paintText(ctx, geometry, foregroundSolid?.hex ?? foreground, true, 0, foregroundSolid ? null : textBounds);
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

export function createLogoSvg(design) {
  const { width, height, foreground, background, font, style, weight } = design;
  const geometry = layout(design);
  const { fontSize, letterSpacing, offsetX, offsetY, scaleX, scale, lines, effects } = geometry;
  const fontCss = font.css ? `  <style>${escapeXml(font.css)}</style>\n` : '';
  const transform = `translate(${coordinate(offsetX)} ${coordinate(offsetY)}) scale(${coordinate(scaleX)} ${coordinate(scale)})`;
  const typography = `font-family="${escapeXml(font.family)}" font-style="${style}" font-weight="${weight}" font-size="${fontSize}" letter-spacing="${letterSpacing}"`;
  const artboard = { left: 0, top: 0, right: width, bottom: height };
  const textBounds = geometry.ink ? geometry.inkBounds : artboard;
  const definitions = [];
  function svgFill(paint, id, createLine) {
    if (paint.stops.length === 1) {
      const { hex, alpha } = paint.stops[0];
      return `fill="${hex}" fill-opacity="${alpha}"`;
    }
    definitions.push(svgGradient(id, paint, createLine()));
    return `fill="url(#${id})"`;
  }

  const backgroundFill = svgFill(background, 'paint-background', () => gradientLine(artboard, background.angle));
  const foregroundFill = svgFill(foreground, 'paint-foreground', () => textGradientLine(geometry, textBounds, foreground.angle));
  const scaledGradient = foreground.stops.length > 1 && lines.some(line => line.horizontalScale !== 1);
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
    const solid = paint.stops.length === 1 ? paint.stops[0] : null;
    const color = solid?.hex ?? '#ffffff';
    const stroke = effect.size
      ? ` stroke="${color}" stroke-width="${coordinate(2 * effect.size / scale)}" stroke-linejoin="round"`
      : '';
    const fillColor = effect.fill ? color : 'none';
    const paintOverride = scaledGradient ? ` style="--line-paint:${fillColor}"` : '';
    const shape = `<use href="#logo-text" transform="${offset} ${transform}" fill="${fillColor}"${stroke}${paintOverride}/>`;
    if (solid) {
      return `  <g opacity="${solid.alpha}"${filter}>
    ${shape}
  </g>
`;
    }

    const halo = Math.ceil(3 * effect.blur) + 2;
    const region = `x="${-halo}" y="${-halo}" width="${width + 2 * halo}" height="${height + 2 * halo}"`;
    const fill = svgFill(paint, `paint-effect-${index}`, () => gradientLine(effectBounds(geometry, effect), paint.angle));
    definitions.push(`    <mask id="mask-effect-${index}" maskUnits="userSpaceOnUse" ${region}>
      ${shape}
    </mask>\n`);
    return `  <g${filter}>
    <rect ${region} ${fill} mask="url(#mask-effect-${index})"/>
  </g>
`;
  }).join('');

  const defs = filters || definitions.length ? `  <defs>\n${filters}${definitions.join('')}  </defs>\n` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${fontCss}${defs}  <rect width="${width}" height="${height}" ${backgroundFill}/>
${effectLayers}  <g transform="${transform}" ${foregroundFill}>
    <g id="logo-text" ${typography}>
${textLines}
    </g>
  </g>
</svg>
`;
}
