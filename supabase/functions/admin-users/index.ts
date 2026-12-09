// admin-users: account management that needs the service-role key.
// Called from the Profesori screen with the admin's login token.
//
// POST { action: "invite", full_name, email }
// POST { action: "resend_invite", user_id }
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
      case 'invite':
        return await invite(admin, body);
      case 'resend_invite':
        return await resendInvite(admin, body);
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

async function invite(admin: SupabaseClient, body: Record<string, unknown>) {
  const fullName = String(body.full_name ?? '').trim().replace(/\s+/g, ' ');
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!fullName) return reply(400, { error: 'Scrieți numele complet.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(400, { error: 'Adresa de email nu este validă.' });
  }

  // The on_auth_user_created trigger creates the profile from full_name.
  const { error } = await admin.auth.admin.inviteUserByEmail(email, { data: { full_name: fullName } });
  if (error) return inviteError(error);
  return reply(200, { message: `Invitația a fost trimisă la ${email}.` });
}

async function resendInvite(admin: SupabaseClient, body: Record<string, unknown>) {
  const profile = await findProfile(admin, body.user_id);
  if (!profile) return reply(404, { error: 'Contul nu există.' });

  const { data, error } = await admin.auth.admin.getUserById(profile.id);
  if (error) throw error;
  if (data.user.email_confirmed_at) {
    return reply(409, {
      error: `${profile.full_name} și-a activat deja contul. Dacă a uitat parola, poate folosi „Ați uitat parola?” la autentificare.`,
    });
  }

  const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(profile.email, {
    data: { full_name: profile.full_name },
  });
  if (inviteErr) return inviteError(inviteErr);
  return reply(200, { message: `Invitația a fost retrimisă la ${profile.email}.` });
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

function inviteError(error: { message: string; code?: string; status?: number }) {
  if (error.code === 'email_exists' || /already been registered/i.test(error.message)) {
    return reply(409, { error: 'Există deja un cont cu această adresă de email.' });
  }
  if (error.code === 'over_email_send_rate_limit' || error.status === 429) {
    return reply(429, {
      error: 'S-au trimis prea multe emailuri într-un timp scurt. Încercați din nou peste o oră.',
    });
  }
  console.error(error);
  return reply(500, { error: `Invitația nu a putut fi trimisă: ${error.message}` });
}
