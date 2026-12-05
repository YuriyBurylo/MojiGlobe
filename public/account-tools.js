const statusText = (id, value) => { $(id).textContent = EL.t(value); };

async function openAccountSettings() {
  const dialog = $('accountsettings');
  if (!dialog.open) dialog.showModal();
  statusText('accountstatus','Loading…');
  try {
    const state = await api('/api/me');
    if (!state.user) { dialog.close(); auth(); return; }
    $('accountemail').textContent = state.user.email;
    $('verifyagain').hidden = state.user.emailVerified || !state.mailEnabled;
    $('mfasetup').hidden = !state.user.adminRole || !state.mfaAvailable || state.user.mfa;
    $('deleteself').hidden = state.user.adminRole;
    $('mfacodeform').hidden = true;
    if (state.user.emailVerified) statusText('accountstatus','Email verified');
    else statusText('accountstatus',state.mailEnabled?'Email verification pending':'');
    const {balance,transactions} = await api('/api/credits');
    $('creditbalance').textContent = String(balance);
    $('creditlog').innerHTML = transactions.map(t => `<li>${esc(EL.t(t.kind))} · <b>${t.delta>0?'+':''}${t.delta}</b> · ${t.balance} · <time>${new Date(t.created).toLocaleDateString()}</time></li>`).join('');
    const telegramState = await api('/api/telegram');
    $('telegramunlink').hidden = !telegramState.linked;
  } catch (error) { statusText('accountstatus',error.message); }
}

$('verifyagain').onclick = async () => {
  try { await api('/api/account/resend',{}); statusText('accountstatus','Check your inbox for a verification link.'); }
  catch (error) { statusText('accountstatus',error.message); }
};

$('mfasetup').onsubmit = async event => {
  event.preventDefault();
  try {
    const {secret,setupUrl} = await api('/api/account/mfa/start',{password:$('mfapassword').value});
    $('mfasecret').textContent = secret;
    $('mfalink').href = setupUrl;
    $('mfacodeform').hidden = false;
  } catch (error) { statusText('accountstatus',error.message); }
};
$('mfacodeform').onsubmit = async event => {
  event.preventDefault();
  try {
    await api('/api/account/mfa/enable',{password:$('mfapassword').value,code:$('mfaenablecode').value});
    $('mfapassword').value = $('mfaenablecode').value = $('mfasecret').textContent = '';
    $('mfalink').removeAttribute('href');
    $('accountsettings').close();
    me = null;
    updateAccount();
    await Promise.all([library(),refreshOrders()]);
    auth();
    toast('Authenticator enabled. Sign in with a new code.');
  } catch (error) { statusText('accountstatus',error.message); }
};
$('accountsettings').addEventListener('close',()=>{
  $('mfalink').removeAttribute('href');
  $('mfapassword').value = $('mfaenablecode').value = $('mfasecret').textContent = '';
  $('deleteself').reset();
});
$('deleteself').onsubmit = async event => {
  event.preventDefault();
  if (!confirm(EL.t('Permanently delete your account and creations?'))) return;
  try {
    await api('/api/account/delete',{password:$('deletepassword').value});
    $('accountsettings').close();
    await logout();
    toast('Account deleted');
  } catch (error) { statusText('accountstatus',error.message); }
};
$('telegramunlink').onclick = async () => {
  try { await api('/api/telegram/unlink',{}); $('telegramunlink').hidden=true; statusText('accountstatus','Telegram disconnected'); }
  catch (error) { statusText('accountstatus',error.message); }
};

$('forgotpassword').onclick = () => {
  $('recoveryemail').value = $('email').value;
  $('authdialog').close();
  $('recoverydialog').showModal();
};
$('recoveryform').onsubmit = async event => {
  event.preventDefault();
  try {
    await api('/api/account/forgot',{email:$('recoveryemail').value});
    statusText('recoverystatus','If the account exists, check your inbox for a reset link.');
  } catch(error) { statusText('recoverystatus',error.message); }
};

