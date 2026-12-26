"""開発用サーバーのテスト。使い方: python -m unittest discover -s tools

一時フォルダを配信し、同じ Wi-Fi の端末に見せてはいけないファイル（秘密鍵・位置情報を含む写真・. で始まるもの）を断るか確かめる。
"""
import http.client
import importlib.util
import tempfile
import threading
import unittest
from functools import partial
from pathlib import Path

_spec = importlib.util.spec_from_file_location('dev_server', Path(__file__).with_name('dev-server.py'))
dev = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dev)


class Quiet(dev.DevHandler):
    def log_message(self, *args):
        pass


class DevServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root, self.before = Path(self.tmp.name).resolve(), dev.ROOT
        dev.ROOT = self.root
        for name in ('index.html', 'js/pem.js', 'localhost-key.pem', 'certs/A-KEY.PEM', '.git/config', 'test-photos/a.jpg'):
            path = self.root / name
            path.parent.mkdir(exist_ok=True)
            path.write_text('x')
        self.server = dev.DevServer(('127.0.0.1', 0), partial(Quiet, directory=str(self.root)))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        dev.ROOT = self.before
        self.tmp.cleanup()

    def status(self, path):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_address[1], timeout=5)
        conn.request('GET', path)
        status = conn.getresponse().status
        conn.close()
        return status

    def test_files(self):
        for path in ('/', '/index.html', '/js/pem.js'):
            self.assertEqual(self.status(path), 200, path)

    def test_hidden(self):
        # 後ろの4つは、Windows で同じファイルを指す別の書き方
        for path in ('/localhost-key.pem', '/certs/A-KEY.PEM', '/.git/config', '/test-photos/a.jpg',
                     '/LOCALHOST-KEY.%50em', '/localhost-key.pem.', '/localhost-key.pem%20', '/localhost-key.pem::$DATA', '/LOCALH~1.PEM'):
            self.assertEqual(self.status(path), 404, path)


if __name__ == '__main__':
    unittest.main()
