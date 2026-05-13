# n8n Workflow Analyzer API

A serverless REST API that analyzes [n8n](https://n8n.io) workflow JSON files and returns:

- **Complexity Score** (0–100) based on node count, branching depth, and error-handling coverage
- **Node Statistics** — total, active, disabled, by type, with credentials, with error handling
- **Issue Detection** — infinite loops, missing triggers, disconnected nodes, missing error handlers, missing credentials
- **Optimization Suggestions** — split large workflows, batch HTTP calls, add error handling, handle all branches, add rate limiting

Deployed on **Vercel Edge Functions** — no cold starts, globally distributed, zero external dependencies.

---

## Endpoints

### `POST /api/analyze`

**Request body** — n8n workflow JSON directly, or wrapped in `{ workflow: {...} }`:

```json
{
  "name": "My Workflow",
  "nodes": [...],
  "connections": {...}
}
```

**Response:**
```json
{
  "score": 42,
  "complexity": "medium",
  "nodes": {
    "total": 12,
    "active": 11,
    "disabled": 1,
    "byType": { "webhook": 1, "httpRequest": 3, "if": 1, "set": 2, "slack": 1 },
    "withCredentials": 3,
    "withErrorHandling": 2
  },
  "issues": [
    {
      "severity": "warning",
      "type": "missing_error_handler",
      "message": "3 HTTP Request node(s) have no error handling — workflow fails on any API error",
      "affectedNodes": ["Fetch User", "Post to CRM", "Send Email"]
    }
  ],
  "suggestions": [
    {
      "type": "batch_http_requests",
      "message": "Found 3 HTTP Request nodes. Consider parallelizing...",
      "impact": "medium"
    }
  ],
  "meta": {
    "workflowName": "My Workflow",
    "analyzedAt": "2026-05-13T07:00:00.000Z"
  }
}
```

### `GET /api/health`

Returns `{ status: "ok", service: "n8n-workflow-analyzer", version: "1.0.0" }`

---

## Score Interpretation

| Score | Complexity | Meaning |
|-------|------------|--------|
| 0–32 | low | Small, linear workflow — easy to maintain |
| 33–65 | medium | Moderate branching or length — review suggested |
| 66–100 | high | Complex workflow — consider splitting |

---

## Issue Types

| Type | Severity | Description |
|------|----------|-------------|
| `infinite_loop` | error | Circular dependency in node connections |
| `no_trigger` | error | No trigger node found |
| `disconnected_nodes` | warning | Nodes with no inputs and no outputs |
| `missing_error_handler` | warning | HTTP Request nodes without `continueOnFail` |
| `missing_credentials` | warning | Service nodes with no credentials |
| `disabled_node_in_flow` | info | Disabled node sits between two connected nodes |

---

## Suggestion Types

| Type | Impact | Description |
|------|--------|-------------|
| `split_workflow` | high | Workflow > 30 nodes |
| `add_error_handling` | high | No error handling anywhere |
| `batch_http_requests` | medium | 3+ HTTP Request nodes |
| `unhandled_branch` | medium | IF/Switch with only one output connected |
| `add_rate_limiting` | medium | Loop without Wait node |
| `parallelize_workflow` | medium | Execution path > 20 nodes deep |
| `merge_set_nodes` | low | 3+ Set nodes |

---

## Local Development

```bash
npm install
npm run dev   # Vercel dev server at localhost:3000
```

Test with the example:
```bash
curl -X POST http://localhost:3000/api/analyze \
  -H "Content-Type: application/json" \
  -d @examples/simple-workflow.json
```

---

## Deploy to Vercel

1. Go to [vercel.com/new](https://vercel.com/new)
2. Import `B3NN183/n8n-workflow-analyzer-api`
3. Leave all settings as default — click **Deploy**
4. Live URL: `https://n8n-workflow-analyzer-api.vercel.app`

No environment variables needed.

---

## RapidAPI Setup (after Vercel deploy)

1. [rapidapi.com/provider](https://rapidapi.com/provider) — Add New API
2. Base URL: `https://n8n-workflow-analyzer-api.vercel.app`
3. Endpoint: `POST /api/analyze`
4. Pricing tiers:
   - **Free**: 100 calls/month
   - **Basic** ($9.99/mo): 1,000 calls/month
   - **Pro** ($0.01/call): Unlimited

---

## Tech Stack

- **Runtime**: Vercel Edge Functions (Web APIs only, no Node.js)
- **Language**: TypeScript (strict)
- **Dependencies**: Zero (pure analysis logic)
- **Algorithms**: DFS cycle detection, graph traversal, longest path
