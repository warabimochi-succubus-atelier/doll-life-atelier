// 場面：その子が何をしているところか（仕様書「場面」）。PC の撮影セットで選ぶ。家の中かどうかだけを、合成の初めの大きさに使う。姿勢・目線などの例は USER_MANUAL.md の「場面の例」
// 画面（DOM）に依存しない。合成の状態を表す js/scene.js の Scene とは別のもの
const Story = (() => {
  const OUT = '外', HOME = '家の中';
  // doing：していること
  const LIST = [
    { id: 'view', place: OUT, label: '景色を眺める', doing: '池や海、町並みを見ています' },
    { id: 'walk', place: OUT, label: '歩いていく', doing: '道の先へ向かっています' },
    { id: 'stroll', place: OUT, label: '散歩の途中', doing: '足元や道ばたを見ながら歩いています' },
    { id: 'turn', place: OUT, label: '呼ばれて振り返る', doing: 'こちらに気づいたところです' },
    { id: 'window', place: HOME, label: '窓辺で外を見る', doing: '外を気にしています' },
    { id: 'hall', place: HOME, label: '廊下を通りかかる', doing: '家の中を歩いています' },
  ];
  const find = (id) => LIST.find((s) => s.id === id) ?? null;
  const isHome = (id) => find(id)?.place === HOME;

  // 背景の画面で、選んだ場面の下に出す文。家の中の場面なのに天候が違うときは知らせる
  function note(id, weather) {
    const s = find(id);
    if (!s) return '';
    return `${s.doing}。${s.place === HOME && weather !== '室内' ? '家の中で撮った背景なら、天候は「室内」を選んでください。' : ''}`;
  }

  // 一覧に出す名前：天候・場面・撮り方
  const summary = (set) => [set.weather, find(set.story)?.label, Shot.TEMPLATES.find((t) => t.id === set.template)?.label].filter(Boolean).join('・');

  return { LIST, find, isHome, note, summary };
})();
