import { useLayoutEffect, useRef } from 'react';
import { channels } from '../state/model';
import type { Asset, Channel } from '../state/model';

export function Thumbnail({ image, channel, className }: {
  image?: Asset['thumbnail']; channel?: Channel; className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const target = ref.current;
    const context = target?.getContext('2d');
    if (!target || !context || !image) return;
    const [width, height] = image.size;
    target.width = width;
    target.height = height;
    const output = context.createImageData(width, height);
    const channelIndex = channel ? channels.indexOf(channel) : -1;
    for (let i = 0; i < image.pixels.length; i += 4) {
      const px = image.pixels;
      output.data[i] = px[i + (channelIndex < 0 ? 0 : channelIndex)];
      output.data[i + 1] = px[i + (channelIndex < 0 ? 1 : channelIndex)];
      output.data[i + 2] = px[i + (channelIndex < 0 ? 2 : channelIndex)];
      output.data[i + 3] = 255;
    }
    context.putImageData(output, 0, 0);
  }, [image, channel]);
  return <span className={className}>{image && <canvas ref={ref} aria-hidden="true" />}</span>;
}
