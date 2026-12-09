import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // The app uses #/routes, and email links carry a token_hash that the
    // /confirmare screen verifies itself, so don't let the client read the URL.
    detectSessionInUrl: false,
  },
});
