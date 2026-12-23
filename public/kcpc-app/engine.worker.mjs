import { parseDataset, parseLabels, parseCommunities, parseMetrics, buildResult, buildGraph } from "./core.mjs";

let dataset;
let result;
const progress = (message) => self.postMessage({ type: "progress", message });

async function fetchText(file) {
  const response = await fetch(new URL(file, import.meta.url));
  if (!response.ok) throw new Error(`无法下载 ${file}（HTTP ${response.status}）。`);
  return response.text();
}

self.onmessage = async ({ data }) => {
  const { type, requestId } = data;
  try {
    if (type === "run") {
      const started = performance.now();
      const { descriptor, k } = data;
      if (!Number.isInteger(k) || k < 3 || k > 50) throw new Error("k 必须是 3 到 50 的整数。");
      progress(`正在下载 ${descriptor.name} 数据集…`);
      const [edgeText, labelText] = await Promise.all([
        fetchText(descriptor.file), descriptor.labels ? fetchText(descriptor.labels) : Promise.resolve(""),
      ]);
      progress("正在整理数据并加载计算引擎…");
      dataset = parseDataset(edgeText);
      dataset.labels = labelText ? parseLabels(labelText) : new Map();
      const { default: createModule } = await import("./runtime/kcpc-engine.mjs");
      const stdout = [], stderr = [];
      const module = await createModule({
        noInitialRun: true,
        print: (line) => stdout.push(line),
        printErr: (line) => {
          stderr.push(line);
          if (stderr.length > 1000) stderr.shift();
          if (line.startsWith("degeneracy:")) progress("正在枚举和连接最大团…");
          if (line.startsWith("list and connect time:")) progress("正在合并 KCPC 社区…");
        },
        locateFile: (file) => new URL(`./runtime/${file}`, import.meta.url).href,
      });
      module.FS.writeFile("/graph.txt", dataset.denseText);
      dataset.denseText = null;
      progress("正在计算 KCPC…");
      const code = module.callMain(["/graph.txt", String(k), "10", "2"]);
      if (code !== 0) throw new Error(`算法执行失败，退出码 ${code}。`);
      progress("正在整理社区和节点归属…");
      const communities = parseCommunities(stdout, dataset.originalIds);
      const metrics = parseMetrics(stderr);
      if (metrics.reportedCommunityCount !== communities.length) throw new Error("社区输出数量与算法统计不一致。");
      metrics.clientElapsedMs = Math.round(performance.now() - started);
      result = buildResult(communities, metrics);
      self.postMessage({ type: "complete", summary: result.summary, communities: result.listings });
    } else if (type === "graph") {
      if (!result) throw new Error("请先运行数据集。");
      self.postMessage({ type: "graph", requestId, graph: buildGraph(dataset, result, data.communityIds, data.maxNodes) });
    } else {
      throw new Error("未知操作。");
    }
  } catch (error) {
    let message = error?.message || String(error);
    if (/memory|out of bounds|allocation/i.test(message)) message = "浏览器内存不足，请降低 k 或选择较小的数据集。";
    self.postMessage({ type: "error", requestId, message });
  }
};
