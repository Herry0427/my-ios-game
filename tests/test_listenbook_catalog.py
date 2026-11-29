"""只读核验 Herry 账号的 192 篇教材在手机尺寸页面显示完整文件名和年级，不改动用户数据。"""

import functools
import http.server
import json
import os
import re
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def main():
    """用导入报告逐条核对真实云端教材在手机页面的标题、顺序和年级标签。"""
    report = json.loads((ROOT / 'output/catalog_import_report.json').read_text(encoding='utf-8'))
    grades = ['三年级数学', '四年级数学', '五年级数学', '六年级数学']
    expected = sorted(report['files'], key=lambda item: (grades.index(item['category']), item['title']))
    server = http.server.ThreadingHTTPServer(
        ('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
                page.route('**/*.supabase.co/**', lambda route: route.continue_()
                           if route.request.method == 'GET'
                           or '/rest/v1/rpc/login_or_register_by_nickname' in route.request.url
                           else route.fulfill(status=200, content_type='application/json', body='[]'))
                url = os.environ.get('LISTENBOOK_TEST_URL') or 'http://127.0.0.1:%d/index.html' % server.server_port
                page.goto(url, wait_until='domcontentloaded')
                page.locator('#nickname-modal.visible').wait_for(state='visible')
                page.fill('#nickname-input', report['nickname'])
                page.click('#nickname-confirm')
                page.wait_for_function("!document.getElementById('nickname-modal').classList.contains('visible')")
                page.wait_for_function("document.getElementById('lobby-display-name').textContent.trim() === 'Herry'")
                assert page.evaluate('window.getReceiptOwnerKey()') == report['nickname']
                page.click('#btn-enter-listenbook')
                page.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                actual = page.locator('#lb-list .lb-item').evaluate_all("""nodes => nodes
                  .filter(node => node.dataset.lbId.startsWith('catalog_'))
                  .map(node => ({id:node.dataset.lbId,
                    title:node.querySelector('.lb-item-title').textContent,
                    label:node.querySelector('.lb-item-len').textContent}))""")
                assert len(actual) == len(expected) == 192, len(actual)
                stored = page.evaluate("""() => {
                  const key = 'arcade_listenbook_v3_account_' + encodeURIComponent(window.getReceiptOwnerKey());
                  return JSON.parse(localStorage.getItem(key)).items.filter(item => item.id.startsWith('catalog_'));
                }""")
                for item in stored:
                    assert not re.search(r'(?m)^\s*#{1,6}\s|^\s*师[：:]|\[[^\]\n]*\]', item['text']), item['title']
                assert any('板书：' in item['text'] for item in stored)
                for row, source in zip(actual, expected):
                    assert row['id'] == source['id'], row
                    assert row['title'] == source['title'], row
                    assert row['label'].startswith(source['category'] + ' · '), row
                assert page.locator('#listenbook-screen').is_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
                page.reload(wait_until='domcontentloaded')
                page.wait_for_function("!document.getElementById('nickname-modal').classList.contains('visible') && document.getElementById('lobby-display-name').textContent.trim() === 'Herry'")
                page.click('#btn-enter-listenbook')
                page.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                assert page.locator('#lb-list [data-lb-id^="catalog_"]').count() == 192
                page.click('#lb-sync-btn')
                page.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')", timeout=45000)
                assert page.locator('#lb-list [data-lb-id^="catalog_"]').count() == 192
                print('PASS: real Herry login, 192 mobile lessons, restored login after reload and manual sync; no owner overrides')
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
