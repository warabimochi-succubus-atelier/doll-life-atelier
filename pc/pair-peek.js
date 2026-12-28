// 撮影セットの一覧で、マウスを合わせた（キーボードで選んだ）セットの背景とドール写真を、切り落とさずに大きく出す。画像は一覧のもの（js/set-view.js）を使う
(() => {
  const WAIT = 250; // マウスが通り過ぎただけで出ないように待つ時間（ミリ秒）
  const EDGE = 12, GAP = 12, PAD = 14, PLUS = 24; // 窓の端・カードとの間・内側の余白・「＋」の幅
  const MAX = 440, MIN = 220; // 写真の高さ（画素）
  const list = document.querySelector('#set-list');

  const box = Object.assign(document.createElement('div'), { className: 'pair-peek', hidden: true });
  box.setAttribute('aria-hidden', 'true'); // 一覧と同じ写真なので、読み上げない
  document.body.append(box);

  let over = null, timer = 0; // over：マウスを合わせている（キーボードで選んでいる）セット
  function hide() {
    clearTimeout(timer);
    over = null;
    box.hidden = true;
    box.replaceChildren();
  }

  function show(card) {
    const images = [...card.querySelectorAll('.pair-thumbs img')].filter((i) => i.naturalWidth);
    if (!card.isConnected || !images.length) return;
    const more = Number(card.querySelector('.pair-stack')?.dataset.more ?? 0);
    const row = Object.assign(document.createElement('div'), { className: 'pair-peek-row' });
    const shown = images.map((i) => Object.assign(document.createElement('img'), { src: i.src, alt: '', className: i.className }));
    shown.forEach((img, n) => {
      if (n === 1) row.append(Object.assign(document.createElement('span'), { textContent: '＋' }));
      row.append(img);
    });
    box.replaceChildren(row, ...(more ? [Object.assign(document.createElement('p'), { textContent: `ほか ${more} 枚` })] : []));

    // カードの下か上の、広いほうに収まる高さにする。どちらも狭いときは、カードに重ねる
    const r = card.getBoundingClientRect(), w = document.documentElement.clientWidth, h = innerHeight;
    const extra = 2 * PAD + 2 + (more ? 28 : 0), below = h - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
    const room = Math.min(Math.max(MIN, Math.max(below, above) - extra), h - 2 * EDGE - extra);
    const aspect = images.reduce((a, i) => a + i.naturalWidth / i.naturalHeight, 0);
    const wide = w - 2 * EDGE - 2 * PAD - 2 - GAP * images.length - (images.length > 1 ? PLUS : 0);
    const height = Math.floor(Math.min(MAX, room, wide / aspect));
    shown.forEach((img, n) => {
      img.style.height = `${height}px`;
      img.style.width = `${Math.round(height * images[n].naturalWidth / images[n].naturalHeight)}px`;
    });
    box.hidden = false;
    const { offsetWidth: bw, offsetHeight: bh } = box, clamp = (v, max) => Math.max(EDGE, Math.min(v, max));
    box.style.left = `${clamp(r.left + r.width / 2 - bw / 2, w - bw - EDGE)}px`;
    box.style.top = `${clamp(below >= above ? r.bottom + GAP : r.top - GAP - bh, h - bh - EDGE)}px`;
  }

  function enter(card) {
    if (card === over) return;
    const now = !box.hidden; // もう出ているときは、待たずに切り替える
    hide();
    over = card;
    if (now) show(card); else timer = setTimeout(() => show(card), WAIT);
  }

  const cardOf = (e) => e.target.closest?.('a.set');
  list.addEventListener('pointerover', (e) => { const c = cardOf(e); if (c && e.pointerType === 'mouse') enter(c); });
  list.addEventListener('pointerout', (e) => { if (over && !over.contains(e.relatedTarget) && !e.relatedTarget?.closest?.('#set-list a.set')) hide(); });
  list.addEventListener('focusin', (e) => { const c = cardOf(e); if (c?.matches(':focus-visible')) enter(c); });
  list.addEventListener('focusout', hide);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  addEventListener('scroll', hide, { passive: true, capture: true });
  for (const type of ['pointerdown', 'hashchange', 'resize', 'blur']) addEventListener(type, hide);
})();
