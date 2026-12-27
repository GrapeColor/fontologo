export const defaultPatternCoverage = {
  stripes: 50,
  checker: 50,
  dots: 19.635,
};

export function patternPath({ pattern, coverage }) {
  const fraction = coverage / 100;
  if (fraction === 0) return '';
  if (fraction === 1) return 'M0 0H1V1H0Z';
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

export function patternTile(paint) {
  const { colors, baseAlpha, inkAlpha } = paint;
  return `<rect width="1" height="1" fill="${colors[0]}" fill-opacity="${baseAlpha}"/><path d="${patternPath(paint)}" fill="${colors[1]}" fill-opacity="${inkAlpha}"/>`;
}

export function imagePlacement({ image, zoom = 1, x = 0, y = 0 }, width, height) {
  const scale = zoom * Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const imageWidth = image.naturalWidth * scale;
  const imageHeight = image.naturalHeight * scale;
  return {
    left: (width - imageWidth) / 2 + width * x,
    top: (height - imageHeight) / 2 + height * y,
    width: imageWidth,
    height: imageHeight,
  };
}