async function downloadShared(token) {
  const response = await fetch('/api/share/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
  if (!response.ok) throw Error((await response.json()).error);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url; link.download = 'mojiglobe-shared-pack.zip'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

function openLinkDialog() {
  const [action,token] = location.hash.slice(1).split('=');
  if (!['verify','reset','shared'].includes(action) || !/^[\w-]{32,64}$/.test(token ?? '')) return;
  const reset = action==='reset', shared = action==='shared';
  statusText('linktitle',reset?'Set a new password':shared?'Shared sticker pack':'Verify your email');
  statusText('linksubmit',reset?'Save new password':shared?'Download ZIP':'Verify your email');
  $('newpasswordrow').hidden = !reset;
  $('newpassword').required = reset;
  $('linkform').onsubmit = async event => {
    event.preventDefault();
    const button = $('linksubmit');
    button.disabled = true;
    try {
      if (shared) await downloadShared(token);
      else await api('/api/account/'+action,{token,password:reset?$('newpassword').value:undefined});
      $('newpassword').value='';
      history.replaceState(null,'',location.pathname+location.search);
      $('linkdialog').close();
      if (reset) { await refreshOrders(); auth(); toast('Password updated'); }
      else if (!shared) { await refreshOrders(); toast('Email verified'); }
    } catch(error) { statusText('linkstatus',error.message); }
    finally { button.disabled=false; }
  };
  $('linkdialog').showModal();
}
openLinkDialog();
window.addEventListener('hashchange',openLinkDialog);

function updateDirectExport(format) {
  const telegram = ['telegram','telegram-emoji'].includes(format);
  $('telegramexport').hidden = !telegram;
  $('whatsapptransfer').hidden = format!=='whatsapp'||!['collection','pack'].includes(exportTarget?.scope);
}

async function copyExportLink(url,status) {
  try { await navigator.clipboard.writeText(url); statusText('exportstatus',status); }
  catch { prompt(EL.t('Copy link'),url); }
}

$('telegramconnect').onclick = async () => {
  if (!me) { $('exportdialog').close(); auth(); return; }
  try {
    const {botUrl} = await api('/api/telegram/start',{});
    $('telegrambotlink').href = botUrl;
    $('telegramconfirm').hidden = false;
  } catch(error) { statusText('exportstatus',error.message); }
};
$('telegramconfirm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api('/api/telegram/confirm',{code:$('telegramcode').value});
    form.reset();
    $('telegramconfirm').hidden=true;
    statusText('exportstatus','Telegram connected');
  } catch(error) { statusText('exportstatus',error.message); }
};
$('telegrampublishform').onsubmit = async event => {
  event.preventDefault();
  if (!me) { $('exportdialog').close(); auth(); return; }
  if (!confirm(EL.t('Anyone with the Telegram link can install this pack. Publish it?'))) return;
  const button = $('telegrampublish');
  button.disabled=true;
  try {
    const result = await api('/api/telegram/publish',{...exportTarget,format:$('exportformat').value,page:Number($('exportpage').value||1),
      title:$('telegramtitle').value,emoji:$('telegramemoji').value});
    const link = document.createElement('a');
    link.href=result.installUrl; link.target='_blank'; link.rel='noopener noreferrer'; link.textContent=EL.t('Open pack in Telegram');
    $('exportstatus').replaceChildren(link);
  } catch(error) { statusText('exportstatus',error.message); }
  finally { button.disabled=false; }
};
$('whatsapptransfer').onclick = async () => {
  if (!me) { $('exportdialog').close(); auth(); return; }
  try {
    const {url} = await api('/api/whatsapp/transfer',{...exportTarget,premium:$('exportfull').checked,page:Number($('exportpage').value||1)});
    await copyExportLink(url,'Transfer link copied. Paste it into the MojiGlobe companion app within 10 minutes.');
  } catch(error) { statusText('exportstatus',error.message); }
};

async function sharePersonalPack(id,revoke) {
  if (!revoke&&!confirm(EL.t('Anyone with the link can download this pack for seven days. Share it?'))) return;
  try {
    const result = await api('/api/share',{id,revoke});
    if (revoke) toast('Shared link revoked');
    else {
      try { await navigator.clipboard.writeText(result.url); toast('Pack link copied'); }
      catch { prompt(EL.t('Copy link'),result.url); }
    }
  } catch(error) { toast(error.message); }
}
