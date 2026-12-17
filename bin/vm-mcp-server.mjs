#!/usr/bin/env node
import { createServer, SERVER_INFO } from '../src/server.mjs';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${SERVER_INFO.name} ${SERVER_INFO.version}\n`);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    `${SERVER_INFO.name} v${SERVER_INFO.version} — VictoriaMetrics MCP stdio server\n\n` +
      'Environment variables:\n' +
      '  VM_URL           Base VictoriaMetrics URL (default: http://localhost:8428)\n' +
      '  VM_BEARER_TOKEN  Optional Bearer token for Authorization header\n' +
      '  VM_HEADERS       Optional JSON object of additional HTTP headers\n' +
      '  VM_TIMEOUT_MS    Optional request timeout in milliseconds (default: 15000)\n'
  );
  process.exit(0);
}

const server = createServer();
server.start();
