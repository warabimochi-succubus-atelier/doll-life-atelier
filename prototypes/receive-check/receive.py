"""写真の受け取りサーバー（試作）

iPhone から同じ Wi-Fi の PC へ写真を送り、撮影情報（傾き・位置情報など）が残るかを確かめる。

使い方: python prototypes/receive-check/receive.py [ポート番号]   （既定は 8770）

- https で待ち受ける（証明書は tools/dev-server.py と同じ、この PC で作った自己署名証明書）
- 起動するたびに6桁の番号を作って、この画面に出す。番号が合う送信だけを受け取る。10回まちがえたら止まる
- 受け取った写真は test-photos/received/ に保存する（位置情報を含むので、リポジトリには入れない）
- 応答するのは受け取りのページ（/）と送信（/upload）だけ。リポジトリのファイルは配信しない
- この PC の中だけで、受け取った写真の一覧と中身を読み出せる（http://127.0.0.1:8771/。PC のアプリが読み込む試し）。
  ほかの端末からはつながらない。読めるのは、下の ALLOWED のアプリの場所（オリジン）のページだけ
- 送り出し：PC のアプリが完成した画像を置き（POST http://127.0.0.1:8771/outbox）、iPhone が受け取りのページで
  番号を入れて受け取る（test-photos/outbox/）。位置情報の入った画像は置かせない
- 公共の Wi-Fi では使わない。使い終わったら Ctrl+C で止める
"""
import hmac
import importlib.util
import json
import secrets
import ssl
import subprocess
import sys
import threading
import time
from urllib.parse import unquote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SAVE = ROOT / 'test-photos' / 'received'
OUTBOX = ROOT / 'test-photos' / 'outbox'
LIMIT = 80 * 1024 * 1024  # 1枚の上限（48MP の HEIC・JPEG でも足りる大きさ）
MAX_FAILS = 10

# 証明書と IP アドレスの調べ方は、tools/dev-server.py のものを使う
_spec = importlib.util.spec_from_file_location('dev_server', ROOT / 'tools' / 'dev-server.py')
dev_server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dev_server)

CODE = f'{secrets.randbelow(10 ** 6):06d}'
state = {'fails': 0, 'count': 0}
lock = threading.Lock()
PAGE = (HERE / 'page.html').read_bytes()
EXT = {'JPEG': '.jpg', 'PNG': '.png'}
LOCAL_PORT = 8771
# 受け取った写真を読み出してよいページの場所（公開しているアプリと、開発用のサーバー）
ALLOWED = {
    'https://warabimochi-succubus-atelier.github.io',
    'http://localhost:8766', 'http://127.0.0.1:8766',
    'https://localhost:8767', 'https://127.0.0.1:8767',
}
TYPES = {'.jpg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic'}
summaries = {}


def summarize(path):
    # 撮影情報のまとめ（位置情報は「あり・なし」だけ）。一度読んだものは覚えておく
    key = str(path)
    if key not in summaries:
        try:
            run = subprocess.run(['node', str(HERE / 'summary.js'), str(path)], capture_output=True, text=True, encoding='utf-8', timeout=30)
            summaries[key] = json.loads(run.stdout)
        except Exception as e:  # 撮影情報が読めなくても、受け取りは済んでいる
            summaries[key] = {'error': f'撮影情報を読めませんでした: {e}'}
    return summaries[key]


def files_in(folder):
    return sorted((p for p in folder.glob('*') if p.suffix in TYPES), reverse=True) if folder.exists() else []


def file_in(folder, name):
    # 保存先のファイルだけ（.. や区切りを含む名前は断る）。なければ None
    path = folder / name
    if '/' in name or '\\' in name or name.startswith('.') or path.suffix not in TYPES or not path.is_file():
        return None
    return path


def code_ok(given):
    """番号を確かめる。まちがいが多すぎるときは None（受け取りも送り出しも止める）"""
    with lock:
        if state['fails'] >= MAX_FAILS:
            return None
        if hmac.compare_digest(given or '', CODE):
            return True
        state['fails'] += 1
        print(f'番号がちがう通信を断りました（{state["fails"]}回目）')
        return False


def kind_of(head):
    if head[:2] == b'\xff\xd8':
        return 'JPEG'
    if head[:4] == b'\x89PNG':
        return 'PNG'
    if head[4:8] == b'ftyp':
        return 'HEIF'
    return None


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def check_code(self):
        ok = code_ok(self.headers.get('X-Code'))
        if ok is None:
            self.send_json(403, {'error': '番号のまちがいが多いため、止めました。サーバーを起動し直してください'})
        elif not ok:
            self.send_json(403, {'error': '番号がちがいます'})
        return bool(ok)

    def do_GET(self):
        # 送り出し：完成した画像の一覧と中身（番号が要る）
        if self.path == '/outbox':
            if self.check_code():
                self.send_json(200, [{'name': p.name, 'bytes': p.stat().st_size} for p in files_in(OUTBOX)])
            return
        if self.path.startswith('/outbox/'):
            if not self.check_code():
                return
            path = file_in(OUTBOX, unquote(self.path[len('/outbox/'):]))
            if not path:
                self.send_error(404)
                return
            body = path.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', TYPES[path.suffix])
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
            print(f'送り出し: {path.name} を iPhone へ')
            return
        if self.path.split('?')[0] != '/':
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(PAGE)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src blob:")
        self.end_headers()
        self.wfile.write(PAGE)

    def do_POST(self):
        if self.path != '/upload':
            self.send_error(404)
            return
        length = int(self.headers.get('Content-Length') or 0)
        if not 0 < length <= LIMIT:
            self.close_connection = True
            self.send_json(413, {'error': '大きさが受け取れる範囲を超えています'})
            return
        body = self.rfile.read(length)  # 断るときも先に読み切る（途中で切ると、端末には通信の失敗としか見えない）
        if not self.check_code():
            return
        kind = kind_of(body[:16])
        if not kind:
            self.send_json(415, {'error': '写真（JPEG・HEIC・PNG）ではありません'})
            return
        with lock:
            state['count'] += 1
            n = state['count']
        # ファイル名は端末から来た名前を使わず、こちらで付ける
        SAVE.mkdir(parents=True, exist_ok=True)
        path = SAVE / f'{time.strftime("%Y%m%d-%H%M%S")}-{n:03d}{EXT.get(kind, ".heic")}'
        path.write_bytes(body)
        summary = summarize(path)
        sent = {'name': unquote(self.headers.get('X-File-Name', '')), 'type': self.headers.get('X-File-Type', ''), 'picker': unquote(self.headers.get('X-Picker', ''))}
        print(f'受け取り: {path.name}（{sent["picker"]}、端末での名前 {sent["name"]}・{sent["type"]}）')
        print('  ' + json.dumps(summary, ensure_ascii=False))
        self.send_json(200, {'saved': path.name, 'summary': summary})

    def log_message(self, *args):  # 通信の記録は出さない（上の print で足りる）
        pass


