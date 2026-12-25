import { PRICE } from '../facts.mjs';

export default {
  path: '/account', title: 'Your account | Skyforge', description: 'Sign in to Skyforge, manage your plan and connect the desktop app.', noindex: true,
  head: '<script defer src="/supabase.js"></script><script type="module" src="/account.js"></script>',
  body: `<section class="page"><div class="wrap"><h1>Your account</h1></div></section>
<section class="band"><div class="wrap" style="max-width:640px;display:grid;gap:20px">
<div class="say" id="say" role="status"></div>
<p id="loading">Loading…</p>
<div class="panel" id="closed" hidden><h2>Accounts are not open yet</h2><p>The beta is free and works without one.</p><div class="actions"><a class="btn" href="/download">Download the beta</a></div></div>
<div class="panel" id="newpassword" hidden><h2>Choose a new password</h2><label>New password<input type="password" id="fresh" autocomplete="new-password"></label><button class="btn" id="savepassword">Save password</button></div>
<div class="panel" id="signin" hidden><h2>Sign in or create an account</h2>
<button class="btn ghost" id="google">Continue with Google</button><div class="or">or</div>
<form id="form" class="stack"><label>Email<input type="email" id="mail" autocomplete="email" required></label><label>Password<input type="password" id="password" autocomplete="current-password" minlength="10" required></label>
<div class="actions"><button class="btn" id="enter" type="submit">Sign in</button><button class="btn ghost" id="create" type="button">Create account</button></div></form>
<p class="fine">Students: use your school or university email. <a href="#" id="forgot">I forgot my password</a></p></div>
<div id="home" class="stack" hidden>
<div class="panel" id="app" hidden><h2>Sign in the Skyforge app?</h2><p>Only continue if you just started this yourself and the app on your PC shows the same code.</p><label>Code<input type="text" id="code" autocomplete="off" maxlength="9"></label><button class="btn" id="approve">Yes, sign in my PC</button></div>
<div class="panel"><p class="fine" id="email"></p><h2 id="plan"></h2><p id="until"></p>
<p class="fine" id="forwork" hidden>For paid work, choose Professional:</p><div class="actions" id="buy" hidden><button class="btn" id="buy-year">$${PRICE.year} a year</button><button class="btn ghost" id="buy-month">$${PRICE.month} a month</button></div>
<p id="notyet" hidden>Paid plans are not on sale yet. The beta is free until they are.</p>
<div class="actions"><button class="btn ghost" id="student" hidden>I am a student</button><button class="btn ghost" id="billing" hidden>Manage billing</button><button class="btn ghost" id="leave">Sign out</button></div></div>
<div class="panel" id="pcs" hidden><h2>PCs signed in</h2><p class="fine">Up to three. Adding a fourth signs out the oldest.</p><ul id="devices" class="stack"></ul></div>
<div class="panel"><h2>Delete account</h2><p class="fine">Removes your account and signs out your PCs. Models on your own PCs stay. This cannot be undone.</p><label>Type your email address to confirm<input type="email" id="gone" autocomplete="off"></label><div class="actions"><button class="btn ghost" id="erase">Delete my account</button></div></div>
</div></div></section>`,
};
