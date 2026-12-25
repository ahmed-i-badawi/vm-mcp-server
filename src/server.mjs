import readline from 'node:readline';

export const SERVER_INFO = {
  name: 'vm-mcp-server',
  version: '0.1.0',
};

export const SUPPORTED_PROTOCOL_VERSION = '2024-11-05';

export const TOOLS = [
  {
    name: 'vm_query_instant',
    description:
      'Evaluate an instant MetricsQL/PromQL query at a single point in time via VictoriaMetrics /api/v1/query.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'MetricsQL or PromQL expression to evaluate.',
        },
        time: {
          type: 'string',
          description: 'Optional evaluation timestamp (RFC3339 or Unix seconds).',
        },
        step: {
          type: 'string',
          description: 'Optional lookbehind window / search step (e.g. "5m").',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'vm_query_range',
    description:
      'Evaluate a MetricsQL/PromQL range query over a time interval via VictoriaMetrics /api/v1/query_range.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'MetricsQL or PromQL expression to evaluate.',
        },
        start: {
          type: 'string',
          description: 'Start timestamp (RFC3339, Unix seconds, or relative duration like "-1h").',
        },
        end: {
          type: 'string',
          description: 'End timestamp (RFC3339, Unix seconds, or relative duration).',
        },
        step: {
          type: 'string',
          description: 'Query resolution step width (e.g. "15s", "1m").',
        },
      },
      required: ['query', 'start', 'end', 'step'],
      additionalProperties: false,
    },
  },
  {
    name: 'vm_active_alerts',
    description:
      'List active and pending alerts from VictoriaMetrics / vmalert /api/v1/alerts, optionally filtered by state.',
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['firing', 'pending', 'inactive'],
          description: 'Optional alert state filter.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vm_alerting_rules',
    description:
      'List alerting and recording rules from VictoriaMetrics / vmalert /api/v1/rules.',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['alert', 'record'],
          description: 'Optional rule type filter ("alert" or "record").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vm_tsdb_status',
    description:
      'Retrieve VictoriaMetrics TSDB cardinality and series statistics from /api/v1/status/tsdb.',
    inputSchema: {
      type: 'object',
      properties: {
        topN: {
          type: 'integer',
          minimum: 1,
          description: 'Number of top entries to return per TSDB cardinality category.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vm_label_values',
    description:
      'List unique values for a metric label via VictoriaMetrics /api/v1/label/<label>/values.',
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Label name to query values for (e.g. "instance", "job", "__name__").',
        },
        match: {
          type: 'string',
          description: 'Optional series selector to filter label values (passed as match[]).',
        },
        start: {
          type: 'string',
          description: 'Optional start timestamp (RFC3339, Unix seconds, or relative duration).',
        },
        end: {
          type: 'string',
          description: 'Optional end timestamp (RFC3339, Unix seconds, or relative duration).',
        },
      },
      required: ['label'],
      additionalProperties: false,
    },
  },
  {
    name: 'vm_series_count',
    description:
      'Return the total number of time series in VictoriaMetrics via /api/v1/series/count.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

class InvalidParamsError extends Error {
  constructor(message) {
    super(message);
    this.code = -32602;
  }
}

function parseExtraHeaders(raw) {
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid VM_HEADERS JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('VM_HEADERS must be a JSON object of header key/value pairs.');
  }
  const headers = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined && value !== null) {
      headers[key] = String(value);
    }
  }
  return headers;
}

export function getConfig(env = process.env) {
  const vmUrl = (env.VM_URL || 'http://localhost:8428').replace(/\/+$/, '');
  const bearerToken = env.VM_BEARER_TOKEN || '';
  const extraHeaders = parseExtraHeaders(env.VM_HEADERS);
  const timeoutMs = env.VM_TIMEOUT_MS ? Number(env.VM_TIMEOUT_MS) : 15000;
  return {
    vmUrl,
    bearerToken,
    extraHeaders,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000,
  };
}

