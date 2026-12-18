"""写真の受け取りサーバー（試作）

iPhone から同じ Wi-Fi の PC へ写真を送り、撮影情報（傾き・位置情報など）が残るかを確かめる。

使い方: python prototypes/receive-check/receive.py [ポート番号]   （既定は 8770）

- https で待ち受ける（証明書は tools/dev-server.py と同じ、この PC で作った自己署名証明書）
- 起動するたびに6桁の番号を作って、この画面に出す。番号が合う送信だけを受け取る。10回まちがえたら止まる
- 受け取った写真は test-photos/received/ に保存する（位置情報を含むので、リポジトリには入れない）
- 応答するのは受け取りのページ（/）と送信（/upload）だけ。リポジトリのファイルは配信しない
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

    def do_GET(self):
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
        with lock:
            if state['fails'] >= MAX_FAILS:
                self.send_json(403, {'error': '番号のまちがいが多いため、受け取りを止めました。サーバーを起動し直してください'})
                return
            if not hmac.compare_digest(self.headers.get('X-Code', ''), CODE):
                state['fails'] += 1
                print(f'番号がちがう送信を断りました（{state["fails"]}回目）')
                self.send_json(403, {'error': '番号がちがいます'})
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
        try:
            run = subprocess.run(['node', str(HERE / 'summary.js'), str(path)], capture_output=True, text=True, encoding='utf-8', timeout=30)
            summary = json.loads(run.stdout)
        except Exception as e:  # 撮影情報が読めなくても、受け取りは済んでいる
            summary = {'error': f'撮影情報を読めませんでした: {e}'}
        sent = {'name': unquote(self.headers.get('X-File-Name', '')), 'type': self.headers.get('X-File-Type', ''), 'picker': unquote(self.headers.get('X-Picker', ''))}
        print(f'受け取り: {path.name}（{sent["picker"]}、端末での名前 {sent["name"]}・{sent["type"]}）')
        print('  ' + json.dumps(summary, ensure_ascii=False))
        self.send_json(200, {'saved': path.name, 'summary': summary})

    def log_message(self, *args):  # 通信の記録は出さない（上の print で足りる）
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
    print('写真の受け取りサーバー（試作）')
    print(f'  iPhone で開く: https://{ip}:{port}/' if ip else '  IP アドレスが分かりません')
    print(f'  番号: {CODE}')
    print(f'  保存先: {SAVE}')
    print('  公共の Wi-Fi では使わない。止めるときは Ctrl+C')
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
