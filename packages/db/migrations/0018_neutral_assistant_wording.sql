-- The product's AI is presented as the Executive Assistant. Rewrite the wording that review
-- functions write into matters and their history, and update rows already written.

do $$
declare f record; v_def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('record_matter_insight', 'open_matter_from_message') loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, '''Claude: needs your reply''', '''Assistant: needs your reply''');
    v_def := replace(v_def, '''Claude: for information''', '''Assistant: for information''');
    v_def := replace(v_def, '''Claude: no reply needed''', '''Assistant: no reply needed''');
    v_def := replace(v_def, '''Reviewed by Claude''', '''Reviewed by the Executive Assistant''');
    v_def := replace(v_def, '''Opened by Claude''', '''Opened by the Executive Assistant''');
    execute v_def;
  end loop;
end $$;

update public.matters set reason = replace(reason, 'Claude: ', 'Assistant: ') where reason like 'Claude: %';
update public.matters set reason = 'Opened by the Executive Assistant' where reason = 'Opened by Claude';
update public.matter_events set note = replace(note, 'Reviewed by Claude', 'Reviewed by the Executive Assistant')
  where note like 'Reviewed by Claude%';
update public.matter_events set note = 'Opened by the Executive Assistant' where note = 'Opened by Claude';
