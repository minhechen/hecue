import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function poster(width: number, height: number) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      '<rect width="100%" height="100%" fill="blue"/></svg>',
  );
}

const target = { project: 'Summer Exhibition', asset: 'blue', bytes: poster(1600, 2400) };
const sources = {
  original: target,
  preview: { ...target, bytes: poster(320, 480) },
  'wrong-project': { ...target, project: 'Winter Exhibition' },
};

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

// This file rehearsal reads only the known SVG fixture format. It exercises no browser.
export function rehearsePoster(mode: keyof typeof sources) {
  const source = sources[mode];
  const directory = mkdtempSync(join(tmpdir(), 'hecue-poster-'));
  try {
    const file = join(directory, 'poster.svg');
    writeFileSync(file, source.bytes);
    const saved = readFileSync(file);
    const size = /width="(\d+)" height="(\d+)"/.exec(saved.toString());
    const dimensions = size ? `${size[1]}x${size[2]}` : 'unknown';
    const matches = digest(saved) === digest(target.bytes);
    const identity = source.project === target.project && source.asset === target.asset;
    return {
      passed: identity && matches && dimensions === '1600x2400',
      detail: `${source.project}/${source.asset}/poster.svg, ${dimensions}, ` +
        `digest ${matches ? 'matches' : 'differs'}, source ${identity ? 'matches' : 'differs'}.`,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
