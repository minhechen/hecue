import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rehearsePoster } from '../examples/poster.ts';
import { rehearseSettings } from '../examples/settings.ts';

test('the original and a same-name preview have distinct file evidence', () => {
  const original = rehearsePoster('original');
  const preview = rehearsePoster('preview');
  assert.equal(original.passed, true);
  assert.equal(preview.passed, false);
  assert.match(original.detail, /poster\.svg.*1600x2400.*digest matches/);
  assert.match(preview.detail, /poster\.svg.*320x480.*digest differs/);
});

test('even identical file contents cannot satisfy a different project', () => {
  const other = rehearsePoster('wrong-project');
  assert.equal(other.passed, false);
  assert.match(other.detail, /Winter Exhibition.*digest matches/);
});

test('reopening the saved preference detects a lost write after apparent success', () => {
  const saved = rehearseSettings('persisted');
  const lost = rehearseSettings('lost');
  assert.equal(saved.passed, true);
  assert.equal(lost.passed, false);
  assert.match(saved.detail, /fresh read daily.*control weekly/);
  assert.match(lost.detail, /fresh read weekly.*control weekly/);
});

test('a matching refresh alone leaves the fresh read pending', () => {
  const incomplete = rehearseSettings('unobserved');
  assert.equal(incomplete.passed, null);
  assert.match(incomplete.detail, /refresh daily.*fresh read missing/);
});
