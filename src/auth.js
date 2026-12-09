import { supabase } from './supabase.js';

// The logged-in user's profile row, or null.
let current = null;

export function currentProfile() {
  return current;
}

export async function loadProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    current = null;
    return null;
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role, active')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) throw error;
  current = data;
  return data;
}

export async function signOut() {
  await supabase.auth.signOut();
  current = null;
}
