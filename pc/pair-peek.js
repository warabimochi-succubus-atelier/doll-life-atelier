// マウスを合わせた（キーボードで選んだ）カードの写真を、切り落とさずに大きく出す。画像は一覧のもの（js/set-view.js）を使う。
// 撮影セットの一覧では背景とドール写真、撮影セットの画面のドール写真では切り抜き前と切り抜き後を並べる
(() => {
  const WAIT = 250; // マウスが通り過ぎただけで出ないように待つ時間（ミリ秒）
  const EDGE = 12, GAP = 12, PAD = 14, PLUS = 24; // 窓の端・カードとの間・内側の余白・「＋」の幅
  const MAX = 440, MIN = 220; // 写真の高さ（画素）
  const lists = [document.querySelector('#set-list'), document.querySelector('#take-list')];
  const CARDS = '#set-list a.set, #take-list a.set';

  const box = Object.assign(document.createElement('div'), { className: 'pair-peek', hidden: true });
  box.setAttribute('aria-hidden', 'true'); // 一覧と同じ写真なので、読み上げない
  document.body.append(box);

  let over = null, timer = 0; // over：マウスを合わせている（キーボードで選んでいる）カード
  function hide() {
    clearTimeout(timer);
    over = null;
    box.hidden = true;
    box.replaceChildren();
  }

  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  const ready = (i) => i.naturalWidth > 0;
  // 並べる写真 { images（大きさの分かる画像）, labels（下に付ける名前）, mark（1枚目と2枚目の間の印） }
  async function photosOf(card) {
    if (!card.dataset.before) return { images: [...card.querySelectorAll('.pair-thumbs img')].filter(ready), labels: [], mark: '＋' };
    const before = make('img', { src: card.dataset.before }), after = card.querySelector('img.checker');
    await before.decode().catch(() => {});
    const images = [before, after].filter((i) => i && ready(i));
    return { images, labels: images.map((i) => (i === before ? '切り抜き前' : '切り抜き後')), mark: '→' };
  }

  async function show(card) {
    const { images, labels, mark } = await photosOf(card);
    if (over !== card || !card.isConnected || !images.length) return;
    const more = Number(card.querySelector('.pair-stack')?.dataset.more ?? 0);
    const row = make('div', { className: 'pair-peek-row' });
    const shown = images.map((i) => make('img', { src: i.src, alt: '', className: i.className }));
    shown.forEach((img, n) => {
      if (n === 1) row.append(make('span', { textContent: mark }));
      if (!labels[n]) { row.append(img); return; }
      const figure = make('figure', {});
      figure.append(img, make('figcaption', { textContent: labels[n] }));
      row.append(figure);
    });
    box.replaceChildren(row, ...(more ? [make('p', { textContent: `ほか ${more} 枚` })] : []));

    // カードの下か上の、広いほうに収まる高さにする。どちらも狭いときは、カードに重ねる
    const r = card.getBoundingClientRect(), w = document.documentElement.clientWidth, h = innerHeight;
    const extra = 2 * PAD + 2 + (more || labels.length ? 28 : 0), below = h - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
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
  for (const list of lists) {
    list.addEventListener('pointerover', (e) => { const c = cardOf(e); if (c && e.pointerType === 'mouse') enter(c); });
    list.addEventListener('pointerout', (e) => { if (over && !over.contains(e.relatedTarget) && !e.relatedTarget?.closest?.(CARDS)) hide(); });
    list.addEventListener('focusin', (e) => { const c = cardOf(e); if (c?.matches(':focus-visible')) enter(c); });
    list.addEventListener('focusout', hide);
  }
  addEventListener('takesshown', hide); // 一覧を作り直したとき
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  addEventListener('scroll', hide, { passive: true, capture: true });
  for (const type of ['pointerdown', 'hashchange', 'resize', 'blur']) addEventListener(type, hide);
})();
