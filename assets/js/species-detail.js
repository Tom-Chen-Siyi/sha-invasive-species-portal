(function(){
  const key=document.body.dataset.species;
  const s=PORTAL_DATA.species[key];
  if(!s) return;
  document.title=`${s.name} · Invasive Species Portal`;
  const hero=document.getElementById('speciesHero');
  hero.innerHTML=`<div class="species-hero-image"><img src="${s.detailImage}" alt="${s.name}"></div><div class="species-hero-copy"><span class="eyebrow">Priority species module</span><h1>${s.name}</h1><div class="latin">${s.scientific}</div><p class="lead">${s.intro}</p><div class="fact-row"><div class="fact"><strong>Plant type</strong>${s.type}</div><div class="fact"><strong>Operational unit</strong>${s.unit}</div><div class="fact"><strong>Management focus</strong>${s.priority}</div></div><div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn btn-primary" style="background:${s.color}" href="../decision-support.html?species=${key}">Build recommendation</a><a class="btn btn-soft" href="../map.html">View map records</a><button type="button" class="btn btn-soft" id="askSpecies">Ask about this</button></div></div>`;
  document.getElementById('askSpecies').onclick=()=>{if(window.portalAsk) window.portalAsk(null,true)};
  document.getElementById('identificationList').innerHTML=s.identification.map(x=>`<li>${x}</li>`).join('');
  document.getElementById('habitatGrid').innerHTML=s.habitat.map(x=>`<div class="quick-item"><span>Typical ROW setting</span><strong>${x}</strong></div>`).join('');
  document.getElementById('spreadGrid').innerHTML=s.spread.map((x,i)=>`<div class="workflow-step"><div class="n">${i+1}</div><h3>${x}</h3><p>Consider this pathway when mapping extent and planning follow-up.</p></div>`).join('');
  document.getElementById('impactGrid').innerHTML=s.impacts.map(x=>`<article class="card feature-card"><div class="feature-icon" style="color:${s.color};background:${s.color}18">!</div><h3>${x.title}</h3><p>${x.text}</p></article>`).join('');
  document.getElementById('confusionList').innerHTML=s.confusion.map(x=>`<li>${x}</li>`).join('');
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  document.getElementById('timeline').innerHTML=months.map((m,i)=>{const n=i+1,survey=s.surveyMonths.includes(n),treat=s.treatmentMonths.includes(n),cls=survey&&treat?'both':survey?'survey':treat?'treat':'';return `<div class="month ${cls}">${m}<span>${survey&&treat?'Survey + treat':survey?'Survey':treat?'Treat':''}</span></div>`}).join('');
  document.getElementById('managementGrid').innerHTML=s.management.map(x=>`<article class="card"><div class="card-body"><div style="display:flex;justify-content:space-between;gap:12px;align-items:start"><div><span class="badge" style="background:${s.color}18;color:${s.color};border-color:${s.color}38">${x.evidence}</span><h3 style="margin-top:10px">${x.name}</h3></div></div><div class="site-meta"><div class="meta-box"><span>Best use</span><strong>${x.use}</strong></div><div class="meta-box"><span>Timing</span><strong>${x.timing}</strong></div></div><div class="alert alert-warning"><div>!</div><div><strong>Field caution</strong>${x.caution}</div></div></div></article>`).join('');
  document.getElementById('pathway').innerHTML=s.pathway.map((x,i)=>`<div class="workflow-step"><div class="n">${i+1}</div><h3>${x}</h3></div>`).join('');
})();
