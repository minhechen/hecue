import { restoreConfig } from './restore-hook.mjs';

// Keep labels, even labels containing shell syntax, out of generated commands.
export function restoreCommand(source, project, remoteOnly = false) {
  if (typeof project !== 'string' || !project.trim() || project.length > 128 || /[\x00-\x1f]/.test(project) ||
      typeof remoteOnly !== 'boolean') throw new Error('Invalid project or scope');
  const encoded = Buffer.from(project).toString('base64url');
  return restoreConfig(source,'hecue restore ' + source + ' --project64=' + encoded + (remoteOnly ? ' --remote-only' : ''));
}

export async function readHook(stream = process.stdin) {
  let size = 0;
  const data = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > 1024*1024) throw new Error('Too much input');
    data.push(chunk);
  }
  return JSON.parse(Buffer.concat(data).toString('utf8'));
}
