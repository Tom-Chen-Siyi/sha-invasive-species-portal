(function () {
  const CLASSES = [
    { id: 0, name: "Callery pear", color: "#2f6db2" },
    { id: 1, name: "Running bamboo", color: "#158a8a" },
    { id: 2, name: "Phragmites", color: "#c98a20" },
    { id: 3, name: "Tree-of-heaven", color: "#c94b55" }
  ];
  const $ = (id) => document.getElementById(id);
  const state = {
    session: null,
    fps: 30,
    frames: 0,
    index: 0,
    playing: false,
    timer: null,
    busy: false,
    counted: new Set(),
    totals: {},
    conf: 0.25,
    captures: 0,
    capturing: false,
    videoMode: false,
    raf: 0,
    pollTimer: null,
    marksTimer: null
  };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const colorOf = (id) => (CLASSES.find((item) => item.id === id) || {}).color || "#888";

  function clock(seconds) {
    const whole = Math.max(0, Math.floor(seconds));
    return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
  }

  function renderCounts() {
    $("classCounts").innerHTML = CLASSES.map((item) => {
      const count = state.totals[item.id] || 0;
      return `<div class="count-row"><span><i style="background:${item.color}"></i>${item.name}</span><strong>${count}</strong></div>`;
    }).join("");
  }

  function setStatus(text) {
    $("status").textContent = text;
  }

  function setButtons() {
    const ready = Boolean(state.session) && !state.busy;
    $("playBtn").disabled = !state.playing && !ready;
    $("playBtn").classList.toggle("is-playing", state.playing);
    $("playBtn").setAttribute("aria-label", state.playing ? "Pause" : "Play");
    $("playBtn").title = state.playing ? "Pause (Space)" : "Play (Space)";
    $("playerBar").hidden = !state.session;
    $("screen").classList.toggle("is-playing", state.playing);
    $("scrub").disabled = !state.session || (state.busy && !state.videoMode);
    $("captureBtn").disabled = !state.session || (!state.lastFrame && !state.videoMode) || state.capturing;
    $("reportBtn").disabled = !state.session || (state.counted.size === 0 && !(state.analysis && state.analysis.done > 0));
    $("hitsBtn").disabled = !state.session;
  }

  function renderCapture(data) {
    state.captures += 1;
    const rows = data.detections.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Species</th><th>Confidence</th><th>Box (x1, y1, x2, y2)</th></tr></thead><tbody>${data.detections.map((box) => `<tr><td>${box.n}</td><td><span class="dot" style="background:${colorOf(box.class_id)}"></span>${esc(box.name)}</td><td><strong>${(box.conf * 100).toFixed(1)}%</strong> <span class="muted">(${box.conf.toFixed(3)})</span></td><td>${box.box.join(", ")}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="alert alert-info"><div>i</div><div><strong>No detections</strong>No priority species above ${data.conf_threshold} confidence in this frame.</div></div>`;
    const card = document.createElement("article");
    card.className = "card capture-card";
    card.innerHTML = `<a class="capture-image" href="${esc(data.labeled_url)}" target="_blank" rel="noopener"><img src="data:image/jpeg;base64,${data.image}" alt="Captured frame ${data.frame} with ${data.detections.length} detection boxes"></a>
      <div class="capture-info">
        <div><span class="eyebrow">Capture ${state.captures}</span><h3 class="capture-name">${esc(data.name)}</h3></div>
        <div class="meta-pills"><span>Video: ${esc(data.video)}</span><span>Frame ${data.frame}</span><span>Time ${esc(data.time_label)}</span><span>${data.width}×${data.height} px</span><span>${data.detections.length} box${data.detections.length === 1 ? "" : "es"}</span></div>
        ${rows}
        <p class="muted small">Model ${esc(data.model)} · confidence ≥ ${data.conf_threshold} · captured ${esc(data.captured_at)}. Labels are model suggestions, not confirmed records.</p>
        <div class="card-actions"><a class="btn btn-soft" href="${esc(data.raw_url)}" download>Download image</a><a class="btn btn-soft" href="${esc(data.labeled_url)}" download>Download labeled image</a></div>
      </div>`;
    $("captureList").prepend(card);
    $("capturesSection").hidden = false;
  }

  async function capture() {
    if (!state.session || (!state.lastFrame && !state.videoMode)) return;
    const index = state.videoMode ? currentFrame() : state.lastFrame.index;
    state.capturing = true;
    setButtons();
    const before = $("status").textContent;
    setStatus("Capturing frame " + (index + 1) + "…");
    try {
      const response = await fetch("/api/detect/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session: state.session, index })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Capture failed");
      renderCapture(data);
      setStatus("Captured " + data.name + " · " + data.detections.length + " box" + (data.detections.length === 1 ? "" : "es"));
      if (!state.playing) setTimeout(() => { if ($("status").textContent.startsWith("Captured")) setStatus(before); }, 4000);
    } catch (error) {
      setStatus(error.message);
    } finally {
      state.capturing = false;
      setButtons();
    }
  }

  // ---- Playback -------------------------------------------------------------
  // Video mode: the browser plays the file it already has (smooth, hardware decoded);
  // the server runs YOLO on every `step`-th frame in the background and sends only
  // box coordinates, which are drawn on a canvas over the video.
  // Frame mode (fallback, when the browser cannot decode the file): the server sends
  // labeled frames, paced to real time and skipping frames when it falls behind.
  const video = $("video");
  const overlay = $("overlay");
  const LOOKAHEAD_S = 8;      // ask for boxes this far ahead of the playhead
  const RESUME_S = 1;         // after waiting, resume once this much is analysed
  const HOLD_S = 1;           // keep a box on screen this long after its frame, fading out
  let alertBox = null;
  let objectUrl = null;
  let badge = null;

  function resetDetections() {
    state.dets = new Map();
    state.size = null;
    state.step = 1;
    state.shown = -1;
    state.waiting = false;
    state.analysis = null;
  }
  resetDetections();

  function currentFrame() {
    if (!state.videoMode) return state.index;
    return Math.max(0, Math.min(state.frames - 1, Math.floor(video.currentTime * state.fps + 1e-3)));
  }

  function sampleOf(frame) {
    return Math.floor(frame / state.step) * state.step;
  }

  function setBadge(text) {
    if (!badge) {
      badge = document.createElement("div");
      badge.className = "detect-buffering";
      $("media").appendChild(badge);
    }
    badge.hidden = !text;
    badge.textContent = text || "";
  }

  function updateStats(index, detections) {
    $("frameBoxes").textContent = String(detections.length);
    if (!state.counted.has(index)) {
      state.counted.add(index);
      detections.forEach((box) => {
        state.totals[box.class_id] = (state.totals[box.class_id] || 0) + 1;
      });
      $("framesDone").textContent = String(state.counted.size);
      $("totalBoxes").textContent = String(Object.values(state.totals).reduce((sum, n) => sum + n, 0));
      renderCounts();
    }
    $("liveList").innerHTML = detections.length
      ? detections.map((box) => `<div class="live-item"><span>${box.name}</span><strong>${Math.round(box.conf * 100)}%</strong></div>`).join("")
      : `<div class="muted small">No plants in this frame.</div>`;
    $("askFrame").hidden = detections.length === 0;
  }

  function drawOverlay(detections, alpha = 1) {
    const ratio = window.devicePixelRatio || 1;
    const w = video.clientWidth, h = video.clientHeight;
    if (overlay.width !== Math.round(w * ratio) || overlay.height !== Math.round(h * ratio)) {
      overlay.width = Math.round(w * ratio);
      overlay.height = Math.round(h * ratio);
    }
    const ctx = overlay.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!detections || !detections.length || !video.videoWidth || !state.size) return;
    // the video is letterboxed inside its element (object-fit: contain)
    const fit = Math.min(w / video.videoWidth, h / video.videoHeight);
    const ox = (w - video.videoWidth * fit) / 2, oy = (h - video.videoHeight * fit) / 2;
    const k = fit * (video.videoWidth / state.size[0]); // analysis pixels -> CSS pixels
    const line = Math.max(3, Math.min(6, w / 180));
    const fontPx = Math.max(13, Math.min(18, w / 55));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.globalAlpha = Math.max(0.25, alpha);
    ctx.font = `700 ${fontPx}px system-ui, -apple-system, sans-serif`;
    ctx.lineJoin = "round";
    detections.forEach((box) => {
      const [x1, y1, x2, y2] = box.box;
      const x = ox + x1 * k, y = oy + y1 * k, bw = (x2 - x1) * k, bh = (y2 - y1) * k;
      const color = colorOf(box.class_id);
      ctx.fillStyle = color + "26";             // light tint inside the box
      ctx.fillRect(x, y, bw, bh);
      ctx.strokeStyle = "rgba(0,0,0,.6)";        // dark outline so it shows on any background
      ctx.lineWidth = line + 3;
      ctx.strokeRect(x, y, bw, bh);
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.strokeRect(x, y, bw, bh);
      const label = `${box.name} ${Math.round(box.conf * 100)}%`;
      const lh = fontPx + 10, tw = ctx.measureText(label).width + 14;
      const ty = y - lh - line / 2 >= 0 ? y - lh - line / 2 : y + line / 2;
      const lx = Math.max(0, Math.min(x - line / 2, w - tw)); // keep the label inside the frame
      ctx.fillStyle = color;
      ctx.fillRect(lx, ty, tw, lh);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, lx + 7, ty + fontPx + 3);
    });
    ctx.globalAlpha = 1;
  }

  function setAlert(detections) {
    if (!alertBox) {
      alertBox = document.createElement("div");
      alertBox.className = "detect-alert";
      $("media").appendChild(alertBox);
    }
    if (!detections || !detections.length) { alertBox.hidden = true; return; }
    const top = [...detections].sort((p, q) => q.conf - p.conf)[0];
    const names = [...new Set(detections.map((d) => d.name))];
    alertBox.hidden = false;
    alertBox.innerHTML = `<i style="background:${colorOf(top.class_id)}"></i><strong>Invasive plant detected</strong><span>${esc(names.join(", "))} · ${Math.round(top.conf * 100)}%</span>`;
  }

  // Boxes to draw for `frame`: the current sample's, or the most recent sample with boxes
  // within HOLD_S (sampling at ~10 fps would otherwise flash a box for only 0.1 s).
  function heldDetections(frame) {
    const sample = sampleOf(frame);
    const own = state.dets.get(sample);
    if (own && own.length) return { detections: own, alpha: 1 };
    const reach = Math.ceil((HOLD_S * state.fps) / state.step);
    for (let n = 1; n <= reach; n++) {
      const prev = state.dets.get(sample - n * state.step);
      if (prev && prev.length) {
        const age = (frame - (sample - n * state.step)) / state.fps;
        return { detections: prev, alpha: 1 - age / (HOLD_S * 1.15) };
      }
    }
    return { detections: null, alpha: 1 };
  }

  // Timeline strip under the controls: where the model found plants. Click to jump.
  function renderMarks(marks, occurrences) {
    const strip = $("marks");
    if (!strip || !state.frames) return;
    const bins = new Map(); // one mark per 0.25% of the video
    marks.forEach(([index, cls]) => {
      const bin = Math.floor((index / state.frames) * 400);
      if (!bins.has(bin)) bins.set(bin, [index, cls]);
    });
    strip.hidden = false;
    $("marksTrack").innerHTML = [...bins.values()].map(([index, cls]) =>
      `<button type="button" class="detect-mark" style="left:${((index / state.frames) * 100).toFixed(2)}%;background:${colorOf(cls)}" data-frame="${index}" title="${esc((CLASSES.find((c) => c.id === cls) || {}).name || "")} at ${clock(index / state.fps)}"></button>`).join("");
    $("hitsCount").hidden = false;
    $("hitsCount").textContent = String(occurrences ?? marks.length);
    $("hitsCount").title = `${occurrences ?? marks.length} occurrence${(occurrences ?? marks.length) === 1 ? "" : "s"}: one image each, its highest-confidence frame`;
    $("hitsBtn").classList.toggle("has-hits", marks.length > 0);
    const occ = occurrences ?? marks.length;
    $("marksNote").textContent = marks.length
      ? `${occ} occurrence${occ === 1 ? "" : "s"} of invasive species so far (${marks.length} frame${marks.length === 1 ? "" : "s"}). Click a mark to jump there.`
      : "No plants found yet.";
  }

  async function pollMarks() {
    clearTimeout(state.marksTimer);
    const session = state.session;
    if (!session) return;
    try {
      const response = await fetch(`/api/detect/detections?session=${encodeURIComponent(session)}&from=0&to=0&marks=1`, { cache: "no-store" });
      const data = await response.json();
      if (session !== state.session || !response.ok) return;
      renderMarks(data.marks || [], data.occurrences);
      // keep polling for as long as the video is open: detection starts and stops with playback
      state.marksTimer = setTimeout(pollMarks, data.analyzing || state.playing ? 1500 : 5000);
    } catch (_) {
      state.marksTimer = setTimeout(pollMarks, 5000);
    }
  }

  function analysedUpTo(fromSample, seconds) {
    const end = Math.min(state.frames - 1, fromSample + Math.round(seconds * state.fps));
    for (let i = fromSample; i <= end; i += state.step) if (!state.dets.has(i)) return false;
    return true;
  }

  function showAnalysis(info) {
    state.analysis = info;
    const pct = info.total ? Math.min(100, (info.done / info.total) * 100) : 0;
    $("analysis").hidden = false;
    $("analysisBar").style.width = pct.toFixed(1) + "%";
    $("analysisText").textContent = info.error ? "Stopped" : !info.analyzing && pct >= 99.9 ? "Done"
      : !state.playing && !info.analyzing ? `Paused · ${pct.toFixed(0)}%` : pct.toFixed(0) + "%";
    $("analysis").title = `${info.done} of ${info.total} sampled frames (${(info.fps / info.step).toFixed(1)} per second of video)`;
  }

  // Ask the server for boxes from the playhead onward. Runs while a session is open.
  async function pollDetections() {
    clearTimeout(state.pollTimer);
    const session = state.session;
    if (!session) return;
    try {
      const want = currentFrame();
      let from = sampleOf(want);
      const to = Math.min(state.frames - 1, from + Math.round(LOOKAHEAD_S * state.fps));
      while (from <= to && state.dets.has(from)) from += state.step;
      const url = `/api/detect/detections?session=${encodeURIComponent(session)}&from=${from}&to=${Math.max(from, to)}&want=${want}&play=${state.playing ? 1 : 0}`;
      const response = await fetch(url, { cache: "no-store" });
      const data = await response.json();
      if (session !== state.session) return;
      if (!response.ok) throw new Error(data.error || "Could not read detections");
      state.step = data.step;
      state.size = data.size || state.size;
      if (data.frames < state.frames) state.frames = data.frames;
      Object.entries(data.items).forEach(([index, boxes]) => {
        state.dets.set(Number(index), boxes.map((box) => ({ ...box, color: colorOf(box.class_id) })));
      });
      showAnalysis(data);
      setButtons();
    } catch (error) {
      setStatus(error.message);
    }
    const idle = state.analysis && !state.analysis.analyzing && !state.playing;
    if (session === state.session) state.pollTimer = setTimeout(pollDetections, idle ? 3000 : state.playing || state.waiting ? 300 : 800);
  }

  // Video mode: every animation frame, draw the boxes for the frame on screen.
  function tick() {
    if (!state.videoMode) return;
    const frame = currentFrame();
    const sample = sampleOf(frame);
    const detections = state.dets.get(sample);
    if (detections === undefined) {
      if (state.playing && !video.paused) {
        video.pause();
        state.waiting = true;
        pollDetections();
      }
      if (state.playing) setBadge("Waiting for the model…");
    } else {
      if (state.waiting && state.playing && (analysedUpTo(sample, RESUME_S) || !state.analysis?.analyzing)) {
        state.waiting = false;
        video.play().catch(() => {});
      }
      if (!state.waiting) setBadge("");
      if (sample !== state.shown) {
        state.shown = sample;
        state.lastFrame = { index: frame, detections };
        if (state.playing) updateStats(sample, detections);
        else updateCurrent(detections);
        setButtons();
      }
    }
    if (detections !== undefined) state.lastFrame = { index: frame, detections };
    const held = heldDetections(frame);
    drawOverlay(held.detections, held.alpha);
    setAlert(held.detections);
    setScrub(frame);
    $("time").textContent = clock(video.currentTime) + " / " + clock(state.frames / state.fps);
    state.raf = requestAnimationFrame(tick);
  }

  function updateCurrent(detections) {
    $("frameBoxes").textContent = String(detections.length);
    $("liveList").innerHTML = detections.length
      ? detections.map((box) => `<div class="live-item"><span>${box.name}</span><strong>${Math.round(box.conf * 100)}%</strong></div>`).join("")
      : `<div class="muted small">No plants in this frame.</div>`;
    $("askFrame").hidden = detections.length === 0;
  }

  // Frame mode (fallback) -----------------------------------------------------
  function showFrame(data) {
    $("placeholder").hidden = true;
    const image = $("frame");
    image.hidden = false;
    image.src = "data:image/jpeg;base64," + data.image;
    setScrub(data.index);
    $("time").textContent = clock(data.time) + " / " + clock(state.frames / state.fps);
    updateStats(data.index, data.detections);
    state.lastFrame = data;
  }

  async function fetchFrame(index) {
    const response = await fetch(`/api/detect/frame?session=${encodeURIComponent(state.session)}&index=${index}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Labeling failed");
    return data;
  }

  async function showIndex(index) {
    state.busy = true;
    setButtons();
    try {
      const data = await fetchFrame(index);
      state.index = data.index;
      showFrame(data);
      setStatus("");
    } catch (error) {
      state.playing = false;
      setStatus(error.message);
    } finally {
      state.busy = false;
      setButtons();
    }
  }

  function stopTimer() {
    clearTimeout(state.timer);
    state.timer = null;
  }

  // Paced to real time: show every `step`-th frame, skip ahead if the server falls behind.
  async function step() {
    if (!state.playing) return;
    const next = state.shownFrame < 0 ? state.playFrom : state.shownFrame + state.step;
    const due = state.playStart + ((next - state.playFrom) / state.fps) * 1000;
    const now = performance.now();
    if (now < due) {
      state.timer = setTimeout(step, due - now);
      return;
    }
    const behind = sampleOf(state.playFrom + Math.floor(((now - state.playStart) / 1000) * state.fps));
    const index = Math.max(next, behind);
    if (index >= state.frames) {
      finished();
      return;
    }
    await showIndex(index);
    state.shownFrame = index;
    if (state.playing) state.timer = setTimeout(step, 0);
  }

  // Pause / end / leaving the page: the server stops all detection for this video.
  function stopDetection() {
    if (!state.session) return;
    fetch("/api/detect/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: state.session }), keepalive: true }).catch(() => {});
  }
  window.addEventListener("pagehide", () => {
    if (state.session && navigator.sendBeacon) navigator.sendBeacon("/api/detect/pause", new Blob([JSON.stringify({ session: state.session })], { type: "application/json" }));
  });

  function finished() {
    stopDetection();
    state.playing = false;
    state.waiting = false;
    setBadge("");
    setButtons();
    setStatus("Finished. Generate the summary report to see every detection in this video.");
    $("reportBtn").classList.add("pulse");
  }

  function start() {
    if (!state.session || state.playing) return;
    state.playing = true;
    setButtons();
    pollMarks();
    if (state.videoMode) {
      if (video.ended || currentFrame() >= state.frames - 1) video.currentTime = 0;
      setStatus("");
      video.play().catch((error) => { if (error.name !== "AbortError") setStatus(error.message); });
      pollDetections();
      return;
    }
    if (state.index >= state.frames - 1) state.index = 0;
    state.playFrom = sampleOf(state.index);
    state.playStart = performance.now();
    state.shownFrame = -1;
    setStatus("");
    step();
  }

  function pause() {
    state.playing = false;
    state.waiting = false;
    stopTimer();
    if (state.videoMode) video.pause();
    stopDetection();
    setBadge("");
    setButtons();
    if (state.session) setStatus("");
  }

  // Can this browser decode the video? (5K HEVC is not supported everywhere.)
  // `source` is the chosen File, or the URL of a saved video on the server.
  function probeVideo(source) {
    return new Promise((resolve) => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      let src = source;
      if (typeof source !== "string") src = objectUrl = URL.createObjectURL(source);
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        video.onloadeddata = video.onerror = null;
        resolve(ok);
      };
      video.onloadeddata = () => done(video.videoWidth > 0);
      video.onerror = () => done(false);
      setTimeout(() => done(video.readyState >= 2 && video.videoWidth > 0), 15000);
      video.src = src;
      video.load();
    });
  }

  video.addEventListener("ended", () => { if (state.videoMode) finished(); });

  // Clear everything from the previous video before loading the next one.
  function resetPlayer(name) {
    pause();
    cancelAnimationFrame(state.raf);
    clearTimeout(state.pollTimer);
    clearTimeout(state.marksTimer);
    $("marks").hidden = true;
    $("hitsCount").hidden = true;
    $("hitsBtn").classList.remove("has-hits");
    state.saved = false;
    renderSave();
    $("marksTrack").innerHTML = "";
    state.session = null;
    state.counted = new Set();
    state.totals = {};
    state.index = 0;
    state.lastFrame = null;
    state.captures = 0;
    resetDetections();
    $("captureList").innerHTML = "";
    $("capturesSection").hidden = true;
    $("reportBtn").classList.remove("pulse");
    $("framesDone").textContent = "0";
    $("frameBoxes").textContent = "0";
    $("totalBoxes").textContent = "0";
    $("analysis").hidden = true;
    $("liveList").innerHTML = `<div class="muted small">No boxes yet.</div>`;
    renderCounts();
    $("fileName").textContent = name;
    $("placeholder").hidden = false;
    $("media").hidden = true;
    $("frame").hidden = true;
    $("placeholderTitle").textContent = "Loading video…";
    $("placeholderText").textContent = name;
    $("placeholderUpload").hidden = true;
    setButtons();
  }

  function showMode() {
    $("placeholder").hidden = state.videoMode;
    $("media").hidden = !state.videoMode;
    $("frame").hidden = true;
    $("modeNote").textContent = state.videoMode ? "" : "This browser cannot play this video's format, so the server sends labeled frames instead (less smooth).";
  }

  // The server has the video (uploaded, or a saved one reopened): get the player ready at `at`.
  function sessionReady(data, at = 0) {
    state.session = data.id;
    state.fps = data.fps || 30;
    state.frames = data.frames;
    state.step = data.step || 1;
    state.index = at;
    $("scrub").max = String(Math.max(0, data.frames - 1));
    setScrub(at);
    $("time").textContent = clock(at / state.fps) + " / " + clock(data.frames / state.fps);
    if (state.videoMode && at) video.currentTime = at / state.fps + 0.001;
    renderSave();
    if (!state.videoMode) {
      $("placeholderTitle").textContent = "Video ready";
      $("placeholderText").textContent = "Press Start to play it with labels.";
    }
    setButtons();
    pollDetections();
    pollMarks();
    if (state.videoMode) state.raf = requestAnimationFrame(tick);
    document.querySelector(".detect-stage").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function loadFailed(error) {
    setStatus(error.message);
    if (!state.session) {
      $("media").hidden = true;
      $("placeholder").hidden = false;
      $("placeholderTitle").textContent = "No video";
      $("placeholderText").textContent = error.message + " Please upload a video.";
      $("placeholderUpload").hidden = false;
    }
  }

  $("file").addEventListener("change", async () => {
    const file = $("file").files[0];
    if (!file) return;
    resetPlayer(file.name);
    try {
      if (file.size > MAX_VIDEO_BYTES) throw new Error("Video is larger than 10 GB.");
      // Upload and the browser decode check run at the same time.
      const probing = probeVideo(file);
      const uploading = uploadVideo(file);
      state.videoMode = await probing;
      showMode();
      if (!state.videoMode) {
        $("placeholderTitle").textContent = "Uploading…";
        $("placeholderText").textContent = "This browser cannot play this format, so labeled frames will come from the server.";
      }
      const data = await uploading;
      sessionReady(data, 0);
      setStatus("Ready. Press Start. Detection runs only while the video plays.");
    } catch (error) {
      loadFailed(error);
    }
  });

  // Saved videos -> "Continue labeling": reopen the video here, at the point where labelling
  // stopped, and play on from there.
  async function openSaved(id, name) {
    resetPlayer(name || "Saved video");
    $("placeholderTitle").textContent = "Opening saved video…";
    document.querySelector(".detect-stage").scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      const response = await fetch("/api/detect/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not open this video");
      $("fileName").textContent = data.name;
      state.videoMode = await probeVideo(data.video_url);
      showMode();
      sessionReady(data, data.resume);
      state.saved = true;
      renderSave();
      loadLibrary();
      start();  // fully labeled: plays from the start with its boxes; otherwise from where labelling stopped
    } catch (error) {
      loadFailed(error);
    }
  }
  $("placeholderUpload").addEventListener("click", () => $("file").click());

  // ---- Save + saved-video library -------------------------------------------
  function renderSave() {
    $("saveRow").hidden = !state.session;
    $("saveBtn").disabled = !state.session || state.saved || state.saving;
    $("saveBtn").classList.toggle("is-saved", Boolean(state.saved));
    $("saveBtn").textContent = state.saved ? "✓ Saved" : state.saving ? "Saving…" : "☆ Save this video";
    $("saveNote").textContent = state.saved
      ? "Saved to Saved videos below. Its results keep updating while you play it."
      : "Not saved. Unless you save it, this video and its detections are deleted about 30 minutes after you leave this page.";
  }

  $("saveBtn").addEventListener("click", async () => {
    if (!state.session || state.saved) return;
    state.saving = true;
    renderSave();
    try {
      const response = await fetch("/api/detect/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: state.session }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Save failed");
      state.saved = true;
      loadLibrary();
    } catch (error) {
      setStatus(error.message);
    } finally {
      state.saving = false;
      renderSave();
    }
  });

  const shortDate = (s) => esc(String(s || "").replace(/:\d\d( [A-Z]{2,5})?$/, "").replace(/ [A-Z]{2,5}$/, ""));

  // Analysed column: progress, and a button to finish labelling a saved video that is not complete
  function analysedCell(v, share) {
    if (!v.samples_total) return "—";
    const pctText = Math.round(share * 100) + "%";
    if (v.completing) {
      return `<div class="lib-progress"><strong>${pctText}</strong><div class="progress"><i style="width:${(share * 100).toFixed(1)}%"></i></div><span class="muted small"><span class="ai-spinner"></span> Labeling…</span></div>`;
    }
    if (v.samples_done < v.samples_total) {
      const left = v.samples_total - v.samples_done;
      const btn = v.has_video
        ? `<button class="btn btn-primary btn-sm lib-continue" type="button" data-continue="${esc(v.id)}" data-name="${esc(v.video)}" title="Open it in the player above and label the remaining ${left} sampled frames">Continue labeling</button>`
        : `<span class="muted small">Video file removed</span>`;
      return `<div class="lib-progress"><strong>${pctText}</strong><span class="muted small">${left.toLocaleString()} frames left${v.complete_error ? " · stopped: " + esc(v.complete_error) : ""}</span>${btn}</div>`;
    }
    const play = v.has_video
      ? `<button class="btn btn-soft btn-sm lib-continue" type="button" data-continue="${esc(v.id)}" data-name="${esc(v.video)}" title="Open it in the player above and play it with its boxes">▶ Play video</button>`
      : `<span class="muted small">Video file removed</span>`;
    return `<div class="lib-progress"><strong>${pctText}</strong><span class="muted small">Complete</span>${play}</div>`;
  }

  let libraryTimer = 0;
  async function loadLibrary() {
    clearTimeout(libraryTimer);
    try {
      const response = await fetch("/api/detect/library", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load saved videos");
      const rows = data.videos.map((v) => {
        const share = v.samples_total ? v.samples_done / v.samples_total : 0;
        const found = Object.entries(v.occurrences || {}).map(([name, n]) => {
          const cls = CLASSES.find((c) => c.name === name);
          return `<span class="lib-chip"><i style="background:${cls ? cls.color : "#888"}"></i>${esc(name)} <b>${n}</b></span>`;
        }).join("") || `<span class="muted small">None found</span>`;
        const current = v.id === state.session ? ` <span class="lib-tag">Current</span>` : "";
        const sid = encodeURIComponent(v.id);
        return `<tr>
          <td><strong class="lib-name">${esc(v.video)}</strong>${current}<div class="muted small">${v.images || 0} image${v.images === 1 ? "" : "s"}${v.captures ? " · " + v.captures + " capture" + (v.captures === 1 ? "" : "s") : ""}${v.has_video ? "" : " · video file removed"}</div></td>
          <td>${shortDate(v.uploaded_at) || "—"}</td>
          <td>${v.duration ? clock(v.duration) : "—"}</td>
          <td>${analysedCell(v, share)}</td>
          <td><div class="lib-chips">${found}</div></td>
          <td>${shortDate(v.saved_at)}</td>
          <td><div class="lib-actions">
            <a class="btn btn-soft btn-sm" href="hits.html?session=${sid}" target="_blank" rel="noopener"${v.has_hits ? "" : " aria-disabled=\"true\" tabindex=\"-1\""}>Details</a>
            <a class="btn btn-soft btn-sm" href="report.html?session=${sid}" target="_blank" rel="noopener"${v.has_report ? "" : " aria-disabled=\"true\" tabindex=\"-1\""}>Report</a>
            ${data.can_delete === false ? "" : `<button class="btn btn-ghost btn-sm lib-delete" type="button" data-id="${esc(v.id)}" data-name="${esc(v.video)}">Delete</button>`}
          </div></td></tr>`;
      });
      if (data.videos.some((v) => v.completing)) libraryTimer = setTimeout(loadLibrary, 3000);
      $("libraryBody").innerHTML = rows.join("") || `<tr><td colspan="7" class="muted small">No saved videos yet. Upload a video and press “Save this video” to keep it here.</td></tr>`;
    } catch (error) {
      $("libraryBody").innerHTML = `<tr><td colspan="7" class="muted small">${esc(error.message)}</td></tr>`;
    }
  }

  $("libraryBody").addEventListener("click", async (event) => {
    const more = event.target.closest(".lib-continue");
    if (more) {
      more.disabled = true;
      more.textContent = "Opening…";  // Continue labeling, or Play video for a finished one
      openSaved(more.dataset.continue, more.dataset.name);
      return;
    }
    const button = event.target.closest(".lib-delete");
    if (!button) return;
    if (!confirm(`Delete “${button.dataset.name}” and all of its saved detections, report and captures? This cannot be undone.`)) return;
    button.disabled = true;
    try {
      const response = await fetch("/api/detect/library/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: button.dataset.id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Delete failed");
      if (button.dataset.id === state.session) {
        state.session = null;
        state.saved = false;
        pause();
        setButtons();
        renderSave();
        setStatus("This video was deleted. Upload a video to begin.");
      }
    } catch (error) {
      alert(error.message);
    }
    loadLibrary();
  });
  loadLibrary();
  setInterval(() => { if (state.saved) loadLibrary(); }, 30000);

  const MAX_VIDEO_BYTES = 10 * 1024 ** 3;

  function sizeText(bytes) {
    return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + " GB" : (bytes / 1024 ** 2).toFixed(0) + " MB";
  }

  // Send the video in pieces (Cloudflare and other proxies limit one request to 100 MB):
  // start -> chunk, chunk, ... -> finish. A failed piece is sent again from where the server is.
  // XMLHttpRequest (not fetch) because it reports upload progress within each piece.
  async function postJson(url, body) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (!data.error && [404, 405, 501].includes(response.status)) throw new Error("Uploads need the portal server (python server.py); this site has no server.");
      throw new Error(data.error || `Upload failed (HTTP ${response.status})`);
    }
    return data;
  }

  function sendChunk(url, blob, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded); };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch (_) { /* keep empty */ }
        resolve({ status: xhr.status, data });
      };
      xhr.onerror = () => reject(new Error("connection lost"));
      xhr.send(blob);
    });
  }

  async function uploadVideo(file) {
    const started = Date.now();
    const report = (sent) => {
      const pct = (sent / file.size) * 100;
      const secs = (Date.now() - started) / 1000;
      const rate = secs > 0 ? sent / secs : 0;
      const left = rate > 0 ? (file.size - sent) / rate : 0;
      setStatus(`Uploading ${file.name}: ${pct.toFixed(1)}% (${sizeText(sent)} / ${sizeText(file.size)})` +
        (pct < 100 && secs > 2 ? `, about ${clock(left)} left` : pct >= 100 ? ". Opening video…" : ""));
    };
    const { upload, chunk } = await postJson("/api/detect/upload/start", { name: file.name, size: file.size });
    let offset = 0;
    let failures = 0;
    while (offset < file.size) {
      const end = Math.min(file.size, offset + chunk);
      let result;
      try {
        result = await sendChunk(`/api/detect/upload/chunk?upload=${upload}&offset=${offset}`, file.slice(offset, end), (n) => report(offset + n));
      } catch (error) {
        result = { status: 0, data: {} };
      }
      if (result.status === 200) {
        offset = result.data.received;
        failures = 0;
      } else if (result.status === 409 && typeof result.data.received === "number") {
        offset = result.data.received; // the server already has more (or less): go on from there
      } else if (++failures <= 5) {
        setStatus(`Upload interrupted, retrying (${failures}/5)…`);
        await new Promise((r) => setTimeout(r, 1500 * failures));
      } else {
        throw new Error(result.data.error || "Upload failed: connection lost.");
      }
      report(offset);
    }
    return postJson(`/api/detect/upload/finish?upload=${upload}`);
  }

  $("marksTrack").addEventListener("click", (event) => {
    const mark = event.target.closest(".detect-mark");
    if (!mark || !state.session) return;
    const index = Number(mark.dataset.frame);
    if (state.videoMode) {
      video.currentTime = index / state.fps + 0.001;
      state.shown = -1;
      pollDetections();
    } else {
      pause();
      showIndex(index);
    }
  });

  // ---- Player bar: one play/pause button, progress bar, full screen ----------
  function setScrub(value) {
    const scrub = $("scrub");
    scrub.value = String(value);
    const max = Number(scrub.max) || 0;
    scrub.style.setProperty("--p", (max ? (Number(scrub.value) / max) * 100 : 0).toFixed(3) + "%");
  }
  function togglePlay() {
    if (state.playing) pause();
    else start();
  }
  $("playBtn").addEventListener("click", togglePlay);
  $("media").addEventListener("click", () => { if (state.session) togglePlay(); });
  $("frame").addEventListener("click", () => { if (state.session) togglePlay(); });

  const screenEl = $("screen");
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
    wakeBar();
  }
  $("fsBtn").addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", fsChanged);
  document.addEventListener("webkitfullscreenchange", fsChanged);

  // the bar hides while playing once the mouse rests, and comes back on any movement
  let idleTimer = 0;
  function wakeBar() {
    screenEl.classList.remove("bar-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (state.playing) screenEl.classList.add("bar-idle"); }, 2500);
  }
  ["mousemove", "touchstart", "pointerdown"].forEach((type) => screenEl.addEventListener(type, wakeBar, { passive: true }));
  screenEl.addEventListener("mouseleave", () => { if (state.playing) screenEl.classList.add("bar-idle"); });
  $("playerBar").addEventListener("mouseenter", () => { clearTimeout(idleTimer); screenEl.classList.remove("bar-idle"); });

  document.addEventListener("keydown", (event) => {
    if (!state.session || event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = (event.target.tagName || "").toLowerCase();
    if (["input", "textarea", "select", "button"].includes(tag) && event.target.id !== "scrub") return;
    if (event.target.isContentEditable) return;
    if (event.code === "Space" || event.key === "k") {
      event.preventDefault();
      togglePlay();
      wakeBar();
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggleFullscreen();
    }
  });
  $("captureBtn").addEventListener("click", capture);
  $("reportBtn").addEventListener("click", () => {
    if (!state.session) return;
    window.open("report.html?session=" + encodeURIComponent(state.session), "_blank");
  });
  $("hitsBtn").addEventListener("click", () => {
    if (!state.session) return;
    window.open("hits.html?session=" + encodeURIComponent(state.session), "_blank");
  });
  $("scrub").addEventListener("input", () => {
    const index = Number($("scrub").value);
    setScrub(index);
    if (state.videoMode) {
      // keep playing if it was playing; the model jumps to the new spot
      video.currentTime = index / state.fps;
      state.shown = -1;
      pollDetections();
      return;
    }
    pause();
    state.index = index;
    $("time").textContent = clock(state.index / state.fps) + " / " + clock(state.frames / state.fps);
  });
  $("scrub").addEventListener("change", () => {
    if (!state.session || state.videoMode) return;
    showIndex(Number($("scrub").value));
  });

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

  function fieldChecks(classId) {
    const species = PORTAL_DATA.species[SPECIES_KEYS[classId]];
    if (!species) return "";
    return `<ul class="info-list">${species.identification.slice(0, 3).map((item) => `<li>${item}</li>`).join("")}<li>Check look-alikes: ${species.confusion.join(", ")}.</li></ul>`;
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

  $("askFrame").addEventListener("click", () => {
    const detections = state.lastFrame?.detections || [];
    if (!detections.length) return;
    const lines = candidatesFrom(detections).map((box) => `${box.name} ${Math.round(box.conf * 100)}% (${box.count} box${box.count === 1 ? "" : "es"})`);
    const topKey = SPECIES_KEYS[candidatesFrom(detections)[0].class_id];
    askAboutDetections(
      "This video frame",
      `class:${topKey} Video frame labels: ${lines.join("; ")}. These are model suggestions, not a confirmed record.`,
      "What should be confirmed in the field before treating this frame as a record?"
    );
  });

  fetch("/api/detect/info").then((r) => r.json()).then((info) => {
    state.conf = info.conf;
    $("modelPill").textContent = info.model;
    $("modelPill").title = info.weights;
    $("confPill").textContent = "Confidence " + info.conf;
  }).catch(() => { $("modelPill").textContent = "Model info unavailable"; });

  renderCounts();
})();
