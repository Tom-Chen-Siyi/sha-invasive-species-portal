(function(){
  const qs=[
    {q:'What is the main growth form?',answers:[['Tree','tree'],['Tall grass or cane','grass'],['Dense bamboo colony','bambooform']]},
    {q:'What is the site setting?',answers:[['Wet ditch, swale, or wetland','wet'],['Dry disturbed slope or edge','dry'],['Fence line or property edge','fence']]},
    {q:'What seasonal feature is visible?',answers:[['White spring flowers','whiteflower'],['Feathery summer or winter plumes','plume'],['Large winged seed clusters','wingseed'],['New bamboo culms','culm']]},
    {q:'How does the patch appear to spread?',answers:[['Underground runners or rhizomes','rhizome'],['Root sprouts around a tree','rootsprout'],['Many seedlings or scattered trees','seed'],['Continuous wet stand','wetstand']]},
    {q:'Which leaf or stem feature stands out?',answers:[['Glossy oval leaves','oval'],['Very large compound leaves','compound'],['Jointed hollow culms','jointed'],['Long narrow grass leaves','narrow']]}
  ];
  const profiles={
    callery:['tree','dry','whiteflower','seed','oval'],
    bamboo:['grass','bambooform','fence','culm','rhizome','jointed'],
    phragmites:['grass','wet','plume','rhizome','wetstand','narrow'],
    tree:['tree','dry','wingseed','rootsprout','compound']
  };
  const selected={};
  const wrap=document.getElementById('questions');
  wrap.classList.add('question-groups');
  wrap.innerHTML=qs.map((q,i)=>`<section class="question-group"><h4>${i+1}. ${q.q}</h4><div class="answer-list">${q.answers.map(([label,val])=>`<button class="answer-btn" data-group="${i}" data-value="${val}">${label}</button>`).join('')}</div></section>`).join('');
  wrap.querySelectorAll('.answer-btn').forEach(b=>b.addEventListener('click',()=>{wrap.querySelectorAll(`[data-group="${b.dataset.group}"]`).forEach(x=>x.classList.remove('selected'));b.classList.add('selected');selected[b.dataset.group]=b.dataset.value;score()}));
  function score(){
    const vals=Object.values(selected);
    const results=Object.entries(profiles).map(([key,tags])=>({key,score:vals.reduce((n,v)=>n+(tags.includes(v)?1:0),0),total:Math.max(vals.length,1)})).sort((a,b)=>b.score-a.score);
    document.getElementById('results').innerHTML=results.map((r,idx)=>{
      const s=PORTAL_DATA.species[r.key],pct=Math.round((r.score/r.total)*100);
      return `<article class="card result-card"><img src="${s.image}" alt="${s.name}"><div><span class="badge" style="background:${s.color}18;color:${s.color};border-color:${s.color}38">${idx===0?'Top match':'Possible match'}</span><h3 style="margin-top:8px">${s.name}</h3><p class="small muted">${s.unit} · ${s.type}</p><div class="match-bar"><span style="width:${pct}%"></span></div><div class="small muted" style="margin-top:5px">Feature match: ${pct}%</div><a class="btn btn-soft" style="margin-top:9px" href="species/${s.slug}.html">Review identification</a></div></article>`
    }).join('');
  }
  const scoreBtn = document.getElementById('scoreBtn');
  if (scoreBtn) scoreBtn.onclick = score;
  document.getElementById('resetBtn').onclick=()=>location.reload();
  score();
})();
