// The kiosk's backend: static files, one state-changing endpoint, and a ticket page
// rendered from a GET. The ticket lives at /ticket, not /ticket/<number>, and the
// reception cookie picks the reception: a recording replays its end URL as recorded,
// so a number in that URL would show the first run's patient to every later run. Receptions live in memory. Each state-changing request is
// logged to stdout as `<METHOD> <path> <status>` so the demo script can count them.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

interface Reception {
  number: number;
  name: string;
  dateOfBirth: string;
  mainSymptom: string;
  department: string;
}

const departments: Record<string, string> = {
  Headache: 'Neurology',
  Dizziness: 'Neurology',
  Fever: 'Internal Medicine',
  Fatigue: 'Internal Medicine',
  Insomnia: 'Internal Medicine',
  Cough: 'Respiratory Medicine',
  'Shortness of breath': 'Respiratory Medicine',
  'Sore throat': 'Otolaryngology',
  'Ear pain': 'Otolaryngology',
  'Chest pain': 'Cardiology',
  Palpitations: 'Cardiology',
  'Abdominal pain': 'Gastroenterology',
  Nausea: 'Gastroenterology',
  Diarrhea: 'Gastroenterology',
  'Back pain': 'Orthopedics',
  'Joint pain': 'Orthopedics',
  Injury: 'Orthopedics',
  'Skin rash': 'Dermatology',
  'Itchy eyes': 'Ophthalmology',
  Toothache: 'Dental and Oral Surgery',
};

const publicDir = join(import.meta.dirname, 'public');
const staticFiles: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/kiosk.js': { file: 'kiosk.js', type: 'text/javascript; charset=utf-8' },
  '/kiosk.css': { file: 'kiosk.css', type: 'text/css; charset=utf-8' },
};

let receptions: Reception[] = [];

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const ticketPage = ({ number, name, department }: Reception) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your ticket</title>
<link rel="stylesheet" href="/kiosk.css">
<main class="screen ticket">
  <h1>Your ticket</h1>
  <p class="number">Reception number <strong>${number}</strong></p>
  <dl>
    <dt>Patient</dt><dd>${escapeHtml(name)}</dd>
    <dt>Department</dt><dd>${escapeHtml(department)}</dd>
  </dl>
  <p>Please take a seat. We will call your number.</p>
  <a class="button" href="/">New check-in</a>
</main>`;

function readJson(request: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const route = `${request.method} ${url.pathname}`;
  const answer = (status: number, type: string, body: string | Buffer = '', headers: Record<string, string> = {}) => {
    if (request.method === 'POST' && !url.pathname.startsWith('/__')) {
      console.log(`${route} ${status}`);
    }
    response.writeHead(status, { 'content-type': type, ...headers });
    response.end(body);
  };

  const asset = request.method === 'GET' ? staticFiles[url.pathname] : undefined;
  const cookie = /(?:^|; )reception=(\d+)/.exec(request.headers.cookie ?? '');
  if (asset) {
    answer(200, asset.type, readFileSync(join(publicDir, asset.file)));
  } else if (route === 'GET /ticket') {
    const reception = receptions.find(({ number }) => number === Number(cookie?.[1]));
    if (reception) answer(200, 'text/html; charset=utf-8', ticketPage(reception));
    else answer(404, 'text/plain', 'No reception checked in on this kiosk');
  } else if (route === 'POST /api/receptions') {
    const body = await readJson(request).catch(() => null);
    const input = (body ?? {}) as Record<string, unknown>;
    const { name, dateOfBirth, mainSymptom } = input;
    if (!isText(name) || !isText(dateOfBirth) || !isText(mainSymptom) || !departments[mainSymptom]) {
      answer(400, 'application/json', '{"error":"Invalid reception"}');
    } else if (receptions.some((r) => r.name === name && r.dateOfBirth === dateOfBirth)) {
      answer(409, 'application/json', '{"error":"This patient is already checked in"}');
    } else {
      const reception = {
        number: receptions.length + 1,
        name,
        dateOfBirth,
        mainSymptom,
        department: departments[mainSymptom],
      };
      receptions.push(reception);
      answer(201, 'application/json', JSON.stringify({ number: reception.number }), {
        'set-cookie': `reception=${reception.number}; Path=/; HttpOnly; SameSite=Lax`,
      });
    }
  } else if (route === 'POST /__reset') {
    receptions = [];
    answer(204, 'text/plain');
  } else {
    answer(404, 'text/plain', 'Not found');
  }
});

server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log(`listening ${address.port}`);
});
