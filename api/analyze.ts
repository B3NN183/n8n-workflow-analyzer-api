export const config = {
  runtime: 'edge',
};

// ── Types ────────────────────────────────────────────────────────────────────

interface N8nNode {
  id?: string;
  name: string;
  type: string;
  parameters?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  disabled?: boolean;
  continueOnFail?: boolean;
  onError?: string;
}

type N8nConnections = Record<
  string,
  Record<string, Array<Array<{ node: string; type: string; index: number }>>>
>;

interface N8nWorkflow {
  name?: string;
  nodes: N8nNode[];
  connections: N8nConnections;
  settings?: Record<string, unknown>;
}

interface NodeSummary {
  total: number;
  active: number;
  disabled: number;
  byType: Record<string, number>;
  withCredentials: number;
  withErrorHandling: number;
}

interface Issue {
  severity: 'error' | 'warning' | 'info';
  type: string;
  message: string;
  affectedNodes?: string[];
}

interface Suggestion {
  type: string;
  message: string;
  impact: 'high' | 'medium' | 'low';
}

interface AnalysisResult {
  score: number;
  complexity: 'low' | 'medium' | 'high';
  nodes: NodeSummary;
  issues: Issue[];
  suggestions: Suggestion[];
  meta: {
    workflowName: string;
    analyzedAt: string;
  };
}

// ── Graph Utilities ──────────────────────────────────────────────────────────

function buildGraph(
  nodes: N8nNode[],
  connections: N8nConnections
): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const node of nodes) graph.set(node.name, []);

  for (const [source, outputs] of Object.entries(connections)) {
    for (const branches of Object.values(outputs)) {
      for (const branch of branches) {
        if (!branch) continue;
        for (const conn of branch) {
          if (!conn?.node) continue;
          const list = graph.get(source) ?? [];
          if (!list.includes(conn.node)) list.push(conn.node);
          graph.set(source, list);
        }
      }
    }
  }
  return graph;
}

function detectCycles(graph: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const inStack = new Set<string>();

  function dfs(node: string, path: string[]): void {
    if (inStack.has(node)) {
      const idx = path.indexOf(node);
      if (idx !== -1) cycles.push([...path.slice(idx), node]);
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    inStack.add(node);
    path.push(node);
    for (const n of graph.get(node) ?? []) dfs(n, path);
    path.pop();
    inStack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) dfs(node, []);
  }
  return cycles;
}

function findLongestPath(graph: Map<string, string[]>): number {
  const memo = new Map<string, number>();

  function dfs(node: string, visited: Set<string>): number {
    if (memo.has(node)) return memo.get(node)!;
    if (visited.has(node)) return 0;
    visited.add(node);
    let max = 0;
    for (const n of graph.get(node) ?? []) {
      const d = dfs(n, new Set(visited));
      if (d > max) max = d;
    }
    const result = max + 1;
    memo.set(node, result);
    return result;
  }

  let max = 0;
  for (const node of graph.keys()) {
    const d = dfs(node, new Set());
    if (d > max) max = d;
  }
  return max;
}

function findConnectedTargets(graph: Map<string, string[]>): Set<string> {
  const targets = new Set<string>();
  for (const list of graph.values()) {
    for (const t of list) targets.add(t);
  }
  return targets;
}

// ── Analysis ───────────────────────────────────────────────────────────────────

function analyzeNodes(nodes: N8nNode[]): NodeSummary {
  const byType: Record<string, number> = {};
  let disabled = 0;
  let withCredentials = 0;
  let withErrorHandling = 0;

  for (const node of nodes) {
    const t = node.type.split('.').pop() ?? node.type;
    byType[t] = (byType[t] ?? 0) + 1;
    if (node.disabled) disabled++;
    if (node.credentials && Object.keys(node.credentials).length > 0)
      withCredentials++;
    if (node.continueOnFail || node.onError === 'continueErrorOutput')
      withErrorHandling++;
  }

  return { total: nodes.length, active: nodes.length - disabled, disabled, byType, withCredentials, withErrorHandling };
}

