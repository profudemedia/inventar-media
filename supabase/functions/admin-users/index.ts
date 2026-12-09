// admin-users: account management that needs the service-role key.
// Called from the Profesori screen with the admin's login token.
// No emails are ever sent: the admin hands the password over in person.
//
// POST { action: "create", full_name, email, password }
// POST { action: "set_password", user_id, password }
// POST { action: "deactivate", user_id }
// POST { action: "reactivate", user_id }
//
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
// by Supabase to every Edge Function; nothing has to be configured.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// About 100 years: Supabase's way of saying "banned until unbanned".
const BAN_FOREVER = '876000h';

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Metodă nepermisă.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // 1. Who is calling? Check with their own token, under row-level security.
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userError } = await caller.auth.getUser();
  if (userError || !user) return reply(401, { error: 'Sesiunea a expirat. Intrați din nou în cont.' });

  const { data: isAdmin, error: adminError } = await caller.rpc('is_admin');
  if (adminError || isAdmin !== true) {
    return reply(403, { error: 'Doar administratorul poate gestiona conturile.' });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Cerere invalidă.' });
  }

  // 2. Act with the service-role key.
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    switch (body.action) {
      case 'create':
        return await createAccount(admin, body);
      case 'set_password':
        return await setPassword(admin, body, user.id);
      case 'deactivate':
      case 'reactivate':
        return await setActive(admin, body, user.id, body.action === 'reactivate');
      default:
        return reply(400, { error: 'Acțiune necunoscută.' });
    }
  } catch (error) {
    console.error(error);
    return reply(500, { error: 'A apărut o eroare pe server. Încercați din nou.' });
  }
});

const MIN_PASSWORD = 8;

function checkPassword(value: unknown): string | null {
  const password = typeof value === 'string' ? value.trim() : '';
  return password.length >= MIN_PASSWORD ? password : null;
}

async function createAccount(admin: SupabaseClient, body: Record<string, unknown>) {
  const fullName = String(body.full_name ?? '').trim().replace(/\s+/g, ' ');
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = checkPassword(body.password);
  if (!fullName) return reply(400, { error: 'Scrieți numele complet.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(400, { error: 'Adresa de email nu este validă.' });
  }
  if (!password) return reply(400, { error: 'Parola trebuie să aibă cel puțin 8 caractere.' });

  // email_confirm: true marks the address as confirmed, so Supabase sends no
  // confirmation email. The on_auth_user_created trigger creates the profile.
  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) {
    if (error.code === 'email_exists' || /already been registered/i.test(error.message)) {
      return reply(409, { error: 'Există deja un cont cu această adresă de email.' });
    }
    if (error.code === 'weak_password') {
      return reply(400, { error: 'Parola este prea slabă. Alegeți alta.' });
    }
    throw error;
  }
  return reply(200, { message: `Contul lui ${fullName} a fost creat.` });
}

async function setPassword(admin: SupabaseClient, body: Record<string, unknown>, callerId: string) {
  const profile = await findProfile(admin, body.user_id);
  if (!profile) return reply(404, { error: 'Contul nu există.' });
  if (profile.id === callerId) {
    return reply(400, { error: 'Parola proprie o schimbați din „Schimbă parola”.' });
  }
  const password = checkPassword(body.password);
  if (!password) return reply(400, { error: 'Parola trebuie să aibă cel puțin 8 caractere.' });

  const { error } = await admin.auth.admin.updateUserById(profile.id, { password });
  if (error) {
    if (error.code === 'weak_password') return reply(400, { error: 'Parola este prea slabă. Alegeți alta.' });
    throw error;
  }
  return reply(200, { message: `Parola lui ${profile.full_name} a fost schimbată.` });
}

async function setActive(
  admin: SupabaseClient,
  body: Record<string, unknown>,
  callerId: string,
  active: boolean,
) {
  const profile = await findProfile(admin, body.user_id);
  if (!profile) return reply(404, { error: 'Contul nu există.' });
  if (profile.id === callerId) return reply(400, { error: 'Nu vă puteți dezactiva propriul cont.' });

  // A banned user cannot log in or refresh their session; the profile flag
  // makes row-level security refuse them at once, even with a token in hand.
  const { error: banError } = await admin.auth.admin.updateUserById(profile.id, {
    ban_duration: active ? 'none' : BAN_FOREVER,
  });
  if (banError) throw banError;

  const { error } = await admin.from('profiles').update({ active }).eq('id', profile.id);
  if (error) throw error;

  return reply(200, {
    message: active
      ? `Contul lui ${profile.full_name} a fost reactivat.`
      : `Contul lui ${profile.full_name} a fost dezactivat. Istoricul rămâne păstrat.`,
  });
}

async function findProfile(admin: SupabaseClient, userId: unknown) {
  if (typeof userId !== 'string' || !userId) return null;
  const { data, error } = await admin
    .from('profiles')
    .select('id, full_name, email')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
