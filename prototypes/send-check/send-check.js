// ホーム画面のアプリの中から、PC の受け取りページ（自己署名の証明書）を開けるかを確かめる。
// 写真は扱わない。アドレスと記録は、この端末の localStorage にだけ置く（記録にはアドレスを入れない）
const $ = (s) => document.querySelector(s);
const KEY = 'send-check';
const PORT = 8770;
const RESULTS = ['（まだ）', '警告なしで開けた', '警告を越えて開けた', '警告が出て進めなかった', '白い画面・エラーになった', '何も起きなかった', 'Safari に切り替わった'];
const SENT = '写真も送れて、このページに戻れた';

const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const data = { address: saved.address || '', results: saved.results || {}, log: saved.log || [] };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { console.error(e); } };

const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const pageId = Math.random().toString(36).slice(2, 6); // 戻ったときに、開き直されたか（id が変わる）を見分ける

function note(text) {
  data.log.push(`${new Date().toLocaleTimeString('ja-JP')} [${pageId}] ${text}`);
  data.log = data.log.slice(-60);
  save();
  show();
}

function report() {
  const results = [...document.querySelectorAll('select[data-way]')].map((s) => `${s.dataset.way}：${data.results[s.dataset.way] || RESULTS[0]}`);
  return [
    `ホーム画面のアプリ：${standalone ? 'はい' : 'いいえ'}`,
    `QR を読む機能（BarcodeDetector）：${'BarcodeDetector' in window ? 'あり' : 'なし'}、カメラ：${navigator.mediaDevices?.getUserMedia ? 'あり' : 'なし'}`,
    navigator.userAgent, ...results, ...data.log,
  ].join('\n');
}
const show = () => { $('#log').textContent = report(); };

// 家の中のネットワークのアドレスだけを受け付ける（ほかのサイトを開かない）
function targetUrl(text) {
  const m = text.trim().match(/^(?:https:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\/?$/i);
  if (!m) return null;
  const [a, b, c, d] = m[1].split('.').map(Number);
  const port = Number(m[2] || PORT);
  if ([a, b, c, d].some((n) => n > 255) || port < 1 || port > 65535) return null;
  if (!(a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return null;
  return `https://${a}.${b}.${c}.${d}:${port}/`;
}

function update() {
  const url = targetUrl(data.address);
  for (const id of ['#open-a', '#open-b']) {
    $(id).classList.toggle('off', !url);
    if (url) $(id).href = url; else $(id).removeAttribute('href');
  }
  $('#open-c').disabled = !url;
  $('#target').textContent = url ? `開く先：${url}` : data.address ? '家の中のアドレス（192.168.… など）を入れてください' : '';
}

$('#state').textContent = standalone ? 'ホーム画面のアプリとして開いています。このまま試せます。' : 'いまはブラウザで開いています。共有ボタン →「ホーム画面に追加」で入れ、そのアイコンから開いて試してください。';
$('#state').classList.toggle('good', standalone);

$('#address').value = data.address;
$('#address').addEventListener('input', (e) => { data.address = e.target.value; save(); update(); });
$('#open-a').addEventListener('click', () => note('A を押した'));
$('#open-b').addEventListener('click', () => note('B を押した'));
$('#open-c').addEventListener('click', () => {
  const url = targetUrl(data.address);
  if (!url) return;
  const frame = document.createElement('iframe');
  frame.title = 'PC の受け取りページ';
  frame.src = url;
  $('#frame').replaceChildren(frame);
  note('C を押した');
});

for (const select of document.querySelectorAll('select[data-way]')) {
  const way = select.dataset.way;
  select.append(...[...RESULTS, SENT].map((t) => new Option(t, t)));
  select.value = data.results[way] || RESULTS[0];
  select.addEventListener('change', () => { data.results[way] = select.value; note(`${way} の結果：${select.value}`); });
}

$('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(report());
    $('#copied').textContent = 'コピーしました';
  } catch {
    $('#copied').textContent = 'コピーできませんでした。下の記録を長押しして選んでください';
  }
});
$('#clear').addEventListener('click', () => {
  data.log = [];
  data.results = {};
  document.querySelectorAll('select[data-way]').forEach((s) => { s.value = RESULTS[0]; });
  save();
  show();
});

document.addEventListener('visibilitychange', () => note(document.hidden ? '画面が隠れた' : '画面に戻った'));
window.addEventListener('pageshow', (e) => note(e.persisted ? '元のページに戻った（そのまま）' : 'ページを開いた'));
update();
