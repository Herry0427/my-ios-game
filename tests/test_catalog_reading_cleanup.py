"""清理教材朗读正文的回归测试；仅测试依赖导入工具，不访问数据库。"""

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('catalog_import', ROOT / 'scripts/import_listenbook_catalog.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ReadingCleanupTests(unittest.TestCase):
    def test_stage_directions_and_board(self):
        """删除神态和角色标签，保留明确的板书及口述。"""
        result = module.clean_reading_text('# 分数乘法\n\n师：[面带微笑]同学们好。[板书：2/9 × 3 = 2/3]\n师：[点头]现在练习。')
        self.assertIn('分数乘法', result)
        self.assertIn('同学们好。', result)
        self.assertIn('板书：2/9 × 3 = 2/3。', result)
        for unwanted in ['#', '师：', '[', '面带微笑', '点头']:
            self.assertNotIn(unwanted, result)

    def test_quoted_and_round_board(self):
        """保留引号板书、括号板书，不保留写板书的动作。"""
        result = module.clean_reading_text('师：[转身在黑板上写下“60÷3=20”]可以了吗？\n（板书：射线AB）\n[板书1/4]\n[转身板书算式]')
        for required in ['60÷3=20', '射线AB', '1/4', '可以了吗？']:
            self.assertIn(required, result)
        self.assertNotIn('转身', result)
        self.assertNotIn('板书算式', result)

    def test_math_parentheses_and_markdown(self):
        """数学解释、单位括号和正文不误删，Markdown 格式去掉。"""
        result = module.clean_reading_text('## 定义\n师：**长度**为（3+2）×4，千米（km），（例如：零上/零下）。[巡视]\n`1/2`\n[知识链接](https://example.test)')
        for required in ['（3+2）×4', '千米（km）', '例如：零上/零下', '1/2', '知识链接']:
            self.assertIn(required, result)
        for unwanted in ['#', '**', '`', '巡视']:
            self.assertNotIn(unwanted, result)

    def test_preserves_board_definitions_and_all_quotes(self):
        """板书中的冒号、多个引号、定义和公式不能被截断或因含动作词误删。"""
        original = '[在黑板上写下“线段：2个端点、可度量”]\n[在黑板上写下“长方形面积=长×宽”，并标注“推导：每行乘行数”]\n[板书：可能——结果不确定，几种情况都可能出现]\n[板书：162×4，巡视指导]'
        result = module.clean_reading_text(original)
        for value in ['线段：2个端点、可度量', '长方形面积=长×宽', '推导：每行乘行数', '几种情况都可能出现', '162×4']:
            self.assertIn(value, result)
        self.assertNotIn('巡视指导', result)

    def test_all_catalog_files(self):
        """全部教材非空，源文件未改且标题编号保留。"""
        source = ROOT.parents[1] / '资源/catalog'
        rows = module.build_rows(source, 'Herry')
        self.assertEqual(len(rows), 192)
        for row in rows:
            self.assertNotRegex(row['text'], r'(?m)^\s*(?:师|教师|老师)[：:]|^\s*#{1,6}\s|\[[^\]\n]*\]')
            self.assertGreater(len(row['text']), 200)
            original = source / row['category'] / (row['title'] + '.md')
            self.assertTrue(original.read_text(encoding='utf-8-sig').startswith('#'))
            self.assertEqual(module.clean_reading_text(row['text']), row['text'])


if __name__ == '__main__':
    unittest.main()
