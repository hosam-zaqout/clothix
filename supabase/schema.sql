-- ============================================================
--  Clothix — مخطط قاعدة البيانات (مشروع Supabase واحد لكل المحلات)
--  نفّذه مرة واحدة: Supabase → SQL Editor → New query → Run
--  بعدها نفّذ سطر تعيين رمز المطوّر بالأسفل (غيّر الرمز!)
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- المحلات (الاشتراكات)
create table if not exists stores (
  id          text primary key,
  name        text not null,
  key         text not null,            -- مفتاح سرّي للمحل (يُعطى للأجهزة عند الدخول)
  active      boolean not null default true,
  expires_at  date,                     -- null = بدون انتهاء
  notes       text,
  created_at  timestamptz not null default now()
);

-- إعدادات المطوّر (تجزئة رمز لوحة المطوّر)
create table if not exists dev_config (k text primary key, v text not null);

-- كل بيانات المحلات كمستندات: (محل، جدول، معرّف) + رقم تسلسلي للسحب
create sequence if not exists docs_seq;
create table if not exists docs (
  store_id    text not null references stores(id) on delete cascade,
  tbl         text not null,
  id          text not null,
  data        jsonb not null,
  updated_at  int8 not null default 0,  -- وقت التعديل (من الجهاز) لقاعدة "آخر تعديل يفوز"
  seq         int8 not null default nextval('docs_seq'), -- ترتيب وصول السيرفر (للسحب الآمن)
  primary key (store_id, tbl, id)
);
create index if not exists idx_docs_pull on docs(store_id, seq);
create index if not exists idx_docs_phone on docs((data->>'phone')) where tbl = 'users';

-- حماية: لا وصول مباشر للجداول إطلاقاً — كل شيء عبر الدوال بالأسفل
alter table stores enable row level security;
alter table dev_config enable row level security;
alter table docs enable row level security;
revoke all on stores, dev_config, docs from anon, authenticated;

-- ===== أدوات داخلية =====
create or replace function _store_ok(p_store text, p_key text, p_write boolean)
returns stores language plpgsql security definer set search_path = public as $$
declare s stores;
begin
  select * into s from stores where id = p_store and key = p_key;
  if not found then raise exception 'store_auth'; end if;
  if p_write and (not s.active or (s.expires_at is not null and s.expires_at < current_date)) then
    raise exception 'store_inactive';
  end if;
  return s;
end $$;

create or replace function _dev_ok(p_secret text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from dev_config where k = 'secret_hash'
                 and v = encode(extensions.digest(p_secret, 'sha256'), 'hex')) then
    raise exception 'dev_auth';
  end if;
end $$;

-- ===== حالة المحل (الاشتراك) =====
create or replace function store_status(p_store text, p_key text)
returns json language plpgsql security definer set search_path = public as $$
declare s stores;
begin
  s := _store_ok(p_store, p_key, false);
  return json_build_object('id', s.id, 'name', s.name, 'active', s.active, 'expires_at', s.expires_at);
end $$;

-- ===== المزامنة: رفع =====
-- p_rows: [{tbl, id, data, updated_at}] — الأحدث يفوز
create or replace function sync_push(p_store text, p_key text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  perform _store_ok(p_store, p_key, true);
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into docs(store_id, tbl, id, data, updated_at)
    values (p_store, r->>'tbl', r->>'id', r->'data', (r->>'updated_at')::int8)
    on conflict (store_id, tbl, id) do update
      set data = excluded.data, updated_at = excluded.updated_at, seq = nextval('docs_seq')
      where docs.updated_at <= excluded.updated_at;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ===== المزامنة: سحب (حسب الرقم التسلسلي) =====
create or replace function sync_pull(p_store text, p_key text, p_since int8, p_limit int default 1000)
returns table(tbl text, id text, data jsonb, updated_at int8, seq int8)
language plpgsql security definer set search_path = public as $$
begin
  perform _store_ok(p_store, p_key, false);
  return query select d.tbl, d.id, d.data, d.updated_at, d.seq from docs d
    where d.store_id = p_store and d.seq > p_since order by d.seq limit p_limit;
end $$;

-- ===== الدخول: جوال + تجزئة كلمة السر =====
create or replace function app_login(p_phone text, p_hash text)
returns json language plpgsql security definer set search_path = public as $$
declare d docs; s stores;
begin
  select * into d from docs where tbl = 'users' and data->>'phone' = p_phone
    and data->>'passHash' = p_hash and coalesce((data->>'deleted')::boolean, false) = false
    and coalesce((data->>'active')::boolean, true) = true
  limit 1;
  if not found then raise exception 'bad_login'; end if;
  select * into s from stores where id = d.store_id;
  return json_build_object(
    'store', json_build_object('id', s.id, 'name', s.name, 'key', s.key, 'active', s.active, 'expires_at', s.expires_at),
    'user', d.data);
end $$;

-- ===== لوحة المطوّر =====
create or replace function dev_list_stores(p_secret text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform _dev_ok(p_secret);
  return coalesce((select json_agg(json_build_object(
      'id', s.id, 'name', s.name, 'key', s.key, 'active', s.active, 'expires_at', s.expires_at,
      'notes', s.notes, 'created_at', s.created_at,
      'users', (select count(*) from docs d where d.store_id = s.id and d.tbl = 'users'
                and coalesce((d.data->>'deleted')::boolean, false) = false),
      'docs', (select count(*) from docs d where d.store_id = s.id))
    order by s.created_at desc) from stores s), '[]'::json);
end $$;

-- إنشاء/تعديل محل. p: {id?, name, active, expires_at, notes}
create or replace function dev_save_store(p_secret text, p jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare s stores; v_id text := p->>'id';
begin
  perform _dev_ok(p_secret);
  if v_id is null or v_id = '' then
    v_id := 's_' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
    insert into stores(id, name, key, active, expires_at, notes)
    values (v_id, p->>'name', encode(extensions.gen_random_bytes(18), 'hex'),
            coalesce((p->>'active')::boolean, true), nullif(p->>'expires_at','')::date, p->>'notes');
  else
    update stores set name = coalesce(p->>'name', name),
      active = coalesce((p->>'active')::boolean, active),
      expires_at = case when p ? 'expires_at' then nullif(p->>'expires_at','')::date else expires_at end,
      notes = coalesce(p->>'notes', notes)
    where id = v_id;
  end if;
  select * into s from stores where id = v_id;
  return json_build_object('id', s.id, 'name', s.name, 'key', s.key, 'active', s.active, 'expires_at', s.expires_at);
end $$;

-- هل رقم الجوال مستخدم؟ (لمنع التكرار بين المحلات)
create or replace function phone_taken(p_phone text, p_user text)
returns boolean language sql security definer set search_path = public as $$
  select exists(select 1 from docs where tbl = 'users' and data->>'phone' = p_phone and id <> p_user
                and coalesce((data->>'deleted')::boolean, false) = false);
$$;

grant execute on function store_status, sync_push, sync_pull, app_login,
  dev_list_stores, dev_save_store, phone_taken to anon, authenticated;
revoke execute on function _store_ok, _dev_ok from anon, authenticated, public;

-- ============================================================
--  تعيين رمز لوحة المطوّر — غيّر 'CHANGE-ME' لرمز قوي ونفّذ:
-- insert into dev_config(k, v) values ('secret_hash', encode(extensions.digest('CHANGE-ME', 'sha256'), 'hex'))
--   on conflict (k) do update set v = excluded.v;
-- ============================================================
