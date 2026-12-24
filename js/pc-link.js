// PC の受け取りのページのアドレス（受け取りの窓の QR コードか、手で入れた文字）を調べる。
// 家の中のネットワーク（プライベートアドレス）の https だけを通す。ほかのサイトを、アプリの画面の中に開かないため。
// QR コードの # の後ろは「番号」か「番号.起動の印」（外側の版 1.5.2 から。electron/receive.js の qrText）。# の後ろは通信では送られない
const PcLink = (() => {
  const PORT = 8770; // 受け取りのページの口（electron/receive.js・tools/receive/receive.py と同じ）

  // 戻り値：{ origin, host, code, url }。使えないアドレスなら null
  function parse(text) {
    const m = String(text ?? '').trim().match(/^(?:https:\/\/)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?\/?(?:#(\d{6}(?:\.[0-9a-f]{8})?))?$/i);
    if (!m) return null;
    const [a, b, c, d] = m.slice(1, 5).map(Number), port = Number(m[5] || PORT);
    if ([a, b, c, d].some((n) => n > 255) || port < 1 || port > 65535) return null;
    if (!(a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return null;
    const host = `${a}.${b}.${c}.${d}:${port}`, origin = `https:/${'/'}${host}`, code = m[6] ? m[6].toLowerCase() : '';
    return { origin, host, code, url: `${origin}/${code ? `#${code}` : ''}` };
  }

  return { PORT, parse };
})();
