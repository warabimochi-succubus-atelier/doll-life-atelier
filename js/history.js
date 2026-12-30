// 「元に戻す」「やり直す」の記録：変え終わるたびに settle で今の値を渡し、undo で1つ前、redo で戻す前の値を受け取る。値は JSON にできるもの
const History = (() => {
  const LIMIT = 50; // 覚えておく数

  function create() {
    let stack = [], ahead = [], held = null; // 前の値（古い順）、戻した値（やり直す順の逆）、最後に決まった値。どれも JSON の文字列
    // 初めの値を決め、前の記録を捨てる
    const start = (value) => { stack = []; ahead = []; held = JSON.stringify(value); };
    // 変わっていれば、1回の変更として覚える。戻した後に変えたら、やり直す先は捨てる
    function settle(value) {
      const next = JSON.stringify(value);
      if (next === held) return;
      stack.push(held);
      if (stack.length > LIMIT) stack.shift();
      held = next;
      ahead = [];
    }
    // 戻した値を当てはめた結果で、最後に決まった値を置き換える（計算し直して少し変わっても、新しい変更と数えない）
    const amend = (value) => { held = JSON.stringify(value); };
    // 1つ前の値（なければ null）。まだ settle していない変更も、1回と数えて戻す
    function undo(value) {
      settle(value);
      if (!stack.length) return null;
      ahead.push(held);
      held = stack.pop();
      return JSON.parse(held);
    }
    // 戻す前の値（なければ null）
    function redo(value) {
      settle(value);
      if (!ahead.length) return null;
      stack.push(held);
      held = ahead.pop();
      return JSON.parse(held);
    }
    // 覚えている値のすべて（使わなくなったマスクの写しを捨てるために見る）
    const all = () => [...stack, held, ...ahead].map((v) => JSON.parse(v));
    return { start, settle, amend, undo, redo, all, any: () => stack.length > 0, anyAhead: () => ahead.length > 0 };
  }

  return { create };
})();
