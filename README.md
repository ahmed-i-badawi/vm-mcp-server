# vm-mcp-server

[![M8ven Score](https://m8ven.ai/badge/mcp/ahmed-i-badawi-vm-mcp-server-2vsq9z?v=2b4083d800be87fa4420c28357747ae3)](https://m8ven.ai/mcp/ahmed-i-badawi-vm-mcp-server-2vsq9z?s=readme)

Read-only Model Context Protocol (MCP) server for VictoriaMetrics over stdio. Requires Node.js 20 or newer.

## Tools

| Tool | Endpoint | What it queries |
| --- | --- | --- |
| `vm_query_instant` | `GET /api/v1/query` | Evaluates an instant MetricsQL or PromQL `query`, with optional `time` and `step` |
| `vm_query_range` | `GET /api/v1/query_range` | Evaluates a range query (`query`, `start`, `end`, `step`) |
| `vm_active_alerts` | `GET /api/v1/alerts` | Lists alerts from VictoriaMetrics or `vmalert`, optionally filtered by `state` (`firing`, `pending`, `inactive`) |
| `vm_alerting_rules` | `GET /api/v1/rules` | Lists alerting and recording rule groups, optionally filtered by `type` (`alert` or `record`) |
| `vm_tsdb_status` | `GET /api/v1/status/tsdb` | Returns TSDB series and cardinality statistics, with optional `topN` |
| `vm_label_values` | `GET /api/v1/label/<label>/values` | Lists unique values for `label`, with optional `match`, `start`, and `end` |
| `vm_series_count` | `GET /api/v1/series/count` | Returns the total number of time series stored in VictoriaMetrics |
| `vm_diagnose_service` | `GET /api/v1/query`, `GET /api/v1/alerts` | Queries error rate, request rate, p99 latency, and matching active alerts for `service` over `window` (default `5m`) in parallel and returns a structured diagnosis |

## Resources

MCP clients can list and read the following JSON resources via `resources/list` and `resources/read`:

| URI | Endpoint | Contents |
| --- | --- | --- |
| `vm://alerts/firing` | `GET /api/v1/alerts` | Currently firing alerts and count |
| `vm://tsdb/top-cardinality` | `GET /api/v1/status/tsdb?topN=20` | Top 20 TSDB cardinality entries by metric and label |

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `VM_URL` | `http://localhost:8428` | Base URL for single-node VictoriaMetrics or a cluster `vmselect` path |
| `VM_BEARER_TOKEN` | unset | Sends `Authorization: Bearer <token>` on each request |
| `VM_HEADERS` | unset | JSON object of extra HTTP headers, such as `{"X-Scope-OrgID":"0"}` |
| `VM_TIMEOUT_MS` | `15000` | Request timeout in milliseconds |

## Connecting an MCP client

### Single-node VictoriaMetrics

Point `VM_URL` at the VictoriaMetrics HTTP port (`8428` by default). Example MCP client JSON config:

```json
{
  "mcpServers": {
    "victoriametrics": {
      "command": "node",
      "args": ["/path/to/vm-mcp-server/bin/vm-mcp-server.mjs"],
      "env": {
        "VM_URL": "http://localhost:8428"
      }
    }
  }
}
```

### Cluster vmselect with X-Scope-OrgID

For VictoriaMetrics cluster deployments, set `VM_URL` to the `vmselect` Prometheus API prefix (`/select/<accountID>/prometheus`). Trailing slashes are stripped and tool paths like `/api/v1/query` are appended directly to that base path.

If your proxy or `vmselect` setup routes tenants via `X-Scope-OrgID` or requires a bearer token, pass them through `VM_HEADERS` and `VM_BEARER_TOKEN`:

```json
{
  "mcpServers": {
    "victoriametrics": {
      "command": "npx",
      "args": ["-y", "vm-mcp-server"],
      "env": {
        "VM_URL": "https://vmselect.example.com/select/0/prometheus",
        "VM_BEARER_TOKEN": "your-token",
        "VM_HEADERS": "{\"X-Scope-OrgID\":\"prod\"}"
      }
    }
  }
}
```

## Tests

```bash
npm test
```

## License

[MIT](LICENSE)
