import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Reopening local files rehearses persistence only. No account or sign-in is involved.
export function rehearseSettings(mode: 'persisted' | 'lost' | 'unobserved') {
  const directory = mkdtempSync(join(tmpdir(), 'hecue-settings-'));
  try {
    const selected = join(directory, 'selected');
    const control = join(directory, 'control');
    writeFileSync(selected, 'weekly');
    writeFileSync(control, 'weekly');

    // Simulate a success notice on every path, even when the write is lost.
    if (mode !== 'lost') writeFileSync(selected, 'daily');
    const refresh = readFileSync(selected, 'utf8');
    const fresh = mode === 'unobserved' ? null : readFileSync(selected, 'utf8');
    const unchanged = readFileSync(control, 'utf8');
    const failed = refresh !== 'daily' || unchanged !== 'weekly';
    return {
      passed: !failed && (fresh === null ? null : fresh === 'daily'),
      detail: `Save acknowledged, refresh ${refresh}, fresh read ${fresh ?? 'missing'}, control ${unchanged}.`,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
