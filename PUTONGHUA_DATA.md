# 普通话练习数据

这是一套练习字表，不是普通话水平测试官方审定字表。基础字表由 GB2312 一级字和二级补充字构成，补充时参考了 [FrequencyWords 中文语料频率](https://github.com/hermitdave/FrequencyWords/blob/master/content/2018/zh_cn/zh_cn_50k.txt)（来源为 OpenSubtitles）。

读音和例词参考 [CC-CEDICT 及其贡献者](https://cc-cedict.org/wiki/start)，审计输入为 `cedict-json@1.3.20251213` 的 `cedict.json`。本项目筛选了读音和词例，将数字声调转换成带声调符号的拼音，并补充了部分辨析用例。初始拼音生成使用 [pypinyin](https://github.com/mozillazg/python-pinyin)，其单字词典和词组词典用于生成候选。

本站字表与组词数据以 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 发布。

可使用 `node scripts/audit-putonghua.cjs <cedict.json>` 执行只读审计；加 `--write` 会更新网站的数据文件。没有可靠例词的候选读音没有纳入多音辨析，不表示这些读音一律错误。