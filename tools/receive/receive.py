"""写真の受け取りサーバー（iPhone と PC の間で写真を行き来させる）

使い方: python tools/receive/receive.py [--port 8770] [--local-port 8771] [--dir 置き場所]

仕様書の「5. 写真の行き来」と「自分の PC への写真の送信」。Python の標準ライブラリだけで動く（証明書を作るのに openssl を使う）。

- iPhone から：同じ Wi-Fi の https://<PC の IP>:8770/ で受け取りのページを開き、背景・ドール写真を送る。
  完成画像を受け取って、共有の画面から写真アプリに保存する
- PC のアプリから：この PC の中だけの口 http://127.0.0.1:8771/ で、受け取った写真の一覧・中身を読み、
  要らなくなったら消す。完成画像を送り出しに置く。読めるのは、公開しているアプリと開発用サーバーの場所だけ
- 起動するたびに6桁の番号を作る。iPhone からの通信は番号が合うものだけを受け付ける。10回まちがえたら止まる
- 置き場所は、ふだんはユーザーのフォルダの「Doll Life Atelier」（リポジトリの外。OneDrive で同期されることが
  ある「ドキュメント」は避ける）。受け取った写真は received/、送り出しは outbox/、証明書は cert/
- 消すときはゴミ箱に入れない（位置情報の入った写真がゴミ箱に残らないように）
- 公共の Wi-Fi では使わない。止めるときは Ctrl+C
"""
import argparse
import contextlib
import errno
import functools
import hmac
import json
import os
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
LIMIT = 80 * 1024 * 1024  # 1枚の上限（48MP の HEIC・JPEG でも足りる大きさ）
MAX_FAILS = 10
KIND_NAMES = {'background': '背景', 'doll': 'ドール写真'}
KINDS = tuple(KIND_NAMES)
EXT = {'JPEG': '.jpg', 'PNG': '.png', 'HEIF': '.heic'}
TYPES = {'.jpg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic'}
HEIF_BRANDS = {b'heic', b'heix', b'heim', b'heis', b'hevc', b'hevx', b'mif1', b'msf1'}
# PC の中の口を使ってよいページの場所（公開しているアプリと、開発用のサーバー）
ALLOWED = {
    'https://warabimochi-succubus-atelier.github.io',
    'http://localhost:8766', 'http://127.0.0.1:8766',
    'https://localhost:8767', 'https://127.0.0.1:8767',
}

# 枠の中に出せるのは、撮影ガイドのアプリ（許可した場所）だけ
PAGE_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src blob:; base-uri 'none'; form-action 'none'; "
            'frame-ancestors ' + ' '.join(sorted(ALLOWED)))


# ---- 画像の中身（計算だけ。ファイルやネットワークに触れない） ----

def kind_of(data):
    """形式：'JPEG' / 'PNG' / 'HEIF'。写真でなければ None（動画の ftyp は HEIF とみなさない）"""
    if data[:3] == b'\xff\xd8\xff':
        return 'JPEG'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'PNG'
    if data[4:8] == b'ftyp' and data[8:12] in HEIF_BRANDS:
        return 'HEIF'
    return None


def _jpeg_segments(data):
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xFF:  # 詰め物
            i += 1
            continue
        if marker in (0xD9, 0xDA):  # 画像の終わり・画素の始まり（撮影情報はこれより前にある）
            return
        if 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        yield marker, data[i + 4:i + 2 + length]
        i += 2 + length


def _png_chunks(data):
    i = 8
    while i + 8 <= len(data):
        length = int.from_bytes(data[i:i + 4], 'big')
        kind = data[i + 4:i + 8]
        yield kind, data[i + 8:i + 8 + length]
        if kind == b'IEND':
            return
        i += 12 + length


