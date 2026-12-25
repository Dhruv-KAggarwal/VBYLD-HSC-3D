const $ = (id) => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };
const say = (text, good = false) => { const box = $('say'); box.textContent = text || ''; box.classList.toggle('good', good); };
const query = new URLSearchParams(location.search);
const plan = ['month', 'year'].includes(query.get('plan')) ? query.get('plan') : null;
const code = (query.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
let auth = null;
let sales = false;
let current = null;

async function call(path, body) {
  const { data } = await auth.getSession();
  const response = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer = await response.json().catch(() => ({}));
  if (response.status === 401 && data.session) await auth.signOut({ scope: 'local' }); // the session is no longer valid
  if (!response.ok) throw new Error(answer.error || 'That did not work. Please try again.');
  return answer;
}
/** Runs a button's work once, with the button resting and any problem shown. */
const press = (id, work) => $(id)?.addEventListener('click', async (event) => {
  event.preventDefault();
  const button = event.currentTarget;
  button.disabled = true;
  say('');
  try { await work(); } catch (error) { say(error.message); } finally { button.disabled = false; }
});
const day = (value) => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

async function refresh() {
  const { data } = await auth.getSession();
  show('signin', !data.session);
  show('home', Boolean(data.session));
  if (!data.session) return;
  current = await call('account');
  const paid = current.plan === 'professional';
  $('email').textContent = current.email;
  $('plan').textContent = paid ? 'Professional' : current.plan === 'student' ? 'Student' : 'No plan yet';
  $('until').textContent = paid ? (current.ending ? `Ends on ${day(current.until)}.` : `Paid ${current.period === 'year' ? 'yearly' : 'monthly'}.`)
    : current.plan === 'student' ? `Free for learning and research until ${day(current.until)}.` : 'Choose a plan, or confirm that you are a student.';
  show('buy', sales && (!paid || current.ending));
  show('notyet', !sales && !paid);
  const lasting = current.plan === 'student' && Date.parse(current.until) - Date.now() > 60 * 86_400_000;
  show('student', !paid && !lasting);
  $('student').textContent = current.plan === 'student' ? 'Renew student access' : 'I am a student';
  $('forwork').hidden = !(sales && current.plan === 'student');
  show('billing', current.hasBilling);
  const list = $('devices');
  list.replaceChildren(...current.devices.map((device) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn ghost small'; button.textContent = 'Sign out';
    button.addEventListener('click', async () => { try { await call('device', { action: 'remove', id: device.id }); await refresh(); } catch (error) { say(error.message); } });
    row.append(`${device.name}, added ${day(device.approved_at)}`, button);
    return row;
  }));
  show('pcs', current.devices.length > 0);
}

/** After paying, the provider's message can take a few seconds to reach us. */
async function awaitPayment() {
  say('Thank you. Waiting for the payment to be confirmed.', true);
  for (let i = 0; i < 20; i += 1) {
    await refresh();
    if (current?.plan === 'professional') { say('Your Professional plan is active. Thank you!', true); return; }
    await new Promise((resolve) => { setTimeout(resolve, 3000); });
  }
  say('The payment is not confirmed yet. This page will show it as soon as it is.');
}

async function begin() {
  const config = await fetch('/api/config').then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : { open: false })).catch(() => ({ open: false }));
  show('loading', false);
  if (!config.open) { show('closed', true); return; }
  sales = config.sales;
  auth = window.supabase.createClient(config.url, config.key, { auth: { flowType: 'pkce' } }).auth;
  auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') show('newpassword', true);
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(() => refresh().catch((e) => say(e.message)), 0);
  });
  // Come back to the same step, for example the code from the app.
  const back = `${location.origin}/account${code ? `?code=${code}` : plan ? `?plan=${plan}` : ''}`;
  const fields = () => {
    const email = $('mail').value.trim(); const password = $('password').value;
    if (!email || !password) throw new Error('Enter your email address and a password.');
    return { email, password };
  };
  const checked = ({ error, data }) => { if (error) throw new Error(error.message); return data; };
  press('google', async () => checked(await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back } })));
  press('enter', async () => { checked(await auth.signInWithPassword(fields())); });
  press('create', async () => {
    const f = fields();
    if (f.password.length < 10) throw new Error('Use a password of at least 10 characters.');
    const data = checked(await auth.signUp({ ...f, options: { emailRedirectTo: back } }));
    if (!data.session) say('Check your inbox and open the link we sent to finish.', true);
  });
  press('forgot', async () => {
    const email = $('mail').value.trim();
    if (!email) throw new Error('Enter your email address first.');
    checked(await auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/account` }));
    say('If that address has an account, a reset link is on its way.', true);
  });
  press('savepassword', async () => {
    const password = $('fresh').value;
    if (password.length < 10) throw new Error('Use a password of at least 10 characters.');
    checked(await auth.updateUser({ password })); show('newpassword', false); say('Your new password is saved.', true);
  });
  press('leave', async () => { await auth.signOut(); });
  press('erase', async () => {
    await call('delete', { confirm: $('gone').value });
    await auth.signOut({ scope: 'local' }); $('gone').value = '';
    say('Your account is deleted.', true);
  });
  for (const period of ['month', 'year']) press(`buy-${period}`, async () => { location.href = (await call('checkout', { plan: period })).url; });
  press('billing', async () => { location.href = (await call('portal', {})).url; });
  press('student', async () => { await call('student', {}); await refresh(); say('Student access is on. Enjoy!', true); });
  if (code) {
    show('app', true); $('code').value = code;
  }
  press('approve', async () => {
    const { name } = await call('device', { action: 'approve', code: $('code').value });
    show('app', false); history.replaceState(null, '', '/account'); await refresh();
    say(`${name} is signed in. You can go back to the app.`, true);
  });
  $('form').addEventListener('submit', (event) => { event.preventDefault(); $('enter').click(); });
  await refresh();
  if (query.get('paid')) await awaitPayment();
}
begin().catch((error) => { show('loading', false); say(error.message); });
