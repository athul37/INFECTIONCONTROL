-- =====================================================================
-- Infection Control – database setup for Supabase
--
-- How to use: Supabase dashboard → SQL Editor → New query →
-- paste this whole file → Run.
--
-- It is safe to run again after an app update: existing data is kept.
-- =====================================================================

create extension if not exists pg_net with schema extensions;   -- phone notifications
create extension if not exists pg_cron with schema pg_catalog;  -- reminders every 5 minutes

-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  hospital_name text not null default 'Infection Control',
  timezone text not null default 'UTC',
  site_url text,                       -- the Netlify address, used for phone notifications
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict do nothing;

-- Values only the server side may read (no access policies = no app access).
create table if not exists public.app_secrets (
  key text primary key,
  value text not null
);
insert into public.app_secrets (key, value)
values ('push_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text,
  role text not null default 'pending'
    check (role in ('pending','admin','icn','doctor','nurse','lab')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role <> 'pending' from public.profiles where id = auth.uid() and active), false)
$$;

create or replace function public.has_role(variadic roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' or role = any(roles)
                   from public.profiles where id = auth.uid() and active), false)
$$;

create or replace function public.app_tz() returns text
language sql stable security definer set search_path = public as $$
  select timezone from public.app_settings where id = 1
$$;

create or replace function public.app_today() returns date
language sql stable as $$ select (now() at time zone public.app_tz())::date $$;

create or replace function public.fmt_time(t timestamptz) returns text
language sql stable as $$ select to_char(t at time zone public.app_tz(), 'DD Mon HH24:MI') $$;

