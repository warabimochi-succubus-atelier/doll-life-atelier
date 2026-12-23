// 「元に戻す」の記録：変え終わるたびに settle で今の値を渡し、undo で1つ前の値を受け取る。値は JSON にできるもの
const History = (() => {
  const LIMIT = 50; // 覚えておく数

  function create() {
    let stack = [], held = null; // 前の値（古い順）と、最後に決まった値。どちらも JSON の文字列
    // 初めの値を決め、前の記録を捨てる
    const start = (value) => { stack = []; held = JSON.stringify(value); };
    // 変わっていれば、1回の変更として覚える
    function settle(value) {
      const next = JSON.stringify(value);
      if (next === held) return;
      stack.push(held);
      if (stack.length > LIMIT) stack.shift();
      held = next;
    }
    // 1つ前の値（なければ null）。まだ settle していない変更も、1回と数えて戻す
    function undo(value) {
      settle(value);
      if (!stack.length) return null;
      held = stack.pop();
      return JSON.parse(held);
    }
    return { start, settle, undo, any: () => stack.length > 0 };
  }

  return { create };
})();
