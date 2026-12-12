(function(){
  const storageKey='sha_invasive_local_records_v1';
  const local=JSON.parse(localStorage.getItem(storageKey)||'[]');
  let records=[...PORTAL_DATA.sites,...local];
  const panel=document.getElementById('sitePanel');
  if(typeof L==='undefined'){
    document.getElementById('map').innerHTML='<div style="height:100%;display:grid;place-items:center;padding:30px;text-align:center"><div><h3>Map tiles require an internet connection</h3><p class="muted" style="margin-top:8px">The rest of the portal remains available offline.</p></div></div>';
    return;
  }
  const map=L.map('map',{zoomControl:false}).setView([39.12,-76.85],8);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
  L.control.zoom({position:'bottomright'}).addTo(map);
  let layers=[];
  function icon(r){
    const s=PORTAL_DATA.species[r.species];
    const html=`<div style="width:34px;height:34px;border-radius:50% 50% 50% 8px;transform:rotate(-45deg);background:${s.color};border:3px solid white;box-shadow:0 7px 17px rgba(7,20,33,.32);display:grid;place-items:center"><span style="transform:rotate(45deg);font:800 10px Arial;color:white">${r.priority==='High'?'!':'•'}</span></div>`;
    return L.divIcon({className:'',html,iconSize:[38,38],iconAnchor:[19,34]});
  }
  function render(filter='all'){
    layers.forEach(x=>x.remove());layers=[];
    const shown=records.filter(r=>filter==='all'||r.species===filter||(filter==='high'&&r.priority==='High'));
    shown.forEach(r=>{
      const m=L.marker([r.lat,r.lng],{icon:icon(r)}).addTo(map);
      m.on('click',()=>select(r));
      layers.push(m);
    });
  }
  function select(r){
    const s=PORTAL_DATA.species[r.species];
    panel.innerHTML=`<div class="site-hero"><img src="${s.image}" alt="${s.name}"><div class="site-hero-copy"><div class="badge" style="background:${s.color};border-color:${s.color};color:white">${r.priority} priority</div><h3 style="margin-top:8px">${r.id}</h3><p>${r.corridor} · ${r.district||'Local record'}</p></div></div><div class="card-body"><div class="site-meta"><div class="meta-box"><span>Species</span><strong>${s.name}</strong></div><div class="meta-box"><span>Status</span><strong>${r.status}</strong></div><div class="meta-box"><span>Observation source</span><strong>${r.source||'Local entry'}</strong></div><div class="meta-box"><span>Date</span><strong>${r.date||new Date().toISOString().slice(0,10)}</strong></div><div class="meta-box"><span>Operational unit</span><strong>${r.unit||s.unit}</strong></div><div class="meta-box"><span>Extent</span><strong>${r.size||'Not entered'}</strong></div></div><div class="alert alert-info"><div>i</div><div><strong>Preliminary management note</strong>${r.recommendation||s.pathway[0]}</div></div><div class="grid grid-2" style="margin-top:14px"><div class="meta-box"><span>AI / record confidence</span><strong>${r.confidence?Math.round(r.confidence*100)+'%':'Not assigned'}</strong></div><div class="meta-box"><span>Coordinates</span><strong>${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}</strong></div></div><div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:16px"><a class="btn btn-primary" style="background:${s.color}" href="species/${s.slug}.html">Open species guidance</a><a class="btn btn-soft" href="decision-support.html?species=${r.species}">Build recommendation</a><button type="button" class="btn btn-soft" id="askRecord">Ask about this</button></div></div>`;
    const focus={
      title:r.id,
      species:r.species,
      summary:`Demonstration record ${r.id} on ${r.corridor}, ${r.district||'local record'}. Species: ${s.name}. Priority: ${r.priority}. Status: ${r.status}. Unit: ${r.unit||s.unit}. Extent: ${r.size||'not entered'}. Source: ${r.source||'local entry'}. Note: ${r.recommendation||s.pathway[0]}. This is not an SHA-verified location.`,
      question:`Why is ${r.id} marked ${r.priority} priority, and what should be confirmed next?`,
      suggestions:[`Why is ${r.id} ${r.priority} priority?`,'What should be confirmed next?']
    };
    if(window.portalFocus) window.portalFocus(focus);
    document.getElementById('askRecord').onclick=()=>{if(window.portalAsk) window.portalAsk(focus,true)};
  }
  document.querySelectorAll('.filter-btn').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.filter-btn').forEach(x=>x.classList.remove('active'));b.classList.add('active');render(b.dataset.filter)}));
  const modal=document.getElementById('recordModal');
  document.getElementById('addRecordBtn').onclick=()=>modal.classList.add('open');
  document.getElementById('closeModal').onclick=()=>modal.classList.remove('open');
  document.getElementById('saveRecord').onclick=()=>{
    const idx=local.length+1,species=document.getElementById('newSpecies').value;
    const r={id:`LOCAL-${String(idx).padStart(3,'0')}`,species,corridor:document.getElementById('newCorridor').value||'Local corridor',district:'Browser demo',lat:+document.getElementById('newLat').value,lng:+document.getElementById('newLng').value,priority:document.getElementById('newPriority').value,status:document.getElementById('newStatus').value,date:new Date().toISOString().slice(0,10),source:'Local demonstration entry',confidence:null,unit:PORTAL_DATA.species[species].unit,size:'Not entered',recommendation:'Use field confirmation and the decision-support page to develop a preliminary action pathway.'};
    local.push(r);localStorage.setItem(storageKey,JSON.stringify(local));records=[...PORTAL_DATA.sites,...local];render('all');map.setView([r.lat,r.lng],11);select(r);modal.classList.remove('open');portalToast('Local demonstration record saved');
  };
  document.getElementById('resetRecordsBtn').onclick=()=>{localStorage.removeItem(storageKey);location.reload()};
  render();
  if(records.length){const g=L.featureGroup(layers);map.fitBounds(g.getBounds().pad(.18));select(records[0])}
})();
