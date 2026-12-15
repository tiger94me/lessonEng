const fs = require('fs'), vm = require('vm');
const store = {};
const ctx = {
  console, Date, Math, JSON, Object, Array, String, Number, RegExp,
  setTimeout, clearTimeout,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  confirm: () => true
};
ctx.window = ctx; // 让 APP 注册分支可用，但 document 为 undefined，initApp 不会执行
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(require('path').join(__dirname,'data.js'), 'utf8'), ctx, {filename:'data.js'});
vm.runInContext(fs.readFileSync(require('path').join(__dirname,'units.js'), 'utf8'), ctx, {filename:'units.js'});
vm.runInContext(fs.readFileSync(require('path').join(__dirname,'app.js'), 'utf8'), ctx, {filename:'app.js'});

function run(expr){ return vm.runInContext(expr, ctx); }
function validate(q, where){
  if (q.kind === 'reorder') {
    if (!q.sentence || !q.tokens || q.tokens.length < 4) throw new Error('reorder bad: ' + JSON.stringify(q).slice(0,200));
    if (q.tokens.join(' ') === q.sentence) throw new Error('reorder not shuffled');
    return;
  }
  if (!Array.isArray(q.options) || q.options.length < 2) throw new Error(where + ' options<2: ' + q.prompt);
  const uniq = new Set(q.options);
  if (uniq.size !== q.options.length) throw new Error(where + ' dup options: ' + JSON.stringify(q.options) + ' | ' + q.prompt);
  if (typeof q.answer !== 'number' || q.answer < 0 || q.answer >= q.options.length) throw new Error(where + ' bad answer: ' + q.prompt + ' a=' + q.answer);
  if (q.options[q.answer] == null) throw new Error(where + ' answer undefined');
}

const m = run('builtinModel()');
console.log('内置课文: words=%d phrases=%d patterns=%d grammarQs=%d listenSents=%d passages=%d pool=%d',
  m.words.length, m.phrases.length, m.patterns.length, m.grammarQs.length, m.listenSents.length, m.passages.length, m.sentencePool.length);

const gens = {
  wordE2C: 'genWordE2C(builtinModel(),10)', wordC2E: 'genWordC2E(builtinModel(),10)',
  listenWord: 'genListenWord(builtinModel(),10)', listenWordZh: 'genListenWordZh(builtinModel(),10)',
  phraseE2C: 'genPhraseE2C(builtinModel(),8)', phraseC2E: 'genPhraseC2E(builtinModel(),8)',
  listenPhrase: 'genListenPhrase(builtinModel(),8)', grammar: 'genGrammar(builtinModel(),10)',
  cloze: 'genCloze(builtinModel(),8)', reorder: 'genReorder(builtinModel(),8)',
  listenSent: 'genListenSent(builtinModel(),8)', passage: 'genPassage(builtinModel(),6)',
  tf: 'genStoryTF(builtinModel(),4)'
};
for (const [name, expr] of Object.entries(gens)) {
  const qs = run(expr);
  if (!qs.length) throw new Error(name + ' produced 0 questions');
  qs.forEach(q => validate(q, name));
  console.log('OK', name, '->', qs.length, '题 | 示例:', String(qs[0].prompt).slice(0,42).replace(/\n/g,' '));
}

const mixed = run('genMixed(builtinModel(), 20)');
if (mixed.length < 18) throw new Error('mixed too few: ' + mixed.length);
const ids = new Set(mixed.map(q=>q.id));
if (ids.size !== mixed.length) throw new Error('mixed duplicate ids');
mixed.forEach(q => validate(q, 'mixed'));
console.log('OK 综合测验 20 题（唯一）');

/* 生词本 */
run('initSRS()');
const dueBefore = run('srsDueList().length');
run('srsUpdate("miss", true); srsUpdate("join", false); srsAdd("hello word","你好词","","test")');
console.log('OK 生词本: 预录=%d 今日待复习=%d srsReview=%d 题', run('Object.keys(SRS.items).length'), dueBefore, run('genSrsReview(srsDueList().concat(["miss","hello word"]),5).length'));

/* 自定义课文解析 */
const text = `My Best Friend
Amy is my best friend. We live in the same street. Every day we go to school together.
Amy likes reading books and she often shares her books with me. She helps me with my homework, and I help her too.
Last week I was sad because I lost my new pen. Amy said, "Don't cry. I will find it." We looked for it everywhere. At last we found it in the school bag!
We are friends because we are happy together. We help each other and we take care of each other. Friends should listen to each other, too.
There are many happy things in our friendship. Amy wants to be a teacher. She wants to help children. I want to be a doctor. We are different, but we are best friends.`;
const cm = run(`buildCustom(${JSON.stringify(text)}, "My Best Friend")`);
console.log('自定义课文: words=%d unknowns=%d phrases=%d patterns=%d grammarQs=%d listenSents=%d reorder=%d passages=%d sents=%d',
  cm.words.length, cm.unknowns.length, cm.phrases.length, cm.patterns.length, cm.grammarQs.length, cm.listenSents.length, cm.reorderSents.length, cm.passages.length, cm.sentences.length);