class LocalHandler(BaseHTTPRequestHandler):
    """この PC の中だけの読み出し口。GET /list（一覧）と GET /file/名前（中身）"""

    def cors(self):
        origin = self.headers.get('Origin')
        if origin in ALLOWED:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            # 公開のページから、この PC の中（ローカル ネットワーク）を読むことを許す（Chrome の Private Network Access）
            if self.headers.get('Access-Control-Request-Private-Network') == 'true':
                self.send_header('Access-Control-Allow-Private-Network', 'true')

    def do_OPTIONS(self):
        ok = self.headers.get('Origin') in ALLOWED
        self.send_response(204 if ok else 403)
        if ok:
            self.send_header('Access-Control-Allow-Methods', 'GET, POST')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-File-Name')
        self.end_headers()

    def send_response(self, code, message=None):
        super().send_response(code, message)
        self.send_header('Cache-Control', 'no-store')
        self.cors()

    def do_GET(self):
        origin = self.headers.get('Origin')
        print(f'読み出し: {self.path}（{origin or "Origin なし"}）')
        # ほかのサイトのページからの読み出しは断る（Origin のない、アドレス欄から直接の読み出しは許す）
        if origin and origin not in ALLOWED:
            self.send_error(403)
            return
        if self.path == '/list':
            files = files_in(SAVE)
            body = json.dumps([{'name': p.name, 'bytes': p.stat().st_size, 'type': TYPES[p.suffix], 'summary': summarize(p)} for p in files], ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
        elif self.path.startswith('/file/'):
            path = file_in(SAVE, unquote(self.path[len('/file/'):]))
            if not path:
                self.send_error(404)
                return
            body = path.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', TYPES[path.suffix])
        else:
            self.send_error(404)
            return
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        """送り出し：PC のアプリが完成した画像を置く（POST /outbox）"""
        origin = self.headers.get('Origin')
        if self.path != '/outbox' or origin not in ALLOWED:
            self.send_error(403 if self.path == '/outbox' else 404)
            return
        length = int(self.headers.get('Content-Length') or 0)
        if not 0 < length <= LIMIT:
            self.close_connection = True
            self.send_error(413)
            return
        body = self.rfile.read(length)
        kind = kind_of(body[:16])
        if kind not in ('JPEG', 'PNG'):
            self.send_json(415, {'error': '完成した画像は JPEG か PNG にしてください'})
            return
        OUTBOX.mkdir(parents=True, exist_ok=True)
        with lock:
            state['count'] += 1
            n = state['count']
        path = OUTBOX / f'{time.strftime("%Y%m%d-%H%M%S")}-{n:03d}{EXT[kind]}'
        path.write_bytes(body)
        summary = summarize(path)
        # 書き出す画像には撮影情報（特に位置情報）を入れない決まり。入っていたら置かせない
        if summary.get('location') == 'あり':
            path.unlink()
            self.send_json(422, {'error': '位置情報の入った画像は送り出せません'})
            return
        name = unquote(self.headers.get('X-File-Name', ''))
        print(f'送り出しに置いた: {path.name}（{name}、{len(body) / 1048576:.1f}MB、撮影情報 {"あり" if summary.get("make") or summary.get("dateTime") or summary.get("accel") else "なし"}）')
        self.send_json(200, {'saved': path.name, 'summary': summary})

    def send_json(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    sys.stdout.reconfigure(line_buffering=True, encoding='utf-8')
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8770
    ip = dev_server.lan_address()
    cert, key = dev_server.certificate(ip)
    try:
        server = Server(('', port), Handler)
    except OSError as e:
        sys.exit(f'ポート {port} で起動できません: {e}')
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    try:
        local = Server(('127.0.0.1', LOCAL_PORT), LocalHandler)  # この PC の中からだけ
    except OSError as e:
        sys.exit(f'ポート {LOCAL_PORT} で起動できません: {e}')
    threading.Thread(target=local.serve_forever, daemon=True).start()
    print('写真の受け取りサーバー（試作）')
    print(f'  iPhone で開く: https://{ip}:{port}/' if ip else '  IP アドレスが分かりません')
    print(f'  番号: {CODE}')
    print(f'  保存先: {SAVE}')
    print(f'  この PC の中だけの読み出し口: http://127.0.0.1:{LOCAL_PORT}/list')
    print(f'  送り出し（完成した画像）: {OUTBOX}')
    print('  公共の Wi-Fi では使わない。止めるときは Ctrl+C')
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
