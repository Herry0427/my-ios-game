"""一次性教材导入工具：独立读取本机凭据，将 catalog 文本按文件名导入指定昵称，不处理音频。"""

import argparse
import hashlib
import json
import os
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
GRADES = ['三年级数学', '四年级数学', '五年级数学', '六年级数学']


def load_env():
    """加载本机 Supabase 凭据，不输出密钥。"""
    paths = [ROOT / 'supabase_local.env', ROOT / '.secrets/supabase.env']
    if os.environ.get('SUPABASE_ENV_FILE'):
        paths.append(Path(os.environ['SUPABASE_ENV_FILE']))
    for path in paths:
        if not path.is_file():
            continue
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            os.environ[key.strip()] = value.strip().strip('"').strip("'")


def build_rows(source, owner):
    """构造带稳定 ID 的教材数据，原样保留正文。

    :param source: 包含四个年级子目录的 catalog 路径。
    :param owner: 数据归属的规范登录昵称，与页面查询条件一致。
    :return: 可写入 listenbook_items 的字典列表。
    """
    rows = []
    for grade in GRADES:
        files = sorted((source / grade).glob('*.md'))
        if not files:
            raise RuntimeError('年级目录不存在或没有 Markdown：' + grade)
        for path in files:
            text = path.read_text(encoding='utf-8-sig')
            if not text.strip():
                raise RuntimeError('发现空文件：' + str(path))
            relative = path.relative_to(source).as_posix()
            rows.append({
                'user_id': owner,
                'id': 'catalog_' + hashlib.sha256(relative.encode('utf-8')).hexdigest()[:32],
                'title': path.stem, 'category': grade, 'text': text, 'deleted': False
            })
    if len({row['id'] for row in rows}) != len(rows):
        raise RuntimeError('导入 ID 重复')
    return rows


def rest_get(table, params):
    """使用 anon 权限读取指定表，验证手机端同样可访问。

    :param table: 目标表名。
    :param params: PostgREST 查询参数。
    :return: API 返回的 JSON 数据。
    """
    key = os.environ['SUPABASE_ANON_KEY']
    base = os.environ.get('SUPABASE_URL', 'https://qfplpzosjcvvyhcotodz.supabase.co').rstrip('/')
    request = Request(base + '/rest/v1/' + table + '?' + urlencode(params), headers={
        'apikey': key, 'Authorization': 'Bearer ' + key
    })
    with urlopen(request, timeout=60) as response:
        return json.load(response)


def main():
    """预览或导入四个年级教材，并逐条回读核对标题、分类和全文。"""
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=ROOT.parents[1] / '资源/catalog')
    parser.add_argument('--owner', required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--verify-only', action='store_true')
    args = parser.parse_args()
    rows = build_rows(args.source.resolve(), args.owner)
    counts = dict(Counter(row['category'] for row in rows))
    print(json.dumps({'nickname': args.owner, 'counts': counts, 'total': len(rows)}, ensure_ascii=False))
    if not args.apply and not args.verify_only:
        print('仅预览；--apply 执行导入，--verify-only 只回读校验。')
        return
    load_env()
    profiles = rest_get('profiles', {'select': 'id,nickname', 'nickname': 'ilike.' + args.owner})
    if len(profiles) != 1:
        raise RuntimeError('昵称没有唯一匹配的现有账号，停止导入，不创建账号')
    owner = profiles[0]['nickname'].strip()
    for row in rows:
        row['user_id'] = owner
    if args.apply:
        payload = json.dumps(rows, ensure_ascii=False).replace("'", "''")
        sql = """begin;
          insert into public.listenbook_items (user_id,id,title,category,text,deleted)
          select user_id,id,title,category,text,deleted
          from jsonb_to_recordset('%s'::jsonb)
            as x(user_id text,id text,title text,category text,text text,deleted boolean)
          on conflict (user_id,id) do nothing;
          commit;""" % payload
        ref = os.environ.get('SUPABASE_PROJECT_REF', 'qfplpzosjcvvyhcotodz')
        request = Request('https://api.supabase.com/v1/projects/' + ref + '/database/query',
                          data=json.dumps({'query': sql}).encode('utf-8'), method='POST', headers={
                              'Authorization': 'Bearer ' + os.environ['SUPABASE_MANAGEMENT_TOKEN'],
                              'Content-Type': 'application/json', 'User-Agent': 'catalog-import/1.0'
                          })
        with urlopen(request, timeout=120) as response:
            json.load(response)
    actual = rest_get('listenbook_items', {
        'select': 'id,title,category,text,deleted', 'user_id': 'eq.' + owner,
        'id': 'like.catalog_*', 'order': 'category,title', 'limit': '1000'
    })
    indexed = {row['id']: row for row in actual}
    for row in rows:
        saved = indexed.get(row['id'])
        if not saved or any(saved[field] != row[field] for field in ['title', 'category', 'text', 'deleted']):
            raise RuntimeError('数据库与源文件不一致：' + row['category'] + '/' + row['title'])
    report = {
        'owner': owner, 'nickname': profiles[0]['nickname'], 'counts': counts,
        'total': len(rows), 'verified': True,
        'files': [{'id': row['id'], 'title': row['title'], 'category': row['category'],
                   'characters': len(row['text']),
                   'sha256': hashlib.sha256(row['text'].encode('utf-8')).hexdigest()} for row in rows]
    }
    output = ROOT / 'output/catalog_import_report.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('PASS: 全部 %d 篇标题、年级、完整正文与源文件一致；账号 %s；未覆盖其他文本。' % (len(rows), profiles[0]['nickname']))
    print('核验报告：' + str(output))


if __name__ == '__main__':
    main()
