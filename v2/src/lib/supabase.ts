import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  // Implicit flow: the link in the e-mail works in any browser, not only the one that asked for it.
  { auth: { persistSession: true, detectSessionInUrl: true, flowType: "implicit" } },
);
