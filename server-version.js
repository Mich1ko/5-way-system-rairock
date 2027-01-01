import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Frontend builds can be served immediately. Only changed backend source needs a
// server restart; rebuilding dist/index.html alone must not trigger the warning.
export const clientBuildOf = (html) => /<script[^>]+src="[^"]*\/assets\/([^"\/]+\.js)"/.exec(html)?.[1] ?? null;
export function serverSourceVersion(directory) {
  const hash = crypto.createHash('sha256');
  const include = (folder, recursive = false) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const filename = path.join(folder, entry.name);
      if (recursive && entry.isDirectory()) include(filename, true);
      else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
        hash.update(path.relative(directory, filename));
        hash.update('\0');
        hash.update(fs.readFileSync(filename));
        hash.update('\0');
      }
    }
  };
  include(directory);
  const modules = path.join(directory, 'server');
  if (fs.existsSync(modules)) include(modules, true);
  return hash.digest('hex');
}
