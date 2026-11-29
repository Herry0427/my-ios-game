-- 019 · 保留导入文件的原文件名和年级，正文与显示名称分开。
alter table public.listenbook_items add column if not exists title text not null default '';
alter table public.listenbook_items add column if not exists category text not null default '';
comment on column public.listenbook_items.title is '显示名称；文件导入时使用不含扩展名的子文件名';
comment on column public.listenbook_items.category is '分类标签；教材导入时使用年级目录名';
