// PC のアプリの「できあがった写真」の画面：iPhone へ送った写真と、PC のファイルから加えた写真を大きく並べる。保存と送り出しは pc/outbox.js
const PhotosView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const STATES = { waiting: 'iPhone で受け取れます', received: 'iPhone で受け取り済み', unsent: 'iPhone へ送っていません', unknown: 'iPhone へ送りました' };

  const urls = new Map(); // 一覧の写真の id → 写しの URL。同じ写真は使い回し、並べ直してもちらつかないようにする
  let shown = null, asked = 0, online = false, busy = false;

  const day = (at) => { const d = new Date(at), y = d.getFullYear(); return `${y === new Date().getFullYear() ? '' : `${y}年`}${d.getMonth() + 1}月${d.getDate()}日`; };
  const blobOf = (p) => p.image || p.thumb; // 前の版（0.99.5 まで）で送った写真は、小さな写しだけが残っている
  const fileName = (p) => (p.image && p.file) || `${p.file.replace(/\.[^.]*$/, '') || `${APP_INFO.filePrefix}-${p.at}`}.${blobOf(p).type === 'image/png' ? 'png' : 'jpg'}`;
  const visible = () => !$('[data-view="photos"]').hidden && !document.hidden;

  function error(text) {
    $('#photos-error').textContent = text;
    $('#photos-error').hidden = !text;
  }
  const failed = (e, text) => {
    if (!e.offline) console.error(e);
    error(e.offline ? Outbox.OFFLINE : e.userMessage || text);
  };

  async function load() {
    const mine = ++asked;
    let r;
    try { r = await Outbox.list(); } catch (e) {
      console.error(e);
      if (mine === asked) error('できあがった写真を読み込めませんでした。ほかのタブを閉じてから、再読み込みしてください。');
      return;
    }
    if (mine !== asked) return; // あとから確かめたほうを出す
    online = r.online;
    const has = (state) => r.photos.some((p) => p.state === state);
    $('#photos-empty').hidden = r.photos.length > 0;
    $('#photos-how').hidden = !has('waiting');
    $('#photos-offline').hidden = !has('unknown');
    const key = JSON.stringify(r.photos.map((p) => [p.id, p.name, p.state]));
    if (key === shown) return;
    shown = key;
    for (const [id, url] of urls) if (!r.photos.some((p) => p.id === id)) { URL.revokeObjectURL(url); urls.delete(id); }
    hidePeek();
    $('#photos-list').replaceChildren(...r.photos.map(card));
  }

  function card(p) {
    if (p.thumb && !urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.thumb));
    const button = (textContent, run, className = 'btn btn-small') => { const b = el('button', { type: 'button', className, textContent }); b.addEventListener('click', run); return b; };
    const img = p.thumb && el('img', { src: urls.get(p.id), alt: `${day(p.at)}の写真` });
    const picture = p.image ? button('', () => enlarge(p), 'photo-open') : el('div', { className: 'photo-open' });
    picture.append(img || el('span', { className: 'photo-none', textContent: 'プレビューなし' }));
    if (p.image) picture.setAttribute('aria-label', `${day(p.at)}の写真を大きく見る`);
    if (blobOf(p)) peekOn(picture, p);
    const actions = el('div', { className: 'pc-actions' });
    if (blobOf(p)) actions.append(button(p.image ? 'ファイルに保存' : 'ファイルに保存（小さな写し）', () => save(p)));
    if (p.image && (p.state === 'received' || p.state === 'unsent')) actions.append(button(p.state === 'unsent' ? 'iPhone へ送る' : 'もう一度送る', (e) => resend(p, e.target)));
    actions.append(button('消す', () => ask(p), 'btn btn-small btn-danger'));
    return el('li', {}, picture, el('p', { className: 'photo-day', textContent: day(p.at) }), el('p', { className: `photo-state ${p.state}`, textContent: STATES[p.state] }), actions);
  }

  async function resend(p, button) {
    error('');
    button.disabled = true;
    try { await Outbox.resend(p); } catch (e) { failed(e, '送れませんでした。'); button.disabled = false; }
    load();
  }

  function save(p) {
    const url = URL.createObjectURL(blobOf(p)), a = el('a', { href: url, download: fileName(p) });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ---- マウスを合わせたときの大きい表示 ----
  // 一覧の写しではなく元の画像を、元の大きさまで、窓に収まるだけ大きく出す。押せないようにしてあるので、写真の上に重なってもよい
  const WAIT = 250, EDGE = 12, GAP = 12, FRAME = 30; // 出すまでの時間（ミリ秒）、窓の端・写真との間・枠と余白の合計（画素）
  const box = el('div', { className: 'pair-peek', hidden: true });
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);
  let over = null, timer = 0, peekUrl = null;
  function hidePeek() {
    clearTimeout(timer);
    over = null;
    box.hidden = true;
    box.replaceChildren();
    if (peekUrl) URL.revokeObjectURL(peekUrl);
    peekUrl = null;
  }
  async function peek(target, p) {
    const img = el('img', { src: peekUrl = URL.createObjectURL(blobOf(p)), alt: '' });
    try { await img.decode(); } catch { return; }
    if (over !== target || !target.isConnected || !img.src.endsWith(peekUrl)) return;
    const w = document.documentElement.clientWidth, h = innerHeight, r = target.getBoundingClientRect();
    const scale = Math.min(1, (w - 2 * EDGE - FRAME) / img.naturalWidth, (h - 2 * EDGE - FRAME) / img.naturalHeight);
    img.style.width = `${Math.floor(img.naturalWidth * scale)}px`;
    img.style.height = `${Math.floor(img.naturalHeight * scale)}px`;
    box.replaceChildren(img);
    box.hidden = false;
    const { offsetWidth: bw, offsetHeight: bh } = box, clamp = (v, max) => Math.max(EDGE, Math.min(v, max));
    const right = w - r.right >= r.left; // 左右の広いほうに出す
    box.style.left = `${clamp(right ? r.right + GAP : r.left - GAP - bw, w - bw - EDGE)}px`;
    box.style.top = `${clamp(r.top + r.height / 2 - bh / 2, h - bh - EDGE)}px`;
  }
  function peekOn(target, p) {
    const enter = () => { if (over === target) return; hidePeek(); over = target; timer = setTimeout(() => peek(target, p), WAIT); };
    target.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') enter(); });
    target.addEventListener('pointerleave', hidePeek);
    target.addEventListener('focus', () => { if (target.matches(':focus-visible')) enter(); });
    target.addEventListener('blur', hidePeek);
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePeek(); });
  addEventListener('scroll', hidePeek, { passive: true, capture: true });
  for (const type of ['pointerdown', 'hashchange', 'resize', 'blur']) addEventListener(type, hidePeek);

  // ---- 大きく見る ----
  let large = null;
  function enlarge(p) {
    hidePeek();
    large = p;
    $('#photo-large').src = URL.createObjectURL(p.image);
    $('#photo-large').alt = `${day(p.at)}の写真`;
    $('#photo-dialog').showModal();
  }
  $('#photo-save').addEventListener('click', () => save(large));
  $('#photo-close').addEventListener('click', () => $('#photo-dialog').close());
  $('#photo-dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#photo-dialog').addEventListener('close', () => { hidePeek(); URL.revokeObjectURL($('#photo-large').src); $('#photo-large').removeAttribute('src'); });

  // ---- 消す ----
  let removing = null;
  function ask(p) {
    removing = p;
    $('#photo-delete-text').textContent = p.state === 'received' ? '「できあがった写真」から消します。元に戻せません（合成と、iPhone の写真アプリに保存した写真は残ります）。'
      : `「できあがった写真」から消します。元に戻せません（合成は残ります）。${p.state === 'unsent' ? '' : 'iPhone でも受け取れなくなります。'}`;
    $('#photo-delete-dialog').showModal();
  }
  $('#photo-delete-cancel').addEventListener('click', () => $('#photo-delete-dialog').close());
  $('#photo-delete-ok').addEventListener('click', async () => {
    const p = removing;
    $('#photo-delete-dialog').close();
    error('');
    try { await Outbox.remove(p); } catch (e) { failed(e, '消せませんでした。'); }
    load();
  });

  // ---- PC のファイルから加える ----
  $('#photos-file').addEventListener('change', async (e) => {
    const input = e.target, files = [...input.files], errors = [];
    if (busy) return;
    busy = true;
    error('');
    $('#photos-add').classList.add('busy');
    for (const f of files) {
      try { await Outbox.add(f); } catch (err) { console.error(err); errors.push(`${f.name}：${err.userMessage || '加えられませんでした。'}`); }
    }
    input.value = '';
    busy = false;
    $('#photos-add').classList.remove('busy');
    error(errors.join('\n'));
    load();
  });

  function show() { error(''); load(); }

  // 開いている間は、iPhone で受け取ったことが分かるように確かめる。つながっていなければ、窓に戻ったときだけ
  const refresh = () => { if (visible() && !busy) load(); };
  setInterval(() => { if (online) refresh(); }, 4000);
  addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);

  return { show };
})();
