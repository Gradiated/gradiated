export const trainingCurve = {
  uri: "ui://gradiated/training-curve.html",
  name: "Training metrics",
  description:
    "Loss, evaluation metrics, throughput and spend by training step.",
  mimeType: "text/html;profile=mcp-app",
};

export const trainingCurveHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Training metrics</title>
<style>
  :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
  body { margin: 0; padding: 16px; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  h1 { font-size: 16px; margin: 0; }
  label, summary { cursor: pointer; }
  select { font: inherit; max-width: 16em; }
  canvas:not([hidden]) { display: block; width: 100%; height: 224px; }
  details { margin-top: 12px; }
  table { width: 100%; border-collapse: collapse; text-align: right; }
  th, td { padding: 4px 8px; }
  th { border-bottom: 1px solid GrayText; }
  #summary { color: GrayText; }
</style>
</head>
<body>
<header>
  <h1>Training metrics</h1>
  <label hidden id="metric-label">Metric <select id="metric"></select></label>
</header>
<p id="summary" role="status">Waiting for metrics…</p>
<canvas id="chart" role="img" aria-label="Training metric by step" hidden></canvas>
<details id="details" hidden>
  <summary>View data</summary>
  <table><thead><tr><th scope="col">Step</th><th scope="col">Value</th></tr></thead><tbody id="rows"></tbody></table>
</details>
<script>
  const send = (message) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const summary = document.getElementById("summary");
  const canvas = document.getElementById("chart");
  const metric = document.getElementById("metric");
  const label = document.getElementById("metric-label");
  const details = document.getElementById("details");
  const rows = document.getElementById("rows");
  const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
  const series = new Map();
  let page;
  let initialized = false;

  function draw() {
    const points = series.get(metric.value);
    if (!points?.length || canvas.hidden) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.scale(ratio, ratio);

    const dark = document.documentElement.style.colorScheme === "dark" ||
      (!document.documentElement.style.colorScheme && matchMedia("(prefers-color-scheme: dark)").matches);
    const ink = dark ? "#c4c9d2" : "#40485b";
    const line = dark ? "#5eead4" : "#087e72";
    const minStep = points[0][0];
    const maxStep = points.at(-1)[0];
    const values = points.map((point) => point[1]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const plotWidth = Math.max(width - 86, 1);
    const left = 64;
    const top = 14;
    const bottom = height - 31;
    const x = (step) => left + (minStep === maxStep ? .5 : (step - minStep) / (maxStep - minStep)) * plotWidth;
    const y = (value) => bottom - (min === max ? .5 : (value - min) / (max - min)) * (bottom - top);

    context.font = "12px system-ui";
    context.fillStyle = ink;
    context.strokeStyle = ink;
    context.strokeRect(left, top, plotWidth, bottom - top);
    context.textAlign = "right";
    context.textBaseline = "middle";
    context.fillText(number.format(max), left - 6, y(max));
    if (max !== min) context.fillText(number.format(min), left - 6, y(min));
    context.textAlign = "left";
    context.fillText(number.format(minStep), left, bottom + 12);
    context.textAlign = "right";
    if (maxStep !== minStep) context.fillText(number.format(maxStep), left + plotWidth, bottom + 12);
    context.textAlign = "center";
    context.fillText("Step", left + plotWidth / 2, height - 8);

    context.strokeStyle = line;
    context.fillStyle = line;
    context.lineWidth = 2;
    context.beginPath();
    points.forEach(([step, value], i) => {
      if (i === 0) context.moveTo(x(step), y(value));
      else context.lineTo(x(step), y(value));
    });
    context.stroke();
    if (points.length === 1) {
      context.beginPath();
      context.arc(x(minStep), y(min), 4, 0, Math.PI * 2);
      context.fill();
    }
  }

  function showMetric() {
    const points = series.get(metric.value);
    if (!points) return;
    const name = metric.selectedOptions[0].textContent;
    const [step, value] = points.at(-1);
    summary.textContent = [
      page.run_id, page.status, points.length + " points",
      name + " " + number.format(value) + " at step " + number.format(step),
      page.next_cursor ? "More points available" : null
    ].filter(Boolean).join(" · ");
    canvas.setAttribute("aria-label", name + " by training step");
    rows.replaceChildren(...points.map(([step, value]) => {
      const row = document.createElement("tr");
      row.insertCell().textContent = number.format(step);
      row.insertCell().textContent = number.format(value);
      return row;
    }));
    draw();
  }

  function render(result) {
    series.clear();
    metric.replaceChildren();
    canvas.hidden = details.hidden = label.hidden = true;
    const data = result?.structuredContent;
    if (result?.isError || !Array.isArray(data?.data)) {
      summary.textContent = result?.content?.find((item) => item.type === "text")?.text || "Metrics are unavailable.";
      return;
    }
    page = data;
    const sources = [
      ["loss", "Training loss", (point) => point.loss],
      ["eval_loss", "Evaluation loss", (point) => point.eval_loss],
      ["cost", "Spend (USD)", (point) => point.cost_usd],
      ["throughput", "Tokens per second", (point) => point.tokens_per_sec]
    ];
    const evalNames = new Set(data.data.flatMap((point) => Object.keys(point?.eval_metrics ?? {})));
    for (const name of evalNames) sources.push(["eval:" + name, name, (point) => point.eval_metrics?.[name]]);
    for (const [key, name, value] of sources) {
      const points = data.data.filter((point) => point && Number.isFinite(point.step))
        .map((point) => [point.step, value(point)])
        .filter((point) => Number.isFinite(point[1]))
        .sort((a, b) => a[0] - b[0]);
      if (!points.length) continue;
      series.set(key, points);
      const option = document.createElement("option");
      option.value = key;
      option.textContent = name;
      metric.append(option);
    }
    if (!series.size) {
      summary.textContent = "No recorded metrics on this page.";
      return;
    }
    canvas.hidden = details.hidden = label.hidden = false;
    showMetric();
  }

  function setTheme(context) {
    if (context?.theme === "light" || context?.theme === "dark")
      document.documentElement.style.colorScheme = context.theme;
    draw();
  }

  metric.addEventListener("change", showMetric);
  const resize = new ResizeObserver(() => {
    draw();
    if (initialized) send({ method: "ui/notifications/size-changed", params: {
      width: document.documentElement.clientWidth, height: document.body.scrollHeight
    } });
  });
  resize.observe(document.body);
  window.addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.jsonrpc !== "2.0") return;
    const { id, method, result, params } = event.data;
    if (!initialized && id === 1 && result && !method) {
      initialized = true;
      setTheme(result.hostContext);
      send({ method: "ui/notifications/initialized" });
    }
    if (method === "ui/notifications/tool-result") render(params);
    if (method === "ui/notifications/tool-cancelled") summary.textContent = "The metrics request was cancelled.";
    if (method === "ui/notifications/host-context-changed") setTheme(params);
    if (method === "ping") send({ id, result: {} });
    if (method === "ui/resource-teardown") {
      resize.disconnect();
      send({ id, result: {} });
    }
  });
  send({ id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26",
    appInfo: { name: "Training metrics", version: "1.0.0" },
    appCapabilities: {}
  } });
</script>
</body>
</html>`;
