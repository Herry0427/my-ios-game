/**
 * 听书：粘贴超长文本，默认整篇连读；点「拆成段落」才分段。系统语音可选音色。
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'arcade_listenbook_v3';
  var SEGMENT_MAX = 1400;
  var UTTERANCE_MAX = 320;
  var MERGE_MIN = 80;
  var PREVIEW_CHARS = 10;
  var DECOR_LINE = /^[\s=\-*_—－]{3,}$/;
  var CHAPTER_RE = /^第[一二三四五六七八九十百零0-9]+章/;
  var LOOP_MODES = ['one', 'list'];
  var LOOP_LABEL = { one: '循环：单条', list: '循环：列表' };
  var RATES = [0.85, 0.95, 1, 1.1];
  var RATE_LABEL = { '0.85': '语速：慢', '0.95': '语速：稍慢', '1': '语速：常速', '1.1': '语速：稍快' };
  var SAMPLE_LINE = '这是当前音色。用于朗读备考资料，口齿会更清楚一些。';

  var state = {
    text: '',
    items: [],
    currentId: '',
    segments: [],
    splitOn: false,
    index: 0,
    utterIndex: 0,
    playing: false,
    paused: false,
    loop: 'one',
    rate: 1,
    voiceURI: '',
    lyricsOn: true,
    bound: false
  };
  var speakGen = 0;
  var keepTimer = null;
  var persistTimer = null;
  var textTimer = null;
  var accountOwner = '';
  var pendingItems = {};
  var syncPromise = null;
  var syncTimer = null;
  var refreshTimer = null;

  function ownerKey() {
    return global.getReceiptOwnerKey ? String(global.getReceiptOwnerKey() || '').trim() : '';
  }

  function accountStorageKey(owner) {
    return STORAGE_KEY + '_account_' + encodeURIComponent(owner);
  }

  function cloudStatus(message) {
    var hint = el('lb-cloud-status');
    if (hint) hint.textContent = message;
  }

  function validItems(items) {
    return (Array.isArray(items) ? items : []).filter(function (item) {
      return item && /^[a-zA-Z0-9_-]+$/.test(item.id) && typeof item.text === 'string' && item.text.trim();
    }).map(function (item) {
      return { id: item.id, text: item.text, title: String(item.title || ''), category: String(item.category || '') };
    });
  }

  function persistAccount() {
    if (!accountOwner) return;
    try {
      localStorage.setItem(accountStorageKey(accountOwner), JSON.stringify({
        items: state.items, pending: pendingItems,
        currentId: state.currentId, loop: state.loop, rate: state.rate,
        voiceURI: state.voiceURI, splitOn: state.splitOn, lyricsOn: state.lyricsOn, index: state.index
      }));
    } catch (e) {
      cloudStatus('本机存储失败，请保持页面打开并点击同步重试');
    }
  }

  function switchAccount() {
    var owner = ownerKey();
    if (owner === accountOwner) return;
    if (accountOwner) persistAccount();
    stopSpeak();
    accountOwner = owner;
    pendingItems = {};
    state.items = [];
    state.text = '';
    state.currentId = '';
    state.segments = [];
    state.index = 0;
    state.utterIndex = 0;
    state.splitOn = false;
    state.loop = 'one';
    state.rate = 1;
    state.voiceURI = '';
    state.lyricsOn = true;
    if (el('lb-input')) el('lb-input').value = '';
    loadStore();
    cloudStatus(owner ? '正在同步文本…' : '请登录后同步文本');
  }

  function queueItem(item, deleted) {
    if (!accountOwner || accountOwner !== ownerKey()) return;
    pendingItems[item.id] = { id: item.id, text: deleted ? '' : item.text, deleted: !!deleted };
    persistAccount();
    cloudStatus('文本待同步；本机副本已保留');
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncCloud, 250);
  }

  async function syncCloud() {
    switchAccount();
    if (!accountOwner) return;
    if (syncPromise) {
      await syncPromise;
      return syncCloud();
    }
    var owner = accountOwner;
    var client = global.getSb ? global.getSb() : null;
    if (!client) { cloudStatus('云端未连接；本机副本保留，联网后重试'); return; }
    cloudStatus('正在同步文本…');
    syncPromise = (async function () {
      try {
        var sent = Object.keys(pendingItems).map(function (id) { return pendingItems[id]; });
        for (var i = 0; i < sent.length; i++) {
          var operation = sent[i];
          if (owner !== ownerKey() || owner !== accountOwner) return;
          var row = { user_id: owner, id: operation.id, text: operation.text, deleted: operation.deleted };
          var saved = await client.from('listenbook_items').upsert(row, {
            onConflict: 'user_id,id', ignoreDuplicates: !operation.deleted
          });
          if (saved.error) throw saved.error;
          if (owner !== ownerKey() || owner !== accountOwner) return;
          if (pendingItems[operation.id] === operation) delete pendingItems[operation.id];
          persistAccount();
        }
        var rows = [];
        var offset = 0;
        while (true) {
          var result = await client.from('listenbook_items').select('id,text,title,category,deleted,created_at')
            .eq('user_id', owner).order('created_at').order('id').range(offset, offset + 499);
          if (result.error) throw result.error;
          rows = rows.concat(result.data || []);
          if (!result.data || result.data.length < 500) break;
          offset += 500;
        }
        if (owner !== ownerKey() || owner !== accountOwner) return;
        var merged = validItems(rows.filter(function (row) { return !row.deleted; }));
        Object.keys(pendingItems).forEach(function (id) {
          merged = merged.filter(function (item) { return item.id !== id; });
          if (!pendingItems[id].deleted) merged.push({ id: id, text: pendingItems[id].text });
        });
        merged.sort(function (a, b) {
          var grades = ['三年级数学', '四年级数学', '五年级数学', '六年级数学'];
          var ai = grades.indexOf(a.category);
          var bi = grades.indexOf(b.category);
          if (ai !== bi) return ai - bi;
          if (ai >= 0) return String(a.title).localeCompare(String(b.title), 'zh-CN', { numeric: true });
          return 0;
        });
        var oldText = state.text;
        state.items = merged;
        if (!currentItem()) state.currentId = state.items.length ? state.items[0].id : '';
        state.text = currentItem() ? currentItem().text : '';
        if (oldText !== state.text) {
          stopSpeak();
          state.index = 0;
          state.utterIndex = 0;
          state.segments = state.splitOn ? splitIntoSegments(state.text) : [];
        }
        persistAccount();
        renderAll();
        cloudStatus(Object.keys(pendingItems).length ? '文本待同步；本机副本已保留' : '文本已同步到云端 · 朗读使用本机语音');
      } catch (e) {
        console.warn('[listenbook sync]', e);
        if (owner === accountOwner && owner === ownerKey()) cloudStatus('云端同步失败；本机副本保留，点击同步重试');
      }
    })();
    try { await syncPromise; } finally { syncPromise = null; }
  }

  function importLegacy() {
    switchAccount();
    if (!accountOwner) return;
    if (!global.confirm('将此浏览器旧听书文本导入当前昵称「' + accountOwner + '」的云端列表？请确认这些内容属于此账号。')) return;
    try {
      var claimed = localStorage.getItem(STORAGE_KEY + '_claimed');
      if (claimed && claimed !== accountOwner) { cloudStatus('旧文本已归属其他账号，不能重复认领'); return; }
      var raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('arcade_listenbook_v2') || localStorage.getItem('arcade_listenbook_v1');
      var legacy = raw ? JSON.parse(raw) : {};
      var items = legacy.items || (legacy.text ? [{ id: 'legacy_text', text: legacy.text }] : []);
      localStorage.setItem(STORAGE_KEY + '_claimed', accountOwner);
      validItems(items).forEach(function (item) {
        if (state.items.some(function (existing) { return existing.id === item.id; })) return;
        state.items.push(item);
        queueItem(item, false);
      });
      persistAccount();
      renderAll();
      syncCloud();
    } catch (e) { cloudStatus('导入失败；旧文本未删除，请重试'); }
  }

  function cleanForSpeech(text) {
    var lines = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n');
    var out = [];
    var i;
    var s;
    for (i = 0; i < lines.length; i++) {
      s = lines[i].replace(/\s+$/g, '');
      if (DECOR_LINE.test(s)) continue;
      out.push(s);
    }
    return out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/★/g, '星标')
      .replace(/^\s+|\s+$/g, '');
  }

  function textForSpeak(text) {
    var t = cleanForSpeech(text);
    if (!t) return '';
    t = t.replace(/\n{2,}/g, '。');
    t = t.replace(/\n/g, '，');
    t = t.replace(/[，。]{2,}/g, '。');
    t = t.replace(/^[，。]+|[，。]+$/g, '');
    return t;
  }

  function isChapterTitle(line) {
    var t = String(line || '').replace(/^\s+|\s+$/g, '');
    if (!t || t.length > 48) return false;
    if (CHAPTER_RE.test(t)) return true;
    if (/^附录/.test(t)) return true;
    return false;
  }

  function shortTitle(title, fallback) {
    var t = String(title || '')
      .replace(/\s+/g, '')
      .replace(/【|】/g, '');
    if (!t) return fallback || '段落';
    return t.length > 22 ? t.slice(0, 22) : t;
  }

  var PUNCT_ONE = /[。！？；;!?\n，,、：:]/;

  function splitKeepPunct(text) {
    var raw = String(text || '').split(/([。！？；;!?\n，,、：:])/);
    var out = [];
    var i;
    var p;
    for (i = 0; i < raw.length; i++) {
      p = raw[i];
      if (!p) continue;
      if (PUNCT_ONE.test(p) && p.length === 1 && out.length) out[out.length - 1] += p;
      else out.push(p);
    }
    return out.length ? out : [String(text || '')];
  }

  function splitLongBlock(text, maxChars) {
    var segs = [];
    var parts;
    var buf = '';
    var i;
    var p;
    if (!text) return [];
    if (text.length <= maxChars) return [text];
    parts = splitKeepPunct(text);
    for (i = 0; i < parts.length; i++) {
      p = parts[i];
      if (!p) continue;
      if (p.length > maxChars) {
        if (buf) {
          segs.push(buf);
          buf = '';
        }
        segs.push.apply(segs, hardSlice(p, maxChars));
        continue;
      }
      if (buf && buf.length + p.length > maxChars) {
        segs.push(buf);
        buf = p;
      } else {
        buf += p;
      }
    }
    if (buf) segs.push(buf);
    return segs;
  }

  function hardSlice(text, maxChars) {
    var out = [];
    var i;
    for (i = 0; i < text.length; i += maxChars) out.push(text.slice(i, i + maxChars));
    return out;
  }

  function packBodies(bodies, maxChars) {
    var packed = [];
    var buf = '';
    var i;
    var b;
    var bits;
    var j;
    function flush() {
      if (buf) packed.push(buf);
      buf = '';
    }
    for (i = 0; i < bodies.length; i++) {
      b = bodies[i];
      if (!b) continue;
      if (b.length > maxChars) {
        flush();
        bits = splitLongBlock(b, maxChars);
        for (j = 0; j < bits.length; j++) packed.push(bits[j]);
        continue;
      }
      if (buf && buf.length + 1 + b.length > maxChars) {
        flush();
        buf = b;
      } else {
        buf = buf ? buf + '\n' + b : b;
      }
    }
    flush();
    return packed;
  }

  function splitChapterBlocks(text) {
    var lines = String(text || '').split('\n');
    var starts = [];
    var parts = [];
    var i;
    var n;
    var j;
    var title;
    var body;
    var head;
    for (i = 0; i < lines.length; i++) {
      if (isChapterTitle(lines[i])) starts.push(i);
    }
    if (!starts.length) {
      return [{ title: '全文', body: text }];
    }
    if (starts[0] > 0) {
      head = lines.slice(0, starts[0]).join('\n').replace(/^\s+|\s+$/g, '');
      if (head) parts.push({ title: '前言', body: head });
    }
    for (n = 0; n < starts.length; n++) {
      i = starts[n];
      j = n + 1 < starts.length ? starts[n + 1] : lines.length;
      title = lines[i].replace(/^\s+|\s+$/g, '');
      body = lines.slice(i, j).join('\n').replace(/^\s+|\s+$/g, '');
      if (body) parts.push({ title: shortTitle(title, '章节'), body: body });
    }
    return parts.length ? parts : [{ title: '全文', body: text }];
  }

  function splitIntoSegments(text, maxChars) {
    var cap = maxChars == null ? SEGMENT_MAX : maxChars;
    var cleaned = cleanForSpeech(text);
    var chapters;
    var out = [];
    var c;
    var packed;
    var i;
    var title;
    var spoken;
    if (!cleaned) return [];
    chapters = splitChapterBlocks(cleaned);
    for (c = 0; c < chapters.length; c++) {
      packed = packBodies(
        chapters[c].body.split(/\n+/).map(function (s) {
          return s.replace(/^\s+|\s+$/g, '');
        }).filter(Boolean),
        cap
      );
      if (!packed.length) continue;
      title = chapters[c].title;
      if (packed.length === 1) {
        spoken = textForSpeak(packed[0]);
        out.push({
          title: title,
          body: spoken,
          charCount: spoken.length
        });
      } else {
        for (i = 0; i < packed.length; i++) {
          spoken = textForSpeak(packed[i]);
          out.push({
            title: title + '（' + (i + 1) + '/' + packed.length + '）',
            body: spoken,
            charCount: spoken.length
          });
        }
      }
    }
    mergeTinyTail(out, cap);
    return out;
  }

  function mergeTinyTail(segs, maxChars) {
    var last;
    var prev;
    if (segs.length < 2) return;
    last = segs[segs.length - 1];
    prev = segs[segs.length - 2];
    if (last.charCount >= MERGE_MIN) return;
    if (prev.charCount + last.charCount + 1 > maxChars) return;
    prev.body += last.body;
    prev.charCount = prev.charCount + last.charCount;
    segs.pop();
  }

  function splitIntoUtterances(text, maxChars) {
    var cap = maxChars == null ? UTTERANCE_MAX : maxChars;
    var t = String(text || '').replace(/^\s+|\s+$/g, '');
    var parts;
    var out = [];
    var i;
    var p;
    var bits;
    var j;
    if (!t) return [];
    parts = splitKeepPunct(t);
    for (i = 0; i < parts.length; i++) {
      p = String(parts[i] || '').replace(/^\s+|\s+$/g, '');
      if (!p) continue;
      if (p.length <= cap) {
        out.push(p);
        continue;
      }
      bits = hardSlice(p, cap);
      for (j = 0; j < bits.length; j++) out.push(bits[j]);
    }
    return out;
  }

  function lyricWindow(lines, idx) {
    var list = lines || [];
    var i = idx == null ? 0 : idx;
    if (i < 0) i = 0;
    if (list.length && i >= list.length) i = list.length - 1;
    return {
      prev: i > 0 ? list[i - 1] : '',
      cur: list[i] || '',
      next: i + 1 < list.length ? list[i + 1] : ''
    };
  }

  function previewText(text) {
    var t = String(text || '').replace(/\s+/g, '');
    if (!t) return '';
    return t.length <= PREVIEW_CHARS ? t : t.slice(0, PREVIEW_CHARS);
  }

  function newItemId() {
    return 'lb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  }

  function currentItem() {
    var i;
    for (i = 0; i < state.items.length; i++) {
      if (state.items[i].id === state.currentId) return state.items[i];
    }
    return null;
  }

  function currentItemIndex() {
    var i;
    for (i = 0; i < state.items.length; i++) {
      if (state.items[i].id === state.currentId) return i;
    }
    return 0;
  }

  function addItem(text) {
    var body = String(text || '').replace(/^\s+|\s+$/g, '');
    var i;
    var item;
    if (!body) return null;
    for (i = 0; i < state.items.length; i++) {
      if (state.items[i].text === body) {
        state.currentId = state.items[i].id;
        return state.items[i];
      }
    }
    item = { id: newItemId(), text: body };
    state.items.push(item);
    state.currentId = item.id;
    queueItem(item, false);
    return item;
  }

  function nextListIndex(delta) {
    var n = state.items.length;
    var i;
    if (!n) return 0;
    i = currentItemIndex() + (delta || 1);
    return ((i % n) + n) % n;
  }

  function wholeSegment(text) {
    var body = textForSpeak(text);
    if (!body) return [];
    return [{ title: '全文', body: body, charCount: body.length }];
  }

  function activeSegments() {
    if (state.splitOn && state.segments.length) return state.segments;
    return wholeSegment(state.text);
  }

  function scoreVoice(v) {
    var n = (String(v && v.name || '') + ' ' + String(v && v.lang || '')).toLowerCase();
    var s = 0;
    if (!n.replace(/\s/g, '')) return -999;
    if (!/zh|cmn|yue|chinese|中文|普通话|国语|粤|ting|meijia|sinji|nannan|tian/.test(n)) s -= 250;
    if (/compact/.test(n)) s -= 90;
    if (/ting-ting|tingting/.test(n) && !/enhanced|premium|siri/.test(n)) s -= 50;
    if (/enhanced|premium|neural|siri|质量/.test(n)) s += 120;
    if (/meijia|美佳|nannan|tian-tian|婷婷（增强|yu-shu/.test(n)) s += 55;
    if (/zh-cn|zh_cn|zh-hans|cmn-hans|普通话/.test(n)) s += 35;
    if (/zh-tw|zh-hk|yue|sinji|粤/.test(n)) s += 8;
    if (/male|男|yunxi|yunyang|liang|kangkang/.test(n)) s += 5;
    return s;
  }

  function listZhVoices() {
    var all;
    var i;
    var v;
    var n;
    var out = [];
    if (!ttsAvailable()) return [];
    all = window.speechSynthesis.getVoices() || [];
    for (i = 0; i < all.length; i++) {
      v = all[i];
      n = String(v.lang || '') + ' ' + String(v.name || '');
      if (!/zh|cmn|yue|chinese|中文|普通话|国语|粤|ting|meijia|sinji/i.test(n)) continue;
      out.push(v);
    }
    out.sort(function (a, b) {
      return scoreVoice(b) - scoreVoice(a);
    });
    return out;
  }

  function resolveVoice() {
    var list = listZhVoices();
    var i;
    if (!list.length) return null;
    if (state.voiceURI) {
      for (i = 0; i < list.length; i++) {
        if (list[i].voiceURI === state.voiceURI || list[i].name === state.voiceURI) return list[i];
      }
    }
    return list[0];
  }

  function loadStore() {
    try {
      var raw = accountOwner ? localStorage.getItem(accountStorageKey(accountOwner)) : null;
      if (!raw) return;
      var o = JSON.parse(raw);
      pendingItems = o.pending && typeof o.pending === 'object' ? o.pending : {};
      if (o && Array.isArray(o.items)) {
        state.items = validItems(o.items);
      } else if (o && typeof o.text === 'string' && o.text.replace(/^\s+|\s+$/g, '')) {
        state.items = [{ id: newItemId(), text: o.text }];
      }
      if (o && typeof o.currentId === 'string') state.currentId = o.currentId;
      if (!currentItem() && state.items.length) state.currentId = state.items[0].id;
      if (currentItem()) state.text = currentItem().text;
      if (o && LOOP_MODES.indexOf(o.loop) >= 0) state.loop = o.loop;
      if (o && o.loop === 'all') state.loop = 'list';
      if (o && RATES.indexOf(Number(o.rate)) >= 0) state.rate = Number(o.rate);
      if (o && typeof o.voiceURI === 'string') state.voiceURI = o.voiceURI;
      if (o && o.splitOn) state.splitOn = true;
      if (o && o.lyricsOn === false) state.lyricsOn = false;
      if (o && typeof o.index === 'number' && o.index >= 0) state.index = o.index;
    } catch (e) {}
  }

  function saveStore() {
    persistAccount();
  }

  function scheduleSave() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(saveStore, 400);
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setSourceText(text, opts) {
    var item;
    state.text = String(text || '');
    item = currentItem();
    if (item && !(opts && opts.keepItemText)) item.text = state.text;
    if (opts && opts.clearSplit) {
      state.splitOn = false;
      state.segments = [];
      state.index = 0;
    }
    if (state.splitOn) state.segments = splitIntoSegments(state.text);
    else state.segments = [];
    if (opts && opts.resetIndex) state.index = 0;
    if (state.index >= activeSegments().length) state.index = 0;
    state.utterIndex = 0;
    renderAll();
    scheduleSave();
  }

  function selectItem(id, opts) {
    var item;
    var i;
    for (i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) item = state.items[i];
    }
    if (!item) return;
    state.currentId = item.id;
    state.text = item.text;
    state.index = 0;
    state.utterIndex = 0;
    state.paused = false;
    if (state.splitOn) state.segments = splitIntoSegments(state.text);
    else state.segments = [];
    if (!(opts && opts.silent)) renderAll();
    saveStore();
  }

  function removeItem(id) {
    var item = state.items.filter(function (entry) { return entry.id === id; })[0];
    if (item) queueItem(item, true);
    var was = state.currentId === id;
    state.items = state.items.filter(function (it) {
      return it.id !== id;
    });
    if (was) {
      state.currentId = state.items.length ? state.items[0].id : '';
      state.text = currentItem() ? currentItem().text : '';
      state.index = 0;
      state.utterIndex = 0;
      state.paused = false;
      if (state.splitOn) state.segments = splitIntoSegments(state.text);
    }
    renderAll();
    saveStore();
  }

  function shortVoiceName(name) {
    var n = String(name || '')
      .replace(/\s*\(.*\)/g, '')
      .replace(/Enhanced|Premium|Compact|Neural/gi, '')
      .replace(/\s+/g, '');
    if (!n) return '音色';
    return n.length > 6 ? n.slice(0, 6) : n;
  }

  function voiceButtonLabel() {
    var v;
    if (!state.voiceURI) return '音色：自动';
    v = resolveVoice();
    return '音色：' + shortVoiceName(v && v.name);
  }

  function voicePickerLabel(v) {
    var n = String((v && v.name) || '音色').replace(/\s+/g, ' ');
    if (/compact/i.test(n)) n += ' · 可能发糊';
    else if (/enhanced|premium|neural/i.test(n)) n += ' · 更清晰';
    return n;
  }

  function fillVoicePicker() {
    var box = el('lb-voice-list');
    var list;
    var i;
    var btn;
    var uri;
    var cur;
    var hint;
    if (!box) return;
    box.innerHTML = '';
    list = listZhVoices();
    cur = state.voiceURI || '';
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-voice-opt' + (cur === '' ? ' lb-voice-opt--on' : '');
    btn.setAttribute('data-lb-voice', '');
    btn.textContent = '自动（优先清晰）';
    box.appendChild(btn);
    for (i = 0; i < list.length; i++) {
      uri = list[i].voiceURI || list[i].name || '';
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lb-voice-opt' + (uri === cur ? ' lb-voice-opt--on' : '');
      btn.setAttribute('data-lb-voice', uri);
      btn.textContent = voicePickerLabel(list[i]);
      box.appendChild(btn);
    }
    if (!list.length) {
      hint = document.createElement('p');
      hint.className = 'lb-voice-empty';
      hint.textContent = '未读到中文音色时，将用系统默认';
      box.appendChild(hint);
    }
  }

  function closeVoicePicker() {
    var m = el('lb-voice-modal');
    if (m) m.classList.remove('visible');
  }

  function openVoicePicker() {
    var m = el('lb-voice-modal');
    fillVoicePicker();
    if (m) m.classList.add('visible');
    if (ttsAvailable()) {
      try {
        window.speechSynthesis.getVoices();
      } catch (e) {}
    }
  }

  function previewVoice() {
    if (!ttsAvailable()) return;
    speakText(SAMPLE_LINE, function () {}, true);
  }

  function applyVoice(uri) {
    var wasPlaying = state.playing;
    state.voiceURI = uri || '';
    saveStore();
    closeVoicePicker();
    if (wasPlaying) pauseSpeak();
    else renderAll();
    previewVoice();
  }

  function updateVoiceButton() {
    var btn = el('lb-voice');
    if (btn) btn.textContent = voiceButtonLabel();
  }

  function doSplit() {
    state.splitOn = true;
    state.segments = splitIntoSegments(state.text);
    state.index = 0;
    state.utterIndex = 0;
    renderAll();
    saveStore();
  }

  function clearSplit() {
    state.splitOn = false;
    state.segments = [];
    state.index = 0;
    state.utterIndex = 0;
    renderAll();
    saveStore();
  }

  function renderAll() {
    var input = el('lb-input');
    var meta = el('lb-meta');
    var list = el('lb-list');
    var now = el('lb-now');
    var play = el('lb-play');
    var loopBtn = el('lb-loop');
    var rateBtn = el('lb-rate');
    var voiceBtn = el('lb-voice');
    var splitBtn = el('lb-split-btn');
    var screen = el('listenbook-screen');
    var segs = activeSegments();
    var i;
    var it;
    var html;
    var preview;
    if (screen) screen.classList.toggle('lb-has-list', state.items.length > 1);
    if (splitBtn) splitBtn.textContent = state.splitOn ? '改回整篇' : '拆成段落';
    if (meta) {
      if (!state.items.length && !state.text) meta.textContent = '粘贴一条后点加入列表，可保存多条；点某条即可朗读';
      else meta.textContent = '已保存 ' + state.items.length + ' 条 · 点预览即可朗读';
    }
    if (list) {
      html = '';
      for (i = 0; i < state.items.length; i++) {
        it = state.items[i];
        preview = previewText(it.text) || '（空）';
        html +=
          '<li class="lb-item' +
          (it.id === state.currentId ? ' lb-item--on' : '') +
          '" data-lb-id="' +
          it.id +
          '"><span class="lb-item-idx">' +
          (i + 1 < 10 ? '0' : '') +
          (i + 1) +
          '</span><span class="lb-item-main"><span class="lb-item-title"></span><span class="lb-item-len"></span></span><button type="button" class="lb-item-del" data-lb-del="' +
          it.id +
          '" aria-label="删除">×</button></li>';
      }
      list.innerHTML = html;
      for (i = 0; i < state.items.length; i++) {
        list.children[i].querySelector('.lb-item-title').textContent = state.items[i].title || previewText(state.items[i].text) || '（空）';
        list.children[i].querySelector('.lb-item-len').textContent =
          (state.items[i].category ? state.items[i].category + ' · ' : '') + state.items[i].text.length + ' 字';
      }
    }
    if (now) {
      now.textContent = !segs.length
        ? '先加入一条文本再播放'
        : ((state.playing ? '朗读中 · ' : state.paused ? '已暂停 · ' : '') +
            ((currentItem() && currentItem().title) || previewText(state.text) || segs[state.index].title));
    }
    if (play) play.textContent = state.playing ? '暂停' : '播放';
    if (loopBtn) loopBtn.textContent = LOOP_LABEL[state.loop] || LOOP_LABEL.one;
    if (rateBtn) rateBtn.textContent = RATE_LABEL[String(state.rate)] || '语速：常速';
    if (voiceBtn) voiceBtn.textContent = voiceButtonLabel();
    updateLyricToggle();
    updateLyrics();
  }

  function currentLyricLines() {
    var segs = activeSegments();
    if (!segs.length) return [];
    return splitIntoUtterances(segs[state.index] ? segs[state.index].body : '');
  }

  function updateLyricToggle() {
    var wrap = el('lb-lyric-wrap');
    var btn = el('lb-lyric-toggle');
    if (wrap) wrap.classList.toggle('lb-lyric-off', !state.lyricsOn);
    if (btn) btn.textContent = state.lyricsOn ? '文字：开' : '文字：关';
  }

  function updateLyrics() {
    var win;
    var lines;
    var prev = el('lb-lyric-prev');
    var cur = el('lb-lyric-cur');
    var next = el('lb-lyric-next');
    if (!prev || !cur || !next) return;
    lines = currentLyricLines();
    win = lyricWindow(lines, state.playing || state.paused ? state.utterIndex : 0);
    if (!lines.length) {
      prev.textContent = '';
      cur.textContent = '加入文本后，这里会跟着朗读滚三行';
      next.textContent = '';
      return;
    }
    prev.textContent = win.prev || ' ';
    cur.textContent = win.cur || ' ';
    next.textContent = win.next || ' ';
  }

  function toggleLyrics() {
    state.lyricsOn = !state.lyricsOn;
    saveStore();
    updateLyricToggle();
  }

  function updatePlayChrome() {
    var play = el('lb-play');
    if (play) play.textContent = state.playing ? '暂停' : '播放';
    updateLyrics();
  }

  function ttsAvailable() {
    return typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance;
  }

  function startKeepalive() {
    stopKeepalive();
    keepTimer = setInterval(function () {
      if (!state.playing || !ttsAvailable()) return;
      try {
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      } catch (e) {}
    }, 8000);
  }

  function stopKeepalive() {
    if (keepTimer) {
      clearInterval(keepTimer);
      keepTimer = null;
    }
  }

  function stopSpeak() {
    speakGen += 1;
    state.playing = false;
    state.paused = false;
    state.utterIndex = 0;
    stopKeepalive();
    if (ttsAvailable()) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
    renderAll();
  }

  function pauseSpeak() {
    speakGen += 1;
    state.playing = false;
    state.paused = true;
    stopKeepalive();
    if (ttsAvailable()) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
    renderAll();
  }

  function speakText(text, onDone, fresh) {
    var gen;
    var u;
    var voice;
    if (!ttsAvailable()) {
      if (onDone) onDone(new Error('no_tts'));
      return;
    }
    if (fresh) {
      speakGen += 1;
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
    gen = speakGen;
    setTimeout(function () {
      if (gen !== speakGen) return;
      u = new window.SpeechSynthesisUtterance(text);
      voice = resolveVoice();
      u.lang = (voice && voice.lang) || 'zh-CN';
      u.rate = state.rate;
      u.pitch = 1.04;
      u.volume = 1;
      if (voice) u.voice = voice;
      u.onend = function () {
        if (gen !== speakGen) return;
        if (onDone) onDone(null);
      };
      u.onerror = function (ev) {
        var et;
        if (gen !== speakGen) return;
        et = ev && ev.error;
        if (et === 'interrupted' || et === 'canceled') return;
        if (onDone) onDone(new Error(et === 'synthesis-unavailable' ? 'no_tts' : 'tts_error'));
      };
      try {
        window.speechSynthesis.resume();
      } catch (e2) {}
      window.speechSynthesis.speak(u);
    }, fresh ? 80 : 20);
  }

  function playUtterance(fresh) {
    var segs = activeSegments();
    var utters;
    var chunk;
    if (!segs.length) {
      stopSpeak();
      return;
    }
    if (state.index < 0) state.index = 0;
    if (state.index >= segs.length) state.index = 0;
    utters = splitIntoUtterances(segs[state.index].body);
    if (!utters.length) {
      advanceAfterSegment();
      return;
    }
    if (state.utterIndex >= utters.length) {
      advanceAfterSegment();
      return;
    }
    chunk = utters[state.utterIndex];
    state.playing = true;
    startKeepalive();
    updatePlayChrome();
    speakText(chunk, function (err) {
      if (!state.playing) return;
      if (err && err.message === 'no_tts') {
        stopSpeak();
        showTtsHint();
        return;
      }
      state.utterIndex += 1;
      playUtterance(false);
    }, fresh);
  }

  function advanceAfterSegment() {
    var segs = activeSegments();
    if (state.splitOn && state.index + 1 < segs.length) {
      state.index += 1;
      state.utterIndex = 0;
      playUtterance(false);
      return;
    }
    if (state.loop === 'one') {
      state.index = 0;
      state.utterIndex = 0;
      playUtterance(false);
      return;
    }
    if (state.loop === 'list' && state.items.length) {
      selectItem(state.items[nextListIndex(1)].id, { silent: true });
      state.index = 0;
      state.utterIndex = 0;
      playUtterance(false);
      return;
    }
    stopSpeak();
  }

  function showTtsHint() {
    var meta = el('lb-meta');
    if (meta) meta.textContent = '当前浏览器不支持朗读，请用 iPhone 自带 Safari 打开';
  }

  function ensureCurrentSaved() {
    var draft = el('lb-input') ? el('lb-input').value : '';
    if (String(draft || '').replace(/^\s+|\s+$/g, '')) {
      addItem(draft);
      if (el('lb-input')) el('lb-input').value = '';
    }
    if (currentItem()) state.text = currentItem().text;
  }

  function startPlay(opts) {
    var segs;
    ensureCurrentSaved();
    segs = activeSegments();
    if (!segs.length) return;
    if (!ttsAvailable()) {
      showTtsHint();
      return;
    }
    if (state.index < 0) state.index = 0;
    if (state.index >= segs.length) state.index = 0;
    if (!(opts && opts.resume)) state.utterIndex = 0;
    state.paused = false;
    state.playing = true;
    saveStore();
    playUtterance(true);
  }

  function togglePlay() {
    if (state.playing) {
      pauseSpeak();
      return;
    }
    startPlay({ resume: !!state.paused });
  }

  function goRel(delta) {
    if (state.items.length < 2) return;
    selectItem(state.items[nextListIndex(delta)].id);
    if (state.playing) startPlay();
  }

  function cycleLoop() {
    var i = LOOP_MODES.indexOf(state.loop);
    state.loop = LOOP_MODES[(i + 1) % LOOP_MODES.length];
    saveStore();
    renderAll();
  }

  function cycleRate() {
    var i = RATES.indexOf(state.rate);
    if (i < 0) i = 2;
    state.rate = RATES[(i + 1) % RATES.length];
    saveStore();
    renderAll();
    if (state.playing) startPlay({ resume: true });
  }

  function bindOnce() {
    var input;
    var list;
    if (state.bound) return;
    state.bound = true;
    if (el('lb-sync-btn')) el('lb-sync-btn').addEventListener('click', syncCloud);
    if (el('lb-import-btn')) el('lb-import-btn').addEventListener('click', importLegacy);
    global.addEventListener('online', function () { if (refreshTimer) syncCloud(); });
    document.addEventListener('visibilitychange', function () {
      if (refreshTimer && document.visibilityState === 'visible') syncCloud();
    });
    input = el('lb-input');
    if (el('lb-add-btn')) {
      el('lb-add-btn').addEventListener('click', function () {
        if (input) state.text = input.value || state.text;
        addItem(state.text);
        state.splitOn = false;
        state.segments = [];
        state.index = 0;
        if (input) input.value = '';
        renderAll();
        saveStore();
      });
    }
    if (el('lb-split-btn')) {
      el('lb-split-btn').addEventListener('click', function () {
        if (input) state.text = input.value || state.text;
        if (String(state.text || '').replace(/^\s+|\s+$/g, '')) addItem(state.text);
        if (state.splitOn) clearSplit();
        else doSplit();
      });
    }
    if (el('lb-clear-btn')) {
      el('lb-clear-btn').addEventListener('click', function () {
        stopSpeak();
        state.currentId = '';
        state.text = '';
        if (input) input.value = '';
        renderAll();
      });
    }
    if (el('lb-play')) el('lb-play').addEventListener('click', togglePlay);
    if (el('lb-prev')) el('lb-prev').addEventListener('click', function () { goRel(-1); });
    if (el('lb-next')) el('lb-next').addEventListener('click', function () { goRel(1); });
    if (el('lb-loop')) el('lb-loop').addEventListener('click', cycleLoop);
    if (el('lb-rate')) el('lb-rate').addEventListener('click', cycleRate);
    if (el('lb-voice')) el('lb-voice').addEventListener('click', openVoicePicker);
    if (el('lb-voice-cancel')) el('lb-voice-cancel').addEventListener('click', closeVoicePicker);
    if (el('lb-voice-modal')) {
      el('lb-voice-modal').addEventListener('click', function (e) {
        if (e.target === el('lb-voice-modal')) closeVoicePicker();
      });
    }
    if (el('lb-voice-list')) {
      el('lb-voice-list').addEventListener('click', function (e) {
        var btn = e.target.closest('[data-lb-voice]');
        if (!btn) return;
        applyVoice(btn.getAttribute('data-lb-voice'));
      });
    }
    if (el('lb-lyric-toggle')) el('lb-lyric-toggle').addEventListener('click', toggleLyrics);
    list = el('lb-list');
    if (list) {
      list.addEventListener('click', function (e) {
        var del = e.target.closest('[data-lb-del]');
        var row = e.target.closest('[data-lb-id]');
        var id;
        if (del) {
          e.preventDefault();
          e.stopPropagation();
          if (state.playing) stopSpeak();
          removeItem(del.getAttribute('data-lb-del'));
          return;
        }
        if (!row) return;
        id = row.getAttribute('data-lb-id');
        if (!id) return;
        selectItem(id);
        startPlay();
      });
    }
    if (ttsAvailable()) {
      try {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.addEventListener('voiceschanged', function () {
          updateVoiceButton();
          if (el('lb-voice-modal') && el('lb-voice-modal').classList.contains('visible')) fillVoicePicker();
        });
      } catch (e) {}
    }
  }

  function onEnter() {
    bindOnce();
    switchAccount();
    updateVoiceButton();
    setSourceText(state.text, { keepItemText: true });
    syncCloud();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      if (document.visibilityState !== 'hidden') syncCloud();
    }, 15000);
  }

  function onLeave() {
    closeVoicePicker();
    stopSpeak();
    clearInterval(refreshTimer);
    refreshTimer = null;
    if (state.bound) saveStore();
  }

  global.ListenbookModule = {
    onEnter: onEnter,
    onLeave: onLeave,
    bindOnce: bindOnce,
    _test: {
      cleanForSpeech: cleanForSpeech,
      textForSpeak: textForSpeak,
      isChapterTitle: isChapterTitle,
      splitIntoSegments: splitIntoSegments,
      splitIntoUtterances: splitIntoUtterances,
      splitChapterBlocks: splitChapterBlocks,
      wholeSegment: wholeSegment,
      previewText: previewText,
      addItem: addItem,
      nextListIndex: nextListIndex,
      scoreVoice: scoreVoice,
      splitKeepPunct: splitKeepPunct,
      lyricWindow: lyricWindow,
      PREVIEW_CHARS: PREVIEW_CHARS,
      SEGMENT_MAX: SEGMENT_MAX,
      UTTERANCE_MAX: UTTERANCE_MAX
    }
  };
})(typeof window !== 'undefined' ? window : global);
