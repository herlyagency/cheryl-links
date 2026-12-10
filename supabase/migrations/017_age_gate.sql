-- 18+ age gate: link flag, page switches, address-free public site, server-only gated links.
create or replace function public.validate_config(c jsonb) returns boolean language plpgsql immutable set search_path = '' as $$
declare l jsonb; k text; v text; ids text[] := '{}';
begin
 if c is null or pg_column_size(c)>200000 or jsonb_typeof(c)<>'object' then return false; end if;
 if jsonb_typeof(c->'profile') is distinct from 'object' or jsonb_typeof(c->'theme') is distinct from 'object'
 or jsonb_typeof(c->'links') is distinct from 'array' or jsonb_typeof(c->'socials') is distinct from 'array' then return false; end if;
 if length(btrim(coalesce(c#>>'{profile,display_name}',''))) not between 1 and 60 or length(coalesce(c#>>'{profile,bio}',''))>300 then return false; end if;
 if length(coalesce(c#>>'{profile,username}',''))>60 or length(coalesce(c#>>'{profile,footer}',''))>120 then return false; end if;
 if coalesce(c#>>'{profile,avatar_url}','')<>'' and not public.valid_destination(c#>>'{profile,avatar_url}',true) then return false; end if;
 if jsonb_typeof(c#>'{profile,badge}') is distinct from 'boolean' or jsonb_typeof(c#>'{profile,share}') is distinct from 'boolean' or jsonb_typeof(c#>'{theme,gradient}') is distinct from 'boolean' then return false; end if;
 if jsonb_array_length(c->'links')>50 or jsonb_array_length(c->'socials')>12 then return false; end if;
 foreach k in array array['background','backgroundEnd','text','card','accent'] loop
  if coalesce(c->'theme'->>k,'') !~ '^#[0-9a-fA-F]{6}$' then return false; end if;
 end loop;
 foreach k in array array['radius','gap','width','shadow','avatarSize'] loop
  if jsonb_typeof(c->'theme'->k) is distinct from 'number' then return false; end if;
 end loop;
 if (c#>>'{theme,radius}')::numeric not between 0 and 40 or (c#>>'{theme,gap}')::numeric not between 8 and 28
 or (c#>>'{theme,width}')::numeric not between 320 and 620 or (c#>>'{theme,shadow}')::numeric not between 0 and 2
 or (c#>>'{theme,avatarSize}')::numeric not between 64 and 160 then return false; end if;
 if coalesce(c#>>'{theme,font}','') not in ('serif','sans') or coalesce(c#>>'{theme,align}','') not in ('left','center') or coalesce(c#>>'{theme,mode}','') not in ('light','dark') then return false; end if;
 if coalesce(c#>>'{theme,backgroundImage}','')<>'' and not public.valid_destination(c#>>'{theme,backgroundImage}',true) then return false; end if;
 for l in select value from jsonb_array_elements((c->'links')||(c->'socials')) loop
  if jsonb_typeof(l) is distinct from 'object' or not coalesce(public.valid_destination(l->>'url'),false) or (l->>'id') is null or (l->>'id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' then return false; end if;
  if (l->>'id')=any(ids) then return false; end if; ids:=array_append(ids,l->>'id');
  if jsonb_typeof(l->'active') is distinct from 'boolean' then return false; end if;
  if coalesce(l->>'icon','') not in ('auto','venmo','cashapp','instagram','youtube','tiktok','twitter','kick','threads','bluesky','facebook','linkedin','discord','telegram','reddit','spotify','patreon','pinterest','snapchat','twitch','mail','heart','globe') then return false; end if;
 end loop;
 for l in select value from jsonb_array_elements(c->'links') loop
  if l ? 'discountEnabled' and jsonb_typeof(l->'discountEnabled') is distinct from 'boolean' then return false; end if;
  if l ? 'discountText' and (jsonb_typeof(l->'discountText') is distinct from 'string' or length(l->>'discountText')>30) then return false; end if;
  if coalesce(l->>'discountColor','coral') not in ('coral','lime','gold','pink','dark') then return false; end if;
  if coalesce(l->>'discountFont','bold') not in ('bold','rounded','serif','mono') then return false; end if;

  if coalesce(l->>'highlight','none') not in ('none','float','bounce','wiggle','pulse','tilt','shine','glow') then return false; end if;
  if l ? 'highlightIntensity' then
   if jsonb_typeof(l->'highlightIntensity') is distinct from 'number' or (l->>'highlightIntensity')::numeric not between 1 and 5 or (l->>'highlightIntensity')::numeric <> trunc((l->>'highlightIntensity')::numeric) then return false; end if;
  end if;
  if jsonb_typeof(l->'featured') is distinct from 'boolean' then return false; end if;
  if length(btrim(coalesce(l->>'title',''))) not between 1 and 100 or length(coalesce(l->>'description',''))>180 then return false; end if;
  foreach k in array array['background','text','border'] loop
   v:=coalesce(l->>k,''); if v<>'' and v !~ '^#[0-9a-fA-F]{6}$' then return false; end if;
  end loop;
  foreach k in array array['thumbnail','backgroundImage'] loop
   v:=coalesce(l->>k,''); if v<>'' and not public.valid_destination(v,true) then return false; end if;
  end loop;
  if coalesce(l->>'radius','18')::numeric not between 0 and 40 then return false; end if;
  if coalesce(l->>'start','')<>'' then perform (l->>'start')::timestamptz; end if;
  if coalesce(l->>'end','')<>'' then perform (l->>'end')::timestamptz; end if;
  if coalesce(l->>'start','')<>'' and coalesce(l->>'end','')<>'' and (l->>'end')::timestamptz <= (l->>'start')::timestamptz then return false; end if;
 end loop;
 if coalesce(c#>>'{theme,look}','classic') not in ('classic','neon','paper','glass','bold') or coalesce(c#>>'{theme,animation}','none') not in ('none','fade','rise') then return false; end if;
 for l in select value from jsonb_array_elements(c->'socials') loop
  if l ? 'followers' and jsonb_typeof(l->'followers') <> 'null' then
   if jsonb_typeof(l->'followers') <> 'number' then return false; end if;
   if (l->>'followers')::numeric < 0 or (l->>'followers')::numeric > 1000000000000 or (l->>'followers')::numeric <> trunc((l->>'followers')::numeric) then return false; end if;
  end if;
 end loop;
 if coalesce(c#>>'{theme,celebration}','none') not in ('none','confetti','birthday','snow','hearts','halloween','sparkles') then return false; end if;
 if (c->'theme') ? 'celebrationDuration' then
  if jsonb_typeof(c#>'{theme,celebrationDuration}') is distinct from 'number' or (c#>>'{theme,celebrationDuration}')::numeric not in (5,10,20) then return false; end if;
 end if;
 if coalesce(c#>>'{profile,liveMode}','auto') not in ('auto','manual','off') then return false; end if;
 if coalesce(c#>>'{profile,liveMode}','auto')='manual' and coalesce(c#>>'{profile,liveUrl}','') !~ '^https://(www\.)?youtube\.com/(watch\?v=[A-Za-z0-9_-]{11}(&[^ ]*)?|@Cherylxxw/live)$' and coalesce(c#>>'{profile,liveUrl}','') !~ '^https://youtu\.be/[A-Za-z0-9_-]{11}(\?[^ ]*)?$' then return false; end if;
 if coalesce(c#>>'{theme,followerSize}','medium') not in ('small','medium','large')
 or coalesce(c#>>'{theme,followerFont}','page') not in ('page','serif','sans','rounded','mono')
 or coalesce(c#>>'{theme,followerFormat}','full') not in ('full','compact') then return false; end if;
 if (c->'theme') ? 'primaryCta' and jsonb_typeof(c#>'{theme,primaryCta}') is distinct from 'boolean' then return false; end if;
 -- 18+ age gate: per-link flag plus page-level switches (all optional booleans).
 if (c->'profile') ? 'ageGate' and jsonb_typeof(c#>'{profile,ageGate}') is distinct from 'boolean' then return false; end if;
 if (c->'profile') ? 'openExternal' and jsonb_typeof(c#>'{profile,openExternal}') is distinct from 'boolean' then return false; end if;
 for l in select value from jsonb_array_elements(c->'links') loop
  if l ? 'adult' and jsonb_typeof(l->'adult') is distinct from 'boolean' then return false; end if;
 end loop;
 return true;
exception when others then return false;
end $$;

-- With the age gate on (the default), 18+ links are published without their address:
-- the page, site.json and the static export show the button, never the destination.
create or replace function public.get_public_site() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c jsonb; live jsonb; destination text;
begin
select jsonb_set(jsonb_set(config,'{links}',coalesce((select jsonb_agg(l order by ord) from jsonb_array_elements(config->'links') with ordinality as x(l,ord)
 where (l->>'active')::boolean and (nullif(l->>'start','') is null or (l->>'start')::timestamptz<=now()) and (nullif(l->>'end','') is null or (l->>'end')::timestamptz>now())),'[]'::jsonb)),
 '{socials}',coalesce((select jsonb_agg(l order by ord) from jsonb_array_elements(config->'socials') with ordinality as x(l,ord) where (l->>'active')::boolean),'[]'::jsonb)) into c from public.site_published where id=1;
 if c is null then return null; end if;
 if coalesce((c#>>'{profile,ageGate}')::boolean, true) then
  c:=jsonb_set(c,'{links}',coalesce((select jsonb_agg(case when coalesce((l->>'adult')::boolean,false) then (l-'url')||'{"gated":true}'::jsonb else l end order by ord)
   from jsonb_array_elements(c->'links') with ordinality as x(l,ord)),'[]'::jsonb));
 end if;
 if coalesce(c#>>'{profile,liveMode}','auto')='manual' then destination:=c#>>'{profile,liveUrl}'; live:=jsonb_build_object('title','Watch Cheryl live');
 elsif coalesce(c#>>'{profile,liveMode}','auto')='auto' then
  select result into live from public.youtube_live_cache where id=1 and result->>'status'='live' and checked_at>now()-interval '6 minutes';
  destination:=live->>'url';
 end if;
 if destination is not null and public.valid_destination(destination) then
  c:=jsonb_set(c,'{links}',(c->'links')||jsonb_build_array(jsonb_build_object('id','cc11aa22-bb33-4dd4-8ee5-ff6677889900','title',coalesce(live->>'title','Watch Cheryl live'),'url',destination,'icon','youtube','active',true,'featured',false,'thumbnail',coalesce(live->>'thumbnail',''),'liveCard',true)));
 end if;
 return c;
end $$;
revoke all on function public.get_public_site() from public, anon, authenticated, service_role;
grant execute on function public.get_public_site() to anon, authenticated, service_role;

-- Addresses of visible 18+ links, for the adult-links Edge Function only (after its Turnstile check).
create or replace function public.get_gated_links() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l->>'id','url',l->>'url') order by ord),'[]'::jsonb)
 from public.site_published p, jsonb_array_elements(p.config->'links') with ordinality as x(l,ord)
 where p.id=1 and coalesce((l->>'adult')::boolean,false) and (l->>'active')::boolean
  and (nullif(l->>'start','') is null or (l->>'start')::timestamptz<=now())
  and (nullif(l->>'end','') is null or (l->>'end')::timestamptz>now());
$$;
revoke all on function public.get_gated_links() from public, anon, authenticated, service_role;
grant execute on function public.get_gated_links() to service_role;
