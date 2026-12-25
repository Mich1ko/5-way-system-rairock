const scopePath = new URL(self.registration.scope).pathname;
const isRairock = scopePath.startsWith('/rairock/');
const CACHE = `five-way-${isRairock ? 'rairock' : 'ambiente'}-v7`;
// Cache a page that responds directly: /rairock/ now redirects to the terminal,
// and a cached redirected response cannot be used for every offline navigation.
const SHELL_URL = isRairock ? '/rairock/terminal' : '/';
const APP_SHELL = isRairock
  ? [SHELL_URL, '/rairock/brand/logo.webp', '/rairock/brand/icon-512.png', '/rairock/brand/background.webp', '/rairock/brand/background-soft.webp']
  : ['/', '/brand/logo.png', '/brand/mark.png', '/brand/icon-192.png', '/brand/apple-touch-icon.png'];
self.addEventListener('install', (event) => event.waitUntil(
  (async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP_SHELL);
    // The first page's bundles load before this worker controls it. Precache
    // those build assets explicitly so the very first offline reload works.
    const shell = await cache.match(SHELL_URL);
    const html = await shell.text();
    const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)]
      .map(match => new URL(match[1], self.registration.scope).href)
      .filter(url => new URL(url).origin === self.location.origin);
    await cache.addAll(assets);
    await self.skipWaiting();
  })()
));
self.addEventListener('activate', (event) => event.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((key) =>
    key.startsWith(`five-way-${isRairock ? 'rairock' : 'ambiente'}-`) && key !== CACHE
  ).map((key) => caches.delete(key)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin ||
      (isRairock ? !url.pathname.startsWith('/rairock/') && !url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/fonts/') : url.pathname.startsWith('/rairock/')) ||
      url.pathname.includes('/api/') || url.pathname.startsWith('/socket.io/')) return;
  // Built files never change under the same name, and fonts and logos rarely do: use the tablet's copy at once.
  const fixed = url.pathname.startsWith('/assets/');
  event.respondWith((fixed || /\/(?:fonts|brand)\//.test(url.pathname) ? fromTablet(event, request, fixed) : fromServer(event, request)));
});

async function keep(request, response) {
  if (!response.ok || response.redirected || response.status === 206) return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  // A new version of the app has new file names: let go of the files its page no longer uses.
  if (request.mode === 'navigate') {
    const html = await (await cache.match(request))?.text() ?? '';
    if (!html.includes('/assets/')) return;
    for (const old of await cache.keys()) {
      const { pathname } = new URL(old.url);
      if (pathname.startsWith('/assets/') && !html.includes(pathname)) await cache.delete(old);
    }
  }
}
async function fetchAndKeep(event, request) {
  const response = await fetch(request);
  event.waitUntil(keep(request, response.clone()).catch(() => {}));
  return response;
}
async function fromTablet(event, request, fixed) {
  const cached = await caches.match(request);
  if (!cached) return fetchAndKeep(event, request);
  if (!fixed) event.waitUntil(fetch(request).then((response) => keep(request, response)).catch(() => {})); // refreshed for next time
  return cached;
}
// Pages come from the server, so an update shows straight away. On wifi that's connected but not getting through,
// the tablet's copy opens after 4 seconds instead of a blank page.
async function fromServer(event, request) {
  const network = fetchAndKeep(event, request);
  const saved = async () => await caches.match(request) || (request.mode === 'navigate' ? await caches.match(SHELL_URL) : undefined);
  if (request.mode === 'navigate') {
    const slow = new Promise((resolve) => setTimeout(resolve, 4000, 'slow'));
    const first = await Promise.race([network.catch(() => 'failed'), slow]);
    if (typeof first !== 'string') return first;
    const copy = await saved();
    if (copy) { network.catch(() => {}); return copy; }
  }
  try { return await network; } catch { return await saved() || Response.error(); }
}
