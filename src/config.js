// Public connection details for the Supabase project
// (dashboard → Project Settings → API Keys → publishable key).
// They are safe to publish: row-level security in the database decides what
// each logged-in user may read or change. NEVER put the service_role key here.
export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://cpxtdhddaimzvjrzxbqd.supabase.co';
export const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_luAeql1xmWJDoMCLkR3o6w__slEmF_h';