console.log('  词汇示例:', cm.words.slice(0,8).map(w=>w.en+'='+w.zh).join(' | '));
console.log('  生词示例:', cm.unknowns.slice(0,8).map(u=>u.en).join(', '));
console.log('  短语:', cm.phrases.map(p=>p.en).join(' / '));
console.log('  句式:', cm.patterns.map(p=>p.name+'('+p.examples.length+')').join(' ; '));
console.log('  语法题示例:', cm.grammarQs.slice(0,3).map(g=>g.q+' ['+g.opts+']→'+g.opts[g.a]).join(' || '));

const cgens = {
  wordE2C: 'genWordE2C(buildCustom(TXT,"t"),10)', phraseE2C: 'genPhraseE2C(buildCustom(TXT,"t"),5)',
  grammar: 'genGrammar(buildCustom(TXT,"t"),10)', cloze: 'genCloze(buildCustom(TXT,"t"),8)',
  reorder: 'genReorder(buildCustom(TXT,"t"),8)', listenSent: 'genListenSent(buildCustom(TXT,"t"),8)',
  passage: 'genPassage(buildCustom(TXT,"t"),4)', mixed: 'genMixed(buildCustom(TXT,"t"),15)'
};
run('var TXT=' + JSON.stringify(text));
for (const [name, expr] of Object.entries(cgens)) {
  const qs = run(expr);
  qs.forEach(q => validate(q, 'custom-' + name));
  console.log('OK 自定义', name, '->', qs.length, '题 | 示例:', String(qs[0].prompt).slice(0,40).replace(/\n/g,' '));
}

/* mutateSentence 稳定性 */
let okc = 0, same = 0;
const M = run('builtinModel()');
for (let i = 0; i < 200; i++) {
  const s = M.listenSents[i % M.listenSents.length];
  const mu = run(`mutateSentence(${JSON.stringify(s)}, builtinModel())`);
  if (mu === null) continue;
  if (mu === s) same++;
  else okc++;
}
console.log('OK mutateSentence: 200次中成功变异 %d 次, 未变化 %d 次', okc, same);

/* SRS 日期逻辑 */
const t1 = run('addDaysISO("2026-10-22", 1)');
const t2 = run('addDaysISO("2026-12-31", 1)');
if (t1 !== '2026-10-23' || t2 !== '2027-01-01') throw new Error('date calc wrong: ' + t1 + ',' + t2);
console.log('OK 日期计算: +1天 =', t1, ' 跨年 =', t2);

/* 游戏：配对消消 + 短语大炮 */
run('GAME.mode = "match"');
const wpool = run('gameWordPool()');
if (wpool.length < 8) throw new Error("gameWordPool too few: " + wpool.length);
['easy','normal','hard'].forEach(d => {
  const need = run('GAME_DIFF.' + d + '.pairs');
  if (wpool.length < need) throw new Error(d + ' pairs ' + need + ' > pool ' + wpool.length);
});
const mcards = run('gameBuildCards("easy")');
if (mcards.length !== 12) throw new Error('match cards != 12: ' + mcards.length);
const sidesOk = mcards.filter(c => c.side === 'en').length === 6 && mcards.filter(c => c.side === 'zh').length === 6;
if (!sidesOk) throw new Error('match card sides wrong');
const byPair = {};
mcards.forEach(c => { byPair[c.pair] = (byPair[c.pair]||0)+1; });
if (Object.values(byPair).some(n => n !== 2)) throw new Error('match pair count wrong');
console.log('OK 配对消消: 词池=%d 卡=%d 对=%d', wpool.length, mcards.length, mcards.length/2);

