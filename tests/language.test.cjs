const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function loadLocale(language) {
  const storage=new Map(language?[['rallytrace.language',language]]:[]);
  const browser={
    URL, location:{href:'https://example.test/'},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    document:{documentElement:{lang:'zh-CN'}}, CustomEvent:class {},
    dispatchEvent(){}
  };
  browser.window=browser;
  const sandbox=vm.createContext(browser);
  for(const file of ['i18n','en-markup','en-lab','en-rallies','en-phone','en-optical'])
    vm.runInContext(readFileSync(path.join(__dirname,'../dist/assets',file+'.js'),'utf8'),sandbox);
  return {locale:sandbox.RubberI18n,storage};
}

test('language selection persists while Chinese remains available as the source text',()=>{
  const {locale,storage}=loadLocale();
  assert.equal(locale.t('拍迹实验室'),'拍迹实验室');
  locale.setLanguage('en');
  assert.equal(storage.get('rallytrace.language'),'en');
  assert.equal(locale.t('拍迹实验室'),'RallyTrace Lab');
  assert.equal(locale.t('X（m）'),'X (m)');
  locale.setLanguage('zh');
  assert.equal(locale.t('X（m）'),'X（m）');
  assert.equal(storage.get('rallytrace.language'),'zh');
});

test('stored English applies to dynamic values and preserves units and layout whitespace',()=>{
  const {locale}=loadLocale('en');
  assert.equal(locale.t('准备接球 · 3 秒后发球'),'Get ready · Ball feeds in 3 s');
  assert.equal(locale.t('  触拍后 5.7 m/s · 9.2 r/s  '),'  After contact · 5.7 m/s · 9.2 r/s  ');
  assert.equal(locale.t('2.7 g'),'2.7 g');
  assert.equal(locale.t(0.02),0.02);
});

test('end-line offsets keep direction and precision in both languages',()=>{
  const {locale}=loadLocale();
  assert.equal(locale.endLineOffset(3.014),'端线后 3.01 m');
  locale.setLanguage('en');
  assert.equal(locale.endLineOffset(2.70),'2.70 m behind the end line');
  assert.equal(locale.endLineOffset(-.3451),'0.35 m in front of the end line');
  assert.equal(locale.endLineOffset(-.0001),'On the end line');
});