-- ---------------------------------------------------------------------
-- Clinical records
-- ---------------------------------------------------------------------
create table if not exists public.patients (
  id bigint generated always as identity primary key,
  mrn text not null unique,
  name text not null,
  age int check (age between 0 and 130),
  sex text,
  ward text,
  bed text,
  consultant text,
  diagnosis text,
  procedure_name text,
  surgery_date date,
  implant boolean not null default false,
  wound_class text,
  admitted_at date,
  discharged_at date,
  status text not null default 'admitted' check (status in ('admitted','discharged','deceased')),
  isolation text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.samples (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete cascade,
  sample_type text not null,
  source_site text not null,
  location text,
  collected_at timestamptz not null default now(),
  collected_by uuid references public.profiles(id),
  notes text,
  status text not null default 'collected' check (status in ('collected','in_lab','reported')),
  lab_no text,
  received_at timestamptz,
  received_by uuid references public.profiles(id),
  reported_at timestamptz,
  reported_by uuid references public.profiles(id),
  result text check (result in ('no_growth','growth','contaminant','mixed')),
  organism text,
  colony_count text,
  mdro text,
  sensitivity jsonb not null default '[]',
  report_notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete cascade,
  category text not null check (category in ('pre_op','intra_op','wound')),
  taken_at timestamptz not null default now(),
  path text not null,
  thumb_path text,
  notes text,
  wound_status text check (wound_status in ('healthy','erythema','discharge','dehiscence','ssi_suspected')),
  uploaded_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.antibiotics (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete cascade,
  drug text not null,
  dose text,
  route text,
  frequency text,
  indication text not null check (indication in ('prophylaxis','empirical','definitive')),
  start_at timestamptz not null default now(),
  planned_days int check (planned_days > 0),
  next_review_at timestamptz,
  status text not null default 'active' check (status in ('active','stopped')),
  stopped_at timestamptz,
  stop_reason text,
  sample_id bigint references public.samples(id) on delete set null,
  prescribed_by text,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.antibiotic_reviews (
  id bigint generated always as identity primary key,
  antibiotic_id bigint not null references public.antibiotics(id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id),
  decision text not null check (decision in ('continue','de_escalate','escalate','iv_to_oral','stop')),
  next_review_hours int,
  planned_days int,
  notes text
);

create table if not exists public.followups (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete cascade,
  type text not null check (type in ('wound_check','ssi_surveillance','antibiotic_review','culture_review','other')),
  title text not null,
  due_date date not null,
  notes text,
  status text not null default 'pending' check (status in ('pending','done','cancelled')),
  outcome text,
  ssi_detected boolean,
  auto boolean not null default false,
  done_at timestamptz,
  done_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  type text not null,
  priority text not null default 'normal' check (priority in ('normal','high')),
  title text not null,
  body text,
  patient_id bigint references public.patients(id) on delete cascade,
  link text,
  target_roles text[],
  dedupe_key text unique,
  pushed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_reads (
  notification_id bigint not null references public.notifications(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  at timestamptz not null default now()
);

create index if not exists samples_patient_idx on public.samples(patient_id);
create index if not exists samples_status_idx on public.samples(status);
create index if not exists photos_patient_idx on public.photos(patient_id);
create index if not exists antibiotics_patient_idx on public.antibiotics(patient_id);
create index if not exists antibiotics_status_idx on public.antibiotics(status, next_review_at);
create index if not exists followups_due_idx on public.followups(status, due_date);
create index if not exists followups_patient_idx on public.followups(patient_id);
create index if not exists reviews_abx_idx on public.antibiotic_reviews(antibiotic_id);
create index if not exists notifications_patient_idx on public.notifications(patient_id);
create index if not exists audit_at_idx on public.audit_log(at desc);

-- ---------------------------------------------------------------------
-- Notifications helper (used by triggers and reminders only)
-- ---------------------------------------------------------------------
create or replace function public.notify(
  p_type text, p_title text, p_body text, p_patient bigint, p_link text,
  p_priority text default 'normal', p_roles text[] default null, p_key text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (type, priority, title, body, patient_id, link, target_roles, dedupe_key)
  values (p_type, p_priority, p_title, p_body, p_patient, p_link, p_roles, p_key)
  on conflict (dedupe_key) do nothing;
end $$;

create or replace function public.drug_matches(a text, b text) returns boolean
language sql immutable as $$
  select x <> '' and y <> '' and (x = y or (length(x) >= 5 and position(x in y) > 0)
                                        or (length(y) >= 5 and position(y in x) > 0))
  from (select regexp_replace(lower(coalesce(a, '')), '[^a-z]', '', 'g') as x,
               regexp_replace(lower(coalesce(b, '')), '[^a-z]', '', 'g') as y) n
$$;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------

-- New sign-up → staff profile. The very first account becomes admin;
-- everyone after that waits for an admin to approve them.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_role text;
begin
  v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1));
  v_role := case when exists (select 1 from profiles where role = 'admin') then 'pending' else 'admin' end;
  insert into profiles (id, name, email, role) values (new.id, v_name, new.email, v_role)
  on conflict (id) do nothing;
  if v_role = 'pending' then
    perform notify('staff_signup', 'New staff sign-up: ' || v_name,
      coalesce(new.email, '') || ' is waiting for approval in Admin → Users.',
      null, '#/admin', 'normal', array['admin']);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and old.active and (new.role <> 'admin' or not new.active)
     and not exists (select 1 from profiles where role = 'admin' and active and id <> old.id) then
    raise exception 'There must be at least one active admin';
  end if;
  new.email := old.email;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();

-- Patients: defaults, and the SSI follow-up plan from the surgery date
create or replace function public.patients_before() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.admitted_at := coalesce(new.admitted_at, public.app_today());
  end if;
  if new.status = 'discharged' and new.discharged_at is null then
    new.discharged_at := public.app_today();
  end if;
  return new;
end $$;
drop trigger if exists patients_before on public.patients;
create trigger patients_before before insert or update on public.patients
  for each row execute function public.patients_before();

create or replace function public.patients_ssi_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.surgery_date is not distinct from old.surgery_date
     and new.implant = old.implant then
    return new;
  end if;
  update followups set status = 'cancelled' where patient_id = new.id and auto and status = 'pending';
  if new.surgery_date is not null then
    insert into followups (patient_id, type, title, due_date, auto)
    select new.id, v.t, v.title, new.surgery_date + v.d, true
    from (values (3, 'wound_check', 'Wound check – POD 3'),
                 (7, 'wound_check', 'Wound check – POD 7'),
                 (14, 'wound_check', 'Wound check / suture removal – POD 14'),
                 (30, 'ssi_surveillance', 'SSI surveillance – 30 days'),
                 (90, 'ssi_surveillance', 'SSI surveillance – 90 days (implant)')) as v(d, t, title)
    where v.d < 90 or new.implant;
  end if;
  return new;
end $$;
drop trigger if exists patients_ssi_plan on public.patients;
create trigger patients_ssi_plan after insert or update on public.patients
  for each row execute function public.patients_ssi_plan();

-- Samples: who/when stamps, and the lab workflow
create or replace function public.samples_before() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'collected';
    new.collected_by := coalesce(auth.uid(), new.collected_by);
    new.collected_at := coalesce(new.collected_at, now());
    new.result := null; new.reported_at := null; new.reported_by := null;
    new.received_at := null; new.received_by := null;
    return new;
  end if;
  if old.status = 'reported' and new.status <> 'reported' then
    raise exception 'A reported sample cannot be moved back';
  end if;
  if new.status = 'in_lab' and old.status = 'collected' then
    new.received_at := now();
    new.received_by := auth.uid();
  end if;
  if new.status = 'reported' then
    if new.result is null then raise exception 'Choose a culture result'; end if;
    if new.result = 'growth' and coalesce(trim(new.organism), '') = '' then
      raise exception 'Enter the organism';
    end if;
    if new.result not in ('growth', 'mixed') then
      new.organism := null; new.mdro := null; new.colony_count := null; new.sensitivity := '[]';
    end if;
    new.mdro := nullif(trim(new.mdro), '');
    new.reported_at := now();
    new.reported_by := coalesce(auth.uid(), new.reported_by);
    new.received_at := coalesce(new.received_at, now());
    new.received_by := coalesce(new.received_by, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists samples_before on public.samples;
create trigger samples_before before insert or update on public.samples
  for each row execute function public.samples_before();

create or replace function public.samples_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p patients; who text; res text; amended boolean; a record; on_abx text;
  link text := '#/patients/' || new.patient_id || '/samples';
  abx_link text := '#/patients/' || new.patient_id || '/antibiotics';
begin
  select * into p from patients where id = new.patient_id;

  if tg_op = 'INSERT' then
    select name into who from profiles where id = new.collected_by;
    perform notify('sample_collected',
      format('Sample collected: %s – %s', new.sample_type, new.source_site),
      format('%s (%s)%s · collected %s%s', p.name, p.mrn, coalesce(' · ' || new.location, ''),
             fmt_time(new.collected_at), coalesce(' by ' || who, '')),
      p.id, link);
    return new;
  end if;

  if new.status <> 'reported' then return new; end if;
  amended := old.status = 'reported';

  res := case new.result
    when 'no_growth' then 'No growth'
    when 'contaminant' then 'Probable contaminant'
    when 'growth' then 'Growth: ' || new.organism || coalesce(' (' || nullif(new.colony_count, '') || ')', '')
    else 'Mixed growth' || coalesce(': ' || nullif(new.organism, ''), '') end;

  perform notify('culture_ready',
    format('%s: %s – %s', case when amended then 'Amended culture report' else 'Culture report ready' end,
           new.sample_type, new.source_site),
    format('%s (%s)%s · %s', p.name, p.mrn, coalesce(' · ' || p.ward, ''), res),
    p.id, link, case when new.result = 'growth' then 'high' else 'normal' end);

  if new.mdro is not null then
    if coalesce(p.isolation, '') = '' then
      update patients set isolation = format('Contact precautions (%s)', new.mdro) where id = p.id;
    end if;
    perform notify('mdro_alert', format('MDRO alert: %s – %s', new.mdro, p.name),
      format('%s (%s) in %s from %s. %s%s. Start contact precautions / isolation.',
             coalesce(new.organism, 'Organism'), new.mdro, new.sample_type, new.source_site,
             coalesce(p.ward, ''), coalesce(' bed ' || p.bed, '')),
      p.id, link, 'high');
  end if;

  if new.result in ('growth', 'mixed') and not amended then
    insert into followups (patient_id, type, title, due_date)
    values (p.id, 'culture_review',
            format('Review culture (%s) & antibiotics', coalesce(nullif(new.organism, ''), 'growth')), app_today());
  end if;

  -- Bug–drug mismatch: the patient is on a drug the isolate is resistant to
  for a in select * from antibiotics where patient_id = p.id and status = 'active' loop
    if exists (select 1 from jsonb_array_elements(new.sensitivity) x
               where x->>'result' = 'R' and drug_matches(x->>'antibiotic', a.drug)) then
      perform notify('resistance_mismatch', 'Resistant to current antibiotic: ' || a.drug,
        format('%s (%s) is on %s, but %s is RESISTANT. Change therapy.',
               p.name, p.mrn, a.drug, coalesce(new.organism, 'the isolate')),
        p.id, abx_link, 'high', array['doctor', 'icn']);
    end if;
  end loop;

  if new.result = 'no_growth' then
    select string_agg(drug, ', ') into on_abx from antibiotics where patient_id = p.id and status = 'active';
    if on_abx is not null then
      perform notify('culture_negative', 'Culture negative – review antibiotics',
        format('%s (%s) has no growth on %s, still on %s. Consider stopping.', p.name, p.mrn, new.sample_type, on_abx),
        p.id, abx_link, 'normal', array['doctor', 'icn']);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists samples_after on public.samples;
create trigger samples_after after insert or update on public.samples
  for each row execute function public.samples_after();

-- Photos
create or replace function public.stamp_uploader() returns trigger
language plpgsql as $$
begin
  new.uploaded_by := coalesce(auth.uid(), new.uploaded_by);
  if new.category <> 'wound' then new.wound_status := null; end if;
  return new;
end $$;
drop trigger if exists photos_before on public.photos;
create trigger photos_before before insert on public.photos
  for each row execute function public.stamp_uploader();

create or replace function public.photos_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare p patients; who text; pod int;
begin
  if new.wound_status not in ('discharge', 'dehiscence', 'ssi_suspected') then return new; end if;
  select * into p from patients where id = new.patient_id;
  select name into who from profiles where id = new.uploaded_by;
  pod := (new.taken_at at time zone app_tz())::date - p.surgery_date;
  perform notify('wound_alert',
    format('Wound concern: %s – %s',
           case new.wound_status when 'discharge' then 'Discharge' when 'dehiscence' then 'Dehiscence'
                else 'SSI suspected' end, p.name),
    format('%s (%s)%s%s. Reported by %s.', p.name, p.mrn, coalesce(' · ' || p.procedure_name, ''),
           coalesce(' · POD ' || pod, ''), coalesce(who, 'staff')),
    p.id, '#/patients/' || p.id || '/photos', 'high', array['doctor', 'icn'],
    -- several photos uploaded together raise one alert
    format('wound:%s:%s:%s', p.id, new.wound_status, new.taken_at));
  return new;
end $$;
drop trigger if exists photos_after on public.photos;
create trigger photos_after after insert on public.photos
  for each row execute function public.photos_after();

-- Antibiotics: automatic review time (prophylaxis 24 h, empirical 48 h, definitive 72 h)
create or replace function public.antibiotics_before() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'active';
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.start_at := coalesce(new.start_at, now());
    new.stopped_at := null;
    if new.next_review_at is null then
      new.next_review_at := new.start_at + make_interval(hours =>
        case new.indication when 'prophylaxis' then 24 when 'empirical' then 48 else 72 end);
    end if;
    if coalesce(new.prescribed_by, '') = '' then
      new.prescribed_by := (select name from public.profiles where id = auth.uid());
    end if;
  elsif old.status = 'stopped' and new.status = 'active' then
    raise exception 'A stopped antibiotic cannot be restarted. Start it again as a new course.';
  elsif new.status = 'stopped' and old.status = 'active' then
    new.stopped_at := coalesce(new.stopped_at, now());
    new.next_review_at := null;
  end if;
  return new;
end $$;
drop trigger if exists antibiotics_before on public.antibiotics;
create trigger antibiotics_before before insert or update on public.antibiotics
  for each row execute function public.antibiotics_before();

create or replace function public.antibiotics_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare p patients;
begin
  select * into p from patients where id = new.patient_id;
  perform notify('antibiotic_started', 'Antibiotic started: ' || new.drug,
    format('%s (%s) · %s%s%s%s · review %s', p.name, p.mrn, new.indication,
           coalesce(' · ' || nullif(new.dose, ''), ''), coalesce(' ' || nullif(new.route, ''), ''),
           coalesce(' ' || nullif(new.frequency, ''), ''), fmt_time(new.next_review_at)),
    p.id, '#/patients/' || p.id || '/antibiotics', 'normal', array['icn']);
  return new;
end $$;
drop trigger if exists antibiotics_after on public.antibiotics;
create trigger antibiotics_after after insert on public.antibiotics
  for each row execute function public.antibiotics_after();

create or replace function public.reviews_apply() returns trigger
language plpgsql security definer set search_path = public as $$
declare a antibiotics;
begin
  new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
  new.reviewed_at := now();
  select * into a from antibiotics where id = new.antibiotic_id for update;
  if a.status <> 'active' then raise exception 'This antibiotic is already stopped'; end if;
  if new.decision = 'continue' then
    update antibiotics
       set next_review_at = now() + make_interval(hours => coalesce(nullif(new.next_review_hours, 0), 48)),
           planned_days = coalesce(new.planned_days, planned_days)
     where id = a.id;
  else
    -- the current order ends; a replacement is entered as a new antibiotic
    update antibiotics
       set status = 'stopped',
           stop_reason = replace(new.decision, '_', '-') || coalesce(': ' || nullif(trim(new.notes), ''), '')
     where id = a.id;
  end if;
  return new;
end $$;
drop trigger if exists reviews_apply on public.antibiotic_reviews;
create trigger reviews_apply before insert on public.antibiotic_reviews
  for each row execute function public.reviews_apply();

-- Follow-ups
create or replace function public.followups_before() returns trigger
language plpgsql as $$
begin
  if new.status = 'done' and old.status <> 'done' then
    new.done_at := now();
    new.done_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists followups_before on public.followups;
create trigger followups_before before update on public.followups
  for each row execute function public.followups_before();

create or replace function public.followups_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare p patients;
begin
  if new.ssi_detected and old.ssi_detected is distinct from true then
    select * into p from patients where id = new.patient_id;
    perform notify('ssi_detected', 'SSI recorded: ' || p.name,
      format('%s (%s) – %s. %s', p.name, p.mrn, new.title, coalesce(new.outcome, '')),
      p.id, '#/patients/' || p.id || '/followups', 'high', array['icn', 'doctor']);
  end if;
  return new;
end $$;
drop trigger if exists followups_after on public.followups;
create trigger followups_after after update on public.followups
  for each row execute function public.followups_after();

-- Phone notifications: hand each new alert to the Netlify push function
create or replace function public.notifications_push() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_url text; v_secret text;
begin
  select site_url into v_url from app_settings where id = 1;
  if coalesce(v_url, '') = '' then return new; end if;
  select value into v_secret from app_secrets where key = 'push_secret';
  begin
    perform net.http_post(
      url := rtrim(v_url, '/') || '/api/push',
      body := jsonb_build_object('id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret));
  exception when others then
    raise warning 'phone notification request failed: %', sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications
  for each row execute function public.notifications_push();

-- Audit trail of every change
create or replace function public.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into audit_log (user_id, action, entity, entity_id)
  values (auth.uid(), lower(tg_op), tg_table_name, r->>'id');
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['patients','samples','photos','antibiotics','antibiotic_reviews','followups','profiles','app_settings'] loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit()', t);
  end loop;
end $$;

create or replace function public.settings_check() returns trigger
language plpgsql as $$
begin
  perform now() at time zone new.timezone;   -- rejects an unknown time zone
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists settings_check on public.app_settings;
create trigger settings_check before update on public.app_settings
  for each row execute function public.settings_check();

-- ---------------------------------------------------------------------
-- Reminders (run every 5 minutes by pg_cron)
-- ---------------------------------------------------------------------
create or replace function public.run_reminders() returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_today date := app_today(); v_tz text := app_tz();
begin
  -- antibiotic review due (antibiotic time-out)
  for r in select a.*, p.name, p.mrn, p.ward from antibiotics a join patients p on p.id = a.patient_id
           where a.status = 'active' and a.next_review_at <= now() loop
    perform notify('antibiotic_review', 'Antibiotic review due: ' || r.drug,
      format('%s (%s), %s: %s %s started %s. Review: continue, de-escalate, IV→oral or stop?',
             r.name, r.mrn, coalesce(r.ward, 'ward n/a'), r.indication, r.drug,
             to_char(r.start_at at time zone v_tz, 'DD Mon')),
      r.patient_id, '#/patients/' || r.patient_id || '/antibiotics', 'high', array['doctor', 'icn'],
      'abx-review:' || r.id || ':' || extract(epoch from r.next_review_at)::bigint);
  end loop;

  -- planned course complete
  for r in select a.*, p.name, p.mrn, v_today - (a.start_at at time zone v_tz)::date + 1 as day
           from antibiotics a join patients p on p.id = a.patient_id
           where a.status = 'active' and a.planned_days is not null loop
    if r.day > r.planned_days then
      perform notify('antibiotic_course', 'Course complete: ' || r.drug,
        format('%s (%s) is on day %s of a planned %s-day course. Stop or document reason to continue.',
               r.name, r.mrn, r.day, r.planned_days),
        r.patient_id, '#/patients/' || r.patient_id || '/antibiotics', 'high', array['doctor', 'icn'],
        'abx-course:' || r.id);
    end if;
  end loop;

  -- surgical prophylaxis beyond 24 hours
  for r in select a.*, p.name, p.mrn from antibiotics a join patients p on p.id = a.patient_id
           where a.status = 'active' and a.indication = 'prophylaxis' and a.start_at <= now() - interval '24 hours' loop
    perform notify('prophylaxis_24h', 'Prophylaxis > 24 h: ' || r.drug,
      format('%s (%s) has had surgical prophylaxis for more than 24 hours. Consider stopping.', r.name, r.mrn),
      r.patient_id, '#/patients/' || r.patient_id || '/antibiotics', 'high', array['doctor', 'icn'],
      'abx-proph24:' || r.id);
  end loop;

  -- follow-ups due today, then overdue
  for r in select f.*, p.name, p.mrn, p.ward from followups f join patients p on p.id = f.patient_id
           where f.status = 'pending' and f.due_date <= v_today loop
    perform notify('followup',
      case when r.due_date < v_today then 'Overdue follow-up: ' else 'Follow-up due today: ' end || r.title,
      format('%s (%s)%s. Due %s.', r.name, r.mrn, coalesce(', ' || r.ward, ''), to_char(r.due_date, 'DD Mon')),
      r.patient_id, '#/patients/' || r.patient_id || '/followups',
      case when r.due_date < v_today then 'high' else 'normal' end, null,
      'followup:' || r.id || ':' || case when r.due_date < v_today then 'overdue' else 'due' end);
  end loop;

  -- sample collected but not received by the lab within 4 hours
  for r in select s.*, p.name, p.mrn from samples s join patients p on p.id = s.patient_id
           where s.status = 'collected' and s.collected_at <= now() - interval '4 hours' loop
    perform notify('sample_delay', 'Sample not received by lab: ' || r.sample_type,
      format('%s from %s (%s, %s) collected %s is not yet marked received.',
             r.sample_type, r.source_site, r.name, r.mrn, fmt_time(r.collected_at)),
      r.patient_id, '#/samples', 'high', array['lab', 'nurse', 'icn'], 'sample-delay:' || r.id);
  end loop;
end $$;

select cron.schedule('infection-control-reminders', '*/5 * * * *', 'select public.run_reminders()');

-- ---------------------------------------------------------------------
-- Read helpers used by the app
-- ---------------------------------------------------------------------
create or replace view public.patient_overview with (security_invoker = true) as
select p.*,
  (select count(*) from public.samples s where s.patient_id = p.id and s.status <> 'reported') as pending_samples,
  (select count(*) from public.antibiotics a where a.patient_id = p.id and a.status = 'active') as active_antibiotics,
  (select count(*) from public.followups f where f.patient_id = p.id and f.status = 'pending'
     and f.due_date <= public.app_today()) as due_followups,
  (select string_agg(distinct s.mdro, ', ') from public.samples s where s.patient_id = p.id
     and s.mdro is not null) as mdro
from public.patients p;

create or replace function public.my_notifications(lim int default 50) returns json
language sql stable set search_path = public as $$
  select json_build_object(
    'unread', (select count(*) from notifications n
               where not exists (select 1 from notification_reads r
                                 where r.notification_id = n.id and r.user_id = auth.uid())),
    'items', coalesce((select json_agg(x order by x.id desc) from (
        select n.*, exists (select 1 from notification_reads r
                            where r.notification_id = n.id and r.user_id = auth.uid()) as read,
               p.name as patient_name, p.mrn
        from notifications n left join patients p on p.id = n.patient_id
        order by n.id desc limit least(greatest(lim, 1), 200)) x), '[]'::json))
$$;

create or replace function public.mark_all_read() returns void
language sql set search_path = public as $$
  insert into notification_reads (notification_id, user_id)
  select n.id, auth.uid() from notifications n
  on conflict do nothing
$$;

create or replace function public.dashboard() returns json
language sql stable set search_path = public as $$
  select json_build_object(
    'counts', json_build_object(
      'admitted', (select count(*) from patients where status = 'admitted'),
      'samples_pending', (select count(*) from samples where status <> 'reported'),
      'reports_today', (select count(*) from samples
                        where reported_at >= (app_today()::timestamp at time zone app_tz())),
      'mdro_30d', (select count(*) from samples where mdro is not null and reported_at >= now() - interval '30 days'),
      'abx_active', (select count(*) from antibiotics where status = 'active'),
      'abx_review_due', (select count(*) from antibiotics where status = 'active' and next_review_at <= now()),
      'followups_due', (select count(*) from followups where status = 'pending' and due_date <= app_today()),
      'wound_concerns_30d', (select count(*) from photos
                             where wound_status in ('discharge','dehiscence','ssi_suspected')
                               and taken_at >= now() - interval '30 days')),
    'recent_reports', coalesce((select json_agg(x) from (
        select s.id, s.sample_type, s.source_site, s.result, s.organism, s.mdro, s.reported_at,
               p.id as patient_id, p.name as patient_name, p.mrn
        from samples s join patients p on p.id = s.patient_id
        where s.status = 'reported' order by s.reported_at desc limit 8) x), '[]'::json),
    'reviews_due', coalesce((select json_agg(x) from (
        select a.id, a.drug, a.indication, a.start_at, a.next_review_at,
               p.id as patient_id, p.name as patient_name, p.mrn, p.ward
        from antibiotics a join patients p on p.id = a.patient_id
        where a.status = 'active' and a.next_review_at <= now() order by a.next_review_at limit 20) x), '[]'::json),
    'followups_due', coalesce((select json_agg(x) from (
        select f.id, f.title, f.due_date, p.id as patient_id, p.name as patient_name, p.mrn, p.ward
        from followups f join patients p on p.id = f.patient_id
        where f.status = 'pending' and f.due_date <= app_today() order by f.due_date limit 20) x), '[]'::json))
$$;

create or replace function public.report_summary(p_from date default null, p_to date default null) returns json
language plpgsql stable set search_path = public as $$
declare
  v_to date := coalesce(p_to, app_today());
  v_from date := coalesce(p_from, coalesce(p_to, app_today()) - 29);
  v_tz text := app_tz();
  fi timestamptz; ti timestamptz; r json;
begin
  if not has_role('icn', 'doctor') then
    raise exception 'Only doctors and infection control can view reports';
  end if;
  fi := v_from::timestamp at time zone v_tz;
  ti := (v_to + 1)::timestamp at time zone v_tz;

  with c as (
    select a.*, greatest((a.start_at at time zone v_tz)::date, v_from) as s,
           least(coalesce((a.stopped_at at time zone v_tz)::date, app_today()), v_to) as e
    from antibiotics a where a.start_at < ti and (a.stopped_at is null or a.stopped_at >= fi)),
  d as (select c.*, greatest(0, c.e - c.s + 1) as days from c),
  rep as (select * from samples where status = 'reported' and reported_at >= fi and reported_at < ti)
  select json_build_object(
    'from', v_from, 'to', v_to,
    'antibiotics', json_build_object(
      'dot', coalesce((select json_agg(x order by x.days desc) from
                (select drug, sum(days)::int as days from d group by drug) x), '[]'::json),
      'dot_by_indication', json_build_object(
        'prophylaxis', (select coalesce(sum(days), 0) from d where indication = 'prophylaxis'),
        'empirical', (select coalesce(sum(days), 0) from d where indication = 'empirical'),
        'definitive', (select coalesce(sum(days), 0) from d where indication = 'definitive')),
      'courses', (select count(*) from d),
      'prophylaxis_total', (select count(*) from d where indication = 'prophylaxis'),
      'prophylaxis_over_24h', (select count(*) from d where indication = 'prophylaxis'
                                 and coalesce(stopped_at, now()) - start_at > interval '24 hours')),
    'cultures', json_build_object(
      'results', coalesce((select json_agg(x) from (select result, count(*) as n from rep group by result) x), '[]'::json),
      'organisms', coalesce((select json_agg(x order by x.n desc) from (
          select organism, count(*) as n, count(mdro) as mdro from rep
          where result in ('growth', 'mixed') and organism is not null group by organism) x), '[]'::json),
      'mdro', coalesce((select json_agg(x order by x.n desc) from (
          select mdro, count(*) as n from rep where mdro is not null group by mdro) x), '[]'::json),
      'mean_turnaround_hours', (select round((avg(extract(epoch from reported_at - collected_at)) / 3600)::numeric, 1) from rep)),
    'ssi', (select json_build_object('surgeries', z.s, 'ssi', z.i,
                                     'rate_percent', case when z.s > 0 then round(z.i * 100.0 / z.s, 1) end)
            from (select (select count(*) from patients where surgery_date between v_from and v_to) as s,
                         (select count(distinct f.patient_id) from followups f join patients p on p.id = f.patient_id
                          where f.ssi_detected and p.surgery_date between v_from and v_to) as i) z)
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- Access rules (row level security)
-- ---------------------------------------------------------------------
alter table public.app_settings enable row level security;
alter table public.app_secrets enable row level security;
alter table public.profiles enable row level security;
alter table public.patients enable row level security;
alter table public.samples enable row level security;
alter table public.photos enable row level security;
alter table public.antibiotics enable row level security;
alter table public.antibiotic_reviews enable row level security;
alter table public.followups enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.audit_log enable row level security;

drop policy if exists "read settings" on public.app_settings;
create policy "read settings" on public.app_settings for select to authenticated using (true);
drop policy if exists "admin edits settings" on public.app_settings;
create policy "admin edits settings" on public.app_settings for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

drop policy if exists "read profiles" on public.profiles;
create policy "read profiles" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_staff());
drop policy if exists "admin edits profiles" on public.profiles;
create policy "admin edits profiles" on public.profiles for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

drop policy if exists "staff read" on public.patients;
create policy "staff read" on public.patients for select to authenticated using (public.is_staff());
drop policy if exists "staff add" on public.patients;
create policy "staff add" on public.patients for insert to authenticated with check (public.is_staff());
drop policy if exists "staff edit" on public.patients;
create policy "staff edit" on public.patients for update to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists "staff read" on public.samples;
create policy "staff read" on public.samples for select to authenticated using (public.is_staff());
drop policy if exists "staff add" on public.samples;
create policy "staff add" on public.samples for insert to authenticated with check (public.is_staff());
drop policy if exists "lab updates" on public.samples;
create policy "lab updates" on public.samples for update to authenticated
  using (public.has_role('lab', 'icn')) with check (public.has_role('lab', 'icn'));

drop policy if exists "staff read" on public.photos;
create policy "staff read" on public.photos for select to authenticated using (public.is_staff());
drop policy if exists "staff add" on public.photos;
create policy "staff add" on public.photos for insert to authenticated with check (public.is_staff());
drop policy if exists "uploader or admin deletes" on public.photos;
create policy "uploader or admin deletes" on public.photos for delete to authenticated
  using ((uploaded_by = auth.uid() and public.is_staff()) or public.my_role() = 'admin');

drop policy if exists "staff read" on public.antibiotics;
create policy "staff read" on public.antibiotics for select to authenticated using (public.is_staff());
drop policy if exists "prescribers add" on public.antibiotics;
create policy "prescribers add" on public.antibiotics for insert to authenticated
  with check (public.has_role('doctor', 'icn'));
drop policy if exists "prescribers edit" on public.antibiotics;
create policy "prescribers edit" on public.antibiotics for update to authenticated
  using (public.has_role('doctor', 'icn')) with check (public.has_role('doctor', 'icn'));

drop policy if exists "staff read" on public.antibiotic_reviews;
create policy "staff read" on public.antibiotic_reviews for select to authenticated using (public.is_staff());
drop policy if exists "prescribers review" on public.antibiotic_reviews;
create policy "prescribers review" on public.antibiotic_reviews for insert to authenticated
  with check (public.has_role('doctor', 'icn'));

drop policy if exists "staff read" on public.followups;
create policy "staff read" on public.followups for select to authenticated using (public.is_staff());
drop policy if exists "staff add" on public.followups;
create policy "staff add" on public.followups for insert to authenticated with check (public.is_staff());
drop policy if exists "staff edit" on public.followups;
create policy "staff edit" on public.followups for update to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists "see own alerts" on public.notifications;
create policy "see own alerts" on public.notifications for select to authenticated
  using (public.is_staff() and (target_roles is null or public.my_role() = 'admin'
                                or public.my_role() = any(target_roles)));

drop policy if exists "own read marks" on public.notification_reads;
create policy "own read marks" on public.notification_reads for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own devices" on public.push_subscriptions;
create policy "own devices" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_staff());

drop policy if exists "admin reads audit" on public.audit_log;
create policy "admin reads audit" on public.audit_log for select to authenticated
  using (public.my_role() = 'admin');

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.app_secrets from anon, authenticated;
revoke all on all tables in schema public from anon;

-- internal functions are not callable from the app
revoke execute on function public.notify(text, text, text, bigint, text, text, text[], text) from public, anon, authenticated;
revoke execute on function public.run_reminders() from public, anon, authenticated;

-- live (instant) alerts in the app
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Photo storage (private: only signed-in, approved staff can open photos)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "staff view photos" on storage.objects;
create policy "staff view photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_staff());
drop policy if exists "staff upload photos" on storage.objects;
create policy "staff upload photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_staff());
drop policy if exists "uploader or admin removes photos" on storage.objects;
create policy "uploader or admin removes photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and ((owner_id = auth.uid()::text and public.is_staff()) or public.my_role() = 'admin'));
