import { DependencyEdge, DependencyGraph, ExecutionPlan, CyclicComponent } from '@shared/types';

export interface EndpointNodeMeta {
  nodeId: string;
  method: string;
  path: string;
}

/** Extracts canonical singular resource key from an OpenAPI path (e.g. "/users/{id}" -> "user"). */
export function extractResourceKey(path: string): string {
  const segments = path.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].startsWith('{') && i > 0) {
      return segments[i - 1].toLowerCase().replace(/s$/, '');
    }
  }
  const last = segments[segments.length - 1];
  return last ? last.toLowerCase().replace(/s$/, '') : '';
}

function parseNodeMeta(nodes: string[], endpoints?: EndpointNodeMeta[]): Map<string, { method: string; path: string; resource: string }> {
  const meta = new Map<string, { method: string; path: string; resource: string }>();
  for (const endpoint of endpoints ?? []) {
    meta.set(endpoint.nodeId, {
      method: endpoint.method.toUpperCase(),
      path: endpoint.path,
      resource: extractResourceKey(endpoint.path),
    });
  }
  for (const node of nodes) {
    if (meta.has(node)) continue;
    const match = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)$/i.exec(node.trim());
    if (match) {
      meta.set(node, {
        method: match[1].toUpperCase(),
        path: match[2],
        resource: extractResourceKey(match[2]),
      });
    }
  }
  return meta;
}

function hasDirectedPath(adjList: Record<string, string[]>, start: string, target: string): boolean {
  if (start === target) return true;
  const visited = new Set<string>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const next of adjList[current] ?? []) {
      if (next === target) return true;
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
  }
  return false;
}

/** Schedules DELETE endpoints after non-DELETE endpoints sharing the same resource or upstream producer. */
function applyDeleteCleanupOrder(
  nodes: string[],
  edges: DependencyEdge[],
  adjList: Record<string, string[]>,
  inDegree: Record<string, number>,
  endpoints?: EndpointNodeMeta[],
): void {
  const meta = parseNodeMeta(nodes, endpoints);
  const parentsByNode = new Map<string, Set<string>>();
  for (const edge of edges) {
    const set = parentsByNode.get(edge.to) ?? new Set<string>();
    set.add(edge.from);
    parentsByNode.set(edge.to, set);
  }

  for (const delNode of nodes) {
    const delMeta = meta.get(delNode);
    if (!delMeta || delMeta.method !== 'DELETE') continue;
    const delParents = parentsByNode.get(delNode);

    for (const other of nodes) {
      if (other === delNode || adjList[other].includes(delNode)) continue;
      const otherMeta = meta.get(other);
      if (otherMeta?.method === 'DELETE') continue;

      const sameResource = Boolean(delMeta.resource && otherMeta?.resource && delMeta.resource === otherMeta.resource);
      const otherParents = parentsByNode.get(other);
      const sharesUpstream = Boolean(delParents && otherParents && [...delParents].some((p) => otherParents.has(p)));
      if (!sameResource && !sharesUpstream) continue;

      if (!hasDirectedPath(adjList, delNode, other)) {
        adjList[other].push(delNode);
        inDegree[delNode] += 1;
      }
    }
  }
}

export class ExecutionPlannerService {
  /**
   * Generates an ExecutionPlan using a modified Kahn's algorithm that detects cycles explicitly.
   */
  public planExecution(graph: DependencyGraph, endpoints?: EndpointNodeMeta[]): ExecutionPlan {
    const inDegree: Record<string, number> = {};
    const adjList: Record<string, string[]> = {};
    const nodes = graph.nodes;

    // Initialize
    nodes.forEach(node => {
      inDegree[node] = 0;
      adjList[node] = [];
    });

    graph.edges.forEach(edge => {
      if (!adjList[edge.from] || !(edge.to in inDegree)) return;
      // Avoid counting multiple identical edges between same nodes
      if (!adjList[edge.from].includes(edge.to)) {
        adjList[edge.from].push(edge.to);
        inDegree[edge.to]++;
      }
    });

    applyDeleteCleanupOrder(nodes, graph.edges, adjList, inDegree, endpoints);

    let queue: string[] = [];
    nodes.forEach(node => {
      if (inDegree[node] === 0) {
        queue.push(node);
      }
    });

    const levels: string[][] = [];
    let visitedCount = 0;

    // Process levels
    while (queue.length > 0) {
      const currentLevel = [...queue];
      levels.push(currentLevel);
      queue = [];

      currentLevel.forEach(node => {
        visitedCount++;
        adjList[node].forEach(neighbor => {
          inDegree[neighbor]--;
          if (inDegree[neighbor] === 0) {
            queue.push(neighbor);
          }
        });
      });
    }

    const cyclicComponents: CyclicComponent[] = [];

    // If we didn't visit all nodes, there is a cycle
    if (visitedCount < nodes.length) {
      const cycleNodes = nodes.filter(node => inDegree[node] > 0);
      cyclicComponents.push({ nodes: cycleNodes });
    }

    return {
      levels,
      cyclicComponents
    };
  }
}
