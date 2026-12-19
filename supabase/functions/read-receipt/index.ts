// Reads a receipt or invoice (photo or PDF) with Claude and returns the fields for the review form.
// Secrets needed: ANTHROPIC_API_KEY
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


const MODEL = 'claude-haiku-5-5';
const MONTHLY_LIMIT: Record<string, number> = { free: 10, pro: 500, business: 3000 };
const MAX_BASE64 = 7_000_000; // about 5 MB of file data

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

Deno.serve(handle(async (req) => {
  const { workspace_id, data, media_type, categories } = await req.json();
  if (!workspace_id || !data || !media_type) throw new HttpError(400, 'Missing file data.');
  if (String(data).length > MAX_BASE64) throw new HttpError(413, 'File is too large. Please use a file under 5 MB.');
  const isPdf = media_type === 'application/pdf';
  if (!isPdf && !IMAGE_TYPES.includes(media_type)) throw new HttpError(415, 'Use a JPG, PNG, WebP or PDF file.');

  const { user } = await requireMember(req, workspace_id);
  const admin = adminClient();

  // Plan limit for this calendar month
  const { data: ws } = await admin.from('workspaces').select('plan').eq('id', workspace_id).single();
  const plan = ws?.plan ?? 'free';
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const { count } = await admin.from('ai_reads').select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspace_id).gte('created_at', start.toISOString());
  const limit = MONTHLY_LIMIT[plan] ?? MONTHLY_LIMIT.free;
  if ((count ?? 0) >= limit) {
    throw new HttpError(402, `You've used all ${limit} automatic reads on the ${plan} plan this month. Upgrade on the Billing page, or type the details in.`);
  }

  const cats: string[] = Array.isArray(categories) && categories.length ? categories.slice(0, 40) : ['Other'];
  const fileBlock = isPdf
    ? { type: 'document', source: { type: 'base64', media_type, data } }
    : { type: 'image', source: { type: 'base64', media_type, data } };

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': Deno.env.get('ANTHROPIC_API_KEY') ?? '',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 600,
      tools: [{
        name: 'record_document',
        description: 'Record the key details read from a receipt, invoice or payment confirmation.',
        input_schema: {
          type: 'object',
          properties: {
            vendor: { type: 'string', description: 'Business or person paid (or who paid, for income).' },
            date: { type: 'string', description: 'Transaction date as YYYY-MM-DD. Empty if not visible.' },
            amount: { type: 'number', description: 'Total amount paid, including tax. Numbers only.' },
            currency: { type: 'string', description: 'ISO currency code, e.g. KES or USD.' },
            kind: { type: 'string', enum: ['Receipt', 'Invoice'] },
            type: { type: 'string', enum: ['expense', 'income'], description: 'income only if money was received.' },
            category: { type: 'string', enum: cats },
            method: { type: 'string', enum: ['M-Pesa', 'Bank transfer', 'Visa • 4242', 'Cash'], description: 'Best guess at payment method. Use Visa • 4242 for any card.' },
            description: { type: 'string', description: 'Short description, under 8 words.' },
            reference: { type: 'string', description: 'Receipt number, invoice number or M-Pesa code, if shown.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
          },
          required: ['vendor', 'amount', 'kind', 'type', 'category', 'confidence']
        }
      }],
      tool_choice: { type: 'tool', name: 'record_document' },
      messages: [{
        role: 'user',
        content: [
          fileBlock,
          { type: 'text', text: 'Read this document for a small business bookkeeping app (often Kenyan: M-Pesa messages, KES amounts). Record its details. If something is unreadable, leave it empty and lower the confidence.' }
        ]
      }]
    })
  });

  if (!res.ok) {
    console.error('Claude API error', res.status, await res.text());
    throw new HttpError(502, 'The AI could not read this file right now. Please type the details in.');
  }
  const out = await res.json();
  const tool = (out.content ?? []).find((c: { type: string }) => c.type === 'tool_use');
  if (!tool) throw new HttpError(502, 'The AI did not return any details. Please type them in.');

  await admin.from('ai_reads').insert({
    workspace_id, user_id: user.id,
    input_tokens: out.usage?.input_tokens ?? null, output_tokens: out.usage?.output_tokens ?? null
  });

  return json({ fields: tool.input, used: (count ?? 0) + 1, limit });
}));
