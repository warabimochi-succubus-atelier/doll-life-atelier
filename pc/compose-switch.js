// 合成の画面の、ドール写真の切り替え：見本の下に、同じ撮影セットのドール写真を並べる。押すと、その写真の合成へ移る
const ComposeSwitch = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  let current = null; // 開いている合成のドール写真 { id, setId }
  let urls = [], turn = 0, moved = false; // moved：この並びから移ってきたか（押した所にフォーカスを戻す）

  const release = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
  const imageUrl = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

  function go(e, href) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    moved = true;
    location.replace(href); // 「戻る」で、見くらべた写真を1枚ずつ戻らずに、合成へ来る前の画面へ戻れるように
  }

  // 切り抜きがまだの写真は、ドール写真のダイアログを開く（#take/ へのリンクは pc/take-view.js が受ける）
  function item(t, i) {
    const here = t.id === current.id, img = el('img', { src: imageUrl(t.cutout?.thumb ?? t.thumb), alt: '', className: t.cutout ? 'checker' : '' });
    if (!t.cutout) return el('a', { href: `#take/${t.id}` }, img, el('span', { textContent: '切り抜きがまだ' }));
    const a = el('a', { href: `#compose/${t.id}`, onclick: (e) => { if (here) e.preventDefault(); else go(e, `#compose/${t.id}`); } }, img, ...(here ? [el('span', { textContent: 'この写真' })] : []));
    a.setAttribute('aria-label', `ドール写真 ${i + 1} の合成`);
    if (here) a.setAttribute('aria-current', 'true');
    return a;
  }

  // 開いている写真が見える所まで、並びを横に送る
  function center() {
    const box = $('#compose-switch'), here = box.querySelector('[aria-current]');
    if (here) box.scrollLeft = here.offsetLeft - (box.clientWidth - here.offsetWidth) / 2;
  }
  // 並びの幅が変わったら送り直す。自分で送ったあとは、隣の要約の長さで幅が変わっても戻さず、窓の幅が変わったときだけ送り直す
  let sent = false, width = innerWidth; // sent：この写真を開いてから、自分で並びを送ったか
  for (const type of ['wheel', 'pointerdown', 'keydown']) $('#compose-switch').addEventListener(type, () => { sent = true; }, { passive: true });
  new ResizeObserver(() => {
    if (!sent || width !== innerWidth) center();
    width = innerWidth;
  }).observe($('#compose-switch'));

  async function render() {
    const take = current, mine = ++turn;
    const takes = await Store.takes(take.setId).catch((e) => { console.error(e); return []; });
    if (mine !== turn || take !== current) return;
    release();
    const box = $('#compose-switch'), few = takes.length < 2;
    box.hidden = few;
    box.replaceChildren(...(few ? [] : takes.map((t, i) => el('li', {}, item(t, i)))));
    sent = false;
    center();
    if (moved) $('#compose-switch [aria-current]')?.focus({ preventScroll: true });
    moved = false;
    dispatchEvent(new Event('resize')); // 見本の大きさが変わるので、描き直させる
  }

  function show(take) { current = take; return render(); }
  function hide() { current = null; turn++; release(); $('#compose-switch').replaceChildren(); }

  addEventListener('takesaved', () => { if (current) render(); }); // 開いている間に、まとめての切り抜きが終わったとき

  return { show, hide };
})();
