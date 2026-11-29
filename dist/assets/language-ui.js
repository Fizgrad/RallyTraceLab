(() => {
  'use strict';
  const locale = window.RubberI18n;
  const button = document.getElementById('language-switch');
  const originals = new WeakMap();
  const attributes = ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'alt', 'placeholder', 'label', 'content'];
  const skip = 'script, style, textarea, template, #language-switch';
  function localize(node, key, current, write) {
    let values = originals.get(node);
    const previous = values?.get(key);
    const source = previous?.output === current ? previous.source : current;
    if (!previous && locale.lang === 'zh') return;
    const output = locale.t(source);
    if (current !== output) write(output);
    if (source === output) {
      values?.delete(key);
    } else {
      if (!values) { values = new Map(); originals.set(node, values); }
      values.set(key, {source, output});
    }
  }
  function localizeAttribute(el, key) {
    const value = el.getAttribute(key);
    if (value != null) localize(el, key, value, output => el.setAttribute(key, output));
  }
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.parentElement || node.parentElement.matches(skip)) return;
      localize(node, '', node.data, output => { node.data = output; });
    } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(skip)) {
      for (const key of attributes) if (node.hasAttribute(key)) localizeAttribute(node, key);
      for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
    }
  }
  const observer = new MutationObserver(records => {
    if (locale.lang !== 'en') return;
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) walk(node);
      } else if (record.type === 'characterData') {
        walk(record.target);
      } else if (!record.target.matches(skip)) {
        localizeAttribute(record.target, record.attributeName);
      }
    }
  });
  function refresh() {
    observer.disconnect();
    const english = locale.lang === 'en';
    document.documentElement.lang = english ? 'en' : 'zh-CN';
    button.lang = english ? 'zh-CN' : 'en';
    button.textContent = english ? '中文' : 'English';
    button.setAttribute('aria-label', english ? '切换到中文' : 'Switch to English');
    walk(document.documentElement);
    if (english) observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes
    });
  }
  button.addEventListener('click', () => {
    locale.setLanguage(locale.lang === 'en' ? 'zh' : 'en');
    // A shared ?lang= link should reload in the language its reader just chose.
    try {
      const url = new URL(location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', locale.lang);
        history.replaceState(history.state, '', url);
      }
    } catch {}
  });
  window.addEventListener('rubberbox:language', refresh);
  refresh();
})();
