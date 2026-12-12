(function(){
  const $=id=>document.getElementById(id);
  const fields=['species','form','size','season','site','objective','access','desirable','note'];
  const select=$('species');
  const urlSpecies=new URLSearchParams(location.search).get('species');
  if(urlSpecies&&PORTAL_DATA.species[urlSpecies]) select.value=urlSpecies;
  function build(){
    const v=Object.fromEntries(fields.map(k=>[k,$(k).value]));
    const s=PORTAL_DATA.species[v.species];
    let method='',alternative='',timing='',follow='',priority='Routine planning',why='',cautions=[];
    if(v.objective.includes('immediate')) priority='High — safety response';
    else if(v.size.includes('Large')||v.form.includes('Large')||v.form.includes('Dense')) priority='High — established infestation';
    else if(v.objective.includes('Monitor')) priority='Monitoring / confirmation';
    else priority='Medium — planned control';
    if(v.species==='callery'){
      if(v.size.includes('Small')&&!v.desirable.includes('Dense')){method='Targeted foliar treatment for suitable saplings';alternative='Hand pull very small seedlings or use targeted stem treatment';why='The literature supports foliar treatment for low-to-moderate density saplings where non-target vegetation can be protected.'}
      else{method='Cut-stump or other targeted stem treatment';alternative='Basal bark or hack-and-squirt where site conditions fit';why='Larger trees and trees mixed with desirable vegetation benefit from targeted methods that limit non-target exposure.'}
      timing=v.season==='Fall'?'Current season aligns with an important late-season treatment window.':'Mark trees during spring bloom and schedule a suitable late-summer or fall treatment window.';
      follow='Inspect for resprouts and new seedlings; consider native replacement where thickets are removed.';
      cautions.push('Brittle branches and thorn-like spurs may affect worker access.');
    } else if(v.species==='bamboo'){
      method=v.objective.includes('Contain')?'Continuous rhizome containment with repeated edge inspection':'Repeated cutting plus systemic foliar treatment, or excavation where full removal is feasible';
      alternative='Use a staged containment-and-suppression plan for large colonies';
      timing=v.season==='Fall'?'Fall is an important systemic-treatment period in the current review.':'Map and repeatedly cut during active growth; plan systemic treatment for the reported fall window.';
      follow='Inspect beyond the visible colony, check barrier edges, and continue treatment for multiple years.';
      why='Visible culms are only part of the infestation; management must address the underground rhizome network.';
      cautions.push('Confirm adjacent property and infrastructure constraints.','Imazapyr may affect nearby hardwoods; follow approved labels and buffers.');
    } else if(v.species==='phragmites'){
      method='Multi-year foliar treatment using an approved wet-site approach';
      alternative='Integrated chemical plus biomass management; excavation only where justified';
      timing=v.season==='Fall'?'Fall treatment is well aligned with the current review.':'Plan for late summer or fall unless site-specific evidence supports another window.';
      follow='Repeat treatment as needed, track stand boundaries, and establish native vegetation after conditions allow.';
      why='Mechanical treatment alone generally does not provide durable control, and reinvasion risk is high.';
      cautions.push('Confirm aquatic/wetland product approval and permit requirements.','Avoid spreading rhizome or stolon fragments during disturbance.');
    } else {
      if(v.objective.includes('immediate')){method='Immediate cut-stump treatment with approved systemic follow-up';alternative='Remove the hazard stem only after a root-system treatment plan is confirmed';}
      else{method='Hack-and-squirt / stem injection targeting the root system';alternative='Basal bark for suitable smaller stems or cut-stump where removal is required';}
      timing=v.season==='Summer'||v.season==='Fall'?'Current season overlaps the preferred late-growing-season treatment period.':'Schedule root-system-targeted treatment during the late growing season when feasible.';
      follow='Scout for root sprouts and seedlings and retreat regrowth in subsequent seasons.';
      why='Cutting alone can stimulate vigorous root and stump sprouting; treatment must address connected roots.';
      cautions.push('Assess whether standing dead stems could create a roadside hazard.','Seed-producing female trees and surrounding sprouts may need separate attention.');
    }
    if(v.site.includes('water')||v.site.includes('Drainage')) cautions.push('Confirm water, drainage, wetland, and product restrictions before treatment.');
    if(v.site.includes('desirable')||v.desirable!=='Limited / absent') cautions.push('Use targeted methods and protect desirable vegetation.');
    if(v.access.includes('Restricted')||v.site.includes('guardrail')) cautions.push('Include traffic control, worker access, and equipment limitations in the field plan.');
    const note=v.note?`<div class="alert alert-info" style="margin-top:12px"><div>✎</div><div><strong>Field note</strong>${v.note}</div></div>`:'';
    $('recommendation').innerHTML=`<span class="badge" style="background:${s.color};border-color:${s.color};color:#fff">${s.name}</span><h3 style="margin-top:14px">${method}</h3><p style="margin-top:9px">${why}</p><div class="reco-grid"><div class="reco-item"><span>Priority</span><strong>${priority}</strong></div><div class="reco-item"><span>Operational unit</span><strong>${s.unit}</strong></div><div class="reco-item"><span>Timing</span><strong>${timing}</strong></div><div class="reco-item"><span>Alternative</span><strong>${alternative}</strong></div><div class="reco-item" style="grid-column:1/-1"><span>Follow-up</span><strong>${follow}</strong></div></div><div style="margin-top:16px"><strong>Key cautions</strong><ul style="padding-left:18px;margin-top:7px;color:rgba(255,255,255,.76);font-size:12px">${[...new Set(cautions)].map(x=>`<li style="margin-bottom:5px">${x}</li>`).join('')}</ul></div>${note}<div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:18px"><a class="btn btn-light" href="species/${s.slug}.html">Review species evidence</a><a class="btn btn-outline" href="treatment-library.html">Open treatment library</a></div>`;
    return {inputs:v,output:{method,alternative,timing,follow,priority,why,cautions},created:new Date().toISOString()};
  }
  fields.slice(0,-1).forEach(id=>$(id).addEventListener('change',build));
  $('buildBtn').onclick=()=>{build();portalToast('Recommendation updated')};
  $('saveBtn').onclick=()=>{const item=build();const arr=JSON.parse(localStorage.getItem('sha_saved_recommendations_v1')||'[]');arr.unshift(item);localStorage.setItem('sha_saved_recommendations_v1',JSON.stringify(arr.slice(0,20)));portalToast('Saved in this browser')};
  $('printBtn').onclick=()=>window.print();
  build();
})();