def has_exif(data):
    """撮影情報（EXIF）の区画があるか。HEIF は調べない（None）"""
    kind = kind_of(data)
    if kind == 'JPEG':
        return any(m == 0xE1 and body.startswith(b'Exif\0\0') for m, body in _jpeg_segments(data))
    if kind == 'PNG':
        return any(k == b'eXIf' for k, _ in _png_chunks(data))
    return None


def has_metadata(data):
    """撮影情報や XMP（位置情報を入れられる区画）があるか。送り出す完成画像には、どちらも入れない"""
    kind = kind_of(data)
    if kind == 'JPEG':
        return any(m == 0xE1 for m, _ in _jpeg_segments(data))
    if kind == 'PNG':
        return any(k == b'eXIf' or (k in (b'iTXt', b'tEXt', b'zTXt') and body.startswith(b'XML:com.adobe.xmp')) for k, body in _png_chunks(data))
    return True  # ほかの形式は送り出さない


def safe_name(name):
    """置き場所のファイル名として使ってよいか（区切り・.. ・隠しファイル・知らない拡張子を断る）"""
    return bool(name) and '/' not in name and '\\' not in name and not name.startswith('.') and Path(name).suffix in TYPES


# ---- 置き場所 ----

class Store:
    """受け取った写真（received/ と、種類などを書いた index.json）と、送り出し（outbox/）"""

    def __init__(self, base):
        self.base = Path(base)
        self.received = self.base / 'received'
        self.outbox = self.base / 'outbox'
        self.index_path = self.received / 'index.json'
        self.lock = threading.Lock()
        self.count = 0
        self.received.mkdir(parents=True, exist_ok=True)
        self.outbox.mkdir(parents=True, exist_ok=True)

    def _index(self):
        try:
            return json.loads(self.index_path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return {}

    def _write_index(self, index):
        tmp = self.index_path.with_suffix('.tmp')
        tmp.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
        os.replace(tmp, self.index_path)

    @contextlib.contextmanager
    def _new_file(self, path, data):
        """新しいファイルを書き、続けて with の中を行う。空きが足りないなどで失敗したら、書きかけを残さずに投げる"""
        try:
            path.write_bytes(data)
            yield
        except BaseException:
            path.unlink(missing_ok=True)
            raise

    def _new_path(self, folder, ext):
        # ファイル名は端末から来た名前を使わず、こちらで付ける（受け取った日時と通し番号）
        while True:
            self.count += 1
            path = folder / f'{time.strftime("%Y%m%d-%H%M%S")}-{self.count:03d}{ext}'
            if not path.exists():
                return path

    def add(self, data, kind):
        """受け取った写真を置く。戻り値：{ name } か、断るときは { error, status }"""
        form = kind_of(data)
        if kind not in KINDS:
            return {'status': 400, 'error': '写真の種類（背景・ドール写真）が分かりません'}
        if form not in ('JPEG', 'HEIF'):
            return {'status': 415, 'error': 'カメラで撮った写真（JPEG・HEIC）を選んでください。切り抜いた画像は送れません'}
        with self.lock:
            index = self._index()
            path = self._new_path(self.received, EXT[form])
            index[path.name] = {'kind': kind, 'received': time.strftime('%Y-%m-%dT%H:%M:%S%z')}
            with self._new_file(path, data):
                self._write_index(index)
        return {'name': path.name, 'exif': has_exif(data)}

    def list(self):
        with self.lock:
            index = self._index()
            files = sorted(p for p in self.received.iterdir() if p.is_file() and p.suffix in TYPES)
        out = []
        for p in files:
            meta = index.get(p.name, {})
            out.append({'name': p.name, 'kind': meta.get('kind'), 'received': meta.get('received'),
                        'bytes': p.stat().st_size, 'type': TYPES[p.suffix]})
        return out

    def file(self, name, folder=None):
        folder = folder or self.received
        path = folder / name
        return path if safe_name(name) and path.is_file() else None

    def delete(self, name):
        """受け取った写真を消す（ゴミ箱に入れない）。戻り値：消した名前"""
        with self.lock:
            path = self.file(name)
            if not path:
                return []
            path.unlink()
            index = self._index()
            index.pop(name, None)
            self._write_index(index)
        return [name]

    def delete_all(self):
        with self.lock:
            gone = [p.name for p in self.received.iterdir() if p.is_file() and p.suffix in TYPES]
            for n in gone:
                (self.received / n).unlink()
            self._write_index({})
        return gone

    def put_outbox(self, data):
        form = kind_of(data)
        if form not in ('JPEG', 'PNG'):
            return {'status': 415, 'error': '完成した画像は JPEG か PNG にしてください'}
        # 書き出す画像には撮影情報（特に位置情報）を入れない決まり。入っていたら置かせない
        if has_metadata(data):
            return {'status': 422, 'error': '撮影情報の入った画像は送り出せません'}
        with self.lock:
            path = self._new_path(self.outbox, EXT[form])
            with self._new_file(path, data):
                pass
        return {'name': path.name}

    def list_outbox(self):
        return [{'name': p.name, 'bytes': p.stat().st_size, 'type': TYPES[p.suffix]}
                for p in sorted(self.outbox.iterdir()) if p.is_file() and p.suffix in TYPES]

    def delete_outbox(self, name):
        path = self.file(name, self.outbox)
        if not path:
            return False
        path.unlink()
        return True


# ---- 番号 ----

class Code:
    def __init__(self, value=None):
        self.value = value or f'{secrets.randbelow(10 ** 6):06d}'
        self.boot = secrets.token_hex(8)  # 起動ごとに変わる印。iPhone のページが、覚えた番号を使ってよいかを決める（秘密ではない）
        self.fails = 0
        self.lock = threading.Lock()

    def check(self, given):
        """True：合う / False：違う / None：まちがいが多すぎて止めた"""
        with self.lock:
            if self.fails >= MAX_FAILS:
                return None
            if hmac.compare_digest((given or '').encode(), self.value.encode()):
                return True
            self.fails += 1
            print(f'番号がちがう通信を断りました（{self.fails}回目）')
            return False


# ---- 通信 ----

def answering(method):
    """処理の途中で失敗したとき（PC の空きが足りないなど）も、必ず答えを返す（返さないと、端末には通信の失敗としか見えない）"""
    @functools.wraps(method)
    def run(self):
        self.answered = False
        try:
            method(self)
        except (ConnectionError, TimeoutError, ssl.SSLError):  # 相手が切った。答えは届かない
            raise
        except Exception as e:
            full = getattr(e, 'errno', None) == errno.ENOSPC
            print('PC の空き容量が足りないため、保存できませんでした' if full else f'処理できませんでした：{e}')
            self.close_connection = True
            if not self.answered:
                self.send_json(507 if full else 500, {'error': 'PC の空き容量が足りないため、保存できませんでした。空きを増やしてから、もう一度試してください' if full
                                                      else f'PC で処理できませんでした（{type(e).__name__}）'})
    return run


class Base(BaseHTTPRequestHandler):
    store = None
    code = None
    answered = False  # 答えを返し始めたか

    def send_response(self, code, message=None):
        self.answered = True
        super().send_response(code, message)

    def send_body(self, status, body, ctype, extra=()):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_json(self, status, body):
        self.send_body(status, json.dumps(body, ensure_ascii=False).encode('utf-8'), 'application/json; charset=utf-8')

    def send_file(self, path):
        self.send_body(200, path.read_bytes(), TYPES[path.suffix])

    def read_body(self):
        """中身を読む。大きすぎる・空のときは断って None"""
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if not 0 < length <= LIMIT:
            self.close_connection = True
            self.send_json(413, {'error': '大きさが受け取れる範囲を超えています'})
            return None
        return self.rfile.read(length)

    def discard_body(self):
        """断る POST の中身を、ためずに読み捨てる。読まずに返すと、Windows では答えが届く前に接続が切れることがある。
        大きすぎるときは読まずに、断ったあとで切る"""
        try:
            left = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            left = 0
        if not 0 <= left <= LIMIT:
            self.close_connection = True
            return
        while left > 0:
            data = self.rfile.read(min(left, 65536))
            if not data:
                break
            left -= len(data)

    def name_in_path(self, prefix):
        return unquote(self.path[len(prefix):])

    def log_message(self, *args):  # 通信の記録は出さない（print で足りる）
        pass


class PhoneHandler(Base):
    """同じ Wi-Fi の iPhone から（https）。受け取りのページ、送る、完成画像を受け取る"""

    page = b''

    def check_code(self):
        return self.answer_code(self.code.check(self.headers.get('X-Code')))

    def answer_code(self, ok):
        if ok is None:
            self.send_json(403, {'error': '番号のまちがいが多いため、止めました。PC で受け取りサーバーを起動し直してください', 'stopped': True})
        elif not ok:
            self.send_json(403, {'error': '番号がちがいます。PC に出ている番号を入れ直してください'})
        return bool(ok)

    @answering
    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/':
            self.send_body(200, self.page, 'text/html; charset=utf-8', [
                ('Content-Security-Policy', PAGE_CSP),
                ('Referrer-Policy', 'no-referrer'),
            ])
        elif path == '/boot':
            self.send_json(200, {'boot': self.code.boot})
        elif path == '/outbox':
            if self.check_code():
                self.send_json(200, self.store.list_outbox())
        elif path.startswith('/outbox/'):
            if not self.check_code():
                return
            file = self.store.file(self.name_in_path('/outbox/'), self.store.outbox)
            if not file:
                self.send_json(404, {'error': 'ありません'})
                return
            self.send_file(file)
            print(f'送り出し: {file.name} を iPhone へ')
        else:
            self.send_json(404, {'error': 'ありません'})

    @answering
    def do_POST(self):
        if self.path != '/upload':
            self.discard_body()
            self.send_json(404, {'error': 'ありません'})
            return
        # 番号は中身を読む前に確かめる。ちがうときは中身をためない（番号を知らない相手に、PC のメモリを使わせない）。
        # 断るときも先に読み切る（途中で切ると、端末には通信の失敗としか見えない）
        ok = self.code.check(self.headers.get('X-Code'))
        if not ok:
            self.discard_body()
            self.answer_code(ok)
            return
        data = self.read_body()
        if data is None:
            return
        kind = self.headers.get('X-Kind')
        result = self.store.add(data, kind)
        if 'error' in result:
            self.send_json(result.pop('status'), result)
            return
        print(f'受け取り: {result["name"]}（{KIND_NAMES[kind]}、{len(data) / 1048576:.1f}MB、撮影情報 {"あり" if result["exif"] else "なし" if result["exif"] is False else "不明（HEIC）"}）')
        self.send_json(200, result)

    @answering
    def do_DELETE(self):
        # iPhone で「PC から消す」を押したら、送り出しから消す
        if not self.path.startswith('/outbox/'):
            self.send_json(404, {'error': 'ありません'})
            return
        if not self.check_code():
            return
        name = self.name_in_path('/outbox/')
        if self.store.delete_outbox(name):
            print(f'送り出しから消した: {name}（iPhone で保存した）')
            self.send_json(200, {'deleted': [name]})
        else:
            self.send_json(404, {'error': 'ありません'})


class LocalHandler(Base):
    """この PC の中だけの口（http://127.0.0.1）。PC のアプリが、受け取った写真を読み・消し、完成画像を置く"""

    port = 8771

    def allowed(self):
        """許可したページの場所からだけ。アドレス欄から直接開いた GET（Origin なし）は許す。
        ほかのサイトの <img> などの GET にも Origin が付かないので、ブラウザが付ける Sec-Fetch-Site で見分けて断る（ブラウザ以外の通信には付かない）。
        ほかの名前でこの口に届いた通信（DNS の付け替えを使ったもの）は断る"""
        host = (self.headers.get('Host') or '').lower()
        if host not in (f'127.0.0.1:{self.port}', f'localhost:{self.port}'):
            return False
        origin = self.headers.get('Origin')
        if origin is not None:
            return origin in ALLOWED
        return self.command == 'GET' and self.headers.get('Sec-Fetch-Site') in (None, 'none', 'same-origin')

    def send_response(self, code, message=None):
        super().send_response(code, message)
        # 読めない通信（http の口へ https で来たものなど）では、見出しを読む前に断るので headers がない
        headers = getattr(self, 'headers', None)
        if headers is None:
            return
        origin = headers.get('Origin')
        if origin in ALLOWED:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            # 公開のページから、この PC の中を読むことを許す（Chrome の Private Network Access）
            if self.headers.get('Access-Control-Request-Private-Network') == 'true':
                self.send_header('Access-Control-Allow-Private-Network', 'true')

    def do_OPTIONS(self):
        ok = self.headers.get('Origin') in ALLOWED
        self.send_response(204 if ok else 403)
        if ok:
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def refuse(self):
        if self.allowed():
            return False
        if self.command == 'POST':
            self.discard_body()
        self.send_json(403, {'error': 'このページからは使えません'})
        return True

    @answering
    def do_GET(self):
        if self.refuse():
            return
        if self.path == '/list':
            self.send_json(200, {'photos': self.store.list(), 'folder': str(self.store.received)})
        elif self.path.startswith('/file/'):
            file = self.store.file(self.name_in_path('/file/'))
            if file:
                self.send_file(file)
            else:
                self.send_json(404, {'error': 'ありません'})
        elif self.path == '/outbox':
            self.send_json(200, self.store.list_outbox())
        else:
            self.send_json(404, {'error': 'ありません'})

    @answering
    def do_DELETE(self):
        if self.refuse():
            return
        if self.path.startswith('/file/'):
            gone = self.store.delete(self.name_in_path('/file/'))
            if gone:
                print(f'消した: {", ".join(gone)}')
            self.send_json(200 if gone else 404, {'deleted': gone})
        elif self.path == '/all':
            gone = self.store.delete_all()
            print(f'受け取った写真をすべて消した（{len(gone)}枚）')
            self.send_json(200, {'deleted': gone})
        elif self.path.startswith('/outbox/'):
            name = self.name_in_path('/outbox/')
            ok = self.store.delete_outbox(name)
            self.send_json(200 if ok else 404, {'deleted': [name] if ok else []})
        else:
            self.send_json(404, {'error': 'ありません'})

    @answering
    def do_POST(self):
        if self.refuse():
            return
        if self.path != '/outbox':
            self.discard_body()
            self.send_json(404, {'error': 'ありません'})
            return
        data = self.read_body()
        if data is None:
            return
        result = self.store.put_outbox(data)
        if 'error' in result:
            self.send_json(result.pop('status'), result)
            return
        print(f'送り出しに置いた: {result["name"]}（{len(data) / 1048576:.1f}MB）')
        self.send_json(200, result)


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True


def make_servers(store, code, port, local_port, tls=None):
    """iPhone 向け（tls が (証明書, 鍵) なら https）と、この PC の中だけの2つのサーバーを作る（まだ動かさない）"""
    phone = type('Phone', (PhoneHandler,), {'store': store, 'code': code, 'page': (HERE / 'page.html').read_bytes()})
    local = type('Local', (LocalHandler,), {'store': store, 'code': code})
    phone_server = Server(('', port), phone)
    if tls:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(*tls)
        phone_server.socket = context.wrap_socket(phone_server.socket, server_side=True, do_handshake_on_connect=False)
    local_server = Server(('127.0.0.1', local_port), local)
    local.port = local_server.server_address[1]
    return phone_server, local_server


# ---- 置き場所 ----

def default_base(home=None):
    """ふだんの置き場所。前の名前（Doll Outing Atelier）のフォルダだけがあれば、初めに1回写す（元は残す。electron/migrate.js と同じ）"""
    home = home or Path.home()
    base, old, temp = home / 'Doll Life Atelier', home / 'Doll Outing Atelier', home / 'Doll Life Atelier.copying'
    if old.exists() and not base.exists():
        if temp.exists():
            shutil.rmtree(temp)  # 前に途中で止まった写しかけ
        shutil.copytree(old, temp)
        temp.rename(base)
    return base


# ---- 証明書と IP アドレス ----

def lan_address():
    # 外へ出るときに使う自分の IP アドレス（実際には送信しない）。分からなければ None
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('192.0.2.1', 9))
            return s.getsockname()[0]
    except OSError:
        return None


