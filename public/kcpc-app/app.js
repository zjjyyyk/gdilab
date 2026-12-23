import { KcpcClient } from "./client.mjs";

const engine = new KcpcClient();
const form = document.querySelector("#run-form");
const datasetSelect = document.querySelector("#dataset");
const datasetNote = document.querySelector("#dataset-note");
const kInput = document.querySelector("#k-value");
const runButton = document.querySelector("#run-button");
const cancelButton = document.querySelector("#cancel-button");
const statusCard = document.querySelector("#status-card");
const statusDot = document.querySelector("#status-dot");
const statusText = document.querySelector("#status-text");
const errorText = document.querySelector("#error-text");
const resultSection = document.querySelector("#result-section");
const metricsContainer = document.querySelector("#metrics");
const communityPicker = document.querySelector("#community-picker");
const communityList = document.querySelector("#community-list");
const communityFilter = document.querySelector("#community-filter");
const selectedCount = document.querySelector("#selected-count");
const graphNote = document.querySelector("#graph-note");
const graphMessage = document.querySelector("#graph-message");
const graphLegend = document.querySelector("#graph-legend");
const nodeDetail = document.querySelector("#node-detail");
const canvas = document.querySelector("#graph-canvas");
const context = canvas.getContext("2d");

let datasets = [];
let currentJobId = null;
let pollTimer = null;
let graphTimer = null;
let graphRequestId = 0;
let communities = [];
let selectedCommunityIds = new Set();
let communityColors = new Map();
let graph = null;
let positions = new Map();
let selectedNode = null;
let view = { x: 0, y: 0, scale: 1 };
let canvasSize = null;
let drag = null;

const numberFormatter = new Intl.NumberFormat("zh-CN");
const colorPalette = ["#176b87", "#4a9661", "#8064ad", "#b77928", "#b0536a", "#4d88bd", "#8b794b", "#a05b9b"];
const sharedColor = "#072c44";

async function request(url, options = {}) {
  return engine.request(url, options);
}

async function loadDatasets() {
  const data = await request("/api/datasets");
  datasets = data.datasets;
  datasetSelect.innerHTML = datasets
    .map((dataset) => `<option value="${dataset.id}">${dataset.name}</option>`)
    .join("");
  updateDatasetNote();
}

function updateDatasetNote() {
  const dataset = datasets.find((item) => item.id === datasetSelect.value);
  if (!dataset) return;
  datasetNote.textContent = `${numberFormatter.format(dataset.nodes)} 个节点 · ${numberFormatter.format(dataset.edges)} 条边`;
}

function setStatus(status, message, error = "") {
  statusCard.classList.remove("hidden");
  statusDot.className = `status-dot ${status}`;
  statusText.textContent = message;
  errorText.textContent = error;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearTimeout(pollTimer);
  clearTimeout(graphTimer);
  graphRequestId++;
  resultSection.classList.add("hidden");
  runButton.disabled = true;
  cancelButton.classList.remove("hidden");
  runButton.textContent = "运行中…";
  setStatus("running", "任务已提交，正在计算 KCPC…");

  try {
    const job = await request("/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        dataset: datasetSelect.value,
        k: Number(kInput.value),
      }),
    });
    currentJobId = job.id;
    pollJob();
  } catch (error) {
    finishRunButton();
    setStatus("failed", "任务提交失败", error.message);
  }
});

datasetSelect.addEventListener("change", updateDatasetNote);
cancelButton.addEventListener("click", () => {
  engine.cancel();
  clearTimeout(pollTimer);
  finishRunButton();
  setStatus("failed", "计算已取消");
});

async function pollJob() {
  try {
    const job = await request(`/api/jobs/${currentJobId}`);
    if (job.status === "queued") {
      setStatus("running", "任务正在等待运行…");
    } else if (job.status === "running") {
      setStatus("running", job.progress || "正在枚举最大团并计算 KCPC…");
    } else if (job.status === "succeeded") {
      finishRunButton();
      setStatus("succeeded", "计算完成");
      renderMetrics(job.summary);
      resultSection.classList.remove("hidden");
      await loadCommunities();
      return;
    } else {
      finishRunButton();
      setStatus("failed", "计算失败", job.error || "未知错误");
      return;
    }
    pollTimer = setTimeout(pollJob, 900);
  } catch (error) {
    finishRunButton();
    setStatus("failed", "无法查询任务状态", error.message);
  }
}

function finishRunButton() {
  runButton.disabled = false;
  cancelButton.classList.add("hidden");
  runButton.textContent = "开始运行";
}

