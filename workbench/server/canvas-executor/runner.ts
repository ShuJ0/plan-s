export interface Workflow {
  nodes: WorkflowNode[];
  links: WorkflowLink[];
}

export interface WorkflowNode {
  id: string;
  card: string;
  executor?: string;
  params: Record<string, unknown>;
}

export interface WorkflowLink {
  from: string;
  to: string;
  toInput: string;
}

/**
 * The engine seam: runs one card and returns its output. Two adapters make it
 * real — the ACP DSH engine (spawns `dsh --profile acp` over stdio) and an
 * in-memory fake used by tests.
 */
export interface Engine {
  run(node: WorkflowNode, inputs: Record<string, unknown>): Promise<unknown>;
}

export type RunOutcome =
  | { ok: true; order: string[] }
  | { ok: false; error: "no-output" | "cycle" };

export interface Runner {
  run(workflow: Workflow): Promise<RunOutcome>;
}

export function createRunner(engine: Engine, options: { outputCards: ReadonlySet<string> }): Runner {
  return { run: (workflow) => runWorkflow(workflow, engine, options.outputCards) };
}

async function runWorkflow(
  workflow: Workflow,
  engine: Engine,
  outputCards: ReadonlySet<string>,
): Promise<RunOutcome> {
  const outputIds = workflow.nodes.filter((n) => outputCards.has(n.card)).map((n) => n.id);
  if (outputIds.length === 0) return { ok: false, error: "no-output" };

  const order = topoOrder(workflow, outputIds);
  if (order === null) return { ok: false, error: "cycle" };

  const outputs = new Map<string, unknown>();
  for (const id of order) {
    const node = workflow.nodes.find((n) => n.id === id)!;
    const inputs: Record<string, unknown> = { ...node.params };
    for (const link of workflow.links) {
      if (link.to === id) inputs[link.toInput] = outputs.get(link.from);
    }
    outputs.set(id, await engine.run(node, inputs));
  }
  return { ok: true, order };
}

function topoOrder(workflow: Workflow, outputIds: string[]): string[] | null {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const link of workflow.links) {
    addEdge(parents, link.to, link.from);
    addEdge(children, link.from, link.to);
  }

  const reachable = new Set<string>();
  const stack = [...outputIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const up of parents.get(id) ?? []) stack.push(up);
  }

  const indegree = new Map<string, number>();
  for (const id of reachable) indegree.set(id, 0);
  for (const link of workflow.links) {
    if (reachable.has(link.from) && reachable.has(link.to)) {
      indegree.set(link.to, indegree.get(link.to)! + 1);
    }
  }

  const queue = [...reachable].filter((id) => indegree.get(id) === 0);
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const to of children.get(id) ?? []) {
      if (!reachable.has(to)) continue;
      indegree.set(to, indegree.get(to)! - 1);
      if (indegree.get(to) === 0) queue.push(to);
    }
  }
  return order.length === reachable.size ? order : null;
}

function addEdge(edges: Map<string, string[]>, from: string, to: string): void {
  const list = edges.get(from);
  if (list) list.push(to);
  else edges.set(from, [to]);
}
