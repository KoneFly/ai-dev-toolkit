/* Independent self-tests, worked examples, and AI questions with saved positions. */
(function (global) {
  'use strict';
  const QuizView = {};
  let currentChId = null, currentIdx = 0, order = [], shuffled = false, mode = 'quiz';
  let overviewFilter = 'all', overviewSearch = '', judgeTimer, discussion;
  const modes = ['quiz','example','ai'];
  const getItems = chapter => AppStorage.practiceItems(App.state,chapter,mode);
  const escapeHtml = value => String(value || '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const savedPosition = chapter => App.state.readingContext?.practicePositions?.[chapter]?.[mode];

  QuizView.getCurrentChId = () => currentChId;
  QuizView.getMode = () => mode;
  QuizView.render = function (chId,qIdx,requestedMode,questionKey) {
    if (modes.includes(requestedMode)) mode=requestedMode;
    const last=App.state.readingContext?.quiz;
    if (!chId && !currentChId && last && App.state.chapters?.[last.chapter]) {
      if (!requestedMode && modes.includes(last.mode)) mode=last.mode;
      chId=last.chapter;
    }
    const chapters=Object.values(App.state.chapters || {}).sort((a,b)=>a.number-b.number);
    selectChapter(chId || currentChId || chapters.find(ch=>getItems(ch).length)?.id || chapters[0]?.id,qIdx,questionKey);
  };

  function remember(revealed) {
    const items=getItems(App.state.chapters[currentChId]), question=items[order[currentIdx]];
    if (!question) return;
    const reading=App.state.readingContext ||= {}, positions=reading.practicePositions ||= {};
    (positions[currentChId] ||= {})[mode]={key:question.practiceKey,index:order[currentIdx],
      order:order.map(index=>items[index].practiceKey),shuffled,revealed};
    reading.quiz={chapter:currentChId,index:order[currentIdx],key:question.practiceKey,mode};
    AppStorage.save(App.state);
  }
  function selectChapter(chId,explicitIndex,explicitKey) {
    clearTimeout(judgeTimer);
    const chapter=App.state.chapters?.[chId];
    if (!chapter) return;
    currentChId=chId;
    const items=getItems(chapter), legacy=App.state.readingContext?.quiz;
    const saved=savedPosition(chId) || (legacy?.chapter===chId && legacy.mode===mode ? legacy : {});
    shuffled=!!saved.shuffled;
    const byKey=new Map(items.map((item,index)=>[item.practiceKey,index]));
    order=[...new Set((saved.order || []).filter(key=>byKey.has(key)))].map(key=>byKey.get(key));
    const included=new Set(order);
    order.push(...items.map((_,index)=>index).filter(index=>!included.has(index)));
    const explicit=explicitKey!==undefined || Number.isInteger(explicitIndex);
    let target=explicitKey!==undefined ? byKey.get(explicitKey) : Number.isInteger(explicitIndex) ? explicitIndex : byKey.get(saved.key) ?? saved.index ?? 0;
    currentIdx=Math.max(0,order.indexOf(Math.max(0,Math.min(items.length-1,target ?? 0))));
    document.querySelectorAll('.quiz-mode-switch button').forEach(button=>button.classList.toggle('active',button.id==='quiz-mode-'+mode));
    document.getElementById('quiz-shuffle').classList.toggle('active',shuffled);
    renderSidebar();renderQuestion(!explicit && !!saved.revealed);
    App.refreshProgress();
  }
  function stats(chapter) {
    const items=getItems(chapter), mastery=App.state.mastery[chapter.id] || {};
    const right=items.filter(q=>mastery[q.practiceKey]==='right').length, wrong=items.filter(q=>mastery[q.practiceKey]==='wrong').length;
    return {total:items.length,right,wrong,untouched:items.length-right-wrong};
  }
  function renderSidebar() {
    const mount=document.getElementById('quiz-chapter-list');mount.replaceChildren();
    for (const chapter of Object.values(App.state.chapters || {}).sort((a,b)=>a.number-b.number)) {
      const count=stats(chapter), li=document.createElement('li');
      li.dataset.chId=chapter.id;li.classList.toggle('active',chapter.id===currentChId);
      li.tabIndex=0;li.setAttribute('role','button');
      li.setAttribute('aria-label',`${chapter.name}，${count.total}题，已会${count.right}，不会${count.wrong}，未做${count.untouched}`);
      li.innerHTML=`<span class="quiz-chapter-copy"><span>${escapeHtml(chapter.name)}</span><small>✓ ${count.right} · ✗ ${count.wrong} · 未做 ${count.untouched}</small></span><span class="count">${count.total}</span>`;
      li.onclick=()=>selectChapter(chapter.id);
      li.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectChapter(chapter.id);}};
      mount.appendChild(li);
    }
  }
  function renderOverview(items,ensureCurrent=false) {
    const mastery=App.state.mastery[currentChId] || {}, summary=stats(App.state.chapters[currentChId]);
    const label={quiz:'自测题',example:'例题练习',ai:'AI 题'}[mode];
    const globalStats=AppStorage.computeGlobalStats(App.state,App.state.chapters,mode);
    document.getElementById('quiz-overview-hint').textContent=`本章${label} · 蓝框是当前题 · 全部章节已练 ${globalStats.progressTouched}/${globalStats.progressTotal} · 各题库独立记录，查看答案不计为已练`;
    document.getElementById('quiz-overview-counts').textContent=`共 ${summary.total} 题 · ✓ 会 ${summary.right} · ✗ 不会 ${summary.wrong} · ○ 未做 ${summary.untouched}`;
    const mount=document.getElementById('quiz-question-grid'), scroll=mount.scrollTop;mount.replaceChildren();
    let visible=0;
    items.forEach((question,index)=>{
      const verdict=mastery[question.practiceKey] || 'untouched';
      if (overviewFilter!=='all' && verdict!==overviewFilter) return;
      if (overviewSearch && !(question.title+' '+question.question).toLowerCase().includes(overviewSearch)) return;
      visible++;
      const button=document.createElement('button');button.type='button';
      const label={right:'已会',wrong:'不会',untouched:'未做'}[verdict] || '未做';
      const symbol={right:'✓',wrong:'✗',untouched:'○'}[verdict] || '○';
      button.className='quiz-question-tile '+verdict;button.dataset.key=question.practiceKey;button.dataset.index=String(index);
      const current=order[currentIdx]===index;
      if(current)button.setAttribute('aria-current','true');
      const preview=String(question.question || '').replace(/!\[[^\]]*\]\([^)]*\)/g,'[配图]').replace(/[\n\r]+/g,' ').slice(0,240);
      button.title=`${index+1}. ${question.title}\n${label}\n${preview}`;
      button.setAttribute('aria-label',`第${index+1}题 ${question.isAI?'AI生成 ':''}${question.title}，${label}${current?'，当前题':''}`);
      button.innerHTML=`<span class="quiz-tile-top"><b>${index+1}</b>${question.isAI?'<span class="quiz-ai-badge">AI</span>':''}<span class="quiz-tile-verdict">${symbol} ${label}</span></span><span class="quiz-tile-title">${escapeHtml(question.title || '练习题')}</span>`;
      button.onclick=()=>{currentIdx=order.indexOf(index);renderQuestion();};mount.appendChild(button);
    });
    if(!visible)mount.innerHTML='<p class="quiz-overview-empty">本章没有符合筛选条件的题目。</p>';
    mount.scrollTop=scroll;
    const active=mount.querySelector('[aria-current="true"]');
    if(ensureCurrent && active && document.getElementById('quiz-overview').open){
      const tile=active.getBoundingClientRect(), bounds=mount.getBoundingClientRect();
      if(tile.bottom>bounds.bottom)mount.scrollTop+=tile.bottom-bounds.bottom+4;
      else if(tile.top<bounds.top)mount.scrollTop-=bounds.top-tile.top+4;
    }
  }
  function renderQuestion(revealed=false) {
    clearTimeout(judgeTimer);discussion?.destroy();discussion=null;
    const chat=document.getElementById('quiz-discussion');chat.replaceChildren();chat.hidden=true;
    const chapter=App.state.chapters[currentChId], items=chapter?getItems(chapter):[], question=items[order[currentIdx]];
    const answer=document.getElementById('quiz-answer'), revealButton=document.getElementById('quiz-reveal');
    answer.replaceChildren();answer.hidden=true;document.getElementById('quiz-judge').hidden=true;
    document.getElementById('quiz-prev').disabled=!items.length;document.getElementById('quiz-next').disabled=!items.length;
    revealButton.disabled=!question;
    document.getElementById('quiz-counter').textContent=question?`${currentIdx+1} / ${items.length}`:'0 / 0';
    document.getElementById('quiz-chapter-tag').textContent=chapter?.name || '';
    if(!question){document.getElementById('quiz-question').textContent=mode==='ai'?'本章暂无 AI 题，点击“AI 出题”可追加练习。':'本章暂无练习题。';revealButton.textContent='显示答案';renderOverview(items);return;}
    const tag=document.getElementById('quiz-chapter-tag');tag.textContent=`${chapter.name} · ${question.title}`;
    if(question.isAI){const badge=document.createElement('span');badge.className='quiz-ai-badge';badge.textContent='AI 生成';tag.append(' ',badge);}
    const verdict=App.state.mastery[currentChId]?.[question.practiceKey];
    if(verdict){const badge=document.createElement('span');badge.className='quiz-previous '+verdict;badge.textContent=verdict==='right'?' ✓ 上次已会':' ✗ 上次不会';tag.append(badge);}
    const body=document.getElementById('quiz-question');body.innerHTML=StudyMarkdown.parse(question.question||'（题目缺失）');renderMath(body);
    answer.innerHTML=StudyMarkdown.parse(question.answer||'');
    revealButton.textContent=question.isExample?'查看完整解析':question.isAI?'查看 AI 解析':'显示答案';
    remember(revealed);renderOverview(items,true);if(revealed)reveal();
  }
  function reveal() {
    const chapter=App.state.chapters[currentChId], question=chapter&&getItems(chapter)[order[currentIdx]];
    if(!question)return;
    document.getElementById('quiz-answer').hidden=false;document.getElementById('quiz-judge').hidden=false;document.getElementById('quiz-reveal').disabled=true;
    renderMath(document.getElementById('quiz-answer'));
    const judge=document.getElementById('quiz-judge');let button=judge.querySelector('[data-act="ai-explain"]');
    if(!button){button=document.createElement('button');button.type='button';button.dataset.act='ai-explain';button.className='judge-btn quiz-explain-button';button.textContent='🤖 AI 讲解';judge.appendChild(button);}
    button.onclick=()=>global.AIView?.explainQuestion(currentChId,question);
    const host=document.getElementById('quiz-discussion');
    if(!discussion && global.AIView?.mountQuestionChat){host.hidden=false;discussion=AIView.mountQuestionChat(host,currentChId,question);}
    remember(true);
  }
  function judge(verdict) {
    if(document.getElementById('quiz-answer').hidden)return;
    const chapter=App.state.chapters[currentChId], question=chapter&&getItems(chapter)[order[currentIdx]];
    if(!question)return;
    const key=question.practiceKey;(App.state.mastery[currentChId]||={})[key]=verdict;
    App.state.mistakes=App.state.mistakes.filter(item=>!(item.chId===currentChId&&(item.key||`q-${item.qIdx}`)===key));
    if(verdict==='wrong')App.state.mistakes.unshift({chId:currentChId,qIdx:question.sourceIndex,key,title:question.title,ts:Date.now(),mode:question.practiceMode});
    App.state.mistakes=App.state.mistakes.slice(0,100);App.persist();renderSidebar();renderOverview(getItems(chapter));
    App.showToast(verdict==='right'?'✓ 已记录':'✗ 已加入错题');clearTimeout(judgeTimer);
    judgeTimer=setTimeout(()=>{if(App.currentView==='practice')navigate(1);},350);
  }
  function navigate(delta){if(order.length){currentIdx=(currentIdx+delta+order.length)%order.length;renderQuestion();}}
  function toggleShuffle(){
    const questionIndex=order[currentIdx];shuffled=!shuffled;
    order=getItems(App.state.chapters[currentChId]).map((_,index)=>index);
    if(shuffled)for(let i=order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
    currentIdx=Math.max(0,order.indexOf(questionIndex));document.getElementById('quiz-shuffle').classList.toggle('active',shuffled);renderQuestion();
  }
  function switchMode(next){if(mode!==next){mode=next;selectChapter(currentChId);}}
  function renderMath(element){global.renderMathInElement?.(element,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:false,strict:'ignore'});}
  QuizView.bind=function(){
    document.getElementById('quiz-reveal').onclick=reveal;document.getElementById('quiz-prev').onclick=()=>navigate(-1);document.getElementById('quiz-next').onclick=()=>navigate(1);document.getElementById('quiz-shuffle').onclick=toggleShuffle;
    for(const value of modes)document.getElementById('quiz-mode-'+value).onclick=()=>switchMode(value);
    document.querySelectorAll('#quiz-judge [data-judge]').forEach(button=>button.onclick=()=>judge(button.dataset.judge));
    document.querySelectorAll('[data-quiz-filter]').forEach(button=>button.onclick=()=>{
      overviewFilter=button.dataset.quizFilter;
      document.querySelectorAll('[data-quiz-filter]').forEach(item=>{item.classList.toggle('active',item===button);item.setAttribute('aria-pressed',String(item===button));});renderOverview(getItems(App.state.chapters[currentChId]));
    });
    document.getElementById('quiz-overview-search').oninput=event=>{overviewSearch=event.target.value.trim().toLowerCase();renderOverview(getItems(App.state.chapters[currentChId]));};
    document.addEventListener('keydown',event=>{
      if(event.defaultPrevented||event.target.closest('input,textarea,select,button,a,dialog,[role="button"],[contenteditable="true"]')||document.querySelector('.modal-overlay'))return;
      if(!document.getElementById('view-practice').classList.contains('active'))return;
      if(event.key===' '){event.preventDefault();reveal();}else if(event.key==='ArrowRight'||event.key==='d')navigate(1);else if(event.key==='ArrowLeft'||event.key==='a')navigate(-1);else if(event.key==='j')judge('right');else if(event.key==='k')judge('wrong');
    });
  };
  global.QuizView=QuizView;
})(window);
