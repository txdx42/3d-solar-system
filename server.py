# -*- coding: utf-8 -*-
"""本地启动三维太阳系。"""
import os
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = 8790
DIR = os.path.dirname(os.path.abspath(__file__))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith("GET") and "favicon" not in str(args[0]):
            sys.stdout.write("[访问] %s\n" % (args[0],))


def main():
    os.chdir(DIR)
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as e:
        print()
        print("  [错误] 端口 %d 被占用，或无法启动服务器。" % PORT)
        print("  详情:", e)
        print("  备用：直接双击 index.html 打开。")
        input("按回车退出…")
        sys.exit(1)

    url = "http://127.0.0.1:%d/index.html" % PORT
    print()
    print("  ========================================")
    print("   三维太阳系 · Solar System")
    print("  ========================================")
    print("   地址: %s" % url)
    print("   拖动旋转 / 滚轮缩放 / 点击行星对焦")
    print("   关闭本窗口即可停止服务")
    print("  ========================================")
    print()
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
