import { isUtf8 } from "node:buffer";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";

// Never walk the original checkout. Only regular, explicitly named inputs enter the task.
export function selected(root: string, files: readonly string[]) {
  if (!lstatSync(root).isDirectory()) throw new Error("Expected a project directory without links");
  const base = realpathSync(root);
  let total = 0;
  return files.map(path => {
    let current = base;
    for (const segment of path.split("/")) {
      current = join(current, segment);
      if (lstatSync(current).isSymbolicLink()) throw new Error("Project links are unsupported");
    }
    const info = lstatSync(current);
    if (!info.isFile() || info.nlink !== 1 || relative(base, realpathSync(current)).split(sep).join("/") !== path ||
        !info.size || info.size > 512 * 1024 || (total += info.size) > 4 * 1024 * 1024) {
      throw new Error("Expected bounded, independent, nonempty project files");
    }
    const bytes = readFileSync(current);
    if (bytes.length !== info.size || !isUtf8(bytes) || bytes.includes(0)) throw new Error("Expected stable UTF-8 text");
    return { path, content: bytes.toString(), mode: info.mode & 0o777 };
  });
}
