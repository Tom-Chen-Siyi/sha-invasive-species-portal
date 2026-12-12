(function () {
  // Gallery of every frame where the model found an invasive species, saved with its boxes.
  const COLORS = { 0: "#2f6db2", 1: "#158a8a", 2: "#c98a20", 3: "#c94b55" };
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const session = new URLSearchParams(location.search).get("session") || "";
  const api = "/api/detect/hits?session=" + encodeURIComponent(session);
  const state = { data: null, filter: "all", sort: "time", shown: [], open: -1, timer: null };
  // Claude's analysis of each image: name -> {status: "queued"|"loading"|"done"|"error", result, error}
  const ai = {};
  const aiQueue = [];
  let aiRunning = 0;
  $("zipBtn").href = "/api/detect/hits.zip?session=" + encodeURIComponent(session);
  $("reportLink").href = "report.html?session=" + encodeURIComponent(session);

  function detectionTable(hit) {
    return `<table class="data-table hits-table"><thead><tr><th>#</th><th>Species</th><th>Confidence</th><th>Box (x1, y1, x2, y2)</th></tr></thead><tbody>${hit.detections.map((d) => `<tr><td>${d.n ?? ""}</td><td><span class="dot" style="background:${COLORS[d.class_id]}"></span>${esc(d.name)}</td><td><strong>${pct(d.conf)}</strong></td><td>${d.box.join(", ")}</td></tr>`).join("")}</tbody></table>`;
  }

  function renderStatus(d) {
    if (d.analyzing) {
      const share = d.total ? d.done / d.total : 0;
      $("hitsStatus").innerHTML = `<div class="alert alert-info"><div>…</div><div style="flex:1"><strong>The model is still reading the video — ${pct(share)}</strong>New images appear here as invasive species are found.<div class="progress"><i style="width:${(share * 100).toFixed(1)}%"></i></div></div></div>`;
    } else if (d.error) {
      $("hitsStatus").innerHTML = `<div class="alert alert-danger"><div>!</div><div><strong>Analysis stopped</strong>${esc(d.error)}</div></div>`;
    } else {
      $("hitsStatus").innerHTML = "";
    }
  }

  function renderFilters(d) {
    const counts = {};
    const names = {};
    d.hits.forEach((h) => h.occurrences.forEach((o) => { counts[o.class_id] = (counts[o.class_id] || 0) + 1; names[o.class_id] = o.name; }));
    const total = d.hits.reduce((n, h) => n + h.occurrences.length, 0);
    const chips = [`<button type="button" class="hits-chip${state.filter === "all" ? " active" : ""}" data-filter="all">All <b>${total}</b></button>`]
      .concat(Object.keys(counts).sort().map((c) => `<button type="button" class="hits-chip${state.filter === c ? " active" : ""}" data-filter="${c}"><i style="background:${COLORS[c]}"></i>${esc(names[c])} <b>${counts[c]}</b></button>`));
    $("filters").innerHTML = chips.join("");
  }

  function render() {
    const d = state.data;
    $("title").textContent = "Invasive species details";
    const species = [...new Set(d.hits.flatMap((h) => h.occurrences.map((o) => o.name)))];
    const occ = d.hits.reduce((n, h) => n + h.occurrences.length, 0);
    $("subtitle").textContent = `${d.video} · ${occ} occurrence${occ === 1 ? "" : "s"} of invasive species${species.length ? " (" + species.join(", ") + ")" : ""}, one image each: its highest-confidence frame (from ${d.frames_with_hits ?? d.hits.length} frames with detections) · model ${d.model} · confidence ≥ ${d.conf_threshold}`;
    renderStatus(d);
    $("zipBtn").hidden = d.hits.length === 0;
    $("toolbar").hidden = d.hits.length === 0;
    renderFilters(d);
    let hits = d.hits.filter((h) => state.filter === "all" || h.occurrences.some((o) => o.class_id === Number(state.filter)));
    hits = state.sort === "conf" ? [...hits].sort((a, b) => b.top_conf - a.top_conf) : [...hits].sort((a, b) => a.index - b.index);
    state.shown = hits;
    if (!d.hits.length) {
      $("grid").innerHTML = d.analyzing
        ? `<p class="muted">No invasive species found yet. This page updates while the model reads the video.</p>`
        : `<div class="alert alert-success"><div>✓</div><div><strong>No invasive species detected</strong>The model found none of the four priority species above ${d.conf_threshold} confidence in this video. That does not confirm they are absent.</div></div>`;
      return;
    }
    $("grid").innerHTML = hits.map((h, i) => `<article class="card hits-card">
        <button type="button" class="hits-thumb" data-open="${i}" aria-label="Enlarge ${esc(h.name)}"><img src="${esc(h.url)}" alt="Frame ${h.frame} with ${h.detections.length} invasive species box${h.detections.length === 1 ? "" : "es"}" loading="lazy"></button>
        <div class="hits-body">
          <div class="hits-head"><strong>${esc(h.time_label)}</strong><span class="hits-conf">${pct(h.top_conf)}</span></div>
          <div class="hits-occ">${h.occurrences.map((o) => `<div><span class="hits-tag" style="--c:${COLORS[o.class_id]}">${esc(o.name)}</span><span>${o.frames > 1 ? `In view ${esc(o.start_label)} – ${esc(o.end_label)} · best of ${o.frames} frames` : "Seen in 1 frame"}</span></div>`).join("")}</div>
          <p class="muted small hits-name" title="${esc(h.name)}">${esc(h.name)} · frame ${h.frame}</p>
          ${detectionTable(h)}
          <div class="card-actions"><a class="btn btn-soft" href="${esc(h.url)}" download>Download image</a></div>
          <details class="ai-analysis" data-ai="${esc(h.name)}">${aiHtml(h)}</details>
        </div></article>`).join("");
    hits.forEach((h) => queueAnalysis(h));
  }

  function openViewer(i) {
    const h = state.shown[i];
    if (!h) return;
    state.open = i;
    $("viewerImg").src = h.url;
    $("viewerImg").alt = `Frame ${h.frame} with boxes`;
    $("viewerInfo").innerHTML = `<div class="hits-viewer-meta"><strong>${esc(h.name)}</strong><span>Frame ${h.frame} · ${esc(h.time_label)} · ${h.width}×${h.height} px · ${i + 1} of ${state.shown.length}</span></div>${detectionTable(h)}<details class="ai-analysis ai-in-viewer" data-ai="${esc(h.name)}" open>${aiHtml(h)}</details>`;
    if (!$("viewer").open) $("viewer").showModal();
  }

  // ---------- Claude analysis (collapsible, brief): rendered by assets/js/ai-analysis.js
  const aiHtml = (h) => AIAnalysis.html(ai[h.name], h.detections, h.name);

  function paintAi(name) {
    const h = state.data && state.data.hits.find((x) => x.name === name);
    if (!h) return;
    document.querySelectorAll(".ai-analysis").forEach((el) => { if (el.dataset.ai === name) el.innerHTML = aiHtml(h); });
  }

  function queueAnalysis(h, refresh = false) {
    const entry = ai[h.name];
    if (!refresh && entry && entry.status !== "error") return;
    if (entry && entry.status === "loading") return;
    ai[h.name] = { status: "queued", refresh };
    aiQueue.push(h.name);
    paintAi(h.name);
    pumpAi();
  }

  function pumpAi() {
    while (aiRunning < 2 && aiQueue.length) {
      const name = aiQueue.shift();
      const entry = ai[name];
      if (!entry || entry.status !== "queued") continue;
      entry.status = "loading";
      aiRunning++;
      paintAi(name);
      AIAnalysis.request("/api/detect/hit-analysis", { session, name, refresh: !!entry.refresh }).then((data) => {
        ai[name] = { status: "done", result: data };
      }).catch((error) => {
        ai[name] = { status: "error", error: error.message };
      }).finally(() => {
        aiRunning--;
        paintAi(name);
        pumpAi();
      });
    }
  }

  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-redo],[data-retry]");
    if (!btn) return;
    const name = btn.dataset.redo || btn.dataset.retry;
    const h = state.data && state.data.hits.find((x) => x.name === name);
    if (h) queueAnalysis(h, !!btn.dataset.redo);
  });

  $("grid").addEventListener("click", (event) => {
    const thumb = event.target.closest("[data-open]");
    if (thumb) openViewer(Number(thumb.dataset.open));
  });
  $("filters").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-filter]");
    if (!chip) return;
    state.filter = chip.dataset.filter;
    render();
  });
  $("sort").addEventListener("change", () => { state.sort = $("sort").value; render(); });
  $("closeViewer").addEventListener("click", () => $("viewer").close());
  $("prevHit").addEventListener("click", () => openViewer((state.open - 1 + state.shown.length) % state.shown.length));
  $("nextHit").addEventListener("click", () => openViewer((state.open + 1) % state.shown.length));
  $("viewer").addEventListener("click", (event) => { if (event.target === $("viewer")) $("viewer").close(); });
  document.addEventListener("keydown", (event) => {
    if (!$("viewer").open) return;
    if (event.key === "ArrowLeft") $("prevHit").click();
    if (event.key === "ArrowRight") $("nextHit").click();
  });

  async function load() {
    clearTimeout(state.timer);
    try {
      const response = await fetch(api, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the images");
      const changed = !state.data || state.data.hits.length !== data.hits.length || state.data.analyzing !== data.analyzing;
      state.data = data;
      if (changed) render(); else renderStatus(data);
      // the video may be played (and detected) again in the other tab: keep checking
      state.timer = setTimeout(load, data.analyzing ? 2500 : 6000);
    } catch (error) {
      $("subtitle").textContent = "";
      $("grid").innerHTML = `<div class="alert alert-danger"><div>!</div><div><strong>No images</strong>${esc(error.message)}</div></div>`;
    }
  }

  if (!session) {
    $("subtitle").textContent = "";
    $("grid").innerHTML = `<div class="alert alert-warning"><div>!</div><div><strong>No video selected</strong>Open the video page, upload a video, then press See invasive species details.</div></div>`;
  } else {
    load();
  }
})();