function renderMetrics(summary) {
  const metrics = [
    ["总耗时", `${numberFormatter.format(summary.algorithmTimeMs ?? summary.serverElapsedMs)} ms`],
    ["KCPC 数量", numberFormatter.format(summary.communityCount)],
    ["最大团数量", numberFormatter.format(summary.maximalCliqueCount ?? 0)],
    ["全结果重叠节点", numberFormatter.format(summary.overlapNodeCount)],
    ["最大社区", `${numberFormatter.format(summary.largestCommunitySize)} 个节点`],
    ["平均社区", `${numberFormatter.format(summary.averageCommunitySize)} 个节点`],
    ["图退化度", numberFormatter.format(summary.degeneracy ?? 0)],
    ["总处理耗时", `${numberFormatter.format(summary.clientElapsedMs)} ms`],
  ];
  metricsContainer.innerHTML = metrics
    .map(([label, value]) => `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`)
    .join("");
}

async function loadCommunities() {
  const data = await request(`/api/jobs/${currentJobId}/communities`);
  communities = data.communities;
  selectedCommunityIds = new Set(communities.length ? [communities[0].id] : []);
  communityPicker.open = false;
  communityFilter.value = "";
  renderCommunityOptions();
  await loadSelectedGraph();
}

function renderCommunityOptions() {
  const query = communityFilter.value.trim().replace(/^kcpc\s*/i, "");
  const visible = communities.filter((community) =>
    !query || String(community.id + 1).includes(query)
  );
  communityList.innerHTML = visible.length
    ? visible.map((community) => `
        <label class="community-option">
          <input type="checkbox" value="${community.id}" ${selectedCommunityIds.has(community.id) ? "checked" : ""} />
          <span><strong>KCPC ${community.id + 1}</strong><small>${numberFormatter.format(community.size)} 个节点</small></span>
        </label>`).join("")
    : `<p class="muted" style="padding: 0 10px">没有匹配的 KCPC</p>`;
  selectedCount.textContent = `已选 ${selectedCommunityIds.size} 个`;
}

communityFilter.addEventListener("input", renderCommunityOptions);
document.addEventListener("click", (event) => {
  if (communityPicker.open && !communityPicker.contains(event.target)) {
    communityPicker.open = false;
  }
});
communityList.addEventListener("change", (event) => {
  if (!event.target.matches('input[type="checkbox"]')) return;
  const communityId = Number(event.target.value);
  if (event.target.checked) selectedCommunityIds.add(communityId);
  else selectedCommunityIds.delete(communityId);
  selectedCount.textContent = `已选 ${selectedCommunityIds.size} 个`;
  scheduleSelectedGraph();
});

function scheduleSelectedGraph() {
  clearTimeout(graphTimer);
  const requestId = ++graphRequestId;
  graphTimer = setTimeout(() => loadSelectedGraph(requestId), 180);
}

async function loadSelectedGraph(requestId = ++graphRequestId) {
  const jobId = currentJobId;
  const ids = [...selectedCommunityIds].sort((a, b) => a - b);
  graphNote.classList.remove("graph-error");
  if (ids.length === 0) {
    graph = { nodes: [], edges: [], showLabels: false };
    renderGraphLegend();
    selectedNode = null;
    nodeDetail.innerHTML = `<h2>节点信息</h2><p class="muted">点击图中的节点查看详情。</p>`;
    graphNote.textContent = communities.length
      ? "请选择至少一个 KCPC。"
      : "当前参数没有产生 KCPC。";
    showGraphMessage(graphNote.textContent);
    prepareGraph();
    return;
  }

  graphNote.textContent = "正在读取所选社区的合并子图…";
  showGraphMessage("正在加载合并子图…");
  try {
    const data = await request(`/api/jobs/${jobId}/graph`, {
      method: "POST",
      body: JSON.stringify({ communityIds: ids, maxNodes: 600 }),
    });
    if (requestId !== graphRequestId || jobId !== currentJobId) return;
    graph = data;
    renderGraphLegend();
    hideGraphMessage();
    selectedNode = null;
    nodeDetail.innerHTML = `<h2>节点信息</h2><p class="muted">点击图中的节点查看详情。</p>`;
    graphNote.textContent = `${ids.length} 个 KCPC · ${numberFormatter.format(data.totalNodes)} 个节点 · ${numberFormatter.format(data.totalEdges)} 条边 · ${numberFormatter.format(data.sharedNodeCount)} 个共有节点`;
    if (ids.length > 1 && data.sharedNodeCount === 0) {
      graphNote.textContent += " · 所选社区没有共有节点";
    }
    if (data.sampled) {
      graphNote.textContent += ` · 当前展示 ${numberFormatter.format(data.displayedNodes)} 个节点`;
    }
    if (data.showLabels) {
      graphNote.textContent += " · 放大可查看更多标签";
    }
    prepareGraph();
  } catch (error) {
    if (requestId === graphRequestId && jobId === currentJobId) {
      const message = `读取合并子图失败：${error.message}`;
      graph = { nodes: [], edges: [], showLabels: false };
      renderGraphLegend();
      prepareGraph();
      graphNote.textContent = message;
      graphNote.classList.add("graph-error");
      showGraphMessage(message, true);
    }
  }
}

