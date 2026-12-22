// まとめて書き出すときの保存先（PC のアプリの外側）：フォルダを選ばせ、そこに新しいファイルを書く。
// ページにはフォルダの名前だけを渡し、場所（パス）は渡さない。書けるのは、選んだフォルダのすぐ下の、決まった形の名前の新しいファイルだけ（上書きしない）
const fs = require('node:fs/promises');
const path = require('node:path');

const NAME = /^[a-z0-9][a-z0-9-]{0,99}\.(jpg|png|mp4)$/i; // js/batch.js の name と拡張子

// pick(前に選んだフォルダ) は、選んだフォルダのパスか null を返す関数（main.js でフォルダを選ぶ画面を出す）
function create({ pick }) {
  let dir = null, id = 0;
  return {
    // 戻り値：{ id, name }。選ぶのをやめたら null
    async pick() {
      const chosen = await pick(dir);
      if (!chosen) return null;
      dir = chosen;
      return { id: ++id, name: path.basename(chosen) || chosen };
    },
    // data：Uint8Array。for_：pick の id（後から選び直したフォルダに、前の書き出しの続きを書かないため）
    async save(for_, name, data) {
      if (!dir || for_ !== id) throw new Error('folder');
      if (typeof name !== 'string' || !NAME.test(name) || !(data instanceof Uint8Array)) throw new Error('name');
      const file = path.join(dir, name);
      let handle;
      try { handle = await fs.open(file, 'wx'); } catch (e) { throw new Error(e.code === 'EEXIST' ? 'exists' : `write ${e.code}`); }
      try { await handle.writeFile(data); await handle.close(); } catch (e) {
        await handle.close().catch(() => {});
        await fs.unlink(file).catch(() => {}); // 自分が作った、書きかけのファイルを残さない
        throw new Error(`write ${e.code}`);
      }
    },
  };
}

module.exports = { create, NAME };