export async function vmRequest(path, params = {}, config = getConfig(), fetchImpl = fetch) {
  // Concatenate before new URL() so VictoriaMetrics cluster base paths
  // like /select/<accountID>/prometheus are not dropped.
  const url = new URL(`${config.vmUrl}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const headers = {
    Accept: 'application/json',
    ...config.extraHeaders,
  };
  if (config.bearerToken) {
    headers.Authorization = `Bearer ${config.bearerToken}`;
  }

  const response = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(config.timeoutMs),
  });

  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  if (!response.ok) {
    const detail =
      body && typeof body === 'object'
        ? body.error || JSON.stringify(body)
        : String(body || response.statusText);
    throw new Error(`VictoriaMetrics HTTP ${response.status}: ${detail}`);
  }

  if (body && typeof body === 'object' && body.status === 'error') {
    throw new Error(`VictoriaMetrics API error: ${body.error || JSON.stringify(body)}`);
  }

  return body;
}

function requireNonEmptyString(args, field) {
  const value = args?.[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidParamsError(`Missing or invalid required parameter: ${field}`);
  }
  return value;
}

function optionalString(args, field) {
  const value = args?.[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new InvalidParamsError(`Parameter "${field}" must be a string.`);
  }
  return value;
}

export async function callTool(name, args = {}, config = getConfig(), fetchImpl = fetch) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new InvalidParamsError('Tool arguments must be an object.');
  }

  let data;
  switch (name) {
    case 'vm_query_instant': {
      const query = requireNonEmptyString(args, 'query');
      const time = optionalString(args, 'time');
      const step = optionalString(args, 'step');
      data = await vmRequest('/api/v1/query', { query, time, step }, config, fetchImpl);
      break;
    }

    case 'vm_query_range': {
      const query = requireNonEmptyString(args, 'query');
      const start = requireNonEmptyString(args, 'start');
      const end = requireNonEmptyString(args, 'end');
      const step = requireNonEmptyString(args, 'step');
      data = await vmRequest(
        '/api/v1/query_range',
        { query, start, end, step },
        config,
        fetchImpl
      );
      break;
    }

    case 'vm_active_alerts': {
      const state = optionalString(args, 'state');
      if (state !== undefined && !['firing', 'pending', 'inactive'].includes(state)) {
        throw new InvalidParamsError(
          'Parameter "state" must be one of: firing, pending, inactive.'
        );
      }
      data = await vmRequest('/api/v1/alerts', {}, config, fetchImpl);
      if (state && Array.isArray(data?.data?.alerts)) {
        data = {
          ...data,
          data: {
            ...data.data,
            alerts: data.data.alerts.filter((alert) => alert?.state === state),
          },
        };
      }
      break;
    }

    case 'vm_alerting_rules': {
      const type = optionalString(args, 'type');
      if (type !== undefined && !['alert', 'record'].includes(type)) {
        throw new InvalidParamsError('Parameter "type" must be one of: alert, record.');
      }
      data = await vmRequest('/api/v1/rules', { type }, config, fetchImpl);
      break;
    }

    case 'vm_tsdb_status': {
      const topN = args.topN;
      if (topN !== undefined) {
        if (!Number.isInteger(topN) || topN < 1) {
          throw new InvalidParamsError('Parameter "topN" must be a positive integer.');
        }
      }
      data = await vmRequest(
        '/api/v1/status/tsdb',
        { topN: topN !== undefined ? String(topN) : undefined },
        config,
        fetchImpl
      );
      break;
    }

    case 'vm_label_values': {
      const label = requireNonEmptyString(args, 'label');
      const match = optionalString(args, 'match');
      const start = optionalString(args, 'start');
      const end = optionalString(args, 'end');
      data = await vmRequest(
        `/api/v1/label/${encodeURIComponent(label)}/values`,
        { 'match[]': match, start, end },
        config,
        fetchImpl
      );
      break;
    }

    case 'vm_series_count': {
      data = await vmRequest('/api/v1/series/count', {}, config, fetchImpl);
      break;
    }

    default:
      throw new InvalidParamsError(`Unknown tool: ${name}`);
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export function createServer({
  config = getConfig(),
  fetchImpl = fetch,
  input = process.stdin,
  output = process.stdout,
} = {}) {
  async function handleMessage(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return jsonRpcError(message?.id ?? null, -32600, 'Invalid Request');
    }

    const { id, method, params } = message;
    const isNotification = id === undefined || id === null;

    if (typeof method !== 'string') {
      return isNotification ? null : jsonRpcError(id, -32600, 'Invalid Request');
    }

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    switch (method) {
      case 'initialize': {
        const clientVersion = params?.protocolVersion;
        return jsonRpcResult(id, {
          protocolVersion:
            typeof clientVersion === 'string' && clientVersion
              ? clientVersion
              : SUPPORTED_PROTOCOL_VERSION,
          capabilities: {
            tools: {},
          },
          serverInfo: SERVER_INFO,
        });
      }

      case 'ping':
        return jsonRpcResult(id, {});

      case 'tools/list':
        return jsonRpcResult(id, { tools: TOOLS });

      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments ?? {};
        if (typeof toolName !== 'string' || !toolName) {
          return jsonRpcError(id, -32602, 'Invalid params: missing tool name');
        }
        try {
          const result = await callTool(toolName, toolArgs, config, fetchImpl);
          return jsonRpcResult(id, result);
        } catch (err) {
          if (err instanceof InvalidParamsError) {
            return jsonRpcError(id, err.code, err.message);
          }
          return jsonRpcResult(id, {
            content: [{ type: 'text', text: err.message || String(err) }],
            isError: true,
          });
        }
      }

      default:
        return isNotification
          ? null
          : jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  function start() {
    const rl = readline.createInterface({
      input,
      crlfDelay: Infinity,
    });

    const pending = new Set();

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      const task = (async () => {
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch (err) {
          output.write(`${JSON.stringify(jsonRpcError(null, -32700, `Parse error: ${err.message}`))}\n`);
          return;
        }

        const response = await handleMessage(parsed);
        if (response !== null) {
          output.write(`${JSON.stringify(response)}\n`);
        }
      })();

      pending.add(task);
      task.finally(() => pending.delete(task));
    });

    return {
      close: async () => {
        rl.close();
        await Promise.allSettled([...pending]);
      },
    };
  }

  return { handleMessage, start };
}
