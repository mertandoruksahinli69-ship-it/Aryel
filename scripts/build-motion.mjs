import { writeFile } from 'node:fs/promises';
import { reveal, slide } from './motion.mjs';

const intervals = 128;
function samples(curve) {
  return Array.from({ length: intervals + 1 }, (_, index) => Number(curve(index / intervals).toFixed(5)));
}

const runtime = `// Generated from Remotion animation curves by scripts/build-motion.mjs.
'use strict';

(() => {
  const slide = ${JSON.stringify(samples(slide))};
  const reveal = ${JSON.stringify(samples(reveal))};

  function sample(curve, progress) {
    const position = Math.max(0, Math.min(1, progress)) * (curve.length - 1);
    const start = Math.floor(position);
    const next = Math.min(start + 1, curve.length - 1);
    return curve[start] + (curve[next] - curve[start]) * (position - start);
  }

  window.AryelMotion = Object.freeze({
    slide: (progress, from, to) => from + (to - from) * sample(slide, progress),
    reveal: progress => sample(reveal, progress)
  });
})();
`;
await writeFile(new URL('../src/ui/motion-built.js', import.meta.url), runtime);
