// Sends ReceiptFlow emails through Resend: team invites, review reminders and report summaries.
// Secrets needed: RESEND_API_KEY. Optional: EMAIL_FROM (default "ReceiptFlow <hello@usereceiptflow.com>")
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

/** Client that acts as the signed-in user, so row level security applies. */
export function userClient(req: Request): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
  });
}

/** Service client for trusted server-side writes (bypasses row level security). */
export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

/** Returns the signed-in user and confirms they belong to the workspace. */
export async function requireMember(req: Request, workspaceId: string) {
  const sb = userClient(req);
  const { data: { user }, error } = await sb.auth.getUser();
  if (error || !user) throw new HttpError(401, 'Please sign in again.');
  const { data: ok } = await sb.rpc('is_member', { ws: workspaceId });
  if (!ok) throw new HttpError(403, 'You are not a member of this workspace.');
  return { user, sb };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    try {
      return await fn(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json({ error: e instanceof Error ? e.message : 'Something went wrong' }, status);
    }
  };
}


const SITE = 'https://usereceiptflow.com';
const FROM = Deno.env.get('EMAIL_FROM') ?? 'ReceiptFlow <hello@usereceiptflow.com>';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (n: number, cur: string) => `${cur} ${Math.round(n).toLocaleString('en')}`;

function layout(title: string, body: string, cta?: { label: string; url: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f6f2ea;font-family:Inter,Arial,sans-serif;color:#1f2b24">
  <div style="max-width:520px;margin:0 auto;padding:32px 20px">
    <div style="font-size:20px;font-weight:700;margin-bottom:20px">ReceiptFlow<span style="color:#d97a4f">.</span></div>
    <div style="background:#fdfbf7;border:1px solid #e3dccd;border-radius:12px;padding:24px">
      <h1 style="font-size:20px;margin:0 0 12px">${title}</h1>
      ${body}
      ${cta ? `<p style="margin:22px 0 4px"><a href="${cta.url}" style="background:#1f2b24;color:#efe9dc;text-decoration:none;padding:11px 18px;border-radius:9px;display:inline-block;font-weight:600">${cta.label}</a></p>` : ''}
    </div>
    <p style="color:#6b7568;font-size:12px;margin-top:16px">Less paperwork. Better financial visibility.<br>You received this because of activity in a ReceiptFlow workspace.</p>
  </div></body></html>`;
}

async function send(to: string[], subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY') ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, subject, html })
  });
  if (!res.ok) {
    console.error('Resend error', res.status, await res.text());
    throw new HttpError(502, 'The email could not be sent. Please try again later.');
  }
  return res.json();
}

Deno.serve(handle(async (req) => {
  const { kind, workspace_id, member_id } = await req.json();
  if (!workspace_id || !kind) throw new HttpError(400, 'Missing details.');
  const { user, sb } = await requireMember(req, workspace_id);
  const admin = adminClient();
  const { data: ws } = await admin.from('workspaces').select('name, currency').eq('id', workspace_id).single();
  if (!ws) throw new HttpError(404, 'Workspace not found.');

  if (kind === 'invite') {
    const { data: isAdmin } = await sb.rpc('is_admin', { ws: workspace_id });
    if (!isAdmin) throw new HttpError(403, 'Only owners and admins can invite people.');
    const { data: m } = await admin.from('members').select('email, name, role, status')
      .eq('id', member_id).eq('workspace_id', workspace_id).single();
    if (!m || m.status !== 'Invited') throw new HttpError(404, 'Invite not found.');
    const inviter = user.email ?? 'A teammate';
    await send([m.email], `${inviter} invited you to ${ws.name} on ReceiptFlow`, layout(
      `Join ${esc(ws.name)} on ReceiptFlow`,
      `<p>Hi ${esc(m.name || 'there')},</p><p>${esc(inviter)} has invited you to help with the books for <strong>${esc(ws.name)}</strong> as <strong>${esc(m.role)}</strong>.</p>
       <p>Create your account with this email address (${esc(m.email)}) and you’ll join the workspace automatically.</p>`,
      { label: 'Accept invite', url: `${SITE}/#/signup` }));
    return json({ sent: true });
  }

  if (kind === 'review-reminder' || kind === 'report') {
    const { data: txns } = await admin.from('transactions').select('vendor, amount, type, status, category, date')
      .eq('workspace_id', workspace_id);
    const list = txns ?? [];
    const income = list.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
    const expenses = list.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
    const review = list.filter((t) => t.status === 'Needs review');
    const to = [user.email!];

    if (kind === 'review-reminder') {
      const rows = review.slice(0, 10).map((t) => `<li>${esc(t.vendor)}: ${money(Number(t.amount), ws.currency)} (${esc(t.date)})</li>`).join('');
      await send(to, `${review.length} record${review.length === 1 ? '' : 's'} waiting for review in ${ws.name}`, layout(
        review.length ? 'A few records need a quick look' : 'You’re all caught up',
        review.length ? `<p>These records in <strong>${esc(ws.name)}</strong> still need review:</p><ul>${rows}</ul>` : '<p>Nothing is waiting for review. Nice work.</p>',
        { label: 'Review receipts', url: `${SITE}/#/receipts` }));
    } else {
      const net = income - expenses;
      await send(to, `Your ReceiptFlow report for ${ws.name}`, layout(
        'Your financial summary',
        `<table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0">Income</td><td style="text-align:right">${money(income, ws.currency)}</td></tr>
          <tr><td style="padding:6px 0">Expenses</td><td style="text-align:right">${money(expenses, ws.currency)}</td></tr>
          <tr><td style="padding:6px 0;border-top:1px solid #e3dccd"><strong>Net profit</strong></td><td style="text-align:right;border-top:1px solid #e3dccd"><strong>${money(net, ws.currency)}</strong></td></tr>
        </table><p style="color:#6b7568;font-size:12px">${review.length} record(s) still need review.</p>`,
        { label: 'Open reports', url: `${SITE}/#/reports` }));
    }
    return json({ sent: true });
  }

  throw new HttpError(400, 'Unknown email type.');
}));
