"""受け取りサーバーのテスト。使い方: python -m unittest discover tools/receive

一時フォルダに置き、空いているポートで2つのサーバーを動かして、口を確かめる（iPhone 向けの口は、テストでは https にしない）。
写真は、ここで組み立てた小さなデータ（撮影情報の区画があるかだけを作る。実写の写真は使わない）。
"""
import contextlib
import errno
import http.client
import io
import importlib.util
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location('receive', Path(__file__).with_name('receive.py'))
receive = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(receive)

ORIGIN = 'https://warabimochi-succubus-atelier.github.io'


def jpeg(exif=False, app1=b''):
    body = b'\xff\xd8'
    body += b'\xff\xe0' + (16).to_bytes(2, 'big') + b'JFIF\0' + bytes(9)
    if exif:
        payload = b'Exif\0\0' + b'II*\0' + bytes(8)
        body += b'\xff\xe1' + (len(payload) + 2).to_bytes(2, 'big') + payload
    if app1:
        body += b'\xff\xe1' + (len(app1) + 2).to_bytes(2, 'big') + app1
    return body + b'\xff\xda' + (8).to_bytes(2, 'big') + bytes(6) + b'\x12\x34' + b'\xff\xd9'


def png(chunks=()):
    def chunk(kind, data):
        return len(data).to_bytes(4, 'big') + kind + data + bytes(4)
    body = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', bytes(13))
    for kind, data in chunks:
        body += chunk(kind, data)
    return body + chunk(b'IDAT', b'x') + chunk(b'IEND', b'')


def heic():
    return (24).to_bytes(4, 'big') + b'ftypheic' + bytes(12)


