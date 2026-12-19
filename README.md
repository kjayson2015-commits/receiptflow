# ReceiptFlow

A simple bookkeeping website for small businesses. You can upload receipts, import M-Pesa and bank statements, match documents to payments, and see where the money goes.

It is plain HTML, CSS and JavaScript. There's no build step, framework or server. Your data is saved in the browser (localStorage), and the app starts with a sample workspace.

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

## Not built yet

- Real sign-in and a shared database (e.g. Supabase)
- Automatic reading of receipt text
- Sending invites by email
- Payments

The UI is based on a design first prototyped in Lovable.
