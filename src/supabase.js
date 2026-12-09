import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // The app uses #/routes and never logs in through links, so the client
    // must not try to read a session out of the URL.
    detectSessionInUrl: false,
  },
});
