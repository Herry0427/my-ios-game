"""听书跨设备同步回归：模拟云端，真实浏览器交互，不写真实数据库。"""

import functools
import http.server
import json
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def main():
    """验证文本跨设备、删除、断网恢复、账号隔离和本机朗读。"""
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    rows = {}
    failed_devices = set()
    writes = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            contexts = []
            try:
                def device(name):
                    """创建独立浏览器设备并拦截测试云端。

                    :param name: 测试设备名称。
                    :return: 浏览器页面。
                    """
                    context = browser.new_context(viewport={"width": 390, "height": 844})
                    contexts.append(context)

                    def cloud(route):
                        """模拟听书 REST 表，拒绝其他真实云请求。

                        :param route: Playwright 请求路由。
                        :return: 无返回值。
                        """
                        request = route.request
                        parsed = urlparse(request.url)
                        if not parsed.path.endswith('/listenbook_items'):
                            route.fulfill(status=200, content_type='application/json', body='[]')
                            return
                        if name in failed_devices:
                            route.fulfill(status=503, content_type='application/json', body='{"message":"offline"}')
                            return
                        if request.method == 'POST':
                            row = request.post_data_json
                            assert set(row) == {'user_id', 'id', 'text', 'deleted'}, row
                            writes.append(row)
                            key = (row['user_id'], row['id'])
                            ignore = 'ignore-duplicates' in request.headers.get('prefer', '')
                            if key not in rows or not ignore:
                                rows[key] = dict(row, created_at='2026-11-29T00:00:00Z')
                            route.fulfill(status=201, content_type='application/json', body='')
                        else:
                            owner = parse_qs(parsed.query)['user_id'][0][3:]
                            result = [row for (user, _), row in rows.items() if user == owner]
                            route.fulfill(status=200, content_type='application/json', body=json.dumps(result))

                    context.route('**/*.supabase.co/**', cloud)
                    context.add_init_script("""window.__spoken = [];
                      Object.defineProperty(window, 'speechSynthesis', {value: {
                        getVoices: () => [], addEventListener: () => {}, cancel: () => {}, resume: () => {},
                        speak: utterance => window.__spoken.push(utterance.text)
                      }});
                      window.SpeechSynthesisUtterance = function(text) { this.text = text; };
                    """)
                    page = context.new_page()
                    page.goto('http://127.0.0.1:%d/index.html' % server.server_port)
                    page.wait_for_function("typeof window.goToView === 'function'")
                    return page

                def enter(page, owner):
                    """选择测试昵称并进入听书。

                    :param page: 浏览器页面。
                    :param owner: 测试昵称。
                    :return: 无返回值。
                    """
                    page.evaluate("""owner => {
                      localStorage.setItem('myArcadeHub_nickname', owner);
                      document.getElementById('nickname-modal').classList.remove('visible');
                      window.goToView('listenbook');
                    }""", owner)
                    page.locator('#listenbook-screen.active').wait_for(state='visible')

                def synced(page):
                    """等待云端同步状态成功。

                    :param page: 浏览器页面。
                    :return: 无返回值。
                    """
                    page.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('文本已同步到云端')")

                a = device('A')
                b = device('B')
                enter(a, 'test_owner')
                synced(a)
                a.fill('#lb-input', '跨设备同步文本。仅保存文字。')
                a.click('#lb-add-btn')
                synced(a)
                assert len(rows) == 1
                enter(b, 'test_owner')
                synced(b)
                assert b.locator('#lb-list .lb-item').count() == 1
                b.click('#lb-play')
                b.wait_for_function('window.__spoken.length > 0')
                assert '跨设备' in b.evaluate('window.__spoken[0]')
                b.click('#lb-play')
                print('PASS: two isolated devices share text; playback invokes local speech API')

                failed_devices.add('B')
                b.fill('#lb-input', '断网新增不丢失。')
                b.click('#lb-add-btn')
                b.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('失败')")
                b.reload()
                b.wait_for_function("typeof window.goToView === 'function'")
                enter(b, 'test_owner')
                assert b.locator('#lb-list .lb-item').count() == 2
                failed_devices.remove('B')
                b.click('#lb-sync-btn')
                synced(b)
                a.click('#lb-sync-btn')
                synced(a)
                a.wait_for_function("document.querySelectorAll('#lb-list .lb-item').length === 2")
                print('PASS: offline text survives reload and syncs on retry')

                a.locator('#lb-list .lb-item-del').first.click()
                synced(a)
                b.click('#lb-sync-btn')
                synced(b)
                b.wait_for_function("document.querySelectorAll('#lb-list .lb-item').length === 1")
                assert sum(row['deleted'] for row in rows.values()) == 1
                print('PASS: cloud deletion reaches stale device without resurrecting text')

                enter(b, 'other_owner')
                synced(b)
                assert b.locator('#lb-list .lb-item').count() == 0
                b.fill('#lb-input', '其他账号内容。')
                b.click('#lb-add-btn')
                synced(b)
                enter(b, 'test_owner')
                synced(b)
                assert b.locator('#lb-list .lb-item').count() == 1
                assert '其他账号' not in b.inner_text('#lb-list')
                print('PASS: switching accounts isolates local and cloud text')

                a.evaluate("localStorage.setItem('arcade_listenbook_v3', JSON.stringify({items:[{id:'legacy_one',text:'旧文本导入。'}]}))")
                a.on('dialog', lambda dialog: dialog.accept())
                a.click('#lb-import-btn')
                synced(a)
                assert any(row['id'] == 'legacy_one' for row in rows.values())
                assert a.evaluate("!!localStorage.getItem('arcade_listenbook_v3')")
                enter(a, 'other_owner')
                synced(a)
                a.click('#lb-import-btn')
                a.wait_for_function("document.getElementById('lb-cloud-status').textContent.includes('已归属其他账号')")
                assert ('other_owner', 'legacy_one') not in rows
                assert all(set(row) == {'user_id', 'id', 'text', 'deleted'} for row in writes)
                print('PASS: confirmed legacy import retains source, prevents cross-account claim; no audio uploaded')

                for item_id, title, category in [
                    ('catalog_later', '02-小数乘法', '五年级数学'),
                    ('catalog_first', '01-观察物体', '三年级数学'),
                    ('catalog_second', '02-混合运算', '三年级数学')
                ]:
                    rows[('catalog_owner', item_id)] = {
                        'id': item_id, 'title': title, 'category': category,
                        'text': '正文与文件名不同，用于测试本机朗读。',
                        'deleted': False, 'created_at': '2026-11-29T00:00:00Z'
                    }
                enter(b, 'catalog_owner')
                synced(b)
                assert b.locator('#lb-list .lb-item-title').all_text_contents() == [
                    '01-观察物体', '02-混合运算', '02-小数乘法'
                ]
                assert b.locator('#lb-list .lb-item-len').first.inner_text().startswith('三年级数学 · ')
                b.click('#lb-play')
                b.wait_for_function("window.__spoken.some(text => text.includes('正文与文件名不同'))")
                assert b.locator('#lb-list .lb-item--on .lb-item-title').inner_text() == '01-观察物体'
                b.click('#lb-play')
                failed_devices.add('B')
                b.reload()
                b.wait_for_function("typeof window.goToView === 'function'")
                enter(b, 'catalog_owner')
                assert b.locator('#lb-list .lb-item-title').first.inner_text() == '01-观察物体'
                assert b.locator('#lb-list .lb-item-len').first.inner_text().startswith('三年级数学 · ')
                print('PASS: full filename titles, grade labels and order survive offline reload; local speech uses body')
            finally:
                for context in contexts:
                    context.close()
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
