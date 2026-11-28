/* AI explanations and reading conversations. Kept outside the large app state. */
(function (global) {
  'use strict';
  const entries = new Map();
  let database;

  function db() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('exam-cram-review.ai-study.v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('records', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('本地记录库暂时被其他窗口占用'));
    }).catch(error => { database = null; throw error; });
    return database;
  }

  async function read(id) {
    const connection = await db();
    return new Promise((resolve, reject) => {
      const request = connection.transaction('records').objectStore('records').get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function notify(entry) { entry.listeners.forEach(listener => listener(entry)); }

  function save(entry) {
    const snapshot = JSON.parse(JSON.stringify(entry.record));
    entry.writes = entry.writes.then(async () => {
      try {
        const connection = await db();
        await new Promise((resolve, reject) => {
          const tx = connection.transaction('records', 'readwrite');
          tx.objectStore('records').put(snapshot);
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('本地保存中断'));
        });
        entry.durable = true;
        entry.storageError = '';
      } catch (error) {
        entry.durable = false;
        entry.storageError = '未能写入本地，请导出留存';
      }
      notify(entry);
    });
    return entry.writes;
  }

  async function open(meta) {
    const identity = JSON.stringify([1, meta.vault, meta.kind, meta.identity]);
    const id = global.crypto?.subtle
      ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))), b => b.toString(16).padStart(2, '0')).join('')
      : identity;
    if (!entries.has(id)) {
      entries.set(id, (async () => {
        let record, storageError = '';
        try { record = await read(id); }
        catch (error) { storageError = '本地保存暂不可用，可导出留存'; }
        return { record: record || { id, meta, turns: [], draft: null, updatedAt: Date.now() },
          durable: !!record, storageError, error: '', running: false,
          listeners: new Set(), writes: Promise.resolve(), done: Promise.resolve() };
      })());
    }
    return entries.get(id);
  }

  function subscribe(entry, listener) {
    entry.listeners.add(listener);
    listener(entry);
    return () => entry.listeners.delete(listener);
  }

  // A job belongs to the record, so closing a view never discards a paid response.
  function run(entry, messages, question, replaceLast = false) {
    if (entry.running) return entry.done;
    entry.running = true;
    entry.error = '';
    entry.record.draft = { question, answer: '', replaceLast };
    entry.record.updatedAt = Date.now();
    let timer = null, finishing = false;
    let complete;
    entry.done = new Promise(resolve => { complete = resolve; });
    save(entry);
    notify(entry);

    const finish = async (answer, error) => {
      if (finishing) return;
      finishing = true;
      clearTimeout(timer);
      if (!error && !String(answer || '').trim()) error = new Error('AI 没有返回讲解，请点“重新生成”重试');
      if (error) {
        entry.error = error.message || '请求失败';
        // Keep the previous complete answer when a regeneration fails.
        entry.record.draft.error = entry.error;
      } else {
        if (replaceLast) entry.record.turns.pop();
        entry.record.turns.push({ question, answer, createdAt: Date.now() });
        entry.record.draft = null;
      }
      entry.record.updatedAt = Date.now();
      await save(entry);
      entry.running = false;
      notify(entry);
      complete(entry);
    };

    try {
      Promise.resolve(AIClient.streamChat(messages, (delta, full) => {
        if (finishing) return;
        entry.record.draft.answer = full;
        entry.record.updatedAt = Date.now();
        if (timer === null) timer = setTimeout(() => { timer = null; save(entry); }, 750);
        notify(entry);
      }, full => { finish(full); }, error => { finish('', error); })).catch(error => finish('', error));
    } catch (error) { finish('', error); }
    return entry.done;
  }

  async function history(vault, kind) {
    let records = [];
    try {
      const connection = await db();
      records = await new Promise((resolve, reject) => {
        const request = connection.transaction('records').objectStore('records').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch (error) { /* Session entries remain readable when IndexedDB is unavailable. */ }
    const combined = new Map(records.map(record => [record.id, record]));
    for (const pending of entries.values()) {
      const entry = await pending;
      if (entry.record.turns.length || entry.record.draft) combined.set(entry.record.id, entry.record);
    }
    return [...combined.values()].filter(record => record.meta.vault === vault && (!kind || record.meta.kind === kind))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function status(entry) {
    if (entry.running) return '正在生成 · 关闭窗口后仍会保存';
    if (entry.storageError) return entry.storageError;
    if (entry.record.draft) return entry.durable ? '已保存未完成的讲解 · 点击重新生成可重试' : '讲解未完成';
    if (entry.record.turns.length) return entry.durable ? '已保存在此浏览器 · 再次打开不重复请求' : '仅本次可用，请导出留存';
    return '发送后自动保存讲解';
  }

  function renderMarkdown(element, text) {
    const template = document.createElement('template');
    template.innerHTML = StudyMarkdown.parse(text || '');
    template.content.querySelectorAll('script,style,iframe,object,embed,form,input,button,link,meta').forEach(node => node.remove());
    template.content.querySelectorAll('*').forEach(node => {
      for (const attr of [...node.attributes]) {
        if (/^on/i.test(attr.name) || attr.name === 'srcdoc' ||
            (/^(href|src|xlink:href)$/i.test(attr.name) && /^(javascript|vbscript|data:text\/html):/i.test(attr.value.replace(/[\s\u0000-\u001f]/g, '')))) node.removeAttribute(attr.name);
      }
    });
    element.replaceChildren(template.content);
    if (global.renderMathInElement) renderMathInElement(element, {
      delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }],
      throwOnError: false, strict: 'ignore'
    });
  }

  function exportRecord(entry) {
    const { meta, turns, draft } = entry.record;
    const lines = [`# ${meta.title || 'AI 学习讲解'}`, '', `保存时间：${new Date(entry.record.updatedAt).toLocaleString()}`, ''];
    if (meta.quote) lines.push('## 阅读原文', '', meta.quote, '');
    if (meta.reference) lines.push('## 题库答案', '', meta.reference, '');
    turns.forEach(turn => lines.push('## ' + turn.question, '', turn.answer, ''));
    if (draft) lines.push('## 未完成：' + draft.question, '', draft.answer || '（未收到正文）', '');
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = (meta.title || 'AI学习讲解').replace(/[\\/:*?"<>|]/g, '_').slice(0, 70) + '.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function textForPrompt(value) {
    // Illustration-only revisions must not invalidate an already paid explanation.
    return String(value || '')
      .replace(/\n\n\*\*题干配图：[^\n]*\*\*\n\n!\[[^\]]*\]\(#figure=[A-Za-z0-9_-]+\)/g, '')
      .replace(/\n\n\*\*图解：[^\n]*\*\*\n\n!\[[^\]]*\]\(#figure=[A-Za-z0-9_-]+\)\n\n> \*\*读图顺序\*\*：[^\n]*/g, '')
      .replace(/\n\n\*\*对照原题图\*\*\n\n!\[[^\]]*\]\(#figure=original-[A-Za-z0-9_-]+\)(?:\n\n!\[[^\]]*\]\(#figure=original-[A-Za-z0-9_-]+\))*\n/g, '');
  }

  global.AIStudy = { open, subscribe, run, history, status, renderMarkdown, exportRecord, textForPrompt };
})(window);
