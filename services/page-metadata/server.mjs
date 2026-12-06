import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  fetchFaviconHead,
  fetchFaviconRaster,
  fetchPageHead,
} from './fetch-page.mjs';

const maxRequestBytes = 8192;
const maxConcurrent = 4;

/** @param {(url: string) => Promise<string | null>} [getHead] */
export function createMetadataServer(getHead = fetchPageHead) {
  let active = 0;
  return createServer(
    { requestTimeout: 8000, headersTimeout: 5000 },
    async (request, response) => {
      response.setHeader('cache-control', 'no-store');
      if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(200).end();
        return;
      }
      const path = request.url;
      if (
        request.method !== 'POST' ||
        (path !== '/head' &&
          path !== '/favicon-head' &&
          path !== '/favicon-raster')
      ) {
        response.writeHead(404).end();
        return;
      }
      if (
        request.headers['content-type']?.split(';')[0] !== 'application/json'
      ) {
        response.writeHead(415).end();
        return;
      }
      // Keep one slot available for the existing Open Graph request flow.
      if (active >= (path === '/head' ? maxConcurrent : maxConcurrent - 1)) {
        response.writeHead(503).end();
        return;
      }
      active++;
      try {
        /** @type {Buffer[]} */
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > maxRequestBytes) {
            response.writeHead(413).end();
            return;
          }
          chunks.push(chunk);
        }
        /** @type {unknown} */
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (
          !input ||
          typeof input !== 'object' ||
          !('url' in input) ||
          typeof input.url !== 'string'
        ) {
          response.writeHead(400).end();
          return;
        }
        if (path === '/head') {
          const head = await getHead(input.url);
          if (head === null) response.writeHead(204).end();
          else
            response
              .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
              .end(head);
          return;
        }
        if (path === '/favicon-head') {
          const target = new URL(input.url);
          if (target.origin + '/' !== input.url) {
            response.writeHead(204).end();
            return;
          }
          const result = await fetchFaviconHead(input.url);
          if (result.kind === 'miss') {
            response
              .writeHead(
                204,
                result.url ? { 'x-linkrovia-final-url': result.url } : {},
              )
              .end();
            return;
          }
          if (result.kind === 'unavailable') {
            response.writeHead(503).end();
            return;
          }
          response
            .writeHead(200, {
              'content-type': 'text/html; charset=utf-8',
              'x-linkrovia-final-url': result.value.url,
            })
            .end(result.value.html);
          return;
        }
        const result = await fetchFaviconRaster(input.url);
        if (result.kind !== 'ok') {
          response.writeHead(result.kind === 'miss' ? 204 : 503).end();
          return;
        }
        response
          .writeHead(200, { 'content-type': 'image/png' })
          .end(result.value);
      } catch {
        response.writeHead(400).end();
      } finally {
        active--;
      }
    },
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  createMetadataServer().listen(
    8080,
    process.env.METADATA_LISTEN_HOST ?? '127.0.0.1',
  );
}
