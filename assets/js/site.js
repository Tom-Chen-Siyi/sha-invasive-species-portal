(function(){
  const path = location.pathname.split('/').pop() || 'index.html';
  const root = location.pathname.includes('/species/') ? '../' : '';
  const navItems = [
    ['index.html','Dashboard'],['about.html','Project'],['map.html','Map'],['species.html','Species'],
    ['identification.html','Identify'],['training.html','Labeling/Training'],['detect.html','Video Detection'],['picture.html','AI Decision'],['treatment-library.html','Management'],['decision-support.html','Decision Support'],
    ['action-tracking.html','Action Tracking'],['references.html','References']
  ];
  const header = document.querySelector('[data-site-header]');
  if(header){
    header.className='topbar';
    header.innerHTML=`<div class="topbar-inner">
      <a class="brand" href="${root}index.html"><img class="brand-logo" src="${root}assets/images/mdot-logo.png" alt="MDOT"><div class="brand-copy"><strong>Invasive Species Portal</strong><span>Knowledge · Decision Support · Action Tracking</span></div></a>
      <nav class="nav" id="mainNav">${navItems.map(([href,label])=>{
        const isSpeciesDetail = path.endsWith('.html') && location.pathname.includes('/species/') && href==='species.html';
        const active = path===href || isSpeciesDetail || (path==='compare.html' && href==='species.html') || (path==='seasonal-calendar.html' && href==='treatment-library.html');
        return `<a class="${active?'active':''}" href="${root}${href}">${label}</a>`
      }).join('')}</nav>
      <div class="nav-actions"><a class="detect-entry${path==='detect.html'?' active':''}" href="${root}detect.html"><span class="detect-entry-mark"></span>Label video</a><span class="demo-pill">Demonstration data</span><button class="menu-btn" id="menuBtn" aria-label="Toggle navigation">Menu</button></div>
    </div>`;
    const btn=document.getElementById('menuBtn'), nav=document.getElementById('mainNav');
    if(btn) btn.addEventListener('click',()=>nav.classList.toggle('open'));
  }
  const footer = document.querySelector('[data-site-footer]');
  if(footer){
    footer.className='footer';
    footer.innerHTML=`<div class="footer-inner"><div><strong>MDOT SHA Invasive Species Knowledge & Decision Support Portal</strong><p>This prototype organizes literature-based species information, preliminary management guidance, simulated infestation records, and future GIS-oriented workflows. Treatment decisions must follow approved labels, permits, SHA procedures, and field review.</p></div><div class="footer-nav"><a href="${root}about.html">Project framework</a><a href="${root}references.html">Evidence library</a><a href="${root}map.html">Demonstration map</a></div></div>`;
  }
  window.portalToast=function(message){
    let t=document.querySelector('.toast');
    if(!t){t=document.createElement('div');t.className='toast';document.body.appendChild(t)}
    t.textContent=message;t.classList.add('show');clearTimeout(t.__timer);t.__timer=setTimeout(()=>t.classList.remove('show'),2400);
  };
  window.speciesLink=function(key,relative=''){return `${relative}species/${PORTAL_DATA.species[key].slug}.html`};
  window.speciesCard=function(key,relative=''){
    const s=PORTAL_DATA.species[key];
    return `<article class="card species-card"><div class="image-wrap"><img src="${relative}${s.image}" alt="${s.name}"></div><div class="species-content"><div><span class="badge" style="background:${s.color}18;color:${s.color};border-color:${s.color}38">${s.type}</span></div><div><h3>${s.name}</h3><div class="latin">${s.scientific}</div></div><p class="muted small">${s.intro}</p><div class="quick"><div class="quick-item"><span>Operational unit</span><strong>${s.unit}</strong></div><div class="quick-item"><span>Management focus</span><strong>${s.priority}</strong></div></div><div class="card-actions"><a class="btn btn-primary" style="background:${s.color}" href="${relative}species/${s.slug}.html">View guidance</a><a class="btn btn-soft" href="${relative}decision-support.html?species=${key}">Find treatment</a></div></div></article>`;
  }
  mountAssistant();
})();