function showGraphMessage(message, isError = false) {
  graphMessage.textContent = message;
  graphMessage.classList.toggle("error", isError);
  graphMessage.classList.remove("hidden");
}

function hideGraphMessage() {
  graphMessage.classList.add("hidden");
}

function renderGraphLegend() {
  const ids = graph?.communityIds || [];
  communityColors = new Map(ids.map((id, index) => [id, colorPalette[index % colorPalette.length]]));
  if (!ids.length) {
    graphLegend.classList.add("hidden");
    graphLegend.innerHTML = "";
    return;
  }
  const visible = ids.slice(0, 6).map((id) =>
    `<span><i class="node-dot" style="background:${communityColors.get(id)}"></i>KCPC ${id + 1}</span>`
  );
  if (ids.length > 6) visible.push(`<span>另有 ${ids.length - 6} 个 KCPC</span>`);
  if (ids.length > 1) {
    visible.push(`<span><i class="node-dot overlap"></i>多个已选 KCPC 共有</span>`);
  }
  graphLegend.innerHTML = visible.join("");
  graphLegend.classList.remove("hidden");
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  if (canvasSize && (canvasSize.width !== rect.width || canvasSize.height !== rect.height)) {
    const factor = Math.min(rect.width, rect.height) / Math.min(canvasSize.width, canvasSize.height);
    view.x = (view.x - canvasSize.width / 2) * factor + rect.width / 2;
    view.y = (view.y - canvasSize.height / 2) * factor + rect.height / 2;
    view.scale = Math.min(5, Math.max(0.06, view.scale * factor));
  }
  canvasSize = { width: rect.width, height: rect.height };
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  drawGraph();
}

function prepareGraph() {
  positions = new Map();
  if (!graph || graph.nodes.length === 0) {
    resizeCanvas();
    return;
  }

  const ordered = [...graph.nodes].sort((a, b) => b.degree - a.degree);
  const radius = Math.max(90, Math.sqrt(ordered.length) * 23);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  ordered.forEach((node, index) => {
    const fraction = ordered.length === 1 ? 0 : Math.sqrt(index / (ordered.length - 1));
    const angle = index * goldenAngle;
    positions.set(node.id, {
      x: Math.cos(angle) * radius * fraction,
      y: Math.sin(angle) * radius * fraction,
    });
  });

  const rect = canvas.getBoundingClientRect();
  view.x = rect.width / 2;
  view.y = rect.height / 2;
  view.scale = Math.min(1.2, Math.max(0.12, Math.min(rect.width, rect.height) / (radius * 2.2)));
  canvasSize = { width: rect.width, height: rect.height };
  resizeCanvas();
}

function nodeRadius(node) {
  return 3.5 + Math.min(4.5, Math.log2(node.degree + 1) * 0.7);
}

function drawGraph() {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.width / ratio;
  const height = canvas.height / ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  if (!graph || graph.nodes.length === 0) {
    context.fillStyle = "#66727f";
    context.font = "14px Segoe UI";
    context.textAlign = "center";
    context.fillText("没有可显示的节点", width / 2, height / 2);
    return;
  }

  context.save();
  context.translate(view.x, view.y);
  context.scale(view.scale, view.scale);

  context.strokeStyle = "rgba(91, 109, 121, 0.22)";
  context.lineWidth = Math.max(0.45, 0.8 / view.scale);
  context.beginPath();
  for (const edge of graph.edges) {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) continue;
    context.moveTo(source.x, source.y);
    context.lineTo(target.x, target.y);
  }
  context.stroke();

  for (const node of graph.nodes) {
    const position = positions.get(node.id);
    const radius = nodeRadius(node);
    context.beginPath();
    context.arc(position.x, position.y, radius, 0, Math.PI * 2);
    context.fillStyle = node.overlapping
      ? sharedColor
      : (communityColors.get(node.selectedCommunityIds?.[0]) || colorPalette[0]);
    context.fill();
    if (selectedNode && selectedNode.id === node.id) {
      context.strokeStyle = "#17212b";
      context.lineWidth = 2 / view.scale;
      context.stroke();
    }
  }
  context.restore();
  if (graph.showLabels) drawNodeLabels(width, height);
}