function calculateScore(nodes: N8nNode[], graph: Map<string, string[]>): number {
  const active = nodes.filter((n) => !n.disabled);
  const branchingTypes = ['switch', 'if', 'filter'];
  const branchCount = active.filter((n) =>
    branchingTypes.some((t) => n.type.toLowerCase().includes(t))
  ).length;

  const nodeScore = Math.min(35, active.length * 1.2);
  const branchScore = Math.min(30, branchCount * 8);
  const depthScore = Math.min(25, findLongestPath(graph) * 1.5);
  const errorCoverage =
    active.length > 0
      ? active.filter((n) => n.continueOnFail || n.onError).length / active.length
      : 1;
  const errorPenalty = errorCoverage < 0.3 ? 10 : 0;

  return Math.round(Math.min(100, nodeScore + branchScore + depthScore + errorPenalty));
}

function detectIssues(
  nodes: N8nNode[],
  connections: N8nConnections,
  graph: Map<string, string[]>
): Issue[] {
  const issues: Issue[] = [];
  const active = nodes.filter((n) => !n.disabled);
  const connectedTargets = findConnectedTargets(graph);

  // Infinite loops (cycles)
  for (const cycle of detectCycles(graph)) {
    issues.push({
      severity: 'error',
      type: 'infinite_loop',
      message: `Potential infinite loop detected: ${cycle.join(' \u2192 ')}`,
      affectedNodes: cycle,
    });
  }

  // No trigger node
  const hasTrigger = nodes.some(
    (n) =>
      n.type.toLowerCase().includes('trigger') ||
      n.type.toLowerCase().includes('webhook') ||
      n.type === 'n8n-nodes-base.start'
  );
  if (!hasTrigger) {
    issues.push({ severity: 'error', type: 'no_trigger', message: 'No trigger node found \u2014 workflow cannot be activated' });
  }

  // Disconnected nodes
  const triggerNames = new Set(
    nodes
      .filter(
        (n) =>
          n.type.toLowerCase().includes('trigger') ||
          n.type.toLowerCase().includes('webhook') ||
          n.type === 'n8n-nodes-base.start'
      )
      .map((n) => n.name)
  );
  const disconnected = active.filter(
    (n) =>
      !triggerNames.has(n.name) &&
      !connectedTargets.has(n.name) &&
      (graph.get(n.name)?.length ?? 0) === 0
  );
  if (disconnected.length > 0) {
    issues.push({
      severity: 'warning',
      type: 'disconnected_nodes',
      message: `${disconnected.length} node(s) have no connections and will never execute`,
      affectedNodes: disconnected.map((n) => n.name),
    });
  }

  // HTTP Request nodes without error handling
  const httpNoErrorHandling = active.filter(
    (n) =>
      n.type.toLowerCase().includes('httprequest') &&
      !n.continueOnFail &&
      n.onError !== 'continueErrorOutput'
  );
  if (httpNoErrorHandling.length > 0) {
    issues.push({
      severity: 'warning',
      type: 'missing_error_handler',
      message: `${httpNoErrorHandling.length} HTTP Request node(s) have no error handling \u2014 workflow fails on any API error`,
      affectedNodes: httpNoErrorHandling.map((n) => n.name),
    });
  }

  // Service nodes missing credentials
  const credentialServices = ['gmail', 'slack', 'github', 'postgres', 'mysql', 'mongodb', 'airtable', 'notion', 'hubspot', 'salesforce', 'stripe', 'twilio'];
  const missingCreds = active.filter(
    (n) =>
      credentialServices.some((s) => n.type.toLowerCase().includes(s)) &&
      (!n.credentials || Object.keys(n.credentials).length === 0)
  );
  if (missingCreds.length > 0) {
    issues.push({
      severity: 'warning',
      type: 'missing_credentials',
      message: `${missingCreds.length} node(s) appear to be missing credentials`,
      affectedNodes: missingCreds.map((n) => n.name),
    });
  }

  // Disabled nodes blocking a flow
  const disabledInFlow = nodes
    .filter((n) => n.disabled)
    .filter((n) => connectedTargets.has(n.name) && (graph.get(n.name)?.length ?? 0) > 0);
  if (disabledInFlow.length > 0) {
    issues.push({
      severity: 'info',
      type: 'disabled_node_in_flow',
      message: `${disabledInFlow.length} disabled node(s) block a connected execution path`,
      affectedNodes: disabledInFlow.map((n) => n.name),
    });
  }

  return issues;
}

