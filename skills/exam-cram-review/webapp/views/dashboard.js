/* ==============================================================
 * views/dashboard.js - 仪表盘
 * ============================================================== */

(function (global) {
  'use strict';

  const DashboardView = {};

  DashboardView.render = function () {
    const chapters = App.state.chapters;
    if (!chapters) return;

    const stats = AppStorage.computeGlobalStats(App.state, chapters);
    document.getElementById('stat-chapters').textContent = stats.chapterCount;
    document.getElementById('stat-questions').textContent = stats.questionCount;
    document.getElementById('stat-correct').textContent = stats.correctRate + '%';
    document.getElementById('stat-weak').textContent = stats.weakest;
    const bankMount = document.getElementById('question-bank-progress');
    bankMount.replaceChildren();
    for (const [mode,label] of [['quiz','自测题'],['example','例题练习'],['ai','AI 题']]) {
      const bank = AppStorage.computeGlobalStats(App.state,chapters,mode);
      const row = document.createElement('div');row.className='question-bank-progress-row';row.dataset.mode=mode;
      const name = document.createElement('strong');name.textContent=label;
      const detail = document.createElement('span');
      detail.textContent=`已练 ${bank.progressTouched} / ${bank.progressTotal} · 会 ${bank.right} · 不会 ${bank.wrong} · 未做 ${bank.untouched}`;
      row.append(name,detail);bankMount.appendChild(row);
    }

    // 章节掌握度列表
    const mountMast = document.getElementById('chapter-mastery');
    mountMast.innerHTML = '';
    const sorted = Object.values(chapters).sort((a, b) => a.number - b.number);
    for (const c of sorted) {
      const m = AppStorage.computeMastery(App.state, c);
      const pct = Math.round(m.rate * 100);
      const hasKeypoints = c.keypoints && c.keypoints.length > 0;
      const row = document.createElement('div');
      row.className = 'mastery-row';
      row.innerHTML = `
        <span class="mastery-name">${c.name} ${'★'.repeat(c.star)}</span>
        <div class="mastery-bar"><div class="mastery-fill ${m.level}" style="width:${pct}%"></div></div>
        <span class="mastery-pct">${m.right + m.wrong > 0 ? pct + '%' : '—'}</span>
        ${hasKeypoints ? '<button class="row-edit row-expand" title="展开考点预览">▸</button>' : ''}
        <button class="row-edit" title="在编辑器中打开">📝</button>
      `;
      row.style.cursor = 'pointer';

      // 考点预览展开区
      if (hasKeypoints) {
        const preview = document.createElement('div');
        preview.className = 'mastery-preview';
        preview.hidden = true;
        const top3 = c.keypoints.slice(0, 3);
        preview.innerHTML = top3.map(kp => {
          const stars = '★'.repeat(kp.star || 3);
          const bodySnippet = (kp.body || '').replace(/\n/g, ' ').slice(0, 80);
          return `<div class="preview-item">
            <span class="preview-star">${stars}</span>
            <span class="preview-title">${kp.title}</span>
            <span class="preview-snippet">${bodySnippet}${(kp.body || '').length > 80 ? '...' : ''}</span>
          </div>`;
        }).join('') + `<div class="preview-more" data-ch-id="${c.id}">查看全部 ${c.keypoints.length} 个考点 →</div>`;

        preview.querySelector('.preview-more').onclick = (e) => {
          e.stopPropagation();
          if (window.KnowledgeView) {
            App.switchView('knowledge');
            KnowledgeView.render(c.id);
          }
        };

        const expandBtn = row.querySelector('.row-expand');
        expandBtn.onclick = (e) => {
          e.stopPropagation();
          const isHidden = preview.hidden;
          preview.hidden = !isHidden;
          expandBtn.textContent = isHidden ? '▾' : '▸';
        };

        const wrapper = document.createElement('div');
        wrapper.className = 'mastery-row-wrapper';
        wrapper.appendChild(row);
        wrapper.appendChild(preview);
        mountMast.appendChild(wrapper);
      } else {
        mountMast.appendChild(row);
      }

      row.onclick = (e) => {
        if (e.target.classList.contains('row-edit')) {
          if (e.target.classList.contains('row-expand')) return;
          e.stopPropagation();
          App.openInEditor(c.id);
        } else {
          App.openQuizForChapter(c.id);
        }
      };
    }

    // 最近错题
    const mountMis = document.getElementById('recent-mistakes');
    mountMis.innerHTML = '';
    if (App.state.mistakes.length === 0) {
      mountMis.innerHTML = '<div class="mistake-item" style="color:var(--ink-fade)">暂无错题，开始练习吧～</div>';
    } else {
      for (const mis of App.state.mistakes.slice(0, 12)) {
        const ch = chapters[mis.chId];
        if (!ch) continue;
        const item = document.createElement('div');
        item.className = 'mistake-item';
        item.style.display = 'flex';
        item.style.alignItems = 'center';
        item.style.gap = '10px';
        item.innerHTML = `
          <span class="chapter">${ch.name}</span>
          <span style="flex:1;">${mis.title || '(无标题)'}</span>
          <button class="row-edit" data-act="open" title="重做此题">▶️</button>
          <button class="row-edit" data-act="explain" title="让 AI 讲解此题">🤖</button>
        `;
        item.querySelector('[data-act="open"]').onclick = (e) => {
          e.stopPropagation();
          App.openQuizForChapter(mis.chId, mis.qIdx, mis.mode || 'quiz', mis.key);
        };
        item.querySelector('[data-act="explain"]').onclick = (e) => {
          e.stopPropagation();
          if (window.AIView && AIView.explainMistake) {
            AIView.explainMistake(mis.chId, mis.qIdx, mis.mode || 'quiz', mis.key);
          } else {
            App.showToast('AI 讲解功能未加载');
          }
        };
        mountMis.appendChild(item);
      }
    }
  };

  global.DashboardView = DashboardView;
})(window);
