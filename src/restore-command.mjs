import { restoreConfig } from './restore-hook.mjs';
import { readSync } from 'node:fs';

// Keep labels, even labels containing shell syntax, out of generated commands.
export function restoreCommand(source, project, remoteOnly = false) {
  if (typeof project !== 'string' || !project.trim() || project.length > 128 || /[\x00-\x1f]/.test(project) ||
      typeof remoteOnly !== 'boolean') throw new Error('Invalid project or scope');
  const encoded = Buffer.from(project).toString('base64url');
  return restoreConfig(source,'hecue restore ' + source + ' --project64=' + encoded + (remoteOnly ? ' --remote-only' : ''));
}

const maxBytes = 1024 * 1024;

// A Windows GUI executable can inherit a synchronous pipe from a shell.
// Consume it before creating a libuv socket for stdin. Run only in the
// short-lived hook process, never on the dashboard's event loop.
export function readHookFd(fd) {
  const data = Buffer.allocUnsafe(maxBytes + 1);
  let size = 0;
  while (size <= maxBytes) {
    const length = readSync(fd,data,size,data.length-size,null);
    if (length === 0) return JSON.parse(data.toString('utf8',0,size));
    size += length;
  }
  throw new Error('Too much input');
}

export async function readHook(stream = process.stdin) {
  let size = 0;
  const data = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Too much input');
    data.push(chunk);
  }
  return JSON.parse(Buffer.concat(data).toString('utf8'));
}
