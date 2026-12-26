import re,sys
src=open(sys.argv[1]).read()
src=src.replace("create function pg_temp.login(uid uuid) returns void language sql as $$\n  select set_config('role', 'authenticated', true),\n         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);\n$$;\n","")
src=re.sub(r"select pg_temp\.login\('([0-9a-f-]+)'\);",
  lambda m:f"""select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{{"sub":"{m.group(1)}","role":"authenticated"}}', true);""",src)
src=src.replace("select * from finish();\nrollback;","do $x$ begin raise exception E'TAP RESULTS%', current_setting('t.o') || chr(10) || (select string_agg(f, chr(10)) from finish() f); end $x$;")
out=[]
for st in re.split(r";\n(?=\s*(?:--.*\n|\s)*\S)",src):
    s=st.strip()
    body=re.sub(r"^(--.*\n|\s)*","",s)
    if re.match(r"select (is|ok|throws_ok)\(",body):
        lead=s[:len(s)-len(body)]
        s=lead+"select set_config('t.o', coalesce(current_setting('t.o', true), '') || chr(10) || ("+body[len('select '):].rstrip(';')+"), true)"
    out.append(s)
print(";\n".join(out)+("" if out[-1].endswith(";") else ";"))
