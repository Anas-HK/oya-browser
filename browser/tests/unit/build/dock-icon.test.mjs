/** The packaged Mac icon and the image Electron hands the Dock must both keep the rings touching. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const build = fileURLToPath(new URL('../../../build/', import.meta.url));
const master = 1024;

test('the desktop mark overlaps the rings without filling the center', () => {
  const source = readFileSync(join(build, 'dock-icon.svg'), 'utf8');
  const centers = [...source.matchAll(/cx="([\d.]+)" cy="([\d.]+)"/g)];
  const [[, ax, ay], [, bx, by]] = centers;
  const distance = Math.hypot(ax - bx, ay - by);
  const width = Number(source.match(/stroke-width="([\d.]+)"/)[1]);
  assert.ok(distance > 0 && distance < width);
  assert.deepEqual(readFileSync(join(build, 'icon.png')), readFileSync(join(build, 'icon_512.png')));
});

/** Decode with the same native macOS image services that read the application bundle. */
function pixels(file, dir) {
  const bmp = join(dir, 'representation.bmp');
  execFileSync('/usr/bin/sips', ['-s', 'format', 'bmp', file, '--out', bmp]);
  const bytes = readFileSync(bmp);
  const size = bytes.readUInt32LE(18);
  const rows = bytes.readInt32LE(22);
  assert.equal(Math.abs(rows), size);
  assert.equal(bytes.readUInt16LE(28), 32);
  return { size, sample(x, y) {
    const row = rows < 0 ? y : size - 1 - y;
    const offset = bytes.readUInt32LE(10) + (row * size + x) * 4;
    return [...bytes.subarray(offset, offset + 4)];
  }};
}

/** Both colors have high green values. A drop there identifies exposed charcoal, even at a blended edge. */
function check(image, size, inset) {
  assert.equal(image.size, size);
  const at = (value) => Math.floor(size * (inset + (1 - 2 * inset) * value / 64));
  const diagonal = (i) => image.sample(i, i);
  for (const crossing of [20, 44]) {
    for (let i = at(crossing - 1); i <= at(crossing + 1); i++) {
      assert.ok(diagonal(i)[1] >= 195, `Dark seam at ${crossing} on ${size}px icon, pixel ${i}`);
    }
  }
  assert.ok(diagonal(at(32))[1] < 40);
  assert.ok(diagonal(at(17))[0] > 200);
  assert.ok(diagonal(at(47))[0] < 90);
  assert.equal(diagonal(0)[3], 0);
}

test('no dark slivers in Dock images or native Finder and Retina representations', { skip: process.platform !== 'darwin' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oya-icon-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bundle = join(dir, 'App.iconset');
  execFileSync('/usr/bin/iconutil', ['-c', 'iconset', '-o', bundle, join(build, 'icon.icns')]);
  for (const size of [master, 512, 256, 128, 64, 48, 32]) {
    check(pixels(join(build, 'icon_' + size + '.png'), dir), size, 0);
  }
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const suffix = scale === 1 ? '' : '@2x';
      const file = join(bundle, `icon_${size}x${size}${suffix}.png`);
      if (size * scale >= 32) check(pixels(file, dir), size * scale, 100 / master);
    }
  }
});