class ImageTest(unittest.TestCase):
    def test_kind(self):
        self.assertEqual(receive.kind_of(jpeg()), 'JPEG')
        self.assertEqual(receive.kind_of(png()), 'PNG')
        self.assertEqual(receive.kind_of(heic()), 'HEIF')
        self.assertIsNone(receive.kind_of((24).to_bytes(4, 'big') + b'ftypqt  ' + bytes(12)))  # 動画
        self.assertIsNone(receive.kind_of(b'GIF89a'))

    def test_exif(self):
        self.assertTrue(receive.has_exif(jpeg(exif=True)))
        self.assertFalse(receive.has_exif(jpeg()))
        self.assertTrue(receive.has_exif(png([(b'eXIf', b'II*\0')])))
        self.assertFalse(receive.has_exif(png()))
        self.assertIsNone(receive.has_exif(heic()))

    def test_metadata(self):
        self.assertFalse(receive.has_metadata(jpeg()))
        self.assertTrue(receive.has_metadata(jpeg(exif=True)))
        self.assertTrue(receive.has_metadata(jpeg(app1=b'http://ns.adobe.com/xap/1.0/\0<x/>')))
        self.assertTrue(receive.has_metadata(png([(b'iTXt', b'XML:com.adobe.xmp\0...')])))
        self.assertFalse(receive.has_metadata(png([(b'tEXt', b'Software\0x')])))
        self.assertTrue(receive.has_metadata(heic()))

    def test_safe_name(self):
        for bad in ('', '../x.jpg', 'a/b.jpg', 'a\\b.jpg', '.x.jpg', 'index.json', 'a.exe'):
            self.assertFalse(receive.safe_name(bad), bad)
        self.assertTrue(receive.safe_name('20261219-120000-001.jpg'))


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.quiet = contextlib.redirect_stdout(io.StringIO())  # サーバーの知らせは出さない
        self.quiet.__enter__()
        self.tmp = tempfile.TemporaryDirectory()
        self.store = receive.Store(self.tmp.name)
        self.code = receive.Code('123456')
        self.phone_server, self.local_server = receive.make_servers(self.store, self.code, 0, 0)
        for s in (self.phone_server, self.local_server):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    def tearDown(self):
        for s in (self.phone_server, self.local_server):
            s.shutdown()
            s.server_close()
        self.tmp.cleanup()
        self.quiet.__exit__(None, None, None)

    def request(self, server, method, path, body=None, headers=None):
        port = server.server_address[1]
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        h = {'Host': f'127.0.0.1:{port}', **(headers or {})}
        conn.request(method, path, body=body, headers=h)
        res = conn.getresponse()
        data = res.read()
        conn.close()
        ctype = res.getheader('Content-Type') or ''
        return res.status, (json.loads(data) if 'json' in ctype else data), res

    def upload(self, data, kind, code='123456'):
        h = {'X-Code': code, 'X-Kind': kind}
        return self.request(self.phone_server, 'POST', '/upload', data, h)

    def local(self, method, path, body=None, origin=ORIGIN, headers=None):
        h = dict(headers or {})
        if origin:
            h['Origin'] = origin
        return self.request(self.local_server, method, path, body, h)

    def test_page_and_boot(self):
        status, body, res = self.request(self.phone_server, 'GET', '/')
        self.assertEqual(status, 200)
        self.assertIn('写真の受け取り'.encode(), body)
        self.assertIn("connect-src 'self'", res.getheader('Content-Security-Policy'))
        self.assertIn('frame-ancestors ', res.getheader('Content-Security-Policy'))
        self.assertIn(ORIGIN, res.getheader('Content-Security-Policy'))
        status, body, _ = self.request(self.phone_server, 'GET', '/boot')
        self.assertEqual(body['boot'], self.code.boot)

    def test_upload_and_list(self):
        status, body, _ = self.upload(jpeg(exif=True), 'background')
        self.assertEqual(status, 200)
        self.assertTrue(body['exif'])
        status, body, _ = self.local('GET', '/list')
        self.assertEqual(status, 200)
        [photo] = body['photos']
        self.assertEqual(photo['kind'], 'background')
        self.assertTrue(photo['received'])
        status, data, _ = self.local('GET', f'/file/{photo["name"]}')
        self.assertEqual(data, jpeg(exif=True))

    def test_wrong_code_stops(self):
        for _ in range(receive.MAX_FAILS):
            self.assertEqual(self.upload(jpeg(), 'background', code='000000')[0], 403)
        status, body, _ = self.upload(jpeg(), 'background')  # 正しい番号でも、止まったまま
        self.assertEqual(status, 403)
        self.assertTrue(body['stopped'])

    def test_wrong_code_keeps_nothing(self):
        # 番号がちがう送信は、中身を読む前に番号を確かめ、ためずに読み捨ててから断る
        reads = []
        phone = self.phone_server.RequestHandlerClass
        phone.read_body = lambda handler: reads.append(1)
        self.assertEqual(self.upload(bytes(5 * 1024 * 1024), 'doll', code='000000')[0], 403)
        self.assertEqual(self.code.fails, 1)
        self.assertEqual(reads, [])
        self.assertEqual(self.store.list(), [])

    def test_kinds(self):
        self.assertEqual(self.upload(png(), 'background')[0], 415)  # 切り抜いた画像は受け付けない
        self.assertEqual(self.upload(png(), 'doll')[0], 415)
        self.assertEqual(self.upload(png(), 'cutout')[0], 400)  # 前の版の、切り抜きを組で送る種類
        self.assertEqual(self.upload(jpeg(), 'other')[0], 400)
        self.assertEqual(self.upload(heic(), 'doll')[0], 200)

    @contextlib.contextmanager
    def write_error(self, attr, suffix, code):
        """suffix のファイルだけ、途中まで書いて失敗させる（空きが足りないとき）"""
        real = getattr(Path, attr)

        def write(path, data, *args, **kwargs):
            if path.suffix != suffix:
                return real(path, data, *args, **kwargs)
            real(path, data[:5], *args, **kwargs)
            raise OSError(code, 'write')
        with mock.patch.object(Path, attr, write):
            yield

    def test_write_error_answers(self):
        # 保存できないときも答えを返し、書きかけを残さない
        for attr, suffix, code, status in (('write_bytes', '.jpg', errno.ENOSPC, 507), ('write_text', '.tmp', errno.ENOSPC, 507), ('write_bytes', '.jpg', errno.EIO, 500)):
            with self.write_error(attr, suffix, code):
                got, body, _ = self.upload(jpeg(exif=True), 'doll')
            self.assertEqual(got, status)
            self.assertTrue(body['error'])
            self.assertEqual(list(self.store.received.glob('*.jpg')), [])
        with self.write_error('write_bytes', '.jpg', errno.ENOSPC):
            status, body, res = self.local('POST', '/outbox', jpeg())
        self.assertEqual(status, 507)
        self.assertIn('空き容量', body['error'])
        self.assertEqual(res.getheader('Access-Control-Allow-Origin'), ORIGIN)
        self.assertEqual(list(self.store.outbox.iterdir()), [])
        self.assertEqual(self.upload(jpeg(), 'doll')[0], 200)  # そのあとも動いている

    def test_broken_index(self):
        # index.json が壊れても、写真は種類なしで一覧に出て、消せる
        name = self.upload(jpeg(exif=True), 'doll')[1]['name']
        self.store.index_path.write_text('{broken', encoding='utf-8')
        self.upload(jpeg(), 'background')
        self.assertEqual([p['kind'] for p in self.local('GET', '/list')[1]['photos']], [None, 'background'])
        self.assertEqual(self.local('DELETE', f'/file/{name}')[1]['deleted'], [name])
        self.assertFalse((self.store.received / name).exists())

    def test_delete(self):
        _, doll, _ = self.upload(jpeg(exif=True), 'doll')
        _, bg, _ = self.upload(jpeg(exif=True), 'background')
        status, body, _ = self.local('DELETE', f'/file/{doll["name"]}')
        self.assertEqual(status, 200)
        self.assertEqual(body['deleted'], [doll['name']])
        self.assertEqual([p['name'] for p in self.local('GET', '/list')[1]['photos']], [bg['name']])
        self.assertEqual(self.local('DELETE', f'/file/{doll["name"]}')[0], 404)
        status, body, _ = self.local('DELETE', '/all')
        self.assertEqual(body['deleted'], [bg['name']])
        self.assertEqual(self.local('GET', '/list')[1]['photos'], [])

    def test_local_origin(self):
        self.upload(jpeg(), 'background')
        self.assertEqual(self.local('GET', '/list', origin='https://example.com')[0], 403)
        self.assertEqual(self.local('GET', '/list', origin=None)[0], 200)  # アドレス欄から直接
        self.assertEqual(self.local('DELETE', '/all', origin=None)[0], 403)  # 消すのは許したページからだけ
        # ほかのサイトの <img> など（Origin は付かないが、ブラウザが Sec-Fetch-Site を付ける）
        for site, status in (('cross-site', 403), ('same-site', 403), ('none', 200), ('same-origin', 200)):
            self.assertEqual(self.local('GET', '/list', origin=None, headers={'Sec-Fetch-Site': site})[0], status, site)
        self.assertEqual(self.local('GET', '/list', headers={'Sec-Fetch-Site': 'cross-site'})[0], 200)  # 許したページは使える
        self.assertEqual(self.local('GET', '/list', headers={'Host': 'evil.example:8771'})[0], 403)  # DNS の付け替え
        status, _, res = self.local('OPTIONS', '/all', headers={'Access-Control-Request-Method': 'DELETE', 'Access-Control-Request-Private-Network': 'true'})
        self.assertEqual(status, 204)
        self.assertIn('DELETE', res.getheader('Access-Control-Allow-Methods'))
        self.assertEqual(res.getheader('Access-Control-Allow-Private-Network'), 'true')
        self.assertEqual(self.local('OPTIONS', '/all', origin='https://example.com')[0], 403)

    def test_paths(self):
        self.assertEqual(self.local('GET', '/file/..%2Findex.json')[0], 404)
        self.assertEqual(self.local('GET', '/file/index.json')[0], 404)
        self.assertEqual(self.local('DELETE', '/file/..%5Cx.jpg')[0], 404)

    def test_outbox(self):
        self.assertEqual(self.local('POST', '/outbox', jpeg(exif=True))[0], 422)  # 撮影情報入り
        self.assertEqual(self.local('POST', '/outbox', heic())[0], 415)
        self.assertEqual(self.local('POST', '/outbox', jpeg(), origin=None)[0], 403)
        status, body, _ = self.local('POST', '/outbox', jpeg())
        self.assertEqual(status, 200)
        name = body['name']
        # iPhone：番号が要る
        self.assertEqual(self.request(self.phone_server, 'GET', '/outbox')[0], 403)
        _, listed, _ = self.request(self.phone_server, 'GET', '/outbox', headers={'X-Code': '123456'})
        self.assertEqual([o['name'] for o in listed], [name])
        _, data, _ = self.request(self.phone_server, 'GET', f'/outbox/{name}', headers={'X-Code': '123456'})
        self.assertEqual(data, jpeg())
        # 「PC から消す」で消す
        self.assertEqual(self.request(self.phone_server, 'DELETE', f'/outbox/{name}', headers={'X-Code': '123456'})[0], 200)
        self.assertEqual(self.local('GET', '/outbox')[1], [])

    def test_refused_post_gets_answer(self):
        # 断る POST も、中身を読み捨ててから答える（読まずに返すと、Windows では答えが届く前に接続が切れることがある）
        body = bytes(5 * 1024 * 1024)
        self.assertEqual(self.local('POST', '/outbox', body, origin='https://example.com')[0], 403)
        self.assertEqual(self.local('POST', '/other', body)[0], 404)
        self.assertEqual(self.request(self.phone_server, 'POST', '/other', body)[0], 404)

    def test_broken_request(self):
        # http の口へ https で来た通信（TLS の始まり）にも、落ちずに 400 を返す
        import socket
        with socket.create_connection(self.local_server.server_address, timeout=5) as sock:
            sock.sendall(b'\x16\x03\x01\x00\xa5 garbage HTTP/9\r\n\r\n')
            data = sock.recv(1024)
        self.assertTrue(data.startswith(b'HTTP/1.0 400'), data[:40])

    def test_default_base(self):
        # 前の名前のフォルダは、初めに1回だけ写す。元は残す
        with tempfile.TemporaryDirectory() as d:
            home = Path(d)
            self.assertFalse(receive.default_base(home).exists())
            old = home / 'Doll Outing Atelier' / 'received'
            old.mkdir(parents=True)
            (old / 'a.jpg').write_bytes(b'x')
            new = receive.default_base(home) / 'received' / 'a.jpg'
            self.assertEqual(new.read_bytes(), b'x')
            new.unlink()
            receive.default_base(home)
            self.assertFalse(new.exists())
            self.assertTrue((old / 'a.jpg').exists())

    def test_too_large(self):
        status, _, _ = self.request(self.phone_server, 'POST', '/upload', b'', {'X-Code': '123456', 'X-Kind': 'background'})
        self.assertEqual(status, 413)


if __name__ == '__main__':
    unittest.main()
