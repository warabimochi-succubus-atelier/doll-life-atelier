// 場面：その子が何をしているところか（仕様書「場面」）。背景に要るもの、姿勢と目線、カメラの位置を案内する文のもと。計算には使わない。
// 画面（DOM）に依存しない。合成の状態を表す js/scene.js の Scene とは別のもの
const Story = (() => {
  const OUT = '外', HOME = '家の中';
  // doing：していること、back：背景に要るもの、pose：姿勢、gaze：目線、camera：カメラの位置、ease：合成しやすさ
  const LIST = [
    { id: 'view', place: OUT, label: '景色を眺める', ease: 'やさしい', doing: '池や海、町並みを見ています',
      back: '奥に見せたい景色、手前に立てる場所', pose: '景色のほうを向いて立たせます', gaze: '景色のほうへ。顔は少し見えるくらいで十分です', camera: '真後ろか、斜め後ろから撮ります' },
    { id: 'walk', place: OUT, label: '歩いていく', ease: 'やさしい', doing: '道の先へ向かっています',
      back: '奥へ続く道', pose: '片足を前に出し、腕を少し振った形にします', gaze: '道の先へ', camera: '後ろから撮ります' },
    { id: 'stroll', place: OUT, label: '散歩の途中', ease: 'ふつう', doing: '足元や道ばたを見ながら歩いています',
      back: '道や境内、庭。歩いていく先も写します', pose: '片足を前に出し、体を進む先へ向けます', gaze: '足元か、進む先へ。カメラは見ません', camera: '斜め前か、横から撮ります' },
    { id: 'turn', place: OUT, label: '呼ばれて振り返る', ease: 'ふつう', doing: 'こちらに気づいたところです',
      back: '「景色を眺める」「歩いていく」と同じ背景。家の中でも使えます', pose: '体は奥へ向けたまま、顔だけをこちらへ回します', gaze: 'カメラのほうへ。カメラを見るのは、この場面だけにします', camera: '後ろか、斜め後ろから撮ります' },
    { id: 'window', place: HOME, label: '窓辺で外を見る', ease: 'やさしい', doing: '外を気にしています',
      back: '窓と、その手前の床。窓の光が入っている時間に撮ります', pose: '窓のほうを向いて立たせます', gaze: '窓の外へ', camera: '横か、斜めから撮ります。光も窓の側から当てます' },
    { id: 'hall', place: HOME, label: '廊下を通りかかる', ease: 'やさしい', doing: '家の中を歩いています',
      back: '廊下と、その先の部屋や開いたドア', pose: '片足を前に出し、体を進む先へ向けます', gaze: '進む先か、少し横へ。カメラは見ません', camera: '斜め前から撮ります' },
  ];
  const find = (id) => LIST.find((s) => s.id === id) ?? null;
  const isHome = (id) => find(id)?.place === HOME;

  // 背景の画面で、選んだ場面の下に出す文。家の中の場面なのに天候が違うときは知らせる
  function note(id, weather) {
    const s = find(id);
    if (!s) return '';
    return `${s.doing}。${s.place === HOME && weather !== '室内' ? '家の中で撮った背景なら、天候は「室内」を選んでください。' : ''}`;
  }

  // 撮影ガイドに出す、撮り方の行 [見出し, 文]。場面を選んでいなければ空
  function guide(id) {
    const s = find(id);
    return s ? [['姿勢', s.pose], ['目線', s.gaze], ['カメラ', s.camera]] : [];
  }

  // 一覧に出す名前：天候・場面・撮り方
  const summary = (set) => [set.weather, find(set.story)?.label, Shot.TEMPLATES.find((t) => t.id === set.template)?.label].filter(Boolean).join('・');

  return { LIST, find, isHome, note, guide, summary };
})();