run('GAME.mode = "phrase"');
const ppool = run('gamePhrasePool()');
if (ppool.length < 8) throw new Error('gamePhrasePool too few: ' + ppool.length);
ppool.forEach(p => {
  if (!p.zh) throw new Error('phrase without zh: ' + p.en);
  if (p.words.length < 2 || p.words.length > 4) throw new Error('phrase word count: ' + p.en);
  if (!p.words.every(w => /^[A-Za-z'-]+$/.test(w))) throw new Error('phrase bad token: ' + p.en);
  if (p.words.join(' ') !== p.en) throw new Error('phrase words mismatch: ' + p.en);
});
['easy','normal','hard'].forEach(d => {
  const need = run('PHRASE_DIFF.' + d + '.rounds');
  if (ppool.length < need) throw new Error(d + ' rounds ' + need + ' > phrase pool ' + ppool.length);
});
console.log('OK 短语大炮: 短语池=%d 词块数=%s', ppool.length, JSON.stringify(ppool.slice(0,4).map(p=>p.words.length)));

/* ===== Unit 4 教材重点专项练习（app.js 新增） ===== */
const u4 = run('unit4Model()');
if (u4.id !== 'unit4') throw new Error('unit4Model id wrong: ' + u4.id);
console.log('Unit4 模型: words=%d phrases=%d grammarPoints=%d grammarQs=%d patterns=%d',
  u4.words.length, u4.phrases.length, (u4.grammarPoints||[]).length, u4.grammarQs.length, u4.patterns.length);
if (run('typeof UNIT4_KEY') === 'undefined') throw new Error('UNIT4_KEY 未定义');

const u4gens = {
  phonicsU4: 'genPhonicsKeyU4(8)',
  begoingU4: 'genBeGoingToU4(8)',
  clozeU4: 'genClozeU4()',
  orderU4: 'genStoryOrderU4()',
  quoteU4: 'genQuoteU4()'
};
for (const [name, expr] of Object.entries(u4gens)) {
  const qs = run(expr);
  if (!qs.length) throw new Error('U4 ' + name + ' produced 0 questions');
  qs.forEach(q => validate(q, 'U4-' + name));
  console.log('OK U4', name, '->', qs.length, '题 | 示例:', String(qs[0].prompt).slice(0, 40).replace(/\n/g, ' '));
}
/* 综合测验混入专项，且 id 唯一 */
const u4mixed = run('genMixed(unit4Model(), 20)');
if (u4mixed.length < 18) throw new Error('U4 mixed too few: ' + u4mixed.length);
u4mixed.forEach(q => validate(q, 'U4-mixed'));
const u4subs = u4mixed.map(q => q.sub || '');
if (!u4subs.some(s => /语音|be going to|课文完形|事件排序|名言/.test(s))) {
  throw new Error('U4 综合测验没有混入重点专项：' + u4subs.join(' | '));
}
console.log('OK U4 综合测验 20 题含重点专项，唯一=%d', new Set(u4mixed.map(q=>q.id)).size);
/* 答案正确性抽查：语音 / 句式转换 / 完形 */
const orderQ = run('genStoryOrderU4()');
orderQ.forEach((q, i) => { if (q.options[q.answer] !== run('UNIT4_KEY.storyOrder[' + i + ']')) throw new Error('事件排序答案错 @' + i); });
const clozeQ = run('genClozeU4()');
clozeQ.forEach((q, i) => { if (q.options[q.answer] !== run('UNIT4_KEY.cloze[' + i + '].a')) throw new Error('完形答案错 @' + i); });
console.log('OK U4 事件排序/完形 答案与教材一致');


/* ===== 内置 Unit 1 / Unit 2 ===== */
[['unit1',37],['unit2',21]].forEach(([id,wc])=>{
  const m = run('builtinUnitModel("'+id+'")');
  if (m.id !== id) throw new Error(id+' id wrong');
  if (m.words.length !== wc) throw new Error(id+' words='+m.words.length+' 期望'+wc);
  if (!m.phrases.length) throw new Error(id+' 短语为空');
  if ((m.unitText||[]).length < 8) throw new Error(id+' 板块过少: '+(m.unitText||[]).length);
  if (!m.tracks || m.tracks.length < 4) throw new Error(id+' 整段原声不足: '+(m.tracks||[]).length);
  const secImg = Object.keys(m.sectionImages||{}).length;
  if (secImg !== (m.unitText||[]).length) throw new Error(id+' 板块配图数不符 '+secImg+'/'+(m.unitText||[]).length);
  console.log('OK', id, '板块='+(m.unitText||[]).length, '词汇='+m.words.length, '短语='+m.phrases.length, '原声='+m.tracks.length, '配图='+secImg, '逐句对齐='+Object.keys(m.lineAudio||{}).length);
});
const m2 = run('builtinUnitModel("unit2")');
if (Object.keys(m2.lineAudio||{}).length < 10) throw new Error('Unit2 未用上时间轴: '+Object.keys(m2.lineAudio||{}).length);
const m1 = run('builtinUnitModel("unit1")');
if (Object.keys(m1.lineAudio||{}).length < 20) throw new Error('Unit1 逐句对齐过少: '+Object.keys(m1.lineAudio||{}).length);
['unit1','unit2'].forEach(id=>{ const q=run('genMixed(builtinUnitModel("'+id+'"),15)'); if(q.length<12) throw new Error(id+' mixed too few'); q.forEach(x=>validate(x,id+'-mixed')); });
console.log('OK Unit1/Unit2 综合测验可生成；两单元时间轴均生效:', Object.keys(m1.lineAudio||{}).length, '/', Object.keys(m2.lineAudio||{}).length);

/* ===== 内置 Unit 5（Look into the future） ===== */
const m5 = run('builtinUnitModel("unit5")');
if (m5.id !== 'unit5') throw new Error('unit5 id wrong: ' + m5.id);
if (m5.words.length !== 13) throw new Error('unit5 words=' + m5.words.length + ' 期望 13');
if (!m5.phrases.length) throw new Error('unit5 短语为空');
if ((m5.unitText||[]).length !== 9) throw new Error('unit5 板块数=' + (m5.unitText||[]).length + ' 期望 9');
const seg5 = (m5.tracks||[]).filter(t => t.isSegment).length;
if (seg5 !== 4) throw new Error('unit5 整段原声=' + seg5 + ' 期望 4');
if ((m5.tracks||[]).length !== 55) throw new Error('unit5 音频文件=' + (m5.tracks||[]).length + ' 期望 55');
const secImg5 = Object.keys(m5.sectionImages||{}).length;
if (secImg5 !== 9) throw new Error('unit5 板块配图数=' + secImg5 + ' 期望 9');
if (!run('typeof UNIT5_KEY') || run('typeof UNIT5_KEY') === 'undefined') throw new Error('UNIT5_KEY 未定义');
const q5 = run('genMixed(builtinUnitModel("unit5"), 15)');
if (q5.length < 12) throw new Error('unit5 mixed too few: ' + q5.length);
q5.forEach(q => validate(q, 'unit5-mixed'));
const tf5 = run('genStoryTF(builtinUnitModel("unit5"), 4)');
tf5.forEach(q => { if (!q.prompt) throw new Error('unit5 判断题 prompt 为空'); });
console.log('OK unit5 板块=%d 词汇=%d 短语=%d 原声段=%d 音频文件=%d 配图=%d 逐句对齐=%d',
  (m5.unitText||[]).length, m5.words.length, m5.phrases.length, seg5, (m5.tracks||[]).length, secImg5,
  Object.keys(m5.lineAudio||{}).length);

/* ===== 内置 Unit 6（Enjoy the festivals） ===== */
const m6 = run('builtinUnitModel("unit6")');
if (m6.id !== 'unit6') throw new Error('unit6 id wrong: ' + m6.id);
if (m6.words.length !== 12) throw new Error('unit6 words=' + m6.words.length + ' 期望 12');
if (!m6.phrases.length) throw new Error('unit6 短语为空');
if ((m6.unitText||[]).length < 6) throw new Error('unit6 板块数=' + (m6.unitText||[]).length + ' 太少');
const seg6 = (m6.tracks||[]).filter(t => t.isSegment).length;
if (seg6 !== 5) throw new Error('unit6 整段原声=' + seg6 + ' 期望 5');
if ((m6.tracks||[]).length !== 52) throw new Error('unit6 音频文件=' + (m6.tracks||[]).length + ' 期望 52');
const secImg6 = Object.keys(m6.sectionImages||{}).length;
if (secImg6 !== (m6.unitText||[]).length) throw new Error('unit6 板块配图数=' + secImg6 + ' 与板块数不符');
if (!run('typeof UNIT6_KEY') || run('typeof UNIT6_KEY') === 'undefined') throw new Error('UNIT6_KEY 未定义');
if (!run('typeof UNIT6_LINE_TIMELINE') || run('typeof UNIT6_LINE_TIMELINE') === 'undefined') throw new Error('UNIT6_LINE_TIMELINE 未定义');
const q6 = run('genMixed(builtinUnitModel("unit6"), 15)');
if (q6.length < 12) throw new Error('unit6 mixed too few: ' + q6.length);
q6.forEach(q => validate(q, 'unit6-mixed'));
const tf6 = run('genStoryTF(builtinUnitModel("unit6"), 4)');
tf6.forEach(q => { if (!q.prompt) throw new Error('unit6 判断题 prompt 为空'); });
console.log('OK unit6 板块=%d 词汇=%d 短语=%d 原声段=%d 音频文件=%d 配图=%d 逐句对齐=%d',
  (m6.unitText||[]).length, m6.words.length, m6.phrases.length, seg6, (m6.tracks||[]).length, secImg6,
  Object.keys(m6.lineAudio||{}).length);

console.log('\n全部冒烟测试通过 ✅');
