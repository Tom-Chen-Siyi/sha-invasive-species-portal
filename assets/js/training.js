(function(){
  const $ = id => document.getElementById(id);
  const IMAGE = /\.(jpe?g|png|bmp|webp|tiff?)$/i;
  const NAMES = {0:'Callery pear',1:'Running bamboo',2:'Phragmites',3:'Tree-of-heaven'};
  const STATE_LABEL = {uploading:'Uploading',labelling:'Auto-labelling',packing:'Packaging',done:'Done',
    error:'Failed',cancelled:'Cancelled',interrupted:'Interrupted (server restarted)'};
  let files = [];          // [{file, path}]
  let current = null;      // job id being shown
  let pollTimer = null;
  let uploading = false;

  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const mb = b => b >= 1024**3 ? (b/1024**3).toFixed(2)+' GB' : (b/1024**2).toFixed(1)+' MB';

  async function api(path, body){
    const res = await fetch(path, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const data = await res.json().catch(() => ({error:`Server error ${res.status}`}));
    if(!res.ok || data.error) throw new Error(data.error || `Server error ${res.status}`);
    return data;
  }

  // ---------- choosing a folder
  function setFiles(list){
    files = list.filter(f => IMAGE.test(f.path)).sort((a,b) => a.path.localeCompare(b.path));
    const skipped = list.length - files.length;
    const root = list[0] ? list[0].path.split('/')[0] : '';
    if(root && !$('dsName').value) $('dsName').value = root;
    const size = files.reduce((n,f) => n + f.file.size, 0);
    $('folderName').textContent = files.length
      ? `${root || 'Folder'} · ${files.length} images (${mb(size)})${skipped ? ` · ${skipped} other files ignored` : ''}`
      : 'No images found in that folder';
    $('startBtn').disabled = !files.length || uploading;
  }

  $('folder').addEventListener('change', e => {
    setFiles([...e.target.files].map(file => ({file, path: file.webkitRelativePath || file.name})));
  });

  const zone = $('dropZone');
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', async e => {
    e.preventDefault(); zone.classList.remove('drag');
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const out = [];
    const walk = (entry, prefix) => new Promise(resolve => {
      if(entry.isFile){ entry.file(file => { out.push({file, path: prefix + file.name}); resolve(); }, () => resolve()); return; }
      const reader = entry.createReader(); const all = [];
      const next = () => reader.readEntries(async batch => {
        if(!batch.length){ for(const child of all) await walk(child, prefix + entry.name + '/'); resolve(); return; }
        all.push(...batch); next();
      }, () => resolve());
      next();
    });
    $('folderName').textContent = 'Reading folder…';
    for(const entry of entries) await walk(entry, '');
    setFiles(out);
  });

  // ---------- settings
  const conf = $('conf');
  conf.addEventListener('input', () => $('confOut').textContent = Number(conf.value).toFixed(2));
  function splitValues(){ return ['pTrain','pVal','pTest'].map(id => Math.max(0, Number($(id).value) || 0)); }
  function checkSplit(){
    const s = splitValues(), total = s.reduce((a,b) => a+b, 0);
    $('splitNote').textContent = total === 100 ? '' : `Adds up to ${total}%; the shares will be scaled to 100%.`;
  }
  ['pTrain','pVal','pTest'].forEach(id => $(id).addEventListener('input', checkSplit));

  // ---------- running a job
  function show(job){
    current = job.id;
    $('empty').hidden = true; $('run').hidden = false;
    $('runTitle').textContent = job.name;
    $('runState').textContent = STATE_LABEL[job.state] || job.state;
    const order = ['upload','label','split','pack'];
    const at = {uploading:0, labelling:1, packing:3, done:4}[job.state];
    document.querySelectorAll('#steps li').forEach((li,i) => {
      li.className = at === undefined ? '' : i < at ? 'done' : i === at ? 'active' : '';
    });
    const busy = job.state === 'labelling' || job.state === 'packing';
    $('cancelBtn').hidden = !busy;
    const dl = $('downloadBtn');
    dl.hidden = job.state !== 'done';
    dl.href = `/api/train/dataset.zip?job=${job.id}`;
    if(job.zip_bytes) dl.textContent = `Download dataset (.zip, ${mb(job.zip_bytes)})`;
    if(job.state === 'labelling' && job.total){
      setBar(job.done / job.total, `Labelled ${job.done} of ${job.total} images`);
    } else if(job.state === 'packing'){
      setBar(1, 'Splitting and packaging…');
    } else if(job.state === 'done'){
      setBar(1, `Finished ${job.finished_at || ''} · model ${job.model || ''} · confidence ${job.conf}`);
    }
    const err = $('runError');
    err.hidden = !job.error && job.state !== 'interrupted';
    err.textContent = job.error || (job.state === 'interrupted' ? 'The server restarted before this dataset was finished. Upload the folder again.' : '');
    if(job.state === 'done') renderResult(job); else $('result').hidden = true;
  }

  function setBar(fraction, text){
    $('bar').style.width = `${Math.round(Math.min(1, fraction) * 100)}%`;
    $('progressText').textContent = text;
  }

  function renderResult(job){
    $('result').hidden = false;
    const st = job.stats || {};
    const splits = ['train','val','test'];
    const total = splits.reduce((n,s) => n + (st[s]?.images || 0), 0);
    const boxes = splits.reduce((n,s) => n + Object.values(st[s]?.boxes || {}).reduce((a,b) => a+b, 0), 0);
    const empty = splits.reduce((n,s) => n + (st[s]?.empty || 0), 0);
    $('stats').innerHTML = [
      [total, 'Images in dataset'], [boxes, 'Boxes labelled'], [total - empty, 'Images with a species'],
      [empty + (job.dropped_empty || 0), job.keep_empty ? 'Background images (no detection)' : 'Images left out (no detection)']
    ].map(([n,l]) => `<div class="stat-card"><strong>${n}</strong><span>${l}</span></div>`).join('');
    const head = `<thead><tr><th>Set</th><th>Images</th>${Object.values(NAMES).map(n => `<th>${n}<br><span class="muted">images · boxes</span></th>`).join('')}<th>Background</th></tr></thead>`;
    const label = {train:'Train', val:'Validation', test:'Test'};
    const rows = splits.map(s => {
      const x = st[s] || {images:0, empty:0, boxes:{}, with:{}};
      return `<tr><td><strong>${label[s]}</strong></td><td>${x.images}</td>${Object.keys(NAMES).map(c => `<td>${x.with[c] || 0} · ${x.boxes[c] || 0}</td>`).join('')}<td>${x.empty}</td></tr>`;
    }).join('');
    $('splitTable').innerHTML = head + `<tbody>${rows}</tbody>`;
    const notes = [`Split ${job.split.map(v => Math.round(v)).join(' / ')} (train / validation / test), random seed ${job.seed}.`,
      'The ZIP holds images/, labels/ (YOLO format), data.yaml and manifest.csv.'];
    if(job.failed_count) notes.push(`${job.failed_count} files could not be read and were left out.`);
    $('resultNote').textContent = notes.join(' ');
    const previews = job.previews || [];
    $('previews').innerHTML = previews.length ? previews.map(p => `<figure><img loading="lazy" src="/api/train/preview?job=${job.id}&file=${p.file}" alt=""><figcaption title="${esc(p.src)}">${esc(p.dets.map(d => `${d.name} ${d.conf.toFixed(2)}`).join(', '))}</figcaption></figure>`).join('')
      : '<p class="muted">The model found no invasive species in these images.</p>';
  }

  function poll(){
    clearTimeout(pollTimer);
    if(!current) return;
    api(`/api/train/status?job=${current}`).then(job => {
      show(job);
      if(job.state === 'labelling' || job.state === 'packing') pollTimer = setTimeout(poll, 1000);
      else loadJobs();
    }).catch(e => { setBar(0, e.message); });
  }

  async function uploadAll(job){
    let next = 0, done = 0, bytes = 0, failed = 0;
    const total = files.reduce((n,f) => n + f.file.size, 0);
    const started = performance.now();
    const worker = async () => {
      while(next < files.length){
        const f = files[next++];
        let ok = false;
        for(let attempt = 0; attempt < 3 && !ok; attempt++){
          try{
            const res = await fetch(`/api/train/upload?job=${job.id}`, {method:'POST',
              headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(f.path)}, body:f.file});
            const data = await res.json().catch(() => ({}));
            if(!res.ok || data.error) throw new Error(data.error || res.status);
            ok = true;
          }catch(e){ if(attempt === 2){ failed++; console.warn(f.path, e); } }
        }
        done++; bytes += f.file.size;
        const secs = (performance.now() - started) / 1000;
        setBar(bytes / total, `Uploaded ${done} of ${files.length} images · ${mb(bytes)} of ${mb(total)}${secs > 2 ? ` · ${mb(bytes/secs)}/s` : ''}${failed ? ` · ${failed} failed` : ''}`);
      }
    };
    await Promise.all(Array.from({length: Math.min(4, files.length)}, worker));
    if(failed === files.length) throw new Error('No image could be uploaded.');
    return failed;
  }

  $('startBtn').addEventListener('click', async () => {
    if(!files.length || uploading) return;
    uploading = true; $('startBtn').disabled = true; $('folder').disabled = true;
    try{
      const job = await api('/api/train/start', {name: $('dsName').value.trim() || 'plant_images', conf: Number(conf.value),
        split: splitValues(), keep_empty: $('keepEmpty').checked, seed: 0});
      show(job);
      setBar(0, `Uploading ${files.length} images…`);
      const failed = await uploadAll(job);
      const started = await api('/api/train/run', {job: job.id});
      show(started);
      if(failed) $('progressText').textContent += ` (${failed} images failed to upload)`;
      poll();
    }catch(e){
      $('runError').hidden = false; $('runError').textContent = e.message;
    }finally{
      uploading = false; $('folder').disabled = false; $('startBtn').disabled = !files.length;
      loadJobs();
    }
  });

  $('cancelBtn').addEventListener('click', () => current && api('/api/train/cancel', {job: current}).then(poll));

  // ---------- history
  async function loadJobs(){
    try{
      const data = await api('/api/train/jobs');
      $('modelPill').textContent = `Model: ${data.model}`;
      const rows = data.jobs.map(j => {
        const st = j.stats || {};
        const n = s => st[s]?.images ?? '—';
        const images = j.state === 'done' ? (j.kept ?? 0) : (j.total || j.uploaded || 0);
        return `<tr><td><strong>${esc(j.name)}</strong></td><td>${esc(j.created_at)}</td><td>${images}</td><td>${n('train')} / ${n('val')} / ${n('test')}</td><td>${j.conf}</td><td>${esc(STATE_LABEL[j.state] || j.state)}</td>
          <td><button class="btn btn-soft" data-open="${j.id}">View</button> ${j.state === 'done' ? `<a class="btn btn-soft" href="/api/train/dataset.zip?job=${j.id}">ZIP</a>` : ''} <button class="btn btn-danger" data-del="${j.id}">Delete</button></td></tr>`;
      }).join('');
      $('jobRows').innerHTML = rows || '<tr><td colspan="7" class="muted">No datasets yet.</td></tr>';
    }catch(e){
      $('jobRows').innerHTML = `<tr><td colspan="7" class="muted">${esc(e.message)}</td></tr>`;
    }
  }

  $('jobRows').addEventListener('click', async e => {
    const open = e.target.closest('[data-open]'), del = e.target.closest('[data-del]');
    if(open){ current = open.dataset.open; poll(); window.scrollTo({top:0, behavior:'smooth'}); }
    if(del && confirm('Delete this dataset and its uploaded images from the server?')){
      try{
        await api('/api/train/delete', {job: del.dataset.del});
        if(current === del.dataset.del){ current = null; $('run').hidden = true; $('empty').hidden = false; }
      }catch(err){ alert(err.message); }
      loadJobs();
    }
  });

  checkSplit();
  loadJobs();
})();
