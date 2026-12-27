import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

import { callTool, createServer, getConfig, readResource, RESOURCES, TOOLS } from '../src/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/vm-mcp-server.mjs');

describe('vm-mcp-server', () => {
  let mockServer;
  let baseUrl;
  let lastRequest;
  let nextStatus = 200;
  let nextBody = null;

  before(async () => {
    mockServer = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      lastRequest = {
        method: req.method,
        pathname: url.pathname,
        searchParams: Object.fromEntries(url.searchParams.entries()),
        headers: req.headers,
      };

      if (nextStatus !== 200) {
        const status = nextStatus;
        const body = nextBody ?? { status: 'error', error: 'mock error' };
        nextStatus = 200;
        nextBody = null;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });

      switch (url.pathname) {
        case '/api/v1/query': {
          const query = url.searchParams.get('query') || '';
          let result = [{ metric: { __name__: 'up' }, value: [1700000000, '1'] }];
          if (query.includes('ghost-svc')) {
            result = [];
          } else if (query.includes('status=~"5.."')) {
            const val = query.includes('payment-api') ? '0.08' : '0.002';
            result = [{ metric: {}, value: [1700000000, val] }];
          } else if (query.includes('histogram_quantile')) {
            const val = query.includes('payment-api') ? '0.42' : '0.085';
            result = [{ metric: {}, value: [1700000000, val] }];
          } else if (query.includes('http_requests_total')) {
            result = [{ metric: {}, value: [1700000000, '120.5'] }];
          }
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                resultType: 'vector',
                result,
              },
            })
          );
          break;
        }
        case '/api/v1/query_range':
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                resultType: 'matrix',
                result: [
                  {
                    metric: { __name__: 'up' },
                    values: [
                      [1700000000, '1'],
                      [1700000060, '1'],
                    ],
                  },
                ],
              },
            })
          );
          break;
        case '/api/v1/alerts':
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                alerts: [
                  {
                    labels: { alertname: 'HighCPU', service: 'payment-api' },
                    state: 'firing',
                  },
                  {
                    labels: { alertname: 'DiskSoonFull', job: 'checkout' },
                    state: 'pending',
                  },
                ],
              },
            })
          );
          break;
        case '/api/v1/rules':
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                groups: [
                  {
                    name: 'infra',
                    rules: [{ name: 'HighCPU', type: 'alerting' }],
                  },
                ],
              },
            })
          );
          break;
        case '/api/v1/status/tsdb':
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                totalSeries: 42,
                seriesCountByMetricName: [{ name: 'up', value: 5 }],
              },
            })
          );
          break;
        case '/api/v1/label/job/values':
        case '/api/v1/label/__name__/values':
          res.end(
            JSON.stringify({
              status: 'success',
              data: ['prometheus', 'victoriametrics'],
            })
          );
          break;
        case '/api/v1/series/count':
          res.end(
            JSON.stringify({
              status: 'success',
              data: [42],
            })
          );
          break;
        default:
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'error', error: 'not found' }));
      }
    });

    await new Promise((resolve) => {
      mockServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = mockServer.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      mockServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('parses configuration and auth headers from environment', () => {
    const config = getConfig({
      VM_URL: `${baseUrl}/`,
      VM_BEARER_TOKEN: 'secret-token',
      VM_HEADERS: '{"X-Tenant-ID":"team-a"}',
    });
    assert.equal(config.vmUrl, baseUrl);
    assert.equal(config.bearerToken, 'secret-token');
    assert.deepEqual(config.extraHeaders, { 'X-Tenant-ID': 'team-a' });
  });

  it('executes vm_query_instant with auth and optional params', async () => {
    const config = getConfig({
      VM_URL: baseUrl,
      VM_BEARER_TOKEN: 'tok-123',
      VM_HEADERS: '{"X-Scope-OrgID":"42"}',
    });
    const result = await callTool(
      'vm_query_instant',
      { query: 'up', time: '1700000000', step: '5m' },
      config
    );
    assert.equal(lastRequest.pathname, '/api/v1/query');
    assert.deepEqual(lastRequest.searchParams, {
      query: 'up',
      time: '1700000000',
      step: '5m',
    });
    assert.equal(lastRequest.headers.authorization, 'Bearer tok-123');
    assert.equal(lastRequest.headers['x-scope-orgid'], '42');
    const parsed = JSON.parse(result.content[0].text);
    assert.equal(parsed.status, 'success');
    assert.equal(parsed.data.resultType, 'vector');
  });

  it('executes vm_query_range', async () => {
    const config = getConfig({ VM_URL: baseUrl });
    const result = await callTool(
      'vm_query_range',
      { query: 'rate(http_requests_total[5m])', start: '-1h', end: 'now', step: '60s' },
      config
    );
    assert.equal(lastRequest.pathname, '/api/v1/query_range');
    assert.deepEqual(lastRequest.searchParams, {
      query: 'rate(http_requests_total[5m])',
      start: '-1h',
      end: 'now',
      step: '60s',
    });
    const parsed = JSON.parse(result.content[0].text);
    assert.equal(parsed.data.resultType, 'matrix');
  });

  it('executes vm_active_alerts with optional state filtering', async () => {
    const config = getConfig({ VM_URL: baseUrl });
    const allRes = await callTool('vm_active_alerts', {}, config);
    assert.equal(JSON.parse(allRes.content[0].text).data.alerts.length, 2);

    const firingRes = await callTool('vm_active_alerts', { state: 'firing' }, config);
    const alerts = JSON.parse(firingRes.content[0].text).data.alerts;
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].labels.alertname, 'HighCPU');
  });

  it('executes vm_alerting_rules and vm_tsdb_status', async () => {
    const config = getConfig({ VM_URL: baseUrl });

    const rulesRes = await callTool('vm_alerting_rules', { type: 'alert' }, config);
    assert.equal(lastRequest.pathname, '/api/v1/rules');
    assert.deepEqual(lastRequest.searchParams, { type: 'alert' });
    assert.equal(JSON.parse(rulesRes.content[0].text).data.groups[0].name, 'infra');

    const tsdbRes = await callTool('vm_tsdb_status', { topN: 10 }, config);
    assert.equal(lastRequest.pathname, '/api/v1/status/tsdb');
    assert.deepEqual(lastRequest.searchParams, { topN: '10' });
    assert.equal(JSON.parse(tsdbRes.content[0].text).data.totalSeries, 42);
  });

  it('executes vm_label_values with required label and optional filters', async () => {
    const config = getConfig({ VM_URL: baseUrl });

    const basicRes = await callTool('vm_label_values', { label: 'job' }, config);
    assert.equal(lastRequest.pathname, '/api/v1/label/job/values');
    assert.deepEqual(lastRequest.searchParams, {});
    assert.deepEqual(JSON.parse(basicRes.content[0].text).data, [
      'prometheus',
      'victoriametrics',
    ]);

    const filteredRes = await callTool(
      'vm_label_values',
      { label: '__name__', match: '{job="prometheus"}', start: '-1h', end: 'now' },
      config
    );
    assert.equal(lastRequest.pathname, '/api/v1/label/__name__/values');
    assert.deepEqual(lastRequest.searchParams, {
      'match[]': '{job="prometheus"}',
      start: '-1h',
      end: 'now',
    });
    assert.equal(JSON.parse(filteredRes.content[0].text).status, 'success');

    await assert.rejects(
      () => callTool('vm_label_values', {}, config),
      (err) => err.code === -32602
    );
  });

  it('executes vm_series_count', async () => {
    const config = getConfig({ VM_URL: baseUrl });
    const res = await callTool('vm_series_count', {}, config);
    assert.equal(lastRequest.pathname, '/api/v1/series/count');
    assert.deepEqual(lastRequest.searchParams, {});
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.status, 'success');
    assert.deepEqual(parsed.data, [42]);
  });

  it('executes vm_diagnose_service with parallel queries and alert matching', async () => {
    const config = getConfig({ VM_URL: baseUrl });

    const criticalRes = await callTool(
      'vm_diagnose_service',
      { service: 'payment-api', window: '15m' },
      config
    );
    const critical = JSON.parse(criticalRes.content[0].text);
    assert.equal(critical.service, 'payment-api');
    assert.equal(critical.window, '15m');
    assert.equal(critical.status, 'critical');
    assert.equal(critical.metrics.requestRatePerSecond, 120.5);
    assert.equal(critical.metrics.errorRateRatio, 0.08);
    assert.equal(critical.metrics.errorRatePercent, 8);
    assert.equal(critical.metrics.p99LatencySeconds, 0.42);
    assert.equal(critical.alerts.firingCount, 1);
    assert.equal(critical.alerts.pendingCount, 0);
    assert.equal(critical.alerts.matching[0].labels.alertname, 'HighCPU');

    const degradedRes = await callTool('vm_diagnose_service', { service: 'checkout' }, config);
    const degraded = JSON.parse(degradedRes.content[0].text);
    assert.equal(degraded.window, '5m');
    assert.equal(degraded.status, 'degraded');
    assert.equal(degraded.alerts.pendingCount, 1);

    const healthyRes = await callTool('vm_diagnose_service', { service: 'auth-api' }, config);
    const healthy = JSON.parse(healthyRes.content[0].text);
    assert.equal(healthy.status, 'healthy');
    assert.equal(healthy.alerts.matching.length, 0);

    const unknownRes = await callTool('vm_diagnose_service', { service: 'ghost-svc' }, config);
    const unknown = JSON.parse(unknownRes.content[0].text);
    assert.equal(unknown.status, 'unknown');
    assert.equal(unknown.metrics.requestRatePerSecond, null);

    await assert.rejects(
      () => callTool('vm_diagnose_service', {}, config),
      (err) => err.code === -32602
    );
    await assert.rejects(
      () => callTool('vm_diagnose_service', { service: 'auth-api', window: 'bad' }, config),
      (err) => err.code === -32602
    );

    nextStatus = 500;
    nextBody = { status: 'error', error: 'alerts unavailable' };
    const partialRes = await callTool('vm_diagnose_service', { service: 'auth-api' }, config);
    const partial = JSON.parse(partialRes.content[0].text);
    assert.ok(partial.errors);
    assert.equal(partial.metrics.requestRatePerSecond, 120.5);
  });

  it('reads MCP resources and validates resource URIs', async () => {
    const config = getConfig({ VM_URL: baseUrl });

    const firing = await readResource('vm://alerts/firing', config);
    assert.equal(firing.contents[0].uri, 'vm://alerts/firing');
    assert.equal(firing.contents[0].mimeType, 'application/json');
    const firingJson = JSON.parse(firing.contents[0].text);
    assert.equal(firingJson.count, 1);
    assert.equal(firingJson.alerts[0].labels.alertname, 'HighCPU');

    const tsdb = await readResource('vm://tsdb/top-cardinality', config);
    assert.equal(lastRequest.pathname, '/api/v1/status/tsdb');
    assert.equal(lastRequest.searchParams.topN, '20');
    const tsdbJson = JSON.parse(tsdb.contents[0].text);
    assert.equal(tsdbJson.topN, 20);
    assert.equal(tsdbJson.data.totalSeries, 42);

    await assert.rejects(
      () => readResource('vm://missing/resource', config),
      (err) => err.code === -32002
    );
    await assert.rejects(
      () => readResource('', config),
      (err) => err.code === -32602
    );
  });

  it('handles JSON-RPC lifecycle, errors, and stdio end-to-end', async () => {
    const server = createServer({ config: getConfig({ VM_URL: baseUrl }) });
    const pingRes = await server.handleMessage({ jsonrpc: '2.0', id: 99, method: 'ping' });
    assert.deepEqual(pingRes, { jsonrpc: '2.0', id: 99, result: {} });

    const notifRes = await server.handleMessage({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(notifRes, null);

    nextStatus = 500;
    nextBody = { status: 'error', error: 'backend failure' };
    const errCall = await server.handleMessage({
      jsonrpc: '2.0',
      id: 100,
      method: 'tools/call',
      params: { name: 'vm_query_instant', arguments: { query: 'up' } },
    });
    assert.equal(errCall.result.isError, true);
    assert.match(errCall.result.content[0].text, /500/);

    const child = spawn(process.execPath, [BIN_PATH], {
      env: { ...process.env, VM_URL: baseUrl },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: child.stdout });
    const iterator = rl[Symbol.asyncIterator]();
    const send = async (payload) => {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
      const { value } = await iterator.next();
      return JSON.parse(value);
    };

    try {
      const init = await send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      });
      assert.equal(init.id, 1);
      assert.equal(init.result.serverInfo.name, 'vm-mcp-server');
      assert.equal(init.result.serverInfo.version, '0.3.0');
      assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} });

      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

      const list = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      assert.equal(list.result.tools.length, TOOLS.length);
      assert.deepEqual(
        list.result.tools.map((t) => t.name),
        [
          'vm_query_instant',
          'vm_query_range',
          'vm_active_alerts',
          'vm_alerting_rules',
          'vm_tsdb_status',
          'vm_label_values',
          'vm_series_count',
          'vm_diagnose_service',
        ]
      );

      const call = await send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'vm_tsdb_status', arguments: { topN: 5 } },
      });
      assert.equal(call.id, 3);
      assert.equal(call.result.isError, undefined);
      assert.equal(JSON.parse(call.result.content[0].text).data.totalSeries, 42);

      const diagnoseCall = await send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'vm_diagnose_service', arguments: { service: 'payment-api', window: '5m' } },
      });
      assert.equal(diagnoseCall.id, 4);
      assert.equal(diagnoseCall.result.isError, undefined);
      const diagnoseBody = JSON.parse(diagnoseCall.result.content[0].text);
      assert.equal(diagnoseBody.status, 'critical');
      assert.equal(diagnoseBody.alerts.firingCount, 1);

      const resList = await send({ jsonrpc: '2.0', id: 5, method: 'resources/list' });
      assert.equal(resList.id, 5);
      assert.equal(resList.result.resources.length, RESOURCES.length);
      assert.deepEqual(
        resList.result.resources.map((r) => r.uri),
        ['vm://alerts/firing', 'vm://tsdb/top-cardinality']
      );

      const resAlerts = await send({
        jsonrpc: '2.0',
        id: 6,
        method: 'resources/read',
        params: { uri: 'vm://alerts/firing' },
      });
      assert.equal(resAlerts.id, 6);
      assert.equal(JSON.parse(resAlerts.result.contents[0].text).count, 1);

      const resTsdb = await send({
        jsonrpc: '2.0',
        id: 7,
        method: 'resources/read',
        params: { uri: 'vm://tsdb/top-cardinality' },
      });
      assert.equal(resTsdb.id, 7);
      assert.equal(JSON.parse(resTsdb.result.contents[0].text).data.totalSeries, 42);

      const resMissing = await send({
        jsonrpc: '2.0',
        id: 8,
        method: 'resources/read',
        params: { uri: 'vm://does-not-exist' },
      });
      assert.equal(resMissing.id, 8);
      assert.equal(resMissing.error.code, -32002);
    } finally {
      rl.close();
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});
