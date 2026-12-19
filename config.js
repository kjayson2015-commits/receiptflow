// Public settings for the live site. Everything here is safe to publish:
// the Supabase anon key and Paddle client-side token are designed to be used in browsers.
// Secret keys (Claude, Resend, Paddle API, webhook secret) live only in Supabase Edge Function secrets.
window.RF_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  paddleEnv: 'sandbox', // 'sandbox' while testing, 'production' when live
  paddleClientToken: '',
  prices: { pro: '', business: '' },
  contactEmail: 'hello@usereceiptflow.com'
};
