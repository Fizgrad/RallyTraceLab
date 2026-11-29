// UI text uses Chinese source strings so the two languages share one simulation.
(() => {
  'use strict';
  const words = new Map([['拍迹实验室', 'RallyTrace Lab']]);
  const rules = [];
  const cache = new Map();
  const storageKey = 'rallytrace.language';
  let lang = 'zh';
  try {
    const requested = new URL(location.href).searchParams.get('lang');
    const saved = requested || localStorage.getItem(storageKey);
    if (saved === 'en') lang = 'en';
  } catch {}
  let fragments;
  function add(entries) {
    for (const [source, english] of Object.entries(entries)) words.set(source, english);
    fragments = null;
    cache.clear();
  }
  function rule(pattern, replacement) {
    rules.push([pattern, replacement]);
    cache.clear();
  }
  function translate(source) {
    if (words.has(source)) return words.get(source);
    for (const [pattern, replacement] of rules) {
      pattern.lastIndex = 0;
      if (pattern.test(source)) {
        pattern.lastIndex = 0;
        return source.replace(pattern, replacement);
      }
    }
    // Composed readouts such as "速度 5.7 m/s · 上旋" reuse their label entries.
    if (!fragments) {
      const keys = [...words.keys()].filter(key => /[\u3400-\u9fff]/u.test(key));
      keys.sort((a, b) => b.length - a.length);
      const escaped = keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      fragments = new RegExp(escaped.join('|'), 'gu');
    }
    return source.replace(fragments, key => words.get(key));
  }
  function t(value) {
    if (lang !== 'en' || typeof value !== 'string') return value;
    const source = value.trim();
    if (!words.has(source) && !/[\u3400-\u9fff]/u.test(source)) return value;
    let english = cache.get(source);
    if (english === undefined) {
      english = translate(source);
      if (cache.size >= 4096) cache.clear();
      cache.set(source, english);
    }
    return value.replace(source, () => english);
  }
  function setLanguage(next) {
    if (!['zh', 'en'].includes(next) || next === lang) return;
    lang = next;
    try { localStorage.setItem(storageKey, next); } catch {}
    document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
    window.dispatchEvent(new CustomEvent('rubberbox:language', {detail: next}));
  }
  function endLineOffset(distance) {
    const metres=Math.abs(distance).toFixed(2);
    if(metres==='0.00') return t('端线上');
    return t((distance>0?'端线后 ':'端线前 ')+metres+' m');
  }
  globalThis.RubberI18n = {add, rule, t, setLanguage, endLineOffset, get lang() { return lang; }};
})();
