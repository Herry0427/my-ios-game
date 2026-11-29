-- 020 · 听书按规范昵称查询；历史 UUID profiles.id 不能作为教材 user_id。
-- 仅移动 Herry 的 catalog_ 教材，不覆盖昵称下已有文本或删除标记。
begin;
insert into public.listenbook_items (user_id,id,title,category,text,deleted,created_at,updated_at)
select trim(p.nickname), l.id, l.title, l.category, l.text, l.deleted, l.created_at, l.updated_at
from public.listenbook_items l
join public.profiles p on p.id = l.user_id
where p.nickname = 'Herry' and p.id <> trim(p.nickname)
  and l.id like 'catalog\_%' escape '\'
on conflict (user_id,id) do nothing;

-- 只有目标已存在完全一致副本时，才移除错误 UUID 归属的数据。
delete from public.listenbook_items old
using public.profiles p, public.listenbook_items dest
where p.id = old.user_id and p.nickname = 'Herry' and p.id <> trim(p.nickname)
  and old.id like 'catalog\_%' escape '\'
  and dest.user_id = trim(p.nickname) and dest.id = old.id
  and dest.title = old.title and dest.category = old.category
  and dest.text = old.text and dest.deleted = old.deleted;
commit;
