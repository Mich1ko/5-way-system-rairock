// Smaller, better-cached answers, so screens open and refresh quickly on restaurant wifi or a phone's data.
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip, gzipSync } from 'node:zlib';

const brotli = promisify(brotliCompress), zip = promisify(gzip);
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const SMALLEST = 1024; // below this, compressing costs more than it saves

// Built files carry a fingerprint in their name, so a tablet can keep one forever: a new build has new names.
// Each is compressed once, the first time it's asked for, and kept.
export function serveAssets(app, folder) {
  const ready = new Map();
  const load = (name, encoding) => {
    const key = `${encoding}|${name}`;
    if (!ready.has(key)) ready.set(key, (async () => {
      const file = await fs.promises.readFile(path.join(folder, name));
      return encoding === 'br' ? brotli(file, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : encoding === 'gzip' ? zip(file, { level: 9 }) : file;
    })().catch((error) => { ready.delete(key); throw error; }));
    return ready.get(key);
  };
  app.get(/^\/assets\/([\w-][\w.-]*\.(?:js|css))$/, async (req, res, next) => {
    try {
      const name = req.params[0], encoding = req.acceptsEncodings('br', 'gzip') || 'identity', body = await load(name, encoding);
      res.set({ 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept-Encoding' });
      if (encoding !== 'identity') res.set('Content-Encoding', encoding);
      res.end(body);
    } catch { next(); } // not a built file: the usual handlers answer
  });
}

// Lists (the menu, tables, the day's receipts) shrink to about a tenth of their size.
export function compressJson(app) {
  app.use((req, res, next) => {
    const json = res.json;
    res.json = function (body) {
      const text = JSON.stringify(body);
      if (typeof text !== 'string' || text.length < SMALLEST || !req.acceptsEncodings('gzip')) return json.call(this, body);
      this.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip' });
      this.vary('Accept-Encoding');
      return this.send(gzipSync(text, { level: 1 }));
    };
    next();
  });
}
