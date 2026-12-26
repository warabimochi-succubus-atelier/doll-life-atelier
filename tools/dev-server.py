"""開発用のサーバー

使い方: python tools/dev-server.py [ポート番号] [--https] [--cert 証明書 --key 秘密鍵]   （既定は 8766。--https では 8767）

python -m http.server と違い、すべての応答に Cache-Control: no-cache を付け、毎回サーバーに確かめさせる
（iPhone の Safari が古いファイルを使い続けないように。変わっていないファイルは 304 で返すので軽い）。
どこから起動しても、このリポジトリのルートを配信する。開発用なので、公開のサーバーには使わない。

ポートを doll-pigment-atelier（8765）と分けているのは、同じポートだと localhost の保存領域と
Service Worker を2つのアプリで取り合うため。

同じ Wi-Fi の端末からも開けるので、位置情報を含む写真（test-photos/）と、. で始まるファイル（.git など）、
証明書と秘密鍵（.pem。mkcert で作ったものなど）は配信しない。
"""
import argparse
import json
import os
import shutil
import socket
import ssl
import subprocess
import sys
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def hidden(part):
    # 配信しない名前か。: は Windows の別の書き方（key.pem::$DATA など）で、ふつうのファイル名には使えない
    name = part.lower()
    return name.startswith('.') or name == 'test-photos' or name.endswith('.pem') or ':' in name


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
        if parts is None or any(hidden(p) for p in parts):
            self.send_error(404)
            return None
        return super().send_head()

    def do_POST(self):
        # 検証ページ（prototypes/height-check/）が CSP で止めた読み込み・通信を、この画面に出す。ほかの POST は受け付けない
        if self.path != '/csp-report':
            self.send_error(405)
            return
        length = min(int(self.headers.get('Content-Length') or 0), 16384)
        try:
            report = json.loads(self.rfile.read(length) or b'{}')
        except ValueError:
            report = {}
        print(f'[CSP] 止めた読み込み・通信: {report.get("directive")} {report.get("blocked")}'
              f'（{report.get("page")}、{report.get("source")}:{report.get("line")}）')
        self.send_response(204)
        self.end_headers()


class DevServer(ThreadingHTTPServer):
    # Windows では、これが有効だと使用中のポートでも起動できてしまい、どちらのサーバーが応えるか分からなくなる
    allow_reuse_address = os.name != 'nt'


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


def certificate(ip):
    """この PC だけで使う自己署名証明書を用意する（.dev-cert/。リポジトリには入れず、配信もしない）"""
    folder = ROOT / '.dev-cert'
    cert, key, hosts = folder / 'cert.pem', folder / 'key.pem', folder / 'hosts.txt'
    names = 'DNS:localhost,IP:127.0.0.1' + (f',IP:{ip}' if ip else '')
    # 作り直すのは、PC の IP アドレスが変わったときと、期限（1年）が近いとき
    fresh = all(f.exists() for f in (cert, key, hosts)) and hosts.read_text() == names and time.time() - cert.stat().st_mtime < 330 * 86400
    if not fresh:
        folder.mkdir(exist_ok=True)
        config = folder / 'openssl.cnf'
        config.write_text(
            '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=dev-server\n'
            f'[ext]\nsubjectAltName={names}\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n')
        subprocess.run([find_openssl(), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
                        '-config', str(config), '-keyout', str(key), '-out', str(cert)],
                       check=True, capture_output=True)
        hosts.write_text(names)
    return cert, key


def main():
    sys.stdout.reconfigure(line_buffering=True)  # 起動の案内をすぐ表示する（出力をファイルなどに流したときも）
    parser = argparse.ArgumentParser(description='開発用のサーバー')
    parser.add_argument('port', nargs='?', type=int, help='ポート番号（既定は 8766、--https では 8767）')
    parser.add_argument('--https', action='store_true', help='自己署名証明書を使い、https で配信する')
    parser.add_argument('--cert', help='--https で使う証明書（mkcert で作ったものなど）。省くと自己署名証明書を作る')
    parser.add_argument('--key', help='--cert の秘密鍵')
    args = parser.parse_args()
    if bool(args.cert) != bool(args.key):
        sys.exit('--cert と --key は両方指定してください')
    if args.cert:
        args.https = True
    port = args.port or int(os.environ.get('PORT') or (8767 if args.https else 8766))
    scheme = 'https' if args.https else 'http'
    ip = lan_address()
    try:
        server = DevServer(('', port), partial(DevHandler, directory=str(ROOT)))
    except OSError as e:
        sys.exit(f'ポート {port} で起動できません（すでに起動しているかもしれません）: {e}')
    with server as httpd:
        if args.https:
            cert, key = (args.cert, args.key) if args.cert else certificate(ip)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert, key)
            # 接続の手続きは接続ごとのスレッドで行う（警告の画面で止まっている端末が、ほかの端末を待たせないように）
            httpd.socket = context.wrap_socket(httpd.socket, server_side=True, do_handshake_on_connect=False)
        print(f'配信中: {ROOT}')
        print(f'  この PC: {scheme}://localhost:{port}/')
        if ip:
            print(f'  iPhone:  {scheme}://{ip}:{port}/')
            print('           PC と同じ Wi-Fi につなぎ、Safari で開く。開けないときは、PC のファイアウォールで')
            print('           Python の通信（プライベート ネットワーク）を許可する')
            if args.https:
                if not args.cert:
                    print('           「接続はプライベートではありません」と出たら、アドレスが上と同じことを確かめ、')
                    print('           「詳細を表示」→「このWebサイトを閲覧」で進む（この PC で作った証明書のため）')
            else:
                print('           http では、オフライン動作・カメラ映像・傾きのセンサーは使えない。使うときは --https を付ける')
        print(f'撮影情報の確認ページ: {scheme}://localhost:{port}/tools/exif-test/')
        print(f'カメラの高さの検証ページ（8th Wall）: /prototypes/height-check/（準備は prototypes/height-check/README.md）')
        print(f'撮影ガイドの重ね合わせの試作: /prototypes/overlay-check/（iPhone では --https で開く）')
        print('PC での確認には JPEG を使う（HEIC は PC のブラウザでは表示できないことがある。撮影情報は読める）')
        print('止めるときは Ctrl+C')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
