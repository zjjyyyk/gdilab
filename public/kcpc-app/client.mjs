// Keep the UI's request contract while computing entirely inside a dedicated Worker.
export class KcpcClient {
  constructor() {
    this.worker = null;
    this.job = null;
    this.pending = new Map();
    this.serial = 0;
    this.catalog = null;
  }

  stopWorker(message) {
    clearTimeout(this.timeout);
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.pending.values()) reject(new Error(message));
    this.pending.clear();
  }

  fail(message) {
    if (this.job) { this.job.status = "failed"; this.job.error = message; }
    this.stopWorker(message);
  }

  cancel() {
    this.fail("本次计算已取消。");
  }

  async request(path, options = {}) {
    if (path === "/api/datasets") {
      const response = await fetch(new URL("./catalog.json", import.meta.url));
      if (!response.ok) throw new Error("无法加载预置数据集列表。");
      this.catalog = await response.json();
      return this.catalog;
    }
    if (path === "/api/jobs" && options.method === "POST") {
      if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") throw new Error("当前浏览器不支持 WebAssembly 后台计算，请使用新版 Edge、Chrome 或 Firefox。");
      const { dataset, k } = JSON.parse(options.body);
      const descriptor = this.catalog?.datasets.find((item) => item.id === dataset);
      if (!descriptor) throw new Error("请选择有效的数据集。");
      this.stopWorker("新计算已开始。");
      this.job = { id: String(++this.serial), status: "running", dataset, k, progress: "正在启动计算…" };
      this.worker = new Worker(new URL("./engine.worker.mjs", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }) => {
        if (data.type === "progress") this.job.progress = data.message;
        if (data.type === "complete") {
          clearTimeout(this.timeout);
          this.job.status = "succeeded";
          this.job.summary = data.summary;
          this.job.communities = data.communities;
        }
        if (data.type === "graph" || (data.type === "error" && data.requestId)) {
          const pending = this.pending.get(data.requestId);
          if (!pending) return;
          this.pending.delete(data.requestId);
          if (data.type === "error") pending.reject(new Error(data.message));
          else pending.resolve(data.graph);
        } else if (data.type === "error") this.fail(data.message);
      };
      this.worker.onerror = (event) => this.fail(event.message || "计算引擎加载失败，请刷新页面后重试。");
      this.timeout = setTimeout(() => this.fail("计算已超过 30 分钟，已停止。"), 30 * 60 * 1000);
      this.worker.postMessage({ type: "run", descriptor, k });
      return { ...this.job };
    }
    const match = /^\/api\/jobs\/([^/]+)(.*)$/.exec(path);
    if (!match || this.job?.id !== match[1]) throw new Error("任务不存在，请重新运行。");
    if (!match[2]) return { ...this.job };
    if (this.job.status !== "succeeded") throw new Error("请等待计算完成。");
    if (match[2] === "/communities") return { communities: this.job.communities };
    if (match[2] === "/graph" && options.method === "POST") {
      const requestId = String(++this.serial);
      const { communityIds, maxNodes } = JSON.parse(options.body);
      return new Promise((resolve, reject) => {
        this.pending.set(requestId, { resolve, reject });
        this.worker.postMessage({ type: "graph", requestId, communityIds, maxNodes });
      });
    }
    throw new Error("未知请求。");
  }
}
