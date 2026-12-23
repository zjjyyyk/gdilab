// Shared by the browser worker and Node correctness tests. IDs stay original in UI data.
export function parseDataset(text) {
  const originalIds = [];
  const denseIds = new Map();
  const pairs = [];
  const denseLines = [];
  const seen = new Set();
  const dense = (id) => {
    if (!denseIds.has(id)) {
      denseIds.set(id, originalIds.length);
      originalIds.push(id);
    }
    return denseIds.get(id);
  };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 2 || !parts.every((part) => /^\d+$/.test(part))) {
      throw new Error(`数据集第 ${index + 1} 行不是两列整数。`);
    }
    const [a, b] = parts.map(Number);
    if (![a, b].every((id) => Number.isSafeInteger(id) && id <= 2147483647)) {
      throw new Error(`数据集第 ${index + 1} 行的节点 ID 超出范围。`);
    }
    if (a === b) continue;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(a, b);
    denseLines.push(`${dense(a)} ${dense(b)}`);
  }
  if (!pairs.length) throw new Error("数据集没有有效边。");
  return { originalIds, edges: new Uint32Array(pairs), denseText: denseLines.join("\n") + "\n" };
}

export function parseLabels(text) {
  const labels = new Map();
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/).slice(1)) {
    const [id, symbol] = line.split("\t");
    if (/^\d+$/.test(id || "") && symbol && symbol !== "-") labels.set(Number(id), symbol);
  }
  return labels;
}

export function parseCommunities(lines, originalIds) {
  const compareNodes = (a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
  };
  const communities = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    if (!/^\d+(?:\s+\d+)*\s*$/.test(line)) throw new Error("算法输出包含无法识别的社区数据。");
    const nodes = [...new Set(line.trim().split(/\s+/).map((id) => {
      const node = originalIds[Number(id)];
      if (node === undefined) throw new Error("算法返回了未知节点 ID。");
      return node;
    }))].sort((a, b) => a - b);
    communities.push(nodes);
  }
  communities.sort((a, b) => b.length - a.length || compareNodes(a, b));
  return communities;
}

export function parseMetrics(lines) {
  const metrics = {};
  const keys = {
    "degeneracy": "degeneracy", "list and connect time": "listAndConnectMs",
    "group num": "quasiGroupCount", "clique num": "maximalCliqueCount",
    "all time": "algorithmTimeMs", "kcpc num": "reportedCommunityCount",
  };
  for (const line of lines) {
    const match = /^([^:]+):\s*(\d+)\s*$/.exec(line);
    if (match && keys[match[1]]) metrics[keys[match[1]]] = Number(match[2]);
  }
  return metrics;
}

export function buildResult(communities, metrics = {}) {
  const memberships = new Map();
  for (let id = 0; id < communities.length; id++) {
    for (const node of communities[id]) {
      if (!memberships.has(node)) memberships.set(node, []);
      memberships.get(node).push(id);
    }
  }
  const sizes = communities.map((nodes) => nodes.length);
  const summary = {
    ...metrics, communityCount: communities.length, uniqueCommunityNodes: memberships.size,
    overlapNodeCount: [...memberships.values()].filter((ids) => ids.length > 1).length,
    largestCommunitySize: sizes[0] || 0, smallestCommunitySize: sizes.at(-1) || 0,
    averageCommunitySize: sizes.length ? Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length * 100) / 100 : 0,
  };
  const listings = communities.map((nodes, id) => ({
    id, size: nodes.length, overlapNodes: nodes.filter((node) => memberships.get(node).length > 1).length,
  }));
  return { communities, memberships, summary, listings };
}

export function buildGraph(dataset, result, communityIds, maxNodes = 600) {
  const ids = [...new Set(communityIds)].sort((a, b) => a - b);
  if (!ids.length || ids.some((id) => !Number.isInteger(id) || !result.communities[id])) {
    throw new Error("请选择有效的 KCPC。");
  }
  if (!Number.isInteger(maxNodes) || maxNodes < 50 || maxNodes > 1000) throw new Error("展示节点数超出范围。");
  const selectedIds = new Set(ids);
  const nodes = new Set(ids.flatMap((id) => result.communities[id]));
  const selectedMemberships = new Map();
  const degrees = new Map();
  let sharedNodeCount = 0;
  for (const node of nodes) {
    const memberships = result.memberships.get(node).filter((id) => selectedIds.has(id));
    selectedMemberships.set(node, memberships);
    degrees.set(node, 0);
    if (memberships.length > 1) sharedNodeCount++;
  }
  let totalEdges = 0;
  const rawEdges = dataset.edges;
  for (let i = 0; i < rawEdges.length; i += 2) {
    const a = rawEdges[i], b = rawEdges[i + 1];
    if (nodes.has(a) && nodes.has(b)) {
      degrees.set(a, degrees.get(a) + 1);
      degrees.set(b, degrees.get(b) + 1);
      totalEdges++;
    }
  }
  const rank = (a, b) => degrees.get(b) - degrees.get(a) || a - b;
  const displayed = new Set();
  const include = (node) => { if (displayed.size < maxNodes) displayed.add(node); };
  if (nodes.size <= maxNodes) {
    [...nodes].sort((a, b) => a - b).forEach(include);
  } else {
    const ranked = ids.map((id) => [...result.communities[id]].sort(rank));
    // Reserve a representative for every community before filling the remaining budget.
    for (const group of ranked) include(group.find((node) => selectedMemberships.get(node).length > 1) ?? group[0]);
    const shared = [...nodes].filter((node) => selectedMemberships.get(node).length > 1).sort(rank);
    for (const node of shared) {
      if (displayed.size >= Math.floor(maxNodes / 2)) break;
      include(node);
    }
    const offsets = ranked.map(() => 0);
    while (displayed.size < maxNodes) {
      let added = false;
      for (let i = 0; i < ranked.length; i++) {
        while (offsets[i] < ranked[i].length && displayed.has(ranked[i][offsets[i]])) offsets[i]++;
        if (offsets[i] < ranked[i].length) {
          include(ranked[i][offsets[i]++]);
          added = true;
        }
        if (displayed.size === maxNodes) break;
      }
      if (!added) break;
    }
  }
  const edges = [];
  for (let i = 0; i < rawEdges.length; i += 2) {
    const a = rawEdges[i], b = rawEdges[i + 1];
    if (displayed.has(a) && displayed.has(b)) edges.push({ source: String(a), target: String(b) });
  }
  return {
    communityIds: ids, totalNodes: nodes.size, totalEdges, sharedNodeCount,
    displayedNodes: displayed.size, displayedEdges: edges.length, sampled: displayed.size < nodes.size,
    showLabels: Boolean(dataset.labels?.size),
    nodes: [...displayed].map((node) => ({
      id: String(node), label: dataset.labels?.get(node) || null, degree: degrees.get(node),
      communityIds: result.memberships.get(node), selectedCommunityIds: selectedMemberships.get(node),
      overlapping: selectedMemberships.get(node).length > 1,
    })), edges,
  };
}
