(() => {
  'use strict';
  const entries = window.PUTONGHUA_ENTRIES;
  const find = id => document.getElementById(id);
  const grid = find('words');
  const status = find('status');
  const modeButton = find('mark-mode');
  const allButton = find('all');
  const markedButton = find('marked');
  const pager = find('pager');
  const pageSelect = find('page');
  const previous = find('prev');
  const next = find('next');
  if (!Array.isArray(entries) || entries.length !== 4100) {
    status.textContent = '字表加载失败，请刷新重试。';
    return;
  }

  const pageSize = 100;
  const key = 'arcade.putonghua.marked.v1';
  const readingsByCharacter = new Map(entries);
  const polyphones = window.PUTONGHUA_POLYPHONES || {};
  const extraReadings = window.PUTONGHUA_EXTRA_READINGS || {};
  const splitReadings = pinyin => pinyin.split('/').map(reading => reading.trim().normalize('NFC')).filter(Boolean);
  function characterReadings(character, pinyin) {
    const bySound = new Map((polyphones[character] || []).map(row => [row.pinyin.normalize('NFC'), row.examples || []]));
    const sounds = new Set([...splitReadings(pinyin), ...bySound.keys(), ...(extraReadings[character] || [])]);
    return Array.from(sounds, sound => ({ pinyin: sound, examples: bySound.get(sound) || [] }));
  }

  const categories = [
    ['sibilants', '平翘舌专项', 'z/c/s 与 zh/ch/sh', readings => readings.some(reading => /^(?:zh|ch|sh|[zcs](?!h))/.test(reading))],
    ['nasal-finals', '前后鼻音专项', 'in/ing · en/eng · an/ang', readings => readings.some(reading => /(?:in|en|an)g?$/.test(reading))],
    ['nl', '鼻边音专项', 'n 与 l 区分', readings => readings.some(reading => /^[nl]/.test(reading))],
    ['polyphones', '高频多音字', '一字多音辨析', (_, pinyin, character) => splitReadings(pinyin).length > 1 || (polyphones[character]?.length || 0) > 1],
    ['third-tone', '上声（三声）专项', '第三声读音训练', (_, pinyin) => pinyin.normalize('NFD').includes('\u030c')],
    ['all', '全部字库总表', '4,100 字完整音序表', () => true]
  ].map(([id, name, description, matches]) => ({
    id, name, description,
    words: entries.filter(([character, pinyin]) => matches(pinyin.toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').split('/').map(reading => reading.trim()), pinyin, character))
  }));
  let marks = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) marks = new Set(saved.filter(character => readingsByCharacter.has(character)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) find('storage-warning').hidden = false;
  }
  let editing = false;
  let markedOnly = false;
  let allPage = 0;
  let reviewPage = 0;
  let category = null;
  let notebookReview = false;
  let lastEntry = null;
  let reviewing = false;
  let reviewSource = null;
  let batch = [];
  const seen = new Set();
  const revealed = new Set();
  const batchSize = 20;
  const reviewToggle = find('review-toggle');
  const reviewAll = find('review-all');
  const reviewMarked = find('review-marked');
  const reviewNext = find('review-next');
  const hidePinyin = find('hide-pinyin');
  const heading = find('heading');
  const back = find('back');
  const notebook = find('review-notebook');
  const categoryList = find('categories');
  const detail = find('character-detail');
  const detailMark = find('detail-mark');
  let detailCharacter = null;
  const countMarks = words => words.filter(([character]) => marks.has(character)).length;
  const categoryIcons = {
    sibilants: 'M9 18h6 M12 22v-4 M5 10v2a7 7 0 0 0 14 0v-2 M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z',
    'nasal-finals': 'M2 12h2l3-6 5 12 5-12 3 6h2',
    nl: 'M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4',
    polyphones: 'M6 6h4 M6 18h4 M10 6c5 0 3 6 8 6h3 M10 18c5 0 3-6 8-6 M18 9l3 3-3 3',
    'third-tone': 'm3 8 8 8 10-10',
    all: 'M12 7v14M3 18V5a7 7 0 0 1 9 2 7 7 0 0 1 9-2v13a7 7 0 0 0-9 3 7 7 0 0 0-9-3z'
  };

  function makeIcon(path, className) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('class', className);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const stroke = document.createElementNS(namespace, 'path');
    stroke.setAttribute('d', path);
    svg.append(stroke);
    return svg;
  }

  function renderLobby() {
    find('notebook-count').textContent = String(marks.size);
    notebook.disabled = marks.size === 0;
    categoryList.replaceChildren(...categories.map(({ id, name, description, words }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'category';
      button.dataset.category = id;
      const icon = document.createElement('span');
      icon.className = 'category-icon';
      icon.append(makeIcon(categoryIcons[id], 'category-symbol'));
      const copy = document.createElement('span');
      copy.className = 'category-copy';
      const title = document.createElement('strong');
      title.textContent = name;
      const subtitle = document.createElement('small');
      subtitle.textContent = description;
      const count = document.createElement('small');
      count.className = 'category-count';
      const marked = countMarks(words);
      count.classList.toggle('has-marks', marked > 0);
      count.textContent = `已标记 ${marked} / ${words.length}`;
      copy.append(title, subtitle);
      button.append(icon, copy, count, makeIcon('m9 6 6 6-6 6', 'category-arrow'));
      return button;
    }));
  }

  function showMark(button, selected) {
    button.setAttribute('aria-pressed', String(selected));
  }

  function toggleMark(character) {
    if (marks.has(character)) marks.delete(character);
    else marks.add(character);
    try {
      localStorage.setItem(key, JSON.stringify([...marks]));
    } catch {
      find('storage-warning').hidden = false;
    }
  }

  function updateDetailMark() {
    const selected = marks.has(detailCharacter);
    showMark(detailMark, selected);
    detailMark.textContent = selected ? '取消标记生字' : '标记生字';
  }

  function exampleLabel({ word, pinyin }) {
    const label = document.createElement('span');
    label.className = 'example-label';
    const text = document.createElement('span');
    text.textContent = word;
    const sound = document.createElement('span');
    sound.className = 'example-pinyin';
    sound.textContent = pinyin;
    label.append(text, sound);
    return label;
  }

  function openDetail(character) {
    detailCharacter = character;
    find('detail-character').textContent = character;
    updateDetailMark();
    find('detail-readings').replaceChildren(...characterReadings(character, readingsByCharacter.get(character)).map(({ pinyin, examples }) => {
      const row = document.createElement('li');
      const sound = document.createElement('strong');
      sound.textContent = pinyin;
      row.append(sound);
      if (examples.length) {
        const list = document.createElement('span');
        list.className = 'detail-examples';
        list.append(...examples.map(exampleLabel));
        row.append(list);
      }
      return row;
    }));
    detail.showModal();
  }

  find('detail-close').addEventListener('click', () => detail.close());
  detail.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    detail.close();
  });
  detail.addEventListener('click', event => {
    if (event.target === detail) detail.close();
  });
  detail.addEventListener('close', () => {
    const word = Array.from(grid.children).find(button => button.dataset.character === detailCharacter);
    (word || markedButton).focus({ preventScroll: true });
    detailCharacter = null;
  });
  detailMark.addEventListener('click', () => {
    if (!detailCharacter) return;
    toggleMark(detailCharacter);
    updateDetailMark();
    render();
  });

  function renderWords(visible) {
    grid.classList.toggle('review-grid', reviewing);
    grid.replaceChildren(...visible.map(([character, pinyin]) => {
      const readingGroups = reviewing ? characterReadings(character, pinyin) : [];
      const word = document.createElement('button');
      word.type = 'button';
      word.className = 'word';
      word.dataset.character = character;
      word.disabled = reviewing && !hidePinyin.checked;
      const reading = document.createElement('span');
      reading.className = 'reading';
      reading.textContent = reviewing
        ? readingGroups.map(row => row.pinyin).join(' / ')
        : pinyin.replace('/', ' /\n');
      const hanzi = document.createElement('span');
      hanzi.className = 'hanzi';
      hanzi.textContent = character;
      const answers = document.createElement('span');
      answers.className = 'word-answer';
      answers.append(reading);
      const examples = reviewing ? readingGroups.flatMap(row => row.examples.slice(0, 1)) : [];
      let hints = null;
      if (examples.length) {
        hints = document.createElement('span');
        hints.className = 'word-hints';
        hints.append(...examples.map(example => {
          const label = exampleLabel(example);
          if (reviewing && hidePinyin.checked && !revealed.has(character)) label.hidden = true;
          return label;
        }));
        answers.append(hints);
      }
      if (reviewing) {
        word.classList.toggle('is-marked', marks.has(character));
        if (hidePinyin.checked) {
          const expanded = revealed.has(character);
          word.disabled = false;
          word.setAttribute('aria-expanded', String(expanded));
          answers.id = `reading-${character}`;
          word.setAttribute('aria-controls', answers.id);
          if (!expanded) word.setAttribute('aria-label', `揭晓「${character}」的拼音`);
        }
      } else {
        showMark(word, marks.has(character));
      }
      word.append(answers, hanzi);
      return word;
    }));
  }

  function reviewPool() {
    const words = notebookReview ? entries : category.words;
    return reviewSource === 'marked' ? words.filter(([character]) => marks.has(character)) : words;
  }

  function shuffle(items) {
    for (let index = items.length - 1; index > 0; index--) {
      const target = Math.floor(Math.random() * (index + 1));
      [items[index], items[target]] = [items[target], items[index]];
    }
    return items;
  }

  function drawBatch() {
    const pool = reviewPool();
    const previousBatch = new Set(batch.map(([character]) => character));
    let fresh = pool.filter(([character]) => !seen.has(character));
    if (pool.length && !fresh.length) {
      for (const [character] of pool) seen.delete(character);
      fresh = [...shuffle(pool.filter(([character]) => !previousBatch.has(character))),
        ...shuffle(pool.filter(([character]) => previousBatch.has(character)))];
    } else {
      shuffle(fresh);
    }
    batch = fresh.slice(0, batchSize);
    for (const [character] of batch) seen.add(character);
    revealed.clear();
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    const inLobby = !category && !notebookReview;
    heading.textContent = inLobby ? '普通话学习' : notebookReview ? '生字本复习' : category.name;
    back.href = inLobby ? './index.html' : '#lobby';
    back.title = inLobby ? '返回主页' : '返回专项训练大厅';
    back.setAttribute('aria-label', back.title);
    find('lobby').hidden = !inLobby;
    grid.hidden = inLobby;
    reviewToggle.hidden = inLobby || notebookReview;
    reviewToggle.textContent = reviewing ? '返回字表' : '复习';
    find('study-toolbar').hidden = inLobby || reviewing;
    modeButton.hidden = inLobby || reviewing;
    find('review-toolbar').hidden = !reviewing || notebookReview;
    find('review-actions').hidden = !reviewing || !reviewSource;
    if (inLobby) {
      pager.hidden = true;
      status.hidden = true;
      grid.replaceChildren();
      renderLobby();
      return;
    }
    if (reviewing) {
      pager.hidden = true;
      showMark(reviewAll, reviewSource === 'all');
      showMark(reviewMarked, reviewSource === 'marked');
      const pool = reviewSource ? reviewPool() : [];
      const covered = pool.filter(([character]) => seen.has(character)).length;
      find('review-progress').textContent = `本批 ${batch.length} 字 · 本轮已见 ${covered} / ${pool.length}`;
      reviewNext.textContent = pool.length && covered === pool.length ? '开始新一轮' : '换一批';
      reviewNext.disabled = !batch.length;
      status.hidden = !reviewSource || batch.length > 0;
      status.textContent = '还没有标记的字';
      renderWords(batch);
      return;
    }
    const visible = markedOnly ? category.words.filter(([character]) => marks.has(character)) : category.words;
    const pages = Math.ceil(visible.length / pageSize);
    const page = Math.min(markedOnly ? reviewPage : allPage, Math.max(0, pages - 1));
    if (markedOnly) reviewPage = page;
    else allPage = page;

    showMark(allButton, !markedOnly);
    showMark(markedButton, markedOnly);
    markedButton.textContent = `只看已标记（${countMarks(category.words)}）`;
    showMark(modeButton, editing);
    modeButton.textContent = editing ? '结束标记' : '开始标记';
    status.hidden = visible.length > 0;
    status.textContent = '还没有标记的字';
    pager.hidden = pages < 2;
    pageSelect.replaceChildren(...Array.from({ length: pages }, (_, index) =>
      new Option(`第 ${index + 1} / ${pages} 页`, String(index))));
    if (pages) pageSelect.value = String(page);
    previous.disabled = page === 0;
    next.disabled = page >= pages - 1;

    renderWords(visible.slice(page * pageSize, (page + 1) * pageSize));
  }

  function resetReview(source = null) {
    reviewSource = source;
    batch = [];
    seen.clear();
    revealed.clear();
    hidePinyin.checked = true;
  }

  function navigate() {
    render();
    window.scrollTo(0, 0);
    heading.focus({ preventScroll: true });
  }

  categoryList.addEventListener('click', event => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    category = categories.find(item => item.id === button.dataset.category);
    if (!category) return;
    lastEntry = category.id;
    allPage = reviewPage = 0;
    markedOnly = editing = false;
    navigate();
  });

  notebook.addEventListener('click', () => {
    notebookReview = reviewing = true;
    lastEntry = null;
    resetReview('marked');
    drawBatch();
    heading.focus({ preventScroll: true });
  });

  back.addEventListener('click', event => {
    if (!category && !notebookReview) return;
    event.preventDefault();
    category = null;
    notebookReview = reviewing = editing = false;
    navigate();
    const previousEntry = lastEntry ? categoryList.querySelector(`[data-category="${lastEntry}"]`) : notebook;
    previousEntry?.focus({ preventScroll: true });
  });

  reviewToggle.disabled = false;
  reviewToggle.addEventListener('click', () => {
    reviewing = !reviewing;
    editing = false;
    if (reviewing) resetReview();
    render();
    window.scrollTo(0, 0);
  });
  function selectReviewSource(source) {
    if (reviewSource === source) return;
    reviewSource = source;
    drawBatch();
  }
  reviewAll.addEventListener('click', () => selectReviewSource('all'));
  reviewMarked.addEventListener('click', () => selectReviewSource('marked'));
  reviewNext.addEventListener('click', drawBatch);
  hidePinyin.addEventListener('change', () => {
    revealed.clear();
    render();
  });
  modeButton.disabled = false;
  modeButton.addEventListener('click', () => {
    editing = !editing;
    showMark(modeButton, editing);
    modeButton.textContent = editing ? '结束标记' : '开始标记';
  });
  grid.addEventListener('click', event => {
    const word = event.target.closest('button[data-character]');
    if (!word || !grid.contains(word)) return;
    const character = word.dataset.character;
    if (reviewing) {
      if (hidePinyin.checked && !revealed.has(character)) {
        revealed.add(character);
        word.setAttribute('aria-expanded', 'true');
        word.removeAttribute('aria-label');
      }
      return;
    }
    if (!editing) {
      openDetail(character);
      return;
    }
    toggleMark(character);
    if (markedOnly) {
      const index = Array.prototype.indexOf.call(grid.children, word);
      render();
      (grid.children[Math.min(index, grid.children.length - 1)] || markedButton).focus({ preventScroll: true });
    } else {
      showMark(word, marks.has(character));
      markedButton.textContent = `只看已标记（${countMarks(category.words)}）`;
    }
  });

  function switchView(value) {
    if (markedOnly === value) return;
    markedOnly = value;
    editing = false;
    render();
    window.scrollTo(0, 0);
  }
  function goTo(page) {
    if (markedOnly) reviewPage = page;
    else allPage = page;
    render();
    window.scrollTo(0, 0);
  }
  allButton.addEventListener('click', () => switchView(false));
  markedButton.addEventListener('click', () => switchView(true));
  previous.addEventListener('click', () => goTo(Number(pageSelect.value) - 1));
  next.addEventListener('click', () => goTo(Number(pageSelect.value) + 1));
  pageSelect.addEventListener('change', () => goTo(Number(pageSelect.value)));
  render();
})();