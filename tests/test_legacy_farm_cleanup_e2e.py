"""仅用于回归测试：复现历史农场缓存，验证旧设备自动恢复私人空间；不写数据库。"""

import functools
import http.server
import os
import subprocess
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    """用真实 Chromium 验证旧农场 Service Worker 升级、退出及本机数据保留。"""
    old_worker = subprocess.check_output(
        ["git", "show", "9459cd4:sw.js"], cwd=ROOT
    )
    state = {"legacy": True}
    legacy_html = b'''<!doctype html><title>Student Evolution Farm</title>
      <h1>Student Evolution Farm</h1><script>
      navigator.serviceWorker.register('./sw.js');
      </script>'''

    class Handler(http.server.SimpleHTTPRequestHandler):
        def do_GET(self):
            """在测试服务中切换历史缓存页面与当前项目文件。

            :param self: 当前 HTTP 请求处理器。
            :return: 无返回值；发送测试资源响应。
            """
            resource = self.path.split("?", 1)[0]
            body = None
            if state["legacy"]:
                body = old_worker if resource == "/sw.js" else legacy_html
            if body is None:
                return super().do_GET()
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript" if resource == "/sw.js" else "text/html")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format, *args):
            """静默处理测试 HTTP 日志。

            :param self: 当前 HTTP 请求处理器。
            :param format: HTTP 日志格式。
            :param args: 标准库传入的日志参数。
            :return: 无返回值。
            """
            pass

    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(Handler, directory=ROOT)
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                page = browser.new_page()
                page.route("**/*.supabase.co/**", lambda route: route.abort())
                url = "http://127.0.0.1:%d/" % server.server_port
                page.goto(url)
                page.evaluate("navigator.serviceWorker.ready")
                page.reload()
                page.wait_for_function("!!navigator.serviceWorker.controller")
                page.evaluate("""async () => {
                  localStorage.setItem('receipt_preserve_test', 'keep');
                  await caches.open('unrelated-cache');
                }""")
                state["legacy"] = False
                page.reload()
                assert page.title() == "Student Evolution Farm", "must reproduce stale farm first"
                print("PASS: reproduced farm page despite new server content")
                page.evaluate("""async () => {
                  const registration = await navigator.serviceWorker.getRegistration();
                  await registration.update();
                }""")
                page.wait_for_function("document.title === 'My Arcade Hub'", timeout=30000)
                page.wait_for_function("typeof window.goToView === 'function'", timeout=30000)
                page.evaluate("""() => {
                  document.getElementById('nickname-modal').classList.remove('visible');
                  window.goToView('lobby');
                }""")
                page.locator('#lobby-screen.active').wait_for(state='visible')
                assert page.locator('#lobby-screen .tile-btn').count() == 6
                assert "我的私人空间" in page.inner_text('#lobby-screen')
                assert page.evaluate("localStorage.getItem('receipt_preserve_test')") == "keep"
                remaining = page.evaluate("caches.keys()")
                assert remaining == ["unrelated-cache"], remaining
                assert page.evaluate("navigator.serviceWorker.getRegistrations().then(r => r.length)") == 0
                assert not page.evaluate("!!navigator.serviceWorker.controller")
                print("PASS: old device restored six-card private space; farm worker/cache removed; local data preserved")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
