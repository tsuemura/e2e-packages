// A tiny app for the e2e run: a page with a name input and a button that POSTs
// /api/items, and a list rendered from GET /api/items. A named item that is
// already in the list is a 409, until /__reset. It logs every request so run.sh
// can count them, and the answer status and body of each POST to /api/items in bodies.log.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const tmp = join(import.meta.dirname, '.e2e', 'tmp');
const requestLog = join(tmp, 'server.log');
const bodyLog = join(tmp, 'bodies.log');
const portFile = join(tmp, 'port');
mkdirSync(tmp, { recursive: true });

let items: string[] = [];
let postStatus = 201;

const page = `<!doctype html>
<title>Items</title>
<input id="name" aria-label="Item name">
<button id="add">Add item</button>
<ul id="items"></ul>
<script>
  async function load() {
    const items = await (await fetch('/api/items')).json();
    document.getElementById('items').innerHTML = items.map((name) => '<li>' + name + '</li>').join('');
  }
  document.getElementById('add').addEventListener('click', async () => {
    const name = document.getElementById('name').value;
    await fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(name ? { name } : {}) });
    await load();
  });
  load();
</script>`;

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const route = `${request.method} ${url.pathname}`;
  if (!url.pathname.startsWith('/__')) appendFileSync(requestLog, `${route}\n`);

  if (route === 'GET /') {
    response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=secret; HttpOnly; Path=/' });
    response.end(page);
  } else if (route === 'GET /api/items') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(items));
  } else if (route === 'POST /api/items') {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { name } = JSON.parse(body) as { name?: string };
      const duplicate = name !== undefined && items.includes(name);
      if (!duplicate) items.push(name ?? `Widget ${items.length + 1}`);
      const status = duplicate ? 409 : postStatus;
      appendFileSync(bodyLog, `${status} ${body}\n`);
      // Answers late on purpose: the stub executor returns right after its
      // click, so the recorder has to wait for a request still under way.
      setTimeout(() => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end('{}');
      }, 300);
    });
  } else if (route === 'POST /__reset') {
    items = [];
    postStatus = Number(url.searchParams.get('postStatus') ?? 201);
    response.writeHead(204).end();
  } else {
    response.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') writeFileSync(portFile, String(address.port));
});
