/* 新玩法题库回归测试（不依赖 DOM，直接跑纯函数）
 * 运行：node .games-test.js
 */
const fs = require('fs'), path = require('path'), vm = require('vm');

const store = {};
const ctx = {
  console, Date, Math, JSON, Object, Array, String, Number, RegExp, Promise,
  setTimeout, clearTimeout,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  confirm: () => true
};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['data.js', 'units.js', 'app.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
}
const run = expr => vm.runInContext(expr, ctx);

let pass = 0, fail = 0;
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { console.log('PASS  ' + name); pass++; }
    else { console.log('FAIL  ' + name + (r ? '  → ' + r : '')); fail++; }
  } catch (e) {
    console.log('FAIL  ' + name + '  → ' + e.message); fail++;
  }
}

const model = run('builtinModel()');

/* 拼写题库 */
check('spellPool 非空且只含可逐字母拼写的单词', () => {
  const p = run('spellPool(builtinModel())');
  if (!p.length) return '空';
  for (const w of p) {
    if (!w.en || !w.zh) return '字段缺失: ' + JSON.stringify(w);
    if (!/^[A-Za-z]+$/.test(w.en)) return '含非字母: ' + w.en;
    if (w.en.length < 3 || w.en.length > 12) return '长度越界: ' + w.en;
  }
  return true;
});

check('spellPool 覆盖本单元核心词', () => {
  const p = run('spellPool(builtinModel())');
  const names = p.map(x => x.en.toLowerCase());
  return names.indexOf('friendship') >= 0 && names.indexOf('unhappy') >= 0
    ? true : '缺少核心词，实得 ' + names.slice(0, 5).join(',');
});

/* 词性题库 */
check('posPool 每个词都落在自己的篮子里', () => {
  const r = run('posPool(builtinModel())');
  if (!r.items.length) return '空';
  if (r.buckets.length < 2 || r.buckets.length > 4) return '篮子数量异常: ' + r.buckets.length;
  const set = {};
  r.buckets.forEach(b => { set[b.pos] = b.label; });
  for (const it of r.items) {
    if (!set[it.pos]) return '词 ' + it.en + ' 的 pos ' + it.pos + ' 不在篮子里';
    if (it.label !== set[it.pos]) return '标签不一致: ' + it.en;
  }
  return true;
});

/* 语法题库 */
check('grammarPool 题目与答案索引合法', () => {
  const qs = run('grammarPool(builtinModel(), 10)');
  if (qs.length < 5) return '题目太少: ' + qs.length;
  for (const q of qs) {
    if (!q.prompt) return '缺题干';
    if (!Array.isArray(q.options) || q.options.length < 2) return '选项不足: ' + q.prompt;
    if (!(q.answer >= 0 && q.answer < q.options.length)) return '答案越界: ' + q.prompt;
    if (q.options[q.answer] == null) return '答案为空: ' + q.prompt;
    if (q.kind !== 'grammar' && q.kind !== 'cloze') return 'kind 异常: ' + q.kind;
  }
  return true;
});

check('grammarPool 同时包含语法题与选词填空', () => {
  const qs = run('grammarPool(builtinModel(), 20)');
  const kinds = {};
  qs.forEach(q => { kinds[q.kind] = 1; });
  return (kinds.grammar && kinds.cloze) ? true : '只出现了 ' + Object.keys(kinds).join(',');
});

/* 句式题库 */
check('buildPool 句子词数在 4~9 且 tokens 与句子一致', () => {
  const p = run('buildPool(builtinModel())');
  if (p.length < 10) return '句子太少: ' + p.length;
  for (const s of p) {
    if (!s.sentence || !s.tokens) return '字段缺失';
    if (s.tokens.length < 4 || s.tokens.length > 9) return '词数越界: ' + s.sentence;
    /* 词块不含标点；和游戏里的判定一致：两边都去掉标点再比 */
    const bare = s.sentence.replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.tokens.join(' ') !== bare) return 'tokens 与句子不一致: ' + s.sentence;
  }
  return true;
});

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
