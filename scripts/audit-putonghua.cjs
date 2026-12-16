'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const [referencePath, ...options] = process.argv.slice(2);
if (!referencePath || options.some(option => option !== '--write')) {
  throw new Error('Usage: node scripts/audit-putonghua.cjs <cedict.json> [--write]');
}

const root = path.resolve(__dirname, '..');
const dataFile = path.join(root, 'putonghua-data.js');
const examplesFile = path.join(root, 'polyphoneDict.js');
const data = fs.readFileSync(dataFile, 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(data, sandbox);
vm.runInNewContext(fs.readFileSync(examplesFile, 'utf8'), sandbox);
const { PUTONGHUA_ENTRIES: entries, PUTONGHUA_POLYPHONES: examples,
  PUTONGHUA_EXTRA_READINGS: extra = {} } = sandbox.window;
const reference = JSON.parse(fs.readFileSync(referencePath, 'utf8'));
const phraseReference = process.env.PSC_PHRASES
  ? JSON.parse(fs.readFileSync(process.env.PSC_PHRASES, 'utf8')) : {};
const combiningTones = ['', '\u0304', '\u0301', '\u030c', '\u0300', ''];

function tone(syllable) {
  const match = /^([a-züê]+)([1-5])$/u.exec(syllable.toLowerCase().replace(/u:|v/g, 'ü'));
  if (!match) return null;
  const [, letters, number] = match;
  let vowel = letters.search(/[aê]/u);
  if (vowel < 0) vowel = letters.indexOf('e');
  if (vowel < 0) vowel = letters.indexOf('ou');
  if (vowel < 0) vowel = Math.max(...Array.from(letters, (letter, index) => /[aeiouüê]/u.test(letter) ? index : -1));
  if (vowel < 0) vowel = letters.startsWith('ng') ? 0 : letters.length - 1;
  return (letters.slice(0, vowel + 1) + combiningTones[Number(number)] + letters.slice(vowel + 1)).normalize('NFC');
}

const modern = /\b(?:archaic|ancient|obsolete|erroneous|dialect|old (?:variant|pronunciation|form)|variant of|Japanese|Cantonese)\b/i;
const single = new Map();
const support = new Map();
const known = new Set(entries.map(([character]) => character));
for (const { simplified: word, pinyin, english } of reference) {
  if (!/^[\u4e00-\u9fff]+$/.test(word) || !english.some(gloss => !modern.test(gloss) && !/^CL:/.test(gloss))) continue;
  const sounds = pinyin.trim().split(/\s+/).map(tone);
  if (sounds.length !== word.length || sounds.some(sound => !sound)) continue;
  for (let index = 0; index < word.length; index++) {
    const character = word[index];
    if (!known.has(character)) continue;
    const sound = sounds[index];
    if (word.length === 1) {
      if (!single.has(character)) single.set(character, new Set());
      single.get(character).add(sound);
    } else {
      const key = `${character}:${sound}`;
      if (!support.has(key)) support.set(key, new Set());
      support.get(key).add(word);
    }
  }
}

const corrections = new Map([
  ['冰', ['bīng']], ['草', ['cǎo']], ['槽', ['cáo']], ['册', ['cè']],
  ['蔡', ['cài']], ['伯', ['bó', 'bǎi']], ['肖', ['xiào', 'xiāo']]
]);
const exampleCorrections = new Map([
  ['伯:bǎi', '大伯子'], ['肖:xiāo', '肖姓'], ['肖:xiào', '肖像'],
  ['嚓:cā', '嚓的一声'], ['嚓:chā', '喀嚓'],
  ['并:bīng', '并州'], ['侧:zhāi', '侧歪'], ['叉:chǎ', '叉开双腿'],
  ['仇:qiú', '仇姓'], ['幢:zhuàng', '一幢楼'], ['撮:zuǒ', '一撮头发'],
  ['囤:dùn', '粮囤'], ['夫:fú', '若夫'], ['龟:qiū', '龟兹'],
  ['过:guō', '过姓'], ['豁:huá', '豁拳'], ['趄:qiè', '趔趄'],
  ['扛:gāng', '力能扛鼎'], ['咳:hāi', '咳，别提了'], ['坷:kē', '土坷垃'],
  ['令:lǐng', '一令纸'], ['遛:liú', '遛早儿'], ['馏:liù', '馏馒头'],
  ['络:lào', '络子'], ['吗:má', '干吗'], ['眯:mí', '沙子眯了眼'],
  ['哪:něi', '哪会儿'], ['拧:níng', '拧毛巾'], ['拧:nìng', '拧脾气'],
  ['炮:bāo', '炮羊肉'], ['跑:páo', '虎跑泉'], ['茜:xī', '茜茜公主'],
  ['区:ōu', '区姓'], ['圈:juān', '把羊圈起来'], ['刷:shuà', '刷白'],
  ['宿:xiǔ', '一宿'], ['遢:tā', '邋遢'], ['倘:cháng', '倘佯'],
  ['通:tòng', '说了一通'], ['崴:wēi', '海参崴'], ['唯:wěi', '唯唯诺诺'],
  ['虾:há', '虾蟆'], ['饮:yìn', '饮马'], ['熨:yù', '熨帖'],
  ['这:zhèi', '这个'], ['兹:cí', '龟兹'], ['综:zèng', '织机的综'],
  ['啊:á', '啊？你说什么？'], ['啊:ǎ', '啊？怎么会这样？'], ['啊:à', '啊，原来如此！'],
  ['唉:ài', '唉，真可惜！'], ['罢:ba', '去罢'], ['查:zhā', '查姓'],
  ['榜:bàng', '榜船'], ['膀:pāng', '膀肿'],
  ['侧:cè', '侧面'], ['晟:chéng', '晟姓'], ['晟:shèng', '李晟'],
  ['绰:chāo', '绰起扁担'], ['繁:pó', '繁姓'], ['个:gě', '自个儿'],
  ['咯:lo', '走咯'], ['胳:gé', '胳肢'], ['柜:jǔ', '柜柳'],
  ['炔:guì', '炔姓'], ['祭:zhài', '祭姓'], ['纪:jǐ', '纪姓'],
  ['拉:lá', '拉开一道口子（划开）'], ['拉:là', '拉下功课（落下）'],
  ['唠:lào', '唠嗑'], ['凉:liàng', '把水凉一凉'], ['喽:lou', '回家喽'],
  ['么:ma', '干么'], ['糜:méi', '糜子'], ['缪:miào', '缪姓'],
  ['那:nā', '那姓'], ['哦:ó', '哦？是这样吗？'], ['喔:ō', '喔唷'],
  ['喔:wō', '公鸡喔喔叫'], ['喔:o', '知道了喔'], ['沤:ōu', '浮沤'],
  ['瀑:bào', '瀑河'], ['妻:qì', '以女妻之'], ['食:sì', '箪食壶浆'],
  ['哇:wa', '好哇'], ['挝:zhuā', '心痒难挝'], ['哑:yā', '呕哑'],
  ['於:yū', '於姓'], ['於:wū', '於菟'], ['拽:zhuāi', '拽耙扶犁'],
  ['坻:chí', '水中坻'], ['佃:tián', '佃猎'], ['硐:tóng', '磨硐'],
  ['杠:gāng', '杠房'], ['广:yǎn', '广部（字典部首）'], ['傀:guī', '傀奇'],
  ['荤:xūn', '荤粥'], ['价:jie', '震天价响'], ['价:jiè', '寒价'],
  ['蕉:qiáo', '蕉萃'], ['楷:jiē', '楷树'], ['腊:xī', '腊肉（古义：干肉）'],
  ['潦:lǎo', '积潦'], ['陆:liù', '陆拾'], ['乜:niè', '乜姓'],
  ['浅:jiān', '流水浅浅'], ['汤:shāng', '浩浩汤汤'], ['屯:zhūn', '屯卦'],
  ['王:wàng', '王天下'], ['殷:yǐn', '殷其雷'], ['语:yù', '不以语人'],
  ['缉:qī', '缉鞋口'], ['咧:lie', '好咧'], ['擞:sòu', '擞一擞炉灰']
]);
const localExamples = new Map();
for (const [word, readings] of Object.entries(phraseReference)) {
  if (!/^[\u4e00-\u9fff]{2,4}$/.test(word) || word.length !== readings.length) continue;
  for (let index = 0; index < word.length; index++) {
    const sound = readings[index][0]?.normalize('NFC');
    if (!sound || word.indexOf(word[index]) !== word.lastIndexOf(word[index])) continue;
    const key = `${word[index]}:${sound}`;
    if (!localExamples.has(key)) localExamples.set(key, []);
    localExamples.get(key).push(word);
  }
}

const revised = [];
const revisedExamples = {};
const revisedExtra = {};
const unconfirmed = [];
const missingExamples = [];
let removed = 0;
let exampleDelta = 0;
let changed = 0;
for (const [character, original] of entries) {
  const main = original.split('/');
  const groups = examples[character] || [];
  const candidates = [...new Set([...main, ...groups.map(row => row.pinyin), ...(extra[character] || [])])];
  const wordEvidence = sound => support.get(`${character}:${sound}`) || new Set();
  const attested = sound => single.get(character)?.has(sound) || wordEvidence(sound).size >= 2 ||
    groups.some(row => row.pinyin === sound && row.words.split(' / ').some(word => wordEvidence(sound).has(word)));
  let accepted = corrections.get(character) || candidates.filter(attested);
  if (!accepted.length) {
    const referenceSounds = [...(single.get(character) || [])];
    if (referenceSounds.length === 1) accepted = referenceSounds;
    else {
      accepted = [main[0]];
      unconfirmed.push(`${character}:${main[0]}`);
    }
  }
  let exampleRows = accepted.flatMap(pinyin => {
    const words = groups.find(row => row.pinyin === pinyin)?.words || '';
    const replacement = exampleCorrections.get(`${character}:${pinyin}`);
    const evidence = wordEvidence(pinyin);
    const valid = words.split(' / ').filter(word => evidence.has(word));
    const fallback = accepted.length > 1 && !valid.length
      ? [...evidence].filter(word => word.length <= 4).sort((left, right) => left.length - right.length)[0]
      : '';
    const text = replacement || (['冰', '草'].includes(character) ? words : valid.join(' / ') || fallback);
    if (!text && accepted.length > 1) {
      const key = `${character}:${pinyin}`;
      missingExamples.push([key, ...(localExamples.get(key) || []).slice(0, 4)]);
    }
    return text ? [{ pinyin, words: text }] : [];
  });
  if (accepted.length > 1) {
    const withExamples = new Set(exampleRows.map(row => row.pinyin));
    accepted = withExamples.has(accepted[0]) ? accepted.filter(sound => withExamples.has(sound)) : accepted.slice(0, 1);
    exampleRows = exampleRows.filter(row => accepted.includes(row.pinyin));
  }
  const primary = accepted.slice(0, 2);
  revised.push([character, primary.join('/')]);
  if (primary.join('/') !== original) changed++;
  removed += candidates.filter(sound => !accepted.includes(sound)).length;
  assert(accepted.length === 1 || accepted.every(sound => exampleRows.some(row => row.pinyin === sound && row.words.trim())), character);
  const extraSounds = accepted.filter(sound => !primary.includes(sound) && !exampleRows.some(row => row.pinyin === sound));
  if (exampleRows.length) revisedExamples[character] = exampleRows;
  if (extraSounds.length) revisedExtra[character] = extraSounds;
  exampleDelta += exampleRows.length - groups.length;
}

assert.equal(revised.length, 4100);
assert.equal(new Set(revised.map(([character]) => character)).size, 4100);
assert.equal(new Map(revised).get('冰'), 'bīng');
assert.equal(new Map(revised).get('草'), 'cǎo');
assert.equal(new Map(revised).get('槽'), 'cáo');
assert.equal(new Map(revised).get('册'), 'cè');
assert.equal(new Map(revised).get('蔡'), 'cài');
assert.equal(revisedExamples['差']?.length, 4);
assert.equal(revisedExamples['嚓']?.length, 2);
console.log({ audited: entries.length, changed, removed, exampleDelta,
  exampleCharacters: Object.keys(revisedExamples).length,
  contrastingExamples: Object.values(revisedExamples).filter(rows => rows.length > 1).length,
  readingsWithoutExamplesBeforeFiltering: missingExamples.length, unconfirmed });
if (!options.includes('--write')) {
  for (const row of missingExamples) console.log(row.join(' '));
}

if (options.includes('--write')) {
  const prefix = data.slice(0, data.indexOf('window.PUTONGHUA_ENTRIES'));
  const rows = (values, serialize) => Object.entries(values).map(serialize).join(',\n');
  const renderMap = (name, values) => `window.${name} = {\n${rows(values, ([character, records]) => `  ${JSON.stringify(character)}: ${JSON.stringify(records)}`)}\n};\n`;
  fs.writeFileSync(dataFile, `${prefix}window.PUTONGHUA_ENTRIES = [\n${revised.map(row => JSON.stringify(row)).join(',\n')}\n];\n`, 'utf8');
  fs.writeFileSync(examplesFile, `'use strict';\n\n${renderMap('PUTONGHUA_POLYPHONES', revisedExamples)}\n${renderMap('PUTONGHUA_EXTRA_READINGS', revisedExtra)}`, 'utf8');
}