function mountAssistant(){
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const prompts={
    'detect.html':['How does video detection work?','Which species can be detected?'],
    'picture.html':['What picture works best for identification?','Which species can be detected?'],
    'map.html':['What do the map records represent?','How should a new detection be reviewed?'],
    'decision-support.html':['What changes a management recommendation?','How do I use Decision Support?'],
    'identification.html':['How do I tell these four plants apart?','What photos should I take in the field?'],
    'treatment-library.html':['Which method fits tree-of-heaven?','Why is follow-up part of treatment?'],
    'seasonal-calendar.html':['When is Callery pear easiest to survey?','When is the phragmites treatment window?'],
    'action-tracking.html':['How does action tracking work?','What fields would a GIS record contain?'],
    'references.html':['Which species has the stronger evidence base?','Where does the guidance come from?'],
    'about.html':['What are the six project tasks?','What does this prototype not connect to?']
  };
  const pageName=location.pathname.split('/').pop()||'index.html';
  const suggestions=location.pathname.includes('/species/')
    ?['How do I recognize this plant?','When should this species be surveyed?']
    :(prompts[pageName]||['How do the four priority species differ?','How does detection lead to action?']);
  const startOpen=localStorage.getItem('sha-ai-open')!=='0';
  const root=location.pathname.includes('/species/')?'../':'';
  const speciesKeys=[
    ['callery','Callery pear',['callery','pear','pyrus']],
    ['bamboo','Running bamboo',['bamboo','rhizome','culm']],
    ['phragmites','Phragmites',['phragmites','reed','plume']],
    ['tree','Tree-of-heaven',['tree-of-heaven','tree of heaven','ailanthus','heaven']]
  ];
  let currentFocus=null;
  document.body.classList.toggle('ai-open', startOpen);

  const panel=document.createElement('aside');
  panel.className='ai-panel';
  panel.innerHTML=`<div class="ai-head"><div><span class="eyebrow">Portal assistant</span><strong>Ask about this site</strong></div><div class="ai-head-actions"><button type="button" id="aiClear">Clear</button><button type="button" id="aiHide" aria-label="Hide assistant">Hide</button></div></div><div class="ai-focus" id="aiFocus" hidden></div><div class="ai-log" id="aiLog"></div><div class="ai-chips" id="aiChips"></div><form class="ai-form" id="aiForm"><textarea id="aiInput" rows="2" placeholder="Ask about a species, a season, or this page"></textarea><button class="btn btn-primary" id="aiSend" type="submit">Send</button></form><p class="ai-note">Answers use the portal content. They are not a label, permit, or field confirmation.</p>`;
  const tab=document.createElement('button');
  tab.className='ai-tab';
  tab.type='button';
  tab.id='aiTab';
  tab.textContent='Ask AI';
  document.body.append(panel, tab);

  const log=document.getElementById('aiLog');
  const focusBar=document.getElementById('aiFocus');
  const chips=document.getElementById('aiChips');
  const form=document.getElementById('aiForm');
  const input=document.getElementById('aiInput');
  const send=document.getElementById('aiSend');
  let history=[];
  try{history=JSON.parse(sessionStorage.getItem('sha-ai-chat')||'[]')}catch(e){history=[]}
  if(!Array.isArray(history)) history=[];

  function escapeHtml(value){
    return String(value).replace(/[&<>"']/g, character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  }
  function formatAnswer(value){
    return escapeHtml(value).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/^\s*[\*\-]\s+/gm,'• ');
  }
  function saveHistory(){
    sessionStorage.setItem('sha-ai-chat', JSON.stringify(history.slice(-12)));
  }
  function sourceLinks(question){
    const text=`${question||''} ${currentFocus?.summary||''} ${currentFocus?.title||''}`.toLowerCase();
    const links=[];
    const add=(label,href)=>{
      if(!label||!href||links.some(link=>link.href===href)) return;
      links.push({label,href});
    };
    speciesKeys.forEach(([key,name,words])=>{
      const matched=currentFocus?.species===key||words.some(word=>text.includes(word));
      if(!matched||!window.PORTAL_DATA) return;
      const species=PORTAL_DATA.species[key];
      add(`${name} guidance`,`${root}species/${species.slug}.html`);
      (PORTAL_DATA.references||[]).filter(ref=>(ref.tags||[]).includes(name)).slice(0,2).forEach(ref=>add(ref.title,ref.url));
    });
    if(/season|survey|month|calendar|when|timing|window|bloom|treat/.test(text)) add('Seasonal calendar',`${root}seasonal-calendar.html`);
    if(/evidence|literature|reference|study/.test(text)) add('Evidence library',`${root}references.html`);
    return links.slice(0,4);
  }
  function renderSources(sources){
    if(!sources||!sources.length) return '';
    return `<div class="ai-sources"><span>Check in the portal</span>${sources.map(link=>{
      const external=/^https?:/i.test(link.href);
      return `<a href="${escapeHtml(link.href)}"${external?' target="_blank" rel="noopener"':''}>${escapeHtml(link.label)}</a>`;
    }).join('')}</div>`;
  }
  function render(){
    if(!history.length){
      log.innerHTML=`<div class="ai-empty"><strong>Ask a question</strong><span>Species identification, survey timing, preliminary pathways, the map, and video detection.</span></div>`;
      return;
    }
    log.innerHTML=history.map(item=>{
      const text=item.content||(item.role==='assistant'&&send.disabled?'Thinking…':'');
      const html=item.role==='assistant'?formatAnswer(text):escapeHtml(text);
      const sources=item.role==='assistant'?renderSources(item.sources):'';
      return `<div class="ai-msg ${item.role}"><span>${item.role==='user'?'You':'Assistant'}</span><p>${html}</p>${sources}</div>`;
    }).join('');
    log.scrollTop=log.scrollHeight;
  }
  function renderFocus(){
    if(!currentFocus){
      focusBar.hidden=true;
      focusBar.innerHTML='';
      return;
    }
    focusBar.hidden=false;
    focusBar.innerHTML=`<div><span>Asking about</span><strong>${escapeHtml(currentFocus.title)}</strong></div><button type="button" id="aiAskFocus">Ask about this</button>`;
    document.getElementById('aiAskFocus').addEventListener('click', ()=>window.portalAsk(currentFocus, true));
  }
  function renderChips(){
    const promptsNow=(currentFocus&&currentFocus.suggestions)||suggestions;
    chips.innerHTML=promptsNow.map(prompt=>`<button type="button">${escapeHtml(prompt)}</button>`).join('');
  }
  function setOpen(open){
    document.body.classList.toggle('ai-open', open);
    localStorage.setItem('sha-ai-open', open?'1':'0');
    if(open) input.focus();
  }
  function portalContext(){
    if(!window.PORTAL_DATA) return 'Portal data is unavailable.';
    const species=Object.values(PORTAL_DATA.species).map(item=>{
      const survey=(item.surveyMonths||[]).map(month=>months[month-1]).join(', ');
      const treatment=(item.treatmentMonths||[]).map(month=>months[month-1]).join(', ');
      const methods=(item.management||[]).map(method=>`${method.name}: ${method.use}. Timing: ${method.timing}. Evidence: ${method.evidence}. Caution: ${method.caution}.`).join(' ');
      return [
        `${item.name} (${item.scientific}). Type: ${item.type}. Unit: ${item.unit}. Focus: ${item.priority}.`,
        item.intro,
        `Habitat: ${(item.habitat||[]).join('; ')}.`,
        `Spread: ${(item.spread||[]).join('; ')}.`,
        `Identification: ${(item.identification||[]).join('; ')}.`,
        `Look-alikes: ${(item.confusion||[]).join('; ')}.`,
        `Impacts: ${(item.impacts||[]).map(impact=>`${impact.title}: ${impact.text}`).join(' ')}`,
        `Survey months: ${survey}. Preferred treatment months: ${treatment}.`,
        `Methods: ${methods}`,
        `Pathway: ${(item.pathway||[]).join(' ')}`
      ].join('\n');
    }).join('\n\n');
    const sites=(PORTAL_DATA.sites||[]).map(site=>`${site.id}, ${site.species}, ${site.corridor}, ${site.district}, ${site.priority}, ${site.status}, ${site.unit}, ${site.size}. ${site.recommendation}`).join('\n');
    const refs=(PORTAL_DATA.references||[]).map(ref=>`${ref.title} — ${ref.authors} (${(ref.tags||[]).join(', ')})`).join('\n');
    const focusBlock=currentFocus?`The user is looking at this item. Answer about it.\n${currentFocus.summary}\n\n`:'';
    return focusBlock+[
      'Pages: Dashboard, Project framework with six tasks, demonstration map, species library, field identification aid, Labeling/Training (build a labeled photo dataset), Video Detection, AI Decision (photo check with suggested next steps), treatment library, seasonal calendar, decision support, action tracking, and evidence library.',
      'Detection classes: 0 Callery pear, 1 Running bamboo, 2 Phragmites, 3 Tree-of-heaven. Video Detection outlines these plants in uploaded dash-cam or phone video while it plays (minimum confidence 0.25). Describe these features in plain, user-facing words; do not name the underlying software or AI models.',
      'Workflow: observe, detect, confirm, prioritize, act, update. The prototype does not connect to SHA production GIS, dispatch, herbicide authorization, or asset management.',
      species,
      'Demonstration records, not SHA-verified locations:\n'+sites,
      'Evidence library:\n'+refs
    ].join('\n\n');
  }

  renderChips();
  chips.addEventListener('click', event=>{
    const button=event.target.closest('button');
    if(!button||send.disabled) return;
    input.value=button.textContent;
    form.requestSubmit();
  });
  document.getElementById('aiHide').addEventListener('click', ()=>setOpen(false));
  document.getElementById('aiTab').addEventListener('click', ()=>setOpen(true));
  document.getElementById('aiClear').addEventListener('click', ()=>{
    history=[];
    saveHistory();
    render();
  });
  input.addEventListener('keydown', event=>{
    if(event.key==='Enter'&&!event.shiftKey){
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async event=>{
    event.preventDefault();
    const question=input.value.trim();
    if(!question||send.disabled) return;
    history.push({role:'user', content:question});
    history.push({role:'assistant', content:'', sources:sourceLinks(question)});
    input.value='';
    send.disabled=true;
    render();
    const reply=history[history.length-1];
    try{
      const response=await fetch('/api/chat', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          page:document.title,
          context:portalContext(),
          messages:history.slice(0,-1).filter(item=>item.content)
        })
      });
      if(!response.ok||!response.body){
        let message='The assistant could not answer just now.';
        try{message=(await response.json()).error||message}catch(e){}
        throw new Error(message);
      }
      const reader=response.body.getReader();
      const decoder=new TextDecoder();
      let buffer='';
      while(true){
        const step=await reader.read();
        if(step.done) break;
        buffer+=decoder.decode(step.value,{stream:true});
        const parts=buffer.split('\n\n');
        buffer=parts.pop();
        parts.forEach(part=>{
          const line=part.split('\n').find(row=>row.startsWith('data: '));
          if(!line) return;
          const data=JSON.parse(line.slice(6));
          if(data.error) throw new Error(data.error);
          if(data.token){
            reply.content+=data.token;
            render();
          }
        });
      }
      if(!reply.content.trim()) reply.content='I could not find an answer in the portal for that question.';
    }catch(error){
      reply.content=error.message||'The assistant could not answer just now.';
    }
    saveHistory();
    send.disabled=false;
    render();
  });
  window.portalFocus=function(focus){
    currentFocus=focus||null;
    renderFocus();
    renderChips();
  };
  window.portalAsk=function(focus, sendNow){
    if(focus) window.portalFocus(focus);
    setOpen(true);
    if(sendNow&&currentFocus&&currentFocus.question&&!send.disabled){
      input.value=currentFocus.question;
      form.requestSubmit();
    }
  };
  if(document.body.dataset.species&&window.PORTAL_DATA&&PORTAL_DATA.species[document.body.dataset.species]){
    const key=document.body.dataset.species;
    const species=PORTAL_DATA.species[key];
    window.portalFocus({
      title:species.name,
      species:key,
      summary:`${species.name} (${species.scientific}). Type: ${species.type}. Unit: ${species.unit}. Focus: ${species.priority}. ${species.intro} Look-alikes: ${(species.confusion||[]).join('; ')}.`,
      question:`Why is ${species.name} a management concern, and what should be confirmed in the field?`,
      suggestions:[`Why is ${species.name} a concern?`,`When should ${species.name} be surveyed?`]
    });
  }
  render();
}

// Pages that need server.py (detection model, AI analysis). On a static host such as GitHub Pages
// there is no /api, so say so at the top of the page instead of failing silently.
(function(){
  const page = location.pathname.split('/').pop() || 'index.html';
  if (!['detect.html','picture.html','training.html','hits.html','report.html'].includes(page)) return;
  fetch('/api/detect/info', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const note = document.createElement('div');
    note.className = 'alert alert-warning server-note';
    note.innerHTML = '<div>!</div><div><strong>Not available on this version of the site</strong>Detection, labeling and AI analysis are available in the full portal. The species guides, map and management pages work here as usual.</div>';
    main.prepend(note);
    // nothing can be uploaded without the server: turn the upload controls off and say why
    document.body.classList.add('no-server');
    document.querySelectorAll('main input[type=file]').forEach((input) => { input.disabled = true; });
    document.querySelectorAll('main .upload-zone').forEach((zone) => {
      zone.classList.add('is-disabled');
      zone.title = 'Uploading is not available on this version of the site';
      const hint = zone.querySelector('.muted');
      if (hint) hint.textContent = 'Uploading is not available on this version of the site.';
    });
    ['placeholderUpload', 'changeBtn', 'startBtn'].forEach((id) => { const b = document.getElementById(id); if (b) b.disabled = true; });
    const ph = document.getElementById('placeholderText');
    if (ph) ph.textContent = 'Uploading is not available on this version of the site.';
  });
})();
