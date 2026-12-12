(function () {
  // AI Picture Detection: one roadside picture through the YOLO model. Laid out like the
  // video page: a dark stage with the boxes drawn on a canvas, statistics on the right,
  // candidate species and field checks below.
  const CLASSES = [
    { id: 0, name: "Callery pear", color: "#2f6db2" },
    { id: 1, name: "Running bamboo", color: "#158a8a" },
    { id: 2, name: "Phragmites", color: "#c98a20" },
    { id: 3, name: "Tree-of-heaven", color: "#c94b55" }
  ];
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const colorOf = (id) => (CLASSES.find((item) => item.id === id) || {}).color || "#888";
  const state = { conf: 0.25, detections: [], size: null, ranked: [] };
  let previewUrl = null;
  const image = $("photoImage");
  const overlay = $("overlay");

  const SPECIES_KEYS = ["callery", "bamboo", "phragmites", "tree"];

  function candidatesFrom(detections) {
    const grouped = new Map();
    detections.forEach((box) => {
      const current = grouped.get(box.class_id);
      if (!current || box.conf > current.conf) grouped.set(box.class_id, { ...box, count: (current?.count || 0) + 1 });
      else current.count += 1;
    });
    return [...grouped.values()].sort((a, b) => b.conf - a.conf);
  }

  function askAboutDetections(title, summary, question) {
    const top = summary.match(/class:(\w+)/);
    if (!window.portalAsk) return;
    window.portalAsk({
      title,
      species: top ? top[1] : undefined,
      summary,
      question,
      suggestions: ["What should be confirmed in the field?", "Which look-alikes matter here?"]
    }, true);
  }


  function drawOverlay() {
    const ratio = window.devicePixelRatio || 1;
    const w = image.clientWidth, h = image.clientHeight;
    if (!w || !h) return;
    overlay.width = Math.round(w * ratio);
    overlay.height = Math.round(h * ratio);
    const ctx = overlay.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!state.detections.length || !state.size || !image.naturalWidth) return;
    // the picture is letterboxed inside its element (object-fit: contain)
    const fit = Math.min(w / image.naturalWidth, h / image.naturalHeight);
    const ox = (w - image.naturalWidth * fit) / 2, oy = (h - image.naturalHeight * fit) / 2;
    const k = fit * (image.naturalWidth / state.size[0]); // analysis pixels -> CSS pixels
    const line = Math.max(3, Math.min(6, w / 180));
    const fontPx = Math.max(13, Math.min(18, w / 55));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.font = `700 ${fontPx}px system-ui, -apple-system, sans-serif`;
    ctx.lineJoin = "round";
    state.detections.forEach((box) => {
      const [x1, y1, x2, y2] = box.box;
      const x = ox + x1 * k, y = oy + y1 * k, bw = (x2 - x1) * k, bh = (y2 - y1) * k;
      const color = colorOf(box.class_id);
      ctx.fillStyle = color + "26";
      ctx.fillRect(x, y, bw, bh);
      ctx.strokeStyle = "rgba(0,0,0,.6)";
      ctx.lineWidth = line + 3;
      ctx.strokeRect(x, y, bw, bh);
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.strokeRect(x, y, bw, bh);
      const label = `${box.name} ${Math.round(box.conf * 100)}%`;
      const lh = fontPx + 10, tw = ctx.measureText(label).width + 14;
      const ty = y - lh - line / 2 >= 0 ? y - lh - line / 2 : y + line / 2;
      const lx = Math.max(0, Math.min(x - line / 2, w - tw));
      ctx.fillStyle = color;
      ctx.fillRect(lx, ty, tw, lh);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, lx + 7, ty + fontPx + 3);
    });
  }
  image.addEventListener("load", drawOverlay);
  new ResizeObserver(drawOverlay).observe(image);

  // ---- Claude's analysis of the picture: the same template as the video images ----
  const ai = { entry: null, picture: null, token: 0 };
  function paintAi() {
    if (!ai.picture) {
      $("aiBox").innerHTML = state.size && !state.detections.length
        ? `<div class="alert alert-success"><div>✓</div><div><strong>No invasive species detected</strong>The model found none of the four priority species above ${state.conf} confidence, so there is nothing for Claude to analyse.</div></div>`
        : `<p class="muted small">${state.size === null && $("media").hidden === false ? "Waiting for the model…" : "Upload a picture. Claude reviews each invasive species the model finds: growth cycle, growth stage, whether it is off the main road, and how to handle it."}</p>`;
      return;
    }
    const open = $("aiBox").querySelector("details") ? $("aiBox").querySelector("details").open : true;
    $("aiBox").innerHTML = `<details class="ai-analysis"${open ? " open" : ""}>${AIAnalysis.html(ai.entry, state.detections, ai.picture)}</details>`;
  }
  function analyse(refresh = false) {
    if (!ai.picture) return;
    const token = ++ai.token;
    ai.entry = { status: "loading" };
    paintAi();
    AIAnalysis.request("/api/detect/picture-analysis", { picture: ai.picture, refresh }).then((data) => {
      if (token === ai.token) ai.entry = { status: "done", result: data };
    }).catch((error) => {
      if (token === ai.token) ai.entry = { status: "error", error: error.message };
    }).finally(() => { if (token === ai.token) paintAi(); });
  }
  $("aiBox").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-redo],[data-retry]");
    if (btn) analyse(!!btn.dataset.redo);
  });

  function setInfo(file) {
    const parts = [file ? file.name : ""];
    if (state.size) parts.push(`${state.detections.length} box${state.detections.length === 1 ? "" : "es"}`);
    if (image.naturalWidth) parts.push(`${image.naturalWidth}×${image.naturalHeight} px`);
    $("pictureInfo").textContent = parts.filter(Boolean).join("  ·  ");
  }

  async function label(file) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    state.detections = [];
    state.ranked = [];
    state.size = null;
    ai.picture = null;
    ai.entry = null;
    ai.token++;
    $("photoName").textContent = file.name;
    $("placeholder").hidden = true;
    $("media").hidden = false;
    $("playerBar").hidden = false;
    $("downloadBtn").hidden = true;
    $("askPhoto").hidden = true;
    image.src = previewUrl;
    paintAi();
    setInfo(file);
    $("photoStatus").textContent = "Labeling " + file.name + "…";
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (ext === "heic" || ext === "heif") {
      $("photoStatus").textContent = "HEIC is not supported yet. Convert the picture to JPG or PNG and upload again.";
      $("media").hidden = true;
      $("playerBar").hidden = true;
      $("placeholder").hidden = false;
      $("placeholderTitle").textContent = "Unsupported format";
      $("placeholderText").textContent = "Please convert this HEIC/HEIF picture to JPG, PNG, WebP, or BMP.";
      return;
    }
    const body = new FormData();
    body.append("photo", file);
    try {
      const response = await fetch("/api/detect/photo", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Picture labeling failed");
      state.detections = data.detections || [];
      state.size = data.size;
      state.ranked = candidatesFrom(state.detections);
      drawOverlay();
      if (state.detections.length) { ai.picture = data.picture; analyse(); } else paintAi();
        setInfo(file);
      const stem = file.name.replace(/\.[^.]+$/, "") || "picture";
      $("downloadBtn").href = "data:image/jpeg;base64," + data.image;
      $("downloadBtn").download = stem + "_labeled.jpg";
      $("downloadBtn").hidden = false;
      $("askPhoto").hidden = !state.ranked.length;
      $("photoStatus").textContent = state.ranked.length
        ? ""
        : `No priority species above ${state.conf} confidence.`;
    } catch (error) {
      $("photoStatus").textContent = error.message;
    }
  }

  $("photoFile").addEventListener("change", () => { const file = $("photoFile").files[0]; if (file) label(file); });
  $("placeholderUpload").addEventListener("click", () => $("photoFile").click());
  $("changeBtn").addEventListener("click", () => $("photoFile").click());
  // drop a picture anywhere on the stage
  const screenEl = $("screen");
  screenEl.addEventListener("dragover", (event) => { event.preventDefault(); screenEl.classList.add("is-drop"); });
  screenEl.addEventListener("dragleave", () => screenEl.classList.remove("is-drop"));
  screenEl.addEventListener("drop", (event) => {
    event.preventDefault();
    screenEl.classList.remove("is-drop");
    const file = event.dataTransfer.files[0];
    if (file && /^image\//.test(file.type)) label(file);
  });

  $("askPhoto").addEventListener("click", () => {
    const ranked = state.ranked;
    if (!ranked.length) return;
    const lines = ranked.map((box) => `${box.name} ${Math.round(box.conf * 100)}%`);
    askAboutDetections(
      "This field picture",
      `class:${SPECIES_KEYS[ranked[0].class_id]} Picture labels: ${lines.join("; ")}. Features to recheck are the identification cues for those species. This is not field confirmation.`,
      "What should I check before confirming the top picture label?"
    );
  });

  // full screen, as on the video page
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFullscreen() {
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (screenEl.requestFullscreen || screenEl.webkitRequestFullscreen).call(screenEl);
  }
  function fsChanged() {
    const on = fsElement() === screenEl;
    screenEl.classList.toggle("is-fullscreen", on);
    $("fsBtn").classList.toggle("is-on", on);
    $("fsBtn").setAttribute("aria-label", on ? "Exit full screen" : "Full screen");
    $("fsBtn").title = on ? "Exit full screen (F / Esc)" : "Full screen (F)";
    requestAnimationFrame(drawOverlay);
  }
  $("fsBtn").addEventListener("click", toggleFullscreen);
  image.addEventListener("click", () => { if (state.size) toggleFullscreen(); });
  document.addEventListener("fullscreenchange", fsChanged);
  document.addEventListener("webkitfullscreenchange", fsChanged);
  document.addEventListener("keydown", (event) => {
    const tag = (event.target.tagName || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag) || event.target.isContentEditable) return;
    if ((event.key === "f" || event.key === "F") && !$("media").hidden && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      toggleFullscreen();
    }
  });

  fetch("/api/detect/info").then((r) => r.json()).then((info) => {
    state.conf = info.conf;
    $("modelPill").textContent = info.model;
    $("modelPill").title = info.weights;
    $("confPill").textContent = "Confidence " + info.conf;
  }).catch(() => { $("modelPill").textContent = "Model info unavailable"; });

  paintAi();
})();
