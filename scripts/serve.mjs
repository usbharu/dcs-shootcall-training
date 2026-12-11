#!/usr/bin/env node
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.argv[2] ?? process.env.PORT ?? 8765);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function resolveRequestPath(requestUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent((requestUrl ?? '/').split('?')[0]);
  } catch {
    return { status: 400 };
  }

  const relative = pathname.replace(/^\/+/, '');
  const candidate = resolve(root, relative);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    return { status: 403 };
  }
  if (!existsSync(candidate)) {
    return { status: 404 };
  }

  const info = statSync(candidate);
  const file = info.isDirectory() ? resolve(candidate, 'index.html') : candidate;
  if (!existsSync(file) || !statSync(file).isFile()) {
    return { status: 404 };
  }
  return { status: 200, file };
}

const server = createServer((request, response) => {
  const result = resolveRequestPath(request.url);
  if (result.status !== 200) {
    response.writeHead(result.status, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(result.status === 404 ? 'Not found' : result.status === 403 ? 'Forbidden' : 'Bad request');
    return;
  }

  const info = statSync(result.file);
  const contentType = MIME_TYPES[extname(result.file).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': info.size,
    'cache-control': 'no-store',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(result.file).pipe(response);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Shoot Call Trainer: http://127.0.0.1:${port}/`);
});
