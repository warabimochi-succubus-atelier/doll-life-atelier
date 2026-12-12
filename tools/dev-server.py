"""開発用のサーバー

使い方: python tools/dev-server.py [ポート番号]   （既定は 8766）

python -m http.server と違い、すべての応答に Cache-Control: no-cache を付け、毎回サーバーに確かめさせる
（iPhone の Safari が古いファイルを使い続けないように。変わっていないファイルは 304 で返すので軽い）。
どこから起動しても、このリポジトリのルートを配信する。開発用なので、公開のサーバーには使わない。

ポートを doll-pigment-atelier（8765）と分けているのは、同じポートだと localhost の保存領域と
Service Worker を2つのアプリで取り合うため。

同じ Wi-Fi の端末からも開けるので、位置情報を含む写真（test-photos/）と、. で始まるファイル（.git など）は配信しない。
"""
import socket
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class DevHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def send_head(self):
        # URL の書き方（%2e や大文字小文字、Windows の短い名前）によらず、実際のファイルの場所で判断する
        try:
            parts = Path(self.translate_path(self.path)).resolve().relative_to(ROOT).parts
        except (ValueError, OSError):
            parts = None
        if parts is None or any(p.startswith('.') or p.lower() == 'test-photos' for p in parts):
            self.send_error(404)
            return None
        return super().send_head()


def lan_address():
    # 外へ出るときに使う自分の IP アドレス（実際には送信しない）。分からなければ None
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('192.0.2.1', 9))
            return s.getsockname()[0]
    except OSError:
        return None


def main():
    sys.stdout.reconfigure(line_buffering=True)  # 起動の案内をすぐ表示する（出力をファイルなどに流したときも）
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    handler = partial(DevHandler, directory=str(ROOT))
    with ThreadingHTTPServer(('', port), handler) as httpd:
        page = 'tools/exif-test/'  # アプリの画面ができるまでは、撮影情報の確認ページを案内する
        print(f'配信中: {ROOT}')
        print(f'  この PC: http://localhost:{port}/{page}')
        ip = lan_address()
        if ip:
            print(f'  iPhone:  http://{ip}:{port}/{page}')
            print('           PC と同じ Wi-Fi につなぎ、Safari で開く。開けないときは、PC のファイアウォールで')
            print('           Python の通信（プライベート ネットワーク）を許可する')
        print('PC での確認には JPEG を使う（HEIC は PC のブラウザでは表示できないことがある。撮影情報は読める）')
        print('止めるときは Ctrl+C')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
