(function () {
  const COLORS = { 0: "#2f6db2", 1: "#158a8a", 2: "#c98a20", 3: "#c94b55" };
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const clock = (s) => { const m = Math.floor(s / 60); return m + ":" + (s - m * 60).toFixed(2).padStart(5, "0"); };
  const session = new URLSearchParams(location.search).get("session") || "";
  const api = "/api/detect/report?session=" + encodeURIComponent(session);
  const MAX_ROWS = 2000;
  let polling = null;
  let rendered = false;
  let jsonUrl = null;

  $("printBtn").onclick = () => { document.querySelectorAll("details").forEach((d) => (d.open = true)); window.print(); };
  $("csvBtn").href = api + "&format=csv";
  $("hitsLink").href = "hits.html?session=" + encodeURIComponent(session);

  function coverage(r) {
    // The model reads every `step`-th frame (about r.analysis_fps per second of video).
    const total = r.samples_total || r.frames;
    const done = r.samples_done ?? r.labeled_frames;
    const rate = r.analysis_fps ? `${r.analysis_fps} frames per second of video (every ${r.step}${r.step === 2 ? "nd" : r.step === 3 ? "rd" : "th"} frame)` : "every frame";
    if (r.completing) {
      const share = total ? done / total : 0;
      return `<div class="alert alert-info no-print"><div>…</div><div style="flex:1"><strong>The model is reading the video — ${done} / ${total} sampled frames (${pct(share)})</strong>It reads ${rate}. The report updates until the whole video is covered.<div class="progress"><i style="width:${(share * 100).toFixed(1)}%"></i></div></div></div>`;
    }
    if (r.complete_error) return `<div class="alert alert-danger"><div>!</div><div><strong>Labeling stopped</strong>${esc(r.complete_error)}</div></div>`;
    if (done < total) {
      return `<div class="alert alert-warning"><div>!</div><div style="flex:1"><strong>This report covers ${done} of ${total} sampled frames (${pct(done / total)})</strong>Label the rest to make the report cover the whole video.<p style="margin-top:10px" class="no-print"><button class="btn btn-primary" id="completeBtn" type="button">Label the remaining ${total - done} frames</button></p></div></div>`;
    }
    return `<div class="alert alert-success"><div>✓</div><div><strong>Complete: the whole video is covered</strong>The model read ${rate}: ${total} frames of ${r.frames}. Every detection it made is included below.</div></div>`;
  }

  function timeline(r) {
    const W = 1000, L = 150, H = 34, top = 10, rows = r.species.length, axisY = top + rows * H + 6;
    const x = (t) => L + (W - L - 10) * (r.duration ? t / r.duration : 0);
    let svg = `<svg class="timeline" viewBox="0 0 ${W} ${axisY + 30}" role="img" aria-label="Timeline of when each species was detected in the video">`;
    r.species.forEach((sp, i) => {
      const y = top + i * H;
      svg += `<text x="0" y="${y + 21}" font-size="13" font-weight="700" fill="#13202b">${esc(sp.name)}</text>`;
      svg += `<rect x="${L}" y="${y + 6}" width="${W - L - 10}" height="20" rx="4" fill="#eef3f6"/>`;
      r.segments.filter((s) => s.class_id === sp.class_id).forEach((s) => {
        const w = Math.max(2, x(s.end) - x(s.start));
        svg += `<rect x="${x(s.start).toFixed(1)}" y="${y + 6}" width="${w.toFixed(1)}" height="20" rx="3" fill="${COLORS[sp.class_id]}"><title>${esc(sp.name)} ${clock(s.start)}–${clock(s.end)}, peak ${pct(s.peak_conf)}</title></rect>`;
      });
    });
    const ticks = 6;
    for (let k = 0; k <= ticks; k++) {
      const t = (r.duration * k) / ticks;
      svg += `<line x1="${x(t)}" x2="${x(t)}" y1="${axisY - 4}" y2="${axisY + 2}" stroke="#9aa8b2"/><text x="${x(t)}" y="${axisY + 18}" font-size="12" text-anchor="middle" fill="#667684">${clock(t)}</text>`;
    }
    return svg + `<line x1="${L}" x2="${W - 10}" y1="${axisY - 4}" y2="${axisY - 4}" stroke="#9aa8b2"/></svg>`;
  }

  // ---- Formal document for Print / Save as PDF ---------------------------------
  // On screen the report uses the portal's card layout; when printed, only this
  // document is shown (see .formal-doc in styles.css).
  const PRINT_ROWS = 500;
  const fmtDuration = (s) => { const m = Math.floor(s / 60), sec = Math.round(s - m * 60); return `${m} min ${sec} s`; };

  function formalDoc(r) {
    const total = r.samples_total || r.frames;
    const done = r.samples_done ?? r.labeled_frames;
    const found = r.species.filter((s) => s.frames > 0);
    const reportId = "SHA-IS-" + (r.generated_at || "").replace(/[^0-9]/g, "").slice(0, 14) + "-" + String(r.session).slice(0, 6).toUpperCase();
    const vs = r.video_size && r.video_size[0] ? `${r.video_size[0]} × ${r.video_size[1]} px` : "—";
    const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
    const info = `<table class="fd-info">
      ${row("Report ID", esc(reportId))}
      ${row("Session ID", esc(r.session))}
      ${row("Video file", esc(r.video))}
      ${row("Video", `${fmtDuration(r.duration)} · ${r.fps} fps · ${r.frames.toLocaleString()} frames · ${vs}`)}
      ${row("Uploaded", esc(r.uploaded_at || "—"))}
      ${row("Report generated", esc(r.generated_at))}
      ${row("Model", esc(r.model))}
      ${row("Confidence threshold", `${Math.round(r.conf_threshold * 100)}%`)}
      ${row("Analysis rate", r.analysis_fps ? `${r.analysis_fps} frames per second of video (every ${r.step}th frame)` : "Every frame")}
      ${row("Coverage", `${done.toLocaleString()} of ${total.toLocaleString()} sampled frames (${pct(total ? done / total : 0)})${done < total ? " — incomplete" : ""}`)}
    </table>`;

    const tiles = `<div class="fd-tiles fd-tiles-4">
      <div><strong>${r.total_boxes}</strong><span>Total detections</span></div>
      <div><strong>${r.frames_with_detections}</strong><span>Frames with detections</span></div>
      <div><strong>${r.segments.length}</strong><span>Occurrences</span></div>
      <div><strong>${found.length} / ${r.species.length}</strong><span>Species detected</span></div>
    </div>
    <div class="fd-tiles fd-tiles-4">${r.species.map((s) => `<div><strong>${s.boxes}</strong><span><i style="background:${COLORS[s.class_id]}"></i>${esc(s.name)} detections</span></div>`).join("")}</div>
    <p class="fd-note">Sampled frames without detections: ${(done - r.frames_with_detections).toLocaleString()}</p>`;

    const species = `<table class="fd-table"><thead><tr><th>Species</th><th>Detections</th><th>Frames</th><th>Occurrences</th><th>Highest confidence</th><th>Mean confidence</th><th>First seen</th><th>Last seen</th></tr></thead><tbody>${r.species.map((s) => s.frames
      ? `<tr><td><i class="fd-dot" style="background:${COLORS[s.class_id]}"></i>${esc(s.name)}</td><td>${s.boxes}</td><td>${s.frames}</td><td>${s.occurrences}</td><td>${pct(s.max_conf)}</td><td>${pct(s.mean_conf)}</td><td>${clock(s.first_time)}</td><td>${clock(s.last_time)}</td></tr>`
      : `<tr><td><i class="fd-dot" style="background:${COLORS[s.class_id]}"></i>${esc(s.name)}</td><td>0</td><td colspan="6" class="fd-muted">Not detected</td></tr>`).join("")}</tbody></table>`;

    const occurrences = r.segments.length
      ? `<table class="fd-table"><thead><tr><th>No.</th><th>Species</th><th>Start</th><th>End</th><th>Frames</th><th>Peak confidence</th><th>Peak time</th></tr></thead><tbody>${r.segments.map((s, i) => `<tr><td>${String(i + 1).padStart(2, "0")}</td><td><i class="fd-dot" style="background:${COLORS[s.class_id]}"></i>${esc(s.name)}</td><td>${clock(s.start)}</td><td>${clock(s.end)}</td><td>${s.start_frame}–${s.end_frame}</td><td>${pct(s.peak_conf)}</td><td>${clock(s.peak_time)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="fd-muted">No priority species were detected.</p>`;

    const captureOverview = r.captures.length
      ? `<table class="fd-table"><thead><tr><th>Capture</th><th>Image</th><th>Time</th><th>Detections</th>${r.species.map((s) => `<th>${esc(s.name)}</th>`).join("")}<th>Highest confidence</th></tr></thead><tbody>${r.captures.map((c, i) => `<tr><td>${String(i + 1).padStart(2, "0")}</td><td class="fd-wrap">${esc(c.name)}</td><td>${esc(c.time_label)}</td><td>${c.detections.length}</td>${r.species.map((s) => `<td>${c.detections.filter((d) => d.class_id === s.class_id).length}</td>`).join("")}<td>${c.detections.length ? pct(Math.max(...c.detections.map((d) => d.conf))) : "—"}</td></tr>`).join("")}</tbody></table>
        <p class="fd-note">Captures without detections: ${r.captures.filter((c) => !c.detections.length).length}</p>
        ${r.captures.map((c, i) => `<figure class="fd-capture"><img src="${esc(c.labeled_url)}" alt="Capture ${i + 1}"><figcaption><strong>Capture ${String(i + 1).padStart(2, "0")}</strong> · ${esc(c.name)} · frame ${c.frame} · ${esc(c.time_label)} · ${c.width}×${c.height} px</figcaption>${c.detections.length ? `<table class="fd-table fd-compact"><thead><tr><th>Box</th><th>Species</th><th>Confidence</th><th>x1, y1, x2, y2 (px)</th></tr></thead><tbody>${c.detections.map((b) => `<tr><td>#${b.n}</td><td>${esc(b.name)}</td><td>${pct(b.conf)}</td><td>${b.box.join(", ")}</td></tr>`).join("")}</tbody></table>` : `<p class="fd-muted">No detections in this capture.</p>`}</figure>`).join("")}`
      : `<p class="fd-muted">No images were captured during this session.</p>`;

    const rows = r.detections.slice(0, PRINT_ROWS);
    const records = r.detections.length
      ? `<table class="fd-table fd-compact"><thead><tr><th>Frame</th><th>Time</th><th>Species</th><th>Confidence</th><th>x1, y1, x2, y2 (px)</th></tr></thead><tbody>${rows.map((d) => `<tr><td>${d.frame}</td><td>${clock(d.time)}</td><td>${esc(d.species)}</td><td>${pct(d.conf)}</td><td>${d.box.join(", ")}</td></tr>`).join("")}</tbody></table>${r.detections.length > PRINT_ROWS ? `<p class="fd-note">First ${PRINT_ROWS} of ${r.detections.length} records shown. The complete list is in the CSV export.</p>` : ""}`
      : `<p class="fd-muted">No detection records.</p>`;

    return `
      <div class="fd-runhead"><span>MDOT SHA Invasive Species Portal</span><span>Roadside Invasive Species Detection Report</span></div>
      <div class="fd-title">
        <div class="fd-brand">MDOT SHA</div>
        <p>Invasive Species Knowledge &amp; Decision Support Portal</p>
        <p>Roadside Video Survey · Automated YOLO Detection</p>
        <h1>Invasive Species Detection Report</h1>
      </div>
      <h2>1. Session Information</h2>${info}
      <h2>2. Detection Summary</h2>${tiles}
      <h2>3. Species Summary</h2>${species}
      <h2 class="fd-break-avoid">4. Detection Timeline</h2><div class="fd-figure">${timeline(r)}</div>
      <p class="fd-note">Bars mark occurrences: runs of frames with the species, where gaps up to ${r.segment_gap_s} s are joined.</p>
      <h2>5. Occurrence Log</h2>${occurrences}
      <h2>6. Capture Overview</h2>${captureOverview}
      <h2>7. Detection Records</h2>${records}
      <h2>8. Notes and Limitations</h2>
      <p class="fd-disclaimer">Detection results are model predictions, not verified field records. Counts are predictions across sampled video frames, not unique plants or stands; the same plant usually appears in several consecutive frames. No detections does not confirm that invasive species are absent. Confirm every species in the field before recording or treating it, and follow approved labels, permits and SHA procedures. Box coordinates are pixels in the ${r.analysis_size ? r.analysis_size.join(" × ") : "—"} analysis frame.</p>
      <table class="fd-sign"><tr><th>Field verification by</th><td></td><th>Date</th><td></td></tr><tr><th>Reviewed by</th><td></td><th>Date</th><td></td></tr></table>`;
  }

  function render(r) {
    $("title").textContent = r.video;
    $("subtitle").textContent = `Generated ${r.generated_at} · model ${r.model} · confidence ≥ ${r.conf_threshold}`;
    document.title = r.video + " · Detection report";
    if (jsonUrl) URL.revokeObjectURL(jsonUrl);
    $("jsonBtn").href = jsonUrl = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type: "application/json" }));
    $("jsonBtn").download = r.video.replace(/\.[^.]+$/, "") + "_report.json";
    $("coverage").innerHTML = coverage(r);
    $("formalDoc").innerHTML = formalDoc(r);
    const btn = $("completeBtn");
    if (btn) btn.onclick = complete;

    const found = r.species.filter((s) => s.frames > 0);
    const size = r.analysis_size ? `${r.analysis_size[0]}×${r.analysis_size[1]} px` : "—";
    const metrics = `<div class="report-metrics" style="margin-top:18px">
      <div class="report-metric"><span>Frames read by the model</span><strong>${r.samples_done ?? r.labeled_frames} / ${r.samples_total || r.frames}</strong><em>${r.analysis_fps || r.fps} per second · ${clock(r.duration)} at ${r.fps} fps</em></div>
      <div class="report-metric"><span>Frames with detections</span><strong>${r.frames_with_detections}</strong><em>${r.labeled_frames ? pct(r.frames_with_detections / r.labeled_frames) : "—"} of labeled frames</em></div>
      <div class="report-metric"><span>Detection boxes</span><strong>${r.total_boxes}</strong><em>${r.segments.length} occurrence${r.segments.length === 1 ? "" : "s"}</em></div>
      <div class="report-metric"><span>Species detected</span><strong>${found.length} of ${r.species.length}</strong><em>${found.map((s) => esc(s.name)).join(", ") || "none"}</em></div></div>`;

    const speciesTable = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Species</th><th>Boxes</th><th>Frames</th><th>Share of labeled frames</th><th>Max confidence</th><th>Mean confidence</th><th>First seen</th><th>Last seen</th><th>Best frame</th><th>Occurrences</th></tr></thead><tbody>${r.species.map((s) => s.frames
      ? `<tr><td><span class="dot" style="background:${COLORS[s.class_id]}"></span><strong>${esc(s.name)}</strong></td><td>${s.boxes}</td><td>${s.frames}</td><td>${pct(s.frames / Math.max(1, r.labeled_frames))}</td><td><strong>${pct(s.max_conf)}</strong></td><td>${pct(s.mean_conf)}</td><td>${clock(s.first_time)}</td><td>${clock(s.last_time)}</td><td>#${s.best_frame} (${clock(s.best_time)})</td><td>${s.occurrences}</td></tr>`
      : `<tr><td><span class="dot" style="background:${COLORS[s.class_id]}"></span>${esc(s.name)}</td><td colspan="9" class="muted">Not detected</td></tr>`).join("")}</tbody></table></div>`;

    const segTable = r.segments.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Species</th><th>Start</th><th>End</th><th>Duration</th><th>Frames</th><th>Frames with species</th><th>Peak confidence</th><th>Peak frame</th></tr></thead><tbody>${r.segments.map((s, i) => `<tr><td>${i + 1}</td><td><span class="dot" style="background:${COLORS[s.class_id]}"></span>${esc(s.name)}</td><td>${clock(s.start)}</td><td>${clock(s.end)}</td><td>${(s.end - s.start).toFixed(2)} s</td><td>${s.start_frame}–${s.end_frame}</td><td>${s.frames_with}</td><td><strong>${pct(s.peak_conf)}</strong></td><td>#${s.peak_frame} (${clock(s.peak_time)})</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No priority species were detected.</p>`;

    const caps = r.captures.length
      ? `<div class="capture-list">${r.captures.map((c) => `<article class="card capture-card"><a class="capture-image" href="${esc(c.labeled_url)}" target="_blank" rel="noopener"><img src="${esc(c.labeled_url)}" alt="Captured frame ${c.frame} with ${c.detections.length} detection boxes" loading="lazy"></a><div class="capture-info"><h3 class="capture-name">${esc(c.name)}</h3><div class="meta-pills"><span>Frame ${c.frame}</span><span>Time ${esc(c.time_label)}</span><span>${c.width}×${c.height} px</span><span>${c.detections.length} box${c.detections.length === 1 ? "" : "es"}</span></div>${c.detections.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Species</th><th>Confidence</th><th>Box (x1, y1, x2, y2)</th></tr></thead><tbody>${c.detections.map((b) => `<tr><td>${b.n}</td><td><span class="dot" style="background:${COLORS[b.class_id]}"></span>${esc(b.name)}</td><td><strong>${pct(b.conf)}</strong></td><td>${b.box.join(", ")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted small">No detections in this frame.</p>`}</div></article>`).join("")}</div>`
      : `<p class="muted">No frames were captured. Use <strong>Capture image</strong> on the video page to add frames here.</p>`;

    const shown = r.detections.slice(0, MAX_ROWS);
    const allTable = r.detections.length
      ? `<details${r.detections.length <= 200 ? " open" : ""}><summary class="btn btn-soft">Show all ${r.detections.length} detection boxes</summary><div class="table-wrap" style="margin-top:12px"><table class="data-table"><thead><tr><th>Frame</th><th>Time</th><th>Species</th><th>Confidence</th><th>Box (x1, y1, x2, y2)</th></tr></thead><tbody>${shown.map((d) => `<tr><td>${d.frame}</td><td>${clock(d.time)}</td><td><span class="dot" style="background:${COLORS[d.class_id]}"></span>${esc(d.species)}</td><td>${pct(d.conf)}</td><td>${d.box.join(", ")}</td></tr>`).join("")}</tbody></table></div>${r.detections.length > MAX_ROWS ? `<p class="muted small">Showing the first ${MAX_ROWS} rows. Download the CSV for all ${r.detections.length}.</p>` : ""}</details>`
      : `<p class="muted">No detection boxes.</p>`;

    $("report").innerHTML = `${metrics}
      <section class="section"><div class="section-head"><div><span class="eyebrow">By species</span><h2>Species summary</h2></div><p>Counts over the labeled frames. Confidence is the model score for each box, not a field confirmation.</p></div><div class="card">${speciesTable}</div></section>
      <section class="section"><div class="section-head"><div><span class="eyebrow">Timeline</span><h2>When each species appears</h2></div><p>Bars mark occurrences: runs of frames with the species, where gaps up to ${r.segment_gap_s} s are joined.</p></div><div class="card card-body">${timeline(r)}</div></section>
      <section class="section"><div class="section-head"><div><span class="eyebrow">Occurrences</span><h2>Each occurrence in the video</h2></div></div><div class="card">${segTable}</div></section>
      <section class="section"><div class="section-head"><div><span class="eyebrow">Captured images</span><h2>Frames captured during playback</h2></div><p>${r.captures.length} capture${r.captures.length === 1 ? "" : "s"}.</p></div>${caps}</section>
      <section class="section"><div class="section-head"><div><span class="eyebrow">All detections</span><h2>Every detection box</h2></div><p>Box coordinates are pixels in the ${size} analysis frame.</p></div>${allTable}</section>
      <section class="section"><div class="alert alert-warning"><div>!</div><div><strong>Model suggestions, not confirmed records</strong>Detections come from the YOLO model (${esc(r.model)}) at confidence ≥ ${r.conf_threshold}. Confirm each species in the field before recording or treating it.</div></div></section>`;
  }

  async function load() {
    try {
      const response = await fetch(api, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the report");
      if (data.completing && rendered) { $("coverage").innerHTML = coverage(data); $("formalDoc").innerHTML = formalDoc(data); }
      else { render(data); rendered = true; }
      clearTimeout(polling);
      if (data.completing) polling = setTimeout(load, 1500);
    } catch (error) {
      $("subtitle").textContent = "";
      $("report").innerHTML = `<div class="alert alert-danger"><div>!</div><div><strong>No report</strong>${esc(error.message)} Open the video page, upload the video and play it, then generate the report.</div></div>`;
    }
  }

  async function complete() {
    const btn = $("completeBtn");
    if (btn) btn.disabled = true;
    try {
      const response = await fetch("/api/detect/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start labeling");
      load();
    } catch (error) {
      $("coverage").innerHTML = `<div class="alert alert-danger"><div>!</div><div>${esc(error.message)}</div></div>`;
    }
  }

  if (!session) {
    $("subtitle").textContent = "";
    $("report").innerHTML = `<div class="alert alert-warning"><div>!</div><div><strong>No video selected</strong>Open the video page, play a video, then press Generate summary report.</div></div>`;
  } else load();
})();
