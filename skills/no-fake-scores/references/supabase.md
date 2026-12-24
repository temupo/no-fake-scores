# Supabase

**Guidance only. Not tested on Supabase.** Run `attack/check-store.mjs` on a local Supabase (`supabase start`) before trusting it.

The `anon` or publishable key in the browser is meant to be public. The danger is what it is **allowed** to do. If the browser can insert or update `scores`, a cheater can too. A rule like `auth.uid() = user_id` stops people posting as others, but not inventing their own score.

## 1. Close the direct door

Write this as a migration file. **Do not run it on the live project. The user does that.**

```sql
alter table public.scores enable row level security;
-- Look at every policy first: select * from pg_policies where tablename = 'scores';
-- Drop each one that allows insert, update, delete or all. Keep reading allowed if the page needs it.
revoke insert, update, delete on public.scores from anon, authenticated;
```

Check database functions too: a `security definer` function that takes a score is another open door.

## 2. Put a server in between

Run the guard in a Next.js route, another server or an Edge Function, with the **secret / service_role** key kept in a server setting. Never in browser code or a `VITE_` / `NEXT_PUBLIC_` setting.

```sql
create table nfs_runs (id text primary key, rev int not null default 0, started_at bigint not null, data jsonb not null);
create table nfs_scores (id text primary key, board text not null, player text not null, slot text not null, name text not null,
  score double precision not null, ms double precision, status text not null, reason text, at bigint not null, unique (board, player, slot));
create table nfs_names (name_key text primary key, owner text not null);
create table nfs_hits (key text primary key, start bigint not null, n int not null);
alter table nfs_runs enable row level security;   alter table nfs_scores enable row level security;
alter table nfs_names enable row level security;  alter table nfs_hits enable row level security;

create function nfs_finish(p_id text, p_rev int, p_run jsonb, p_entry jsonb, p_higher boolean) returns boolean
language plpgsql set search_path = public as $$
begin
  update nfs_runs set data = p_run, rev = rev + 1 where id = p_id and rev = p_rev;
  if not found then return false; end if;
  if p_entry is not null and jsonb_typeof(p_entry) = 'object' then
    insert into nfs_scores as s select * from jsonb_populate_record(null::nfs_scores, p_entry)
    on conflict (board, player, slot) do update set id = excluded.id, name = excluded.name, score = excluded.score,
      ms = excluded.ms, reason = excluded.reason, at = excluded.at
    where case when p_higher then excluded.score > s.score else excluded.score < s.score end;
  end if;
  return true;
end $$;

create function nfs_claim(p_key text, p_owner text, p_max int) returns text
language plpgsql set search_path = public as $$
begin
  if (select count(*) from nfs_names where owner = p_owner) < p_max then
    insert into nfs_names values (p_key, p_owner) on conflict do nothing;
  end if;
  return (select owner from nfs_names where name_key = p_key);
end $$;

create function nfs_hit(p_key text, p_window bigint, p_now bigint) returns int
language sql set search_path = public as $$
  insert into nfs_hits as h values (p_key, p_now, 1) on conflict (key) do update set
    n = case when p_now - h.start >= p_window then 1 else h.n + 1 end,
    start = case when p_now - h.start >= p_window then p_now else h.start end
  returning n;
$$;

revoke execute on function nfs_finish, nfs_claim, nfs_hit from public, anon, authenticated;
grant execute on function nfs_finish, nfs_claim, nfs_hit to service_role;
```

Then write a store with the same functions as `memoryStore` in `run-guard.js`:

- `finishRun`, `claimName` and `hit` call the functions above with `db.rpc(...)`. `hit` gives back `n <= max`.
- `putRun(id, rev, run)`: `db.from('nfs_runs').update({ data: run, rev: rev + 1 }).eq('id', id).eq('rev', rev).select('id')`, true when one row came back.
- `giveName(key, from, to)`: update `owner` where both `name_key` and the old `owner` match, then give back the owner it has now.
- `setStatus`: copy how `store-sql.js` does it, with `hiddenSlot`.
- The rest are plain selects, inserts and deletes. Throw when `error` is set: never treat a failed call as a yes.

With Supabase accounts, `getPlayer` checks the visitor's token on the server with `auth.getUser(token)`. Do not trust a user id from the message.

## 3. Test

`supabase start` gives a database on 127.0.0.1. Put that address in `run.env`: the attack script refuses to run against a `supabase.co` address. Fill in `direct` in the config with the insert the browser used to do, using the local public key.
