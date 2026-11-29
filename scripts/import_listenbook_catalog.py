"""一次性教材导入工具：独立读取本机凭据，将 catalog 文本按文件名导入指定昵称，不处理音频。"""

import argparse
import hashlib
import json
import os
import re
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


def board_content(cue):
    """提取板书中的知识内容，不补写原文没有的公式。

    :param cue: 不含外层括号的教学提示。
    :return: 板书口播文本；只有动作而无板书内容时为空字符串。
    """
    writing = re.search(r'板书|写下|写出|书写|写上', cue)
    if not writing:
        return ''
    if re.search(r'^(?:指着|指向|手指|看着|结合|引导学生看|等待|巡视|检查|擦除)', cue):
        return ''
    tail = cue[writing.end():].strip()
    parts = re.findall(r'“([^”]+)”|"([^"]+)"|《([^》]+)》', tail)
    explicit = bool(parts) or bool(re.match(r'^(?:课题|标题|示范|算式|公式|内容|计算法则)?[：:]', tail))
    if parts:
        tail = '；'.join(next(part for part in group if part) for group in parts)
    elif re.search(r'[：:]', tail):
        tail = re.split(r'[：:]', tail, maxsplit=1)[1].strip()
        explicit = True
    tail = re.sub(r'^(?:课题|标题|示范|算式|公式|内容)(?=[\dA-Za-z一二三四五六七八九十负小分比圆面体周数角线图])', '', tail)
    tail = re.sub(r'^[，,、：:\s]+|[，,、：:\s]+$', '', tail)
    tail = re.sub(r'[，,](?:并|然后|用时|巡视|个别指导|强调末位|提醒|转身|面向|指向).*$','', tail)
    if not tail or re.fullmatch(r'(?:课题|标题|公式|法则|算式|计算法则|表格|竖式|过程|例题|结论|定义|要点|题目|答语|名称|主要内容)', tail):
        return ''
    if not explicit and re.search(r'这(?:个|些|几|两|三|条|道|六)|对应内容|边说|边讲|准备|用时|上台|空间|情况|区域|步骤|完毕', tail) and not re.search(r'\d|[=×÷＋−]', tail):
        return ''
    if not explicit and not re.search(r'\d|[=×÷＋−]|[“”《》]', tail):
        return ''
    tail = re.sub(r'[。；;]+$', '', tail.strip('“”"'))
    return '板书：' + tail + '。'


def clean_reading_text(text):
    """把教案清理为朗读正文，保留标题、数学解释和明确的板书知识。

    :param text: 原始 Markdown 教案全文。
    :return: 去掉格式标记、说话人标签、神态动作旁白后的朗读正文。
    """
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    # 先处理 Markdown 链接，避免把链接文字误当教学提示。
    text = re.sub(r'!?\[([^\]\n]+)\]\([^\)\n]*\)', r'\1', text)
    text = re.sub(r'\[([^\[\]\n]*)\]|【([^【】\n]*)】',
                  lambda match: ('\n' + board_content(match.group(1) if match.group(1) is not None else match.group(2)) + '\n'), text)
    action = r'板书|微笑|转身|巡视|点头|示意|出示|语气|面带|手势|环视|停顿|看向|走到|拿起|指着|指向'
    text = re.sub(r'（([^（）\n]*)）|\(([^()\n]*)\)',
                  lambda match: ('\n' + board_content(match.group(1) or match.group(2) or '') + '\n')
                  if re.search(action, match.group(1) or match.group(2) or '') else match.group(0), text)
    lines = []
    for line in text.splitlines():
        line = re.sub(r'^\s{0,3}#{1,6}\s*', '', line)
        line = re.sub(r'^\s*>\s*', '', line)
        line = re.sub(r'^\s*(?:师|教师|老师|生|学生)[：:]\s*', '', line)
        line = line.replace('**', '').replace('__', '').replace('`', '')
        if re.fullmatch(r'\s*[-*_—=]{3,}\s*', line):
            continue
        lines.append(line.strip())
    result = '\n'.join(lines)
    result = re.sub(r'\n{3,}', '\n\n', result).strip()
    result = re.sub(r'板书：板书[：:]?', '板书：', result)
    return result


def build_rows(source, owner):
    """构造带稳定 ID 的教材数据，正文清理为保留板书知识的朗读版。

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
            text = clean_reading_text(text)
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
    parser.add_argument('--clean-existing', action='store_true', help='验证原始正文后，仅更新正文为朗读版；须同时 --apply')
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
        if args.clean_existing:
            original_rows = rest_get('listenbook_items', {
                'select': '*', 'user_id': 'eq.' + owner, 'id': 'like.catalog_*', 'limit': '1000'
            })
            indexed_original = {row['id']: row for row in original_rows}
            for row in rows:
                previous = indexed_original.get(row['id'])
                original_text = (args.source.resolve() / row['category'] / (row['title'] + '.md')).read_text(encoding='utf-8-sig')
                if not previous or previous['deleted'] or previous['title'] != row['title'] or previous['category'] != row['category']:
                    raise RuntimeError('教材已被删除或改名，停止清理：' + row['title'])
                if previous['text'] not in (original_text, row['text']):
                    raise RuntimeError('教材正文已被单独编辑，停止覆盖：' + row['title'])
                row['expected_text'] = previous['text']
            backup = ROOT / 'output/catalog_before_reading_cleanup.json'
            backup.parent.mkdir(parents=True, exist_ok=True)
            if not backup.exists():
                backup.write_text(json.dumps(original_rows, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        for start in range(0, len(rows), 20):
            payload = json.dumps(rows[start:start + 20], ensure_ascii=False).replace("'", "''")
            if args.clean_existing:
                sql = """begin;
                  update public.listenbook_items target set text = source.text
                  from jsonb_to_recordset('%s'::jsonb)
                    as source(user_id text,id text,text text,expected_text text)
                  where target.user_id = source.user_id and target.id = source.id
                    and target.deleted = false and target.text = source.expected_text;
                  commit;""" % payload
            else:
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
            with urlopen(request, timeout=60) as response:
                json.load(response)
            print('数据库批次已写入：%d/%d' % (min(start + 20, len(rows)), len(rows)), flush=True)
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
        'total': len(rows), 'verified': True, 'text_format': 'reading_v1_keep_board',
        'files': [{'id': row['id'], 'title': row['title'], 'category': row['category'],
                   'characters': len(row['text']),
                   'sha256': hashlib.sha256(row['text'].encode('utf-8')).hexdigest()} for row in rows]
    }
    output = ROOT / 'output/catalog_import_report.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('PASS: 全部 %d 篇标题、年级及朗读正文与清理规则一致；账号 %s；其他文本未改动。' % (len(rows), profiles[0]['nickname']))
    print('核验报告：' + str(output))


if __name__ == '__main__':
    main()
