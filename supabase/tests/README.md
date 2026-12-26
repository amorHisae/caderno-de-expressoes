# Database tests

`database/*.test.sql` are pgTAP tests. Each runs in one transaction and leaves nothing behind.

Without Docker, run them against the linked project like this:

```sh
python3 supabase/tests/tap_remote.py supabase/tests/database/schema.test.sql > /tmp/remote_test.sql
supabase db query --remote --yes -f /tmp/remote_test.sql
```

The run always ends with an error named `TAP RESULTS`: that error carries the results
and rolls the transaction back. Every line should start with `ok`.

With Docker available, `supabase test db` runs them on a local database instead.
