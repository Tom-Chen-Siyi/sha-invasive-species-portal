// AI analysis of one image, rendered the same way everywhere it appears:
// "See invasive species details" (video images) and AI Decision.
window.AIAnalysis = (function () {
  const COLORS = { 0: "#2f6db2", 1: "#158a8a", 2: "#c98a20", 3: "#c94b55" };
  const KEYS = { 0: "callery", 1: "bamboo", 2: "phragmites", 3: "tree" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ROAD = { yes: "Off the main road", no: "On / at the road", uncertain: "Road position unclear" };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // the portal's own species information, sent with each request
  const portalInfo = (() => {
    const out = {};
    const all = (window.PORTAL_DATA && window.PORTAL_DATA.species) || {};
    const fields = ["name", "scientific", "type", "unit", "priority", "intro", "habitat", "spread", "identification",
      "impacts", "surveyMonths", "treatmentMonths", "management", "pathway"];
    Object.entries(all).forEach(([k, sp]) => { out[k] = Object.fromEntries(fields.filter((f) => f in sp).map((f) => [f, sp[f]])); });
    return out;
  })();

  const key = (text, cls) => text ? `<span class="ai-key ${cls}">${esc(text)}</span>` : "";
  const roadKey = (v) => key(ROAD[v] || v, `ai-${v}`);

  function speciesHtml(sp, classId) {
    const portal = portalInfo[KEYS[classId]] || {};
    const months = portal.treatmentMonths ? ` (recommended window: ${portal.treatmentMonths.map((m) => MONTHS[m - 1]).join("–")})` : "";
    return `<div class="ai-species">
      <h4><span class="hits-tag" style="--c:${COLORS[classId] || "#5b6b78"}">${esc(sp.name)}</span>${sp.visible_in_image !== "yes" ? `<span class="ai-warn">Visible: ${esc(sp.visible_in_image)}</span>` : ""}</h4>
      <dl class="ai-dl">
        <dt>Growth cycle</dt><dd>${key(sp.life_cycle_key, "ai-k-cycle")} ${esc(sp.life_cycle)}</dd>
        <dt>Growth stage</dt><dd>${key(sp.growth_stage, "ai-k-stage")} ${esc(sp.stage_evidence)}</dd>
        <dt>Off main road?</dt><dd>${roadKey(sp.off_main_road)} ${esc(sp.road_note)}</dd>
        <dt>How to handle</dt><dd>${key(sp.action_key, "ai-k-action")} ${esc(sp.action)} <span class="ai-timing">Timing: ${esc(sp.timing)}${esc(months)}</span></dd>
      </dl></div>`;
  }

  function summary(entry) {
    if (entry.status === "done") {
      const keys = entry.result.species.map((sp) => key(sp.growth_stage, "ai-k-stage") + roadKey(sp.off_main_road) + key(sp.action_key, "ai-k-action")).join("");
      return `<summary><span class="ai-title">AI analysis</span><span class="ai-line ai-keys">${keys}</span></summary>`;
    }
    if (entry.status === "error") return `<summary><span class="ai-title">AI analysis</span><span class="ai-line ai-bad">Failed</span></summary>`;
    return `<summary><span class="ai-title">AI analysis</span><span class="ai-line"><span class="ai-spinner"></span>${entry.status === "loading" ? "Analyzing this image…" : "Waiting…"}</span></summary>`;
  }

  // entry: {status: "queued"|"loading"|"done"|"error", result, error}; id goes on the Regenerate / Try again buttons
  function html(entry, detections, id) {
    entry = entry || { status: "queued" };
    let body;
    if (entry.status === "done") {
      const r = entry.result;
      const idFor = (name) => (detections.find((d) => d.name.toLowerCase() === String(name).toLowerCase())
        || detections.find((d) => String(name).toLowerCase().includes(d.name.toLowerCase().split(/[\s-]/)[0])) || {}).class_id;
      body = r.species.map((sp) => speciesHtml(sp, idFor(sp.name))).join("")
        + `<div class="ai-foot"><button type="button" class="ai-redo" data-redo="${esc(id)}">Regenerate</button></div>`;
    } else if (entry.status === "error") {
      body = `<div class="ai-error">${esc(entry.error)} <button type="button" class="ai-redo" data-retry="${esc(id)}">Try again</button></div>`;
    } else {
      body = `<p class="muted small">The analysis will appear here shortly.</p>`;
    }
    return summary(entry) + `<div class="ai-body">${body}</div>`;
  }

  async function request(url, payload) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, portal: portalInfo }) });
    const data = await res.json().catch(() => ({ error: `Something went wrong (error ${res.status}). Please try again.` }));
    if (!res.ok || data.error) throw new Error(data.error || `Something went wrong (error ${res.status}). Please try again.`);
    return data;
  }

  return { html, summary, speciesHtml, request, portalInfo };
})();
