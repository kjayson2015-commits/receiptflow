# ReceiptFlow

A simple bookkeeping website for small businesses. You can upload receipts, import M-Pesa and bank statements, match documents to payments, and see where the money goes.

Live at **https://usereceiptflow.com**. The front end is plain HTML, CSS and JavaScript with no build step, hosted on GitHub Pages. Accounts, data and files are stored in Supabase, Claude reads receipts, Resend sends email and Paddle handles billing. A no-account demo runs at `/#/demo` with sample data kept in the browser.

## Pages

| Page | What it does |
|---|---|
| Overview | Totals, an income vs. expenses chart, an expense breakdown and recent activity |
| Transactions | Search, filter, add, edit and delete transactions, and export them to CSV |
| Receipts & Invoices | Upload a photo or PDF, type in the details, then save it for review or confirm it |
| M-Pesa & Bank Imports | Upload a CSV statement (date, description, amount), preview it and import it |
| Expense Categories | Spending per category, and adding or removing categories |
| Transaction Matching | Suggested document ↔ payment matches to confirm or reject |
| Financial Reports | Profit and loss, totals by category, client and payment method, plus CSV export and printing |
| Documents | A library of receipts and invoices with filters |
| Team & Accountants | Members list and an invite form (a preview only, no emails are sent) |
| Settings | Business name, currency label, data export and reset |
| Billing | Pricing preview (payments are not switched on) |

## Run it

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8000
```

## Publish on GitHub Pages

Go to the repository's **Settings → Pages**, choose **Deploy from a branch**, then pick the `main` branch and the `/ (root)` folder.

## Files

- `index.html` contains the app shell (sidebar, top bar, modal).
- `styles.css` contains the design (forest green and warm cream).
- `data.js` contains the sample data.
- `app.js` contains the pages, routing (`#/transactions`, ...) and logic.

## Backend (Supabase project `receiptflow`, ref `igcxtsvksozkyvrkyrtz`, eu-west-1)

- `supabase/schema.sql` holds the tables, row level security (members only see their own workspace), the `documents` storage bucket and `ensure_workspace()`.
- `supabase/functions/read-receipt` reads a photo or PDF with Claude (`claude-haiku-5-5`), with monthly limits per plan (free 10, pro 500, business 3,000).
- `supabase/functions/send-email` sends invites, review reminders and report emails through Resend from hello@usereceiptflow.com.
- `supabase/functions/paddle-webhook` keeps `workspaces.plan` in sync with Paddle subscriptions (JWT verification off, Paddle signature checked).

These Edge Function secrets are set in the Supabase dashboard and never in this repo: `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO` and `PADDLE_PRICE_BUSINESS`.

`config.js` holds only public values: the Supabase URL and publishable key, the Paddle client-side token and the price IDs.

## Not built yet

- Automatic scheduled reminder emails (today they are sent on demand)
- A subscription management page inside the app (customers use the Paddle receipt link)

The UI is based on a design first prototyped in Lovable.
