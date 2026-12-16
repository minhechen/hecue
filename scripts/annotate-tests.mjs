// Leave the TAP stream and test exit status intact. Surface just the case
// name and source location to contributors without access to Actions logs.
import { createInterface } from 'node:readline';

let failed;
function report(at = '') {
  if (!failed) return;
  const title = failed.replaceAll('%','%25');
  console.log('::error::' + title + (at ? ' (' + at + ')' : ''));
  failed = undefined;
}
for await (const line of createInterface({ input:process.stdin, crlfDelay:Infinity })) {
  console.log(line);
  if (line.startsWith('not ok ')) {
    report();
    failed = line.replace(/^not ok \d+ - /,'');
  }
  if (failed && /^\s+location:/.test(line)) report(line.match(/[\w-]+\.test\.mjs:\d+(?::\d+)?/)?.[0]);
}
report();