def find_openssl():
    # PATH になければ、Git for Windows に付いているものを使う
    found = shutil.which('openssl')
    if found:
        return found
    git = shutil.which('git')
    if git:
        for folder in Path(git).resolve().parents:
            exe = folder / 'usr' / 'bin' / 'openssl.exe'
            if exe.exists():
                return str(exe)
    sys.exit('openssl が見つかりません。Git for Windows を入れるか、openssl を PATH に加えてください')


def certificate(folder, ip):
    """この PC だけで使う自己署名証明書。IP アドレスが変わったときと、期限（1年）が近いときに作り直す"""
    folder.mkdir(parents=True, exist_ok=True)
    cert, key, hosts = folder / 'cert.pem', folder / 'key.pem', folder / 'hosts.txt'
    names = 'DNS:localhost,IP:127.0.0.1' + (f',IP:{ip}' if ip else '')
    fresh = all(f.exists() for f in (cert, key, hosts)) and hosts.read_text() == names and time.time() - cert.stat().st_mtime < 330 * 86400
    if not fresh:
        config = folder / 'openssl.cnf'
        config.write_text(
            '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=doll-life-receive\n'
            f'[ext]\nsubjectAltName={names}\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n')
        subprocess.run([find_openssl(), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
                        '-config', str(config), '-keyout', str(key), '-out', str(cert)],
                       check=True, capture_output=True)
        hosts.write_text(names)
    return cert, key