function drawNodeLabels(width, height) {
  const ordered = [...graph.nodes].sort((a, b) => {
    if (a.id === selectedNode?.id) return -1;
    if (b.id === selectedNode?.id) return 1;
    return Number(b.overlapping) - Number(a.overlapping) || b.degree - a.degree;
  });
  const occupied = [];
  context.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 3;
  context.strokeStyle = "rgba(255, 255, 255, 0.95)";
  context.fillStyle = "#243440";

  for (const node of ordered) {
    const position = positions.get(node.id);
    const x = view.x + position.x * view.scale;
    const y = view.y + position.y * view.scale;
    if (x < 0 || x > width || y < 0 || y > height) continue;

    const label = node.label || node.id;
    const labelWidth = context.measureText(label).width;
    const offset = Math.max(5, nodeRadius(node) * view.scale) + 4;
    const labelX = x + offset + labelWidth > width - 4
      ? x - offset - labelWidth
      : x + offset;
    const bounds = { x: labelX - 2, y: y - 8, right: labelX + labelWidth + 2, bottom: y + 8 };
    if (bounds.x < 0 || bounds.right > width) continue;
    if (occupied.some((item) =>
      bounds.x < item.right && bounds.right > item.x &&
      bounds.y < item.bottom && bounds.bottom > item.y
    )) continue;

    context.strokeText(label, labelX, y);
    context.fillText(label, labelX, y);
    occupied.push(bounds);
  }
}

function screenToWorld(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - view.x) / view.scale,
    y: (event.clientY - rect.top - view.y) / view.scale,
  };
}

function findNodeAt(event) {
  const point = screenToWorld(event);
  let nearest = null;
  let nearestDistance = Infinity;
  for (const node of graph?.nodes || []) {
    const position = positions.get(node.id);
    const distance = Math.hypot(point.x - position.x, point.y - position.y);
    const hitRadius = Math.max(nodeRadius(node), 7 / view.scale);
    if (distance <= hitRadius && distance < nearestDistance) {
      nearest = node;
      nearestDistance = distance;
    }
  }
  return nearest;
}

canvas.addEventListener("mousedown", (event) => {
  drag = { x: event.clientX, y: event.clientY, viewX: view.x, viewY: view.y, moved: false };
  canvas.classList.add("dragging");
});

window.addEventListener("mousemove", (event) => {
  if (!drag) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
  view.x = drag.viewX + dx;
  view.y = drag.viewY + dy;
  drawGraph();
});

window.addEventListener("mouseup", (event) => {
  if (!drag) return;
  const wasMoved = drag.moved;
  drag = null;
  canvas.classList.remove("dragging");
  if (!wasMoved) {
    selectedNode = findNodeAt(event);
    renderNodeDetail();
    drawGraph();
  }
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const mouseY = event.clientY - rect.top;
    const worldX = (mouseX - view.x) / view.scale;
    const worldY = (mouseY - view.y) / view.scale;
    const factor = event.deltaY < 0 ? 1.13 : 0.88;
    view.scale = Math.min(5, Math.max(0.06, view.scale * factor));
    view.x = mouseX - worldX * view.scale;
    view.y = mouseY - worldY * view.scale;
    drawGraph();
  },
  { passive: false },
);

function renderNodeDetail() {
  if (!selectedNode) {
    nodeDetail.innerHTML = `<h2>节点信息</h2><p class="muted">点击图中的节点查看详情。</p>`;
    return;
  }
  const selectedIds = selectedNode.selectedCommunityIds || [];
  const communityNames = selectedIds.map((id) => `KCPC ${id + 1}`).join("、");
  const hasSymbol = graph?.showLabels && selectedNode.label && selectedNode.label !== selectedNode.id;
  const heading = hasSymbol ? escapeHtml(selectedNode.label) : `节点 ${selectedNode.id}`;
  nodeDetail.innerHTML = `
    <h2>${heading}</h2>
    <dl>
      ${hasSymbol ? `<dt>BioGRID ID</dt><dd>${selectedNode.id}</dd>` : ""}
      <dt>社区内部度数</dt><dd>${numberFormatter.format(selectedNode.degree)}</dd>
      <dt>所属已选社区数</dt><dd>${selectedIds.length}</dd>
      <dt>所属已选社区</dt><dd>${communityNames}</dd>
      <dt>多个已选社区共有</dt><dd>${selectedNode.overlapping ? "是" : "否"}</dd>
    </dl>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

window.addEventListener("resize", resizeCanvas);
new ResizeObserver(() => {
  if (canvas.clientWidth > 0 && !resultSection.classList.contains("hidden")) resizeCanvas();
}).observe(canvas);

// Fit the embedded application into the lab homepage without nested scroll bars.
const sendHeight = () => {
  if (window.parent !== window) {
    window.parent.postMessage({ type: "kcpc:resize", height: document.body.scrollHeight }, window.location.origin);
  }
};
new ResizeObserver(sendHeight).observe(document.body);
window.addEventListener("load", sendHeight);
window.addEventListener("pagehide", () => engine.stopWorker("页面已关闭。"));

loadDatasets().catch((error) => {
  setStatus("failed", "无法加载数据集", error.message);
  runButton.disabled = true;
});
