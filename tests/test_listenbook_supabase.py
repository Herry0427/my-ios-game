"""听书真实 Supabase 双浏览器集成测试；仅测试脚本依赖环境加载器，测试行始终清理。"""

import functools
import http.server
import json
import os
import sys
import threading
import uuid
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from supabase_env_loader import load_supabase_env


def main():
    """验证真实云端文本跨设备新增、读取与删除，最终删除所有测试行。"""
    load_supabase_env(ROOT)
    key = os.environ.get('SUPABASE_ANON_KEY', '').strip()
    base = os.environ.get('SUPABASE_URL', 'https://qfplpzosjcvvyhcotodz.supabase.co').rstrip('/')
    if not key:
        raise RuntimeError('缺少 SUPABASE_ANON_KEY，不能验证真实跨设备同步')
    owner = 'e2e_listenbook_' + uuid.uuid4().hex
    server = http.server.ThreadingHTTPServer(
        ('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key}
    endpoint = base + '/rest/v1/listenbook_items?user_id=eq.' + quote(owner, safe='')
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                pages = []
                for _ in range(2):
                    context = browser.new_context(viewport={'width': 390, 'height': 844})
                    context.route('**/*.supabase.co/**', lambda route: route.continue_()
                                  if '/rest/v1/listenbook_items' in route.request.url
                                  else route.fulfill(status=200, content_type='application/json', body='[]'))
                    context.add_init_script('localStorage.setItem("myArcadeHub_sb_key", %s)' % json.dumps(key))
                    page = context.new_page()
                    page.goto(os.environ.get('LISTENBOOK_TEST_URL') or 'http://127.0.0.1:%d/index.html' % server.server_port)
                    page.wait_for_function("typeof window.goToView === 'function'")
                    page.evaluate("""owner => {
                      window.getReceiptOwnerKey = () => owner;
                      document.getElementById('nickname-modal').classList.remove('visible');
                      window.goToView('listenbook');
                    }""", owner)
                    page.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                    pages.append(page)
                a, b = pages
                a.fill('#lb-input', '真实云端跨设备文字同步测试。' + owner)
                a.click('#lb-add-btn')
                a.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                b.click('#lb-sync-btn')
                b.wait_for_function("document.querySelectorAll('#lb-list .lb-item').length === 1", timeout=45000)
                assert '真实云端' in b.inner_text('#lb-list')
                with urlopen(Request(endpoint, headers=headers), timeout=30) as response:
                    rows = json.load(response)
                assert len(rows) == 1 and rows[0]['text'].endswith(owner)
                assert not any('audio' in key or 'voice' in key for key in rows[0])
                b.locator('#lb-list .lb-item-del').click()
                b.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                a.click('#lb-sync-btn')
                a.wait_for_function("document.querySelectorAll('#lb-list .lb-item').length === 0", timeout=45000)
                print('PASS: real Supabase two-device text add/read/delete, no audio fields')
            finally:
                browser.close()
    finally:
        try:
            with urlopen(Request(endpoint, headers=headers, method='DELETE'), timeout=30) as response:
                assert response.status in (200, 204)
            with urlopen(Request(endpoint, headers=headers), timeout=30) as response:
                assert json.load(response) == []
            print('PASS: all cloud test rows deleted')
        finally:
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
