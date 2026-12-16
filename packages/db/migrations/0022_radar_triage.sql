-- Opportunity Radar: leave out mail the review marked as noise, and only count a missing reply when the
-- thread actually needs one (not reviewed yet, or marked needs_reply; FYI threads need no reply).
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('app.refresh_radar(uuid)'::regprocedure);
  if position('m.status in (''new'', ''awaiting_my_response'')' in v_def) = 0
     or position('m.status = ''awaiting_external_response''' in v_def) = 0
     or position('m.status not in (''resolved'', ''closed'') and m.due_date < current_date' in v_def) = 0 then
    raise exception 'refresh_radar is not the expected version';
  end if;
  v_def := replace(v_def, 'm.status in (''new'', ''awaiting_my_response'')',
    'm.status in (''new'', ''awaiting_my_response'') and coalesce(m.triage, ''needs_reply'') = ''needs_reply''');
  v_def := replace(v_def, 'm.status = ''awaiting_external_response''',
    'm.status = ''awaiting_external_response'' and m.triage is distinct from ''noise''');
  v_def := replace(v_def, 'm.status not in (''resolved'', ''closed'') and m.due_date < current_date',
    'm.status not in (''resolved'', ''closed'') and m.triage is distinct from ''noise'' and m.due_date < current_date');
  execute v_def;
end $$;
