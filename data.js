// Sample data for ReceiptFlow. Everything here is illustrative.
window.RF_DATA = {
  business: { name: 'Oak & Olive Studio', owner: 'Jamie', currency: 'KES', fiscalStart: 'January' },

  categories: ['Inventory & stock', 'Fuel', 'Transport', 'Rent', 'Utilities', 'Salaries', 'Marketing', 'Office expenses', 'Maintenance', 'Other'],

  transactions: [
    { id: 'RF-1048', date: '2026-12-18', vendor: 'Notion', description: 'Workspace subscription', category: 'Office expenses', method: 'Visa • 4242', amount: 2400, type: 'expense', status: 'Verified', reference: 'INV-2026-048' },
    { id: 'RF-1047', date: '2026-12-18', vendor: 'Acme Studio', description: 'Brand strategy · final payment', category: 'Other', method: 'Bank transfer', amount: 85000, type: 'income', status: 'Matched', reference: 'ACM-1226' },
    { id: 'RF-1046', date: '2026-12-17', vendor: 'Shell', description: 'Vehicle fuel', category: 'Fuel', method: 'M-Pesa', amount: 6500, type: 'expense', status: 'Needs review', reference: 'ULH8R2X46' },
    { id: 'RF-1045', date: '2026-12-17', vendor: 'Metro Wholesale', description: 'Monthly inventory restock', category: 'Inventory & stock', method: 'Bank transfer', amount: 32000, type: 'expense', status: 'Matched', reference: 'MW-8821' },
    { id: 'RF-1044', date: '2026-12-16', vendor: 'Kenya Power', description: 'December electricity bill', category: 'Utilities', method: 'M-Pesa', amount: 4800, type: 'expense', status: 'Verified', reference: 'KP-1208' },
    { id: 'RF-1043', date: '2026-12-15', vendor: 'WeWork', description: 'Office rent · December', category: 'Rent', method: 'Bank transfer', amount: 45000, type: 'expense', status: 'Verified', reference: 'WW-1226' },
    { id: 'RF-1042', date: '2026-12-14', vendor: 'Northstar Creative', description: 'Website design deposit', category: 'Other', method: 'Bank transfer', amount: 125000, type: 'income', status: 'Matched', reference: 'NC-1204' },
    { id: 'RF-1041', date: '2026-12-12', vendor: 'Uber', description: 'Client meeting transport', category: 'Transport', method: 'Visa • 4242', amount: 1850, type: 'expense', status: 'Needs review', reference: 'UB-2495' },
    { id: 'RF-1040', date: '2026-12-10', vendor: 'Safaricom', description: 'Business internet', category: 'Utilities', method: 'M-Pesa', amount: 5500, type: 'expense', status: 'Verified', reference: 'SF-1026' },
    { id: 'RF-1039', date: '2026-12-08', vendor: 'Atlas Partners', description: 'Consulting retainer', category: 'Other', method: 'Bank transfer', amount: 68000, type: 'income', status: 'Verified', reference: 'ATL-882' },
    { id: 'RF-1038', date: '2026-12-06', vendor: 'Staff payroll', description: 'December salaries (part)', category: 'Salaries', method: 'Bank transfer', amount: 51000, type: 'expense', status: 'Verified', reference: 'PAY-1206' },
    { id: 'RF-1037', date: '2026-12-04', vendor: 'Meta Ads', description: 'Holiday campaign', category: 'Marketing', method: 'Visa • 4242', amount: 7200, type: 'expense', status: 'Needs review', reference: 'FB-7781' }
  ],

  // Documents waiting in the library. "txn" links a document to a transaction once matched.
  documents: [
    { id: 'DOC-301', name: 'Shell receipt', kind: 'Receipt', date: '2026-12-17', vendor: 'Shell', amount: 6500, txn: null },
    { id: 'DOC-302', name: 'Uber trip receipt', kind: 'Receipt', date: '2026-12-12', vendor: 'Uber', amount: 1850, txn: null },
    { id: 'DOC-303', name: 'Meta Ads invoice', kind: 'Invoice', date: '2026-12-04', vendor: 'Meta Ads', amount: 7200, txn: null },
    { id: 'DOC-298', name: 'Metro Wholesale invoice', kind: 'Invoice', date: '2026-12-17', vendor: 'Metro Wholesale', amount: 32000, txn: 'RF-1045' },
    { id: 'DOC-297', name: 'Acme Studio invoice', kind: 'Invoice', date: '2026-12-18', vendor: 'Acme Studio', amount: 85000, txn: 'RF-1047' },
    { id: 'DOC-296', name: 'Northstar deposit invoice', kind: 'Invoice', date: '2026-12-14', vendor: 'Northstar Creative', amount: 125000, txn: 'RF-1042' }
  ],

  imports: [
    { id: 'IMP-12', source: 'M-Pesa statement', file: 'mpesa_dec_1-15.csv', date: '2026-12-16', rows: 14 },
    { id: 'IMP-11', source: 'Bank statement', file: 'equity_nov.csv', date: '2026-12-02', rows: 38 }
  ],

  team: [
    { name: 'Jamie Mwangi', email: 'jamie@oakandolive.co', role: 'Owner', status: 'Active' },
    { name: 'Wanjiru Otieno', email: 'wanjiru@ledgerworks.co', role: 'Accountant', status: 'Active' },
    { name: 'Brian Kiprop', email: 'brian@oakandolive.co', role: 'Staff (upload only)', status: 'Invited' }
  ],

  // Monthly view of the chart: income vs expenses per period (illustrative).
  activity: [
    ['Dec 1', 48000, 29000], ['Dec 3', 37000, 17000], ['Dec 5', 62000, 39000], ['Dec 7', 48000, 33000],
    ['Dec 9', 55000, 23000], ['Dec 11', 78000, 47000], ['Dec 13', 67000, 30000], ['Dec 15', 55000, 41000],
    ['Dec 17', 86000, 48000], ['Dec 19', 72000, 39000], ['Dec 21', 56000, 32000], ['Dec 23', 76000, 47000]
  ]
};
