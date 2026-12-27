export const patternPaths = {
  stripes: 'M0 0H.25L0 .25Z M.75 0H1V.25L.25 1H0V.75Z M1 .75V1H.75Z',
  checker: 'M0 0H.5V.5H0Z M.5 .5H1V1H.5Z',
  dots: 'M.75 .5A.25 .25 0 1 0 .25 .5A.25 .25 0 1 0 .75 .5Z',
};

export function patternTile({ pattern, colors }) {
  return `<rect width="1" height="1" fill="${colors[0]}"/><path d="${patternPaths[pattern]}" fill="${colors[1]}"/>`;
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
