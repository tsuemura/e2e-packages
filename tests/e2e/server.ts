// A tiny app for the e2e run: a page with a name input and a button that POSTs
// /api/items. The POST answers a server-issued id and the page goes to
// /open/<id>, which redirects to /items/<id>, which shows the item. /__reset clears the items;
// /__reset?label=Product changes the word the item page uses, so a plan made
// before it no longer reaches its goal. It logs every request so run.sh can
// count them, and the answer status and body of each POST to /api/items in
// bodies.log. POST /__seed adds an item without the page; seed.ts calls it,
// standing in for a seed script that writes to the app's store, and seeded.log
// has one line per call. /__reset?auth=bearer makes the API ask for a token:
// the page then holds one, sends it as `authorization` on load and on its POST,
// and a POST without it answers 401.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const tmp = join(import.meta.dirname, '.e2e', 'tmp');
const requestLog = join(tmp, 'server.log');
const bodyLog = join(tmp, 'bodies.log');
const portFile = join(tmp, 'port');
const seedLog = join(tmp, 'seeded.log');
mkdirSync(tmp, { recursive: true });

let items: string[] = [];
let label = 'Item';
let auth = false;
// New on every start, as a real token is on every sign-in.
const token = `Bearer tok-${randomUUID()}`;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = () => `<!doctype html>
<title>Items</title>
<input id="name" aria-label="Item name">
<button id="add">Add item</button>
<script>
  const credentials = ${auth ? JSON.stringify({ authorization: token }) : '{}'};
  if (credentials.authorization) fetch('/api/me', { headers: credentials });
  document.getElementById('add').addEventListener('click', async () => {
    const name = document.getElementById('name').value;
    const response = await fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json', ...credentials }, body: JSON.stringify(name ? { name } : {}) });
    if (response.ok) location.href = '/open/' + (await response.json()).id;
  });
</script>`;

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const route = `${request.method} ${url.pathname}`;
  if (!url.pathname.startsWith('/__')) appendFileSync(requestLog, `${route}\n`);
  const itemId = /^\/items\/(\d+)$/.exec(url.pathname)?.[1];

  if (route === 'GET /') {
    response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=secret; HttpOnly; Path=/' });
    response.end(page());
  } else if (request.method === 'GET' && /^\/open\/\d+$/.test(url.pathname)) {
    // A redirect on a page navigation, which the recorder must pass on.
    response.writeHead(302, { location: `/items/${url.pathname.split('/')[2]}` }).end();
  } else if (request.method === 'GET' && itemId && items[Number(itemId) - 1] !== undefined) {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      `<!doctype html><title>${label}</title><h1>${label} ${itemId}</h1><p>${escapeHtml(items[Number(itemId) - 1] ?? '')}</p>`,
    );
  } else if (route === 'GET /api/me') {
    response.writeHead(request.headers.authorization === token ? 200 : 401, { 'content-type': 'application/json' });
    response.end('{}');
  } else if (request.headers['x-e2e-arrange-live'] !== undefined) {
    // The marker of a replayed request is for the test's own route and must not reach the app.
    appendFileSync(bodyLog, '400 marker\n');
    response.writeHead(400).end();
  } else if (route === 'POST /api/items' && auth && request.headers.authorization !== token) {
    appendFileSync(bodyLog, '401\n');
    response.writeHead(401).end();
  } else if (route === 'POST /api/items') {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { name } = JSON.parse(body) as { name?: string };
      items.push(name ?? `Widget ${items.length + 1}`);
      const status = 201;
      const answer = JSON.stringify({ id: items.length });
      appendFileSync(bodyLog, `${status} ${body}\n`);
      // Answers late on purpose: the stub executor returns right after its
      // click, so the recorder has to wait for a request still under way.
      setTimeout(() => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(answer);
      }, 300);
    });
  } else if (route === 'POST /__seed') {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { name } = JSON.parse(body) as { name: string };
      items.push(name);
      appendFileSync(seedLog, `${name}\n`);
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: items.length }));
    });
  } else if (route === 'POST /__reset') {
    items = [];
    label = url.searchParams.get('label') ?? 'Item';
    auth = url.searchParams.get('auth') === 'bearer';
    response.writeHead(204).end();
  } else {
    response.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') writeFileSync(portFile, String(address.port));
});