function generateSuggestions(
  nodes: N8nNode[],
  connections: N8nConnections,
  graph: Map<string, string[]>
): Suggestion[] {
  const suggestions: Suggestion[] = [];
  const active = nodes.filter((n) => !n.disabled);

  if (active.length > 30) {
    suggestions.push({
      type: 'split_workflow',
      message: `Workflow has ${active.length} active nodes. Split into sub-workflows via the "Execute Workflow" node for better maintainability.`,
      impact: 'high',
    });
  }

  if (active.filter((n) => n.continueOnFail || n.onError).length === 0 && active.length > 3) {
    suggestions.push({
      type: 'add_error_handling',
      message: 'No error handling configured. Enable "Continue on Fail" on critical nodes or define an Error Workflow in settings.',
      impact: 'high',
    });
  }

  const httpCount = active.filter((n) => n.type.toLowerCase().includes('httprequest')).length;
  if (httpCount >= 3) {
    suggestions.push({
      type: 'batch_http_requests',
      message: `Found ${httpCount} HTTP Request nodes. Consider parallelizing with "Split In Batches" or merging similar API calls to reduce total execution time.`,
      impact: 'medium',
    });
  }

  const setCount = active.filter((n) => n.type.toLowerCase().endsWith('.set')).length;
  if (setCount >= 3) {
    suggestions.push({
      type: 'merge_set_nodes',
      message: `${setCount} Set nodes detected. Consolidate consecutive Set nodes to improve readability and reduce steps.`,
      impact: 'low',
    });
  }

  const singleBranchCount = active.filter(
    (n) =>
      (n.type.toLowerCase().includes('.if') || n.type.toLowerCase().includes('.switch')) &&
      (graph.get(n.name)?.length ?? 0) === 1
  ).length;
  if (singleBranchCount > 0) {
    suggestions.push({
      type: 'unhandled_branch',
      message: `${singleBranchCount} IF/Switch node(s) only have one output branch connected. Handle all branches to avoid silent data loss.`,
      impact: 'medium',
    });
  }

  const hasLoop = active.some((n) => n.type.toLowerCase().includes('splitinbatches') || n.type.toLowerCase().includes('loop'));
  const hasWait = active.some((n) => n.type.toLowerCase().includes('wait'));
  if (hasLoop && !hasWait) {
    suggestions.push({
      type: 'add_rate_limiting',
      message: 'Loop node detected without a Wait node. Add a delay between iterations to prevent external API rate limit errors.',
      impact: 'medium',
    });
  }

  const longestPath = findLongestPath(graph);
  if (longestPath > 20) {
    suggestions.push({
      type: 'parallelize_workflow',
      message: `Longest execution path is ${longestPath} nodes deep. Look for independent branches that can run in parallel to reduce runtime.`,
      impact: 'medium',
    });
  }

  return suggestions;
}

// ── Edge Function Handler ────────────────────────────────────────────────────

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-RapidAPI-Key, X-RapidAPI-Host',
  'Content-Type': 'application/json',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), { status, headers: CORS });
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed. Use: POST /api/analyze' }, 405);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const raw = (body as Record<string, unknown>)?.workflow ?? body;
  const workflow = raw as Partial<N8nWorkflow>;

  if (!Array.isArray(workflow.nodes)) {
    return json({ error: 'Invalid workflow: "nodes" must be an array' }, 400);
  }

  workflow.connections ??= {};

  try {
    const nodes = workflow.nodes as N8nNode[];
    const connections = workflow.connections as N8nConnections;
    const graph = buildGraph(nodes, connections);
    const score = calculateScore(nodes, graph);
    const complexity: 'low' | 'medium' | 'high' = score < 33 ? 'low' : score < 66 ? 'medium' : 'high';

    const result: AnalysisResult = {
      score,
      complexity,
      nodes: analyzeNodes(nodes),
      issues: detectIssues(nodes, connections, graph),
      suggestions: generateSuggestions(nodes, connections, graph),
      meta: {
        workflowName: (workflow.name as string) ?? 'Unnamed Workflow',
        analyzedAt: new Date().toISOString(),
      },
    };

    return json(result);
  } catch (err) {
    return json({ error: 'Analysis failed', details: String(err) }, 500);
  }
}
