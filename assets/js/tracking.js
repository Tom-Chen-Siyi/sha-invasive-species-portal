(function(){
  const key='sha_action_status_v1';
  const defaultStatuses={};PORTAL_DATA.sites.forEach(s=>defaultStatuses[s.id]=s.status);
  let statuses={...defaultStatuses,...JSON.parse(localStorage.getItem(key)||'{}')};
  const stages=['New / confirm','Planned','Treated','Monitoring'];
  function normalize(s){
    if(['New detection','Needs confirmation','Field confirmed'].includes(s))return'New / confirm';
    if(['Scheduled'].includes(s))return'Planned';
    if(['Treated'].includes(s))return'Treated';
    return'Monitoring';
  }
  function nextAction(site,status){
    if(status==='New detection')return'Field confirmation and extent mapping';
    if(status==='Needs confirmation')return'Confirm species, size, and site constraints';
    if(status==='Field confirmed')return'Set priority and select treatment pathway';
    if(status==='Scheduled')return'Prepare field plan, access, and documentation';
    if(status==='Treated')return'Inspect for resprouts, reinvasion, or missed plants';
    return'Continue monitoring and update the record';
  }
  function follow(site,status){
    if(status==='Treated')return site.species==='phragmites'?'Next growing season + annual follow-up':'60–120 days';
    if(status==='Monitoring')return'Next seasonal survey window';
    if(status==='Scheduled')return'After treatment completion';
    return'Field review pending';
  }
  function render(){
    const counts={};stages.forEach(x=>counts[x]=0);PORTAL_DATA.sites.forEach(s=>counts[normalize(statuses[s.id]||s.status)]++);
    document.getElementById('trackStats').innerHTML=stages.map(x=>`<div class="stat-card"><strong>${counts[x]}</strong><span>${x}</span></div>`).join('');
    document.getElementById('kanban').innerHTML=stages.map(stage=>`<div class="kanban-col"><div class="kanban-head"><span>${stage}</span><span class="badge">${counts[stage]}</span></div>${PORTAL_DATA.sites.filter(s=>normalize(statuses[s.id]||s.status)===stage).map(s=>{const sp=PORTAL_DATA.species[s.species];return`<div class="task-card"><strong>${s.id}</strong><p>${s.corridor} · ${sp.name}</p><div class="task-meta"><span class="badge" style="background:${sp.color}18;color:${sp.color};border-color:${sp.color}38">${s.priority}</span><span class="badge">${statuses[s.id]||s.status}</span></div></div>`}).join('')}</div>`).join('');
    const options=['New detection','Needs confirmation','Field confirmed','Scheduled','Treated','Monitoring'];
    document.getElementById('actionRows').innerHTML=PORTAL_DATA.sites.map(s=>{const sp=PORTAL_DATA.species[s.species],st=statuses[s.id]||s.status;return`<tr><td><strong>${s.id}</strong></td><td>${sp.name}</td><td>${s.corridor}</td><td><span class="badge ${s.priority.toLowerCase()}">${s.priority}</span></td><td><select class="status-select" data-id="${s.id}">${options.map(o=>`<option ${o===st?'selected':''}>${o}</option>`).join('')}</select></td><td>${nextAction(s,st)}</td><td>${follow(s,st)}</td></tr>`}).join('');
    document.querySelectorAll('.status-select').forEach(sel=>sel.onchange=()=>{statuses[sel.dataset.id]=sel.value;localStorage.setItem(key,JSON.stringify(statuses));render();portalToast('Status updated locally')});
  }
  document.getElementById('resetBtn').onclick=()=>{localStorage.removeItem(key);statuses={...defaultStatuses};render();portalToast('Demonstration statuses reset')};
  document.getElementById('exportBtn').onclick=()=>{
    const payload=PORTAL_DATA.sites.map(s=>({...s,status:statuses[s.id]||s.status,nextAction:nextAction(s,statuses[s.id]||s.status),followUp:follow(s,statuses[s.id]||s.status)}));
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='sha_invasive_demo_actions.json';a.click();URL.revokeObjectURL(a.href);
  };
  render();
})();