def main():
    sys.stdout.reconfigure(line_buffering=True, encoding='utf-8')
    parser = argparse.ArgumentParser(description='写真の受け取りサーバー')
    parser.add_argument('--port', type=int, default=8770, help='iPhone から開く口（https）')
    parser.add_argument('--local-port', type=int, default=8771, help='この PC の中だけの口（http://127.0.0.1）')
    parser.add_argument('--dir', type=Path, default=None, help='置き場所（ふだんはユーザーのフォルダの Doll Life Atelier）')
    args = parser.parse_args()
    store, code = Store(args.dir or default_base()), Code()
    ip = lan_address()
    try:
        phone, local = make_servers(store, code, args.port, args.local_port, certificate(store.base / 'cert', ip))
    except OSError as e:
        sys.exit(f'ポート {args.port} か {args.local_port} で起動できません（ほかで受け取りサーバーが動いていませんか）: {e}')
    threading.Thread(target=local.serve_forever, daemon=True).start()
    print('写真の受け取りサーバー')
    print(f'  iPhone で開く: https://{ip}:{args.port}/' if ip else '  IP アドレスが分かりません。Wi-Fi につながっているか確かめてください')
    print('    「接続はプライベートではありません」と出たら、アドレスが上と同じことを確かめ、「詳細を表示」→「このWebサイトを閲覧」で進む')
    print(f'  番号: {code.value}')
    print(f'  置き場所: {store.base}（受け取った写真 received\\、送り出し outbox\\）')
    print(f'  PC のアプリが読む口: http://127.0.0.1:{args.local_port}/（この PC の中だけ）')
    print('  公共の Wi-Fi では使わない。止めるときは Ctrl+C')
    with phone:
        try:
            phone.serve_forever()
        except KeyboardInterrupt:
            print('止めました')


if __name__ == '__main__':
    main()
