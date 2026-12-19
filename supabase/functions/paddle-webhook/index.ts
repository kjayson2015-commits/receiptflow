// Receives Paddle Billing webhooks and keeps each workspace's plan in sync.
// Deploy with JWT verification OFF (Paddle does not send a Supabase token).
// Secrets needed: PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_PRO, PADDLE_PRICE_BUSINESS
import { createClient } from 'npm:@supabase/supabase-js@2';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function adminClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

async function validSignature(raw: string, header: string | null, secret: string) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(';').map((p) => p.split('=') as [string, string]));
  const ts = parts['ts'], h1 = parts['h1'];
  if (!ts || !h1) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // older than 5 minutes
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}:${raw}`));
  const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== h1.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ h1.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('Paddle-Signature'), Deno.env.get('PADDLE_WEBHOOK_SECRET') ?? ''))) {
    return json({ error: 'Invalid signature' }, 401);
  }

  const event = JSON.parse(raw);
  const type: string = event.event_type ?? '';
  if (!type.startsWith('subscription.')) return json({ ignored: type });

  const sub = event.data ?? {};
  const workspaceId = sub.custom_data?.workspace_id;
  if (!workspaceId) return json({ ignored: 'no workspace_id' });

  const priceIds: string[] = (sub.items ?? []).map((i: { price?: { id?: string } }) => i.price?.id).filter(Boolean);
  const plan = priceIds.includes(Deno.env.get('PADDLE_PRICE_BUSINESS') ?? '-') ? 'business'
    : priceIds.includes(Deno.env.get('PADDLE_PRICE_PRO') ?? '-') ? 'pro' : 'free';
  const status: string = sub.status ?? 'active';
  const paying = ['active', 'trialing', 'past_due'].includes(status);

  const { error } = await adminClient().from('workspaces').update({
    plan: paying ? plan : 'free',
    plan_status: status,
    paddle_customer_id: sub.customer_id ?? null,
    paddle_subscription_id: sub.id ?? null
  }).eq('id', workspaceId);
  if (error) { console.error(error); return json({ error: 'Update failed' }, 500); }

  return json({ ok: true, workspace: workspaceId, plan: paying ? plan : 'free', status });
});
