// A tiny app for the e2e run: a page with a button that POSTs /api/items and a
// list rendered from GET /api/items. It logs every request so run.sh can count them.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const tmp = join(import.meta.dirname, '.e2e', 'tmp');
const requestLog = join(tmp, 'server.log');
const portFile = join(tmp, 'port');
mkdirSync(tmp, { recursive: true });

let items: string[] = [];
let postStatus = 201;

const page = `<!doctype html>
<title>Items</title>
<button id="add">Add item</button>
<ul id="items"></ul>
<script>
  async function load() {
    const items = await (await fetch('/api/items')).json();
    document.getElementById('items').innerHTML = items.map((name) => '<li>' + name + '</li>').join('');
  }
  document.getElementById('add').addEventListener('click', async () => {
    await fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Widget"}' });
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
    items.push(`Widget ${items.length + 1}`);
    response.writeHead(postStatus, { 'content-type': 'application/json' });
    response.end('{}');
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
