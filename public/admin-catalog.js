const selectedStickers = new Set();
let shownStickers = [];
let messengerStatus = { telegram: false, whatsapp: false, discord: false };
let importPreview;
let lastImport;
let updatingAccess = false;

function bulkImportSection(collections) {
  const options = collections.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  return `<section>
    <h2>Bulk import</h2>
    <form id="bulkimportform">
      <label id="importdrop" class="import-drop">Drop PNG, WebP or ZIP files here<input id="importfiles" type="file" accept=".png,.webp,.zip" multiple required></label>
      <div class="fields">
        <label>Destination collection<select id="importcategory" required>${options}</select></label>
        <label>Access<select id="importaccess"><option value="free">Free</option><option value="premium">Premium</option><option value="individual">Choose per sticker</option></select></label>
        <label>Image layout<select id="importlayout"><option value="single">One sticker per file</option><option value="auto">Auto-split sheets</option><option value="grid">Split a grid</option></select></label>
      </div>
      <div id="importgrid" hidden><div class="fields">
        <label>Rows<input id="importrows" type="number" min="1" max="120" value="2" required></label>
        <label>Columns<input id="importcolumns" type="number" min="1" max="120" value="2" required></label>
      </div></div>
      <label class="check"><input id="importbackground" type="checkbox" checked>Remove solid edge backgrounds</label>
      <label>Background tolerance<input id="importtolerance" type="range" min="0" max="100" value="28"></label>
      <small>Up to 120 stickers and 24 MiB per batch. Auto-split uses clear gaps between stickers.</small>
      <div class="bar"><button type="submit">Preview import</button><span id="importprogress" role="status"></span></div>
    </form>
    <div id="importresult" aria-live="polite"></div>
    <div id="importreview"></div>
    <details><summary>Import history</summary><div id="importhistory"></div></details>
  </section>`;
}

function stickerSelectionToolbar() {
  return `<div class="bar">
    <label class="check"><input id="selectshown" type="checkbox">Select shown stickers</label>
    <span id="selectioncount" role="status"></span>
    <button type="button" class="secondary" id="clearselection">Clear selection</button>
    <button type="button" class="secondary" id="setfree">Set Free</button>
    <button type="button" class="secondary" id="setpremium">Set Premium</button>
    <button type="button" class="secondary" id="bulkedit">Edit selection</button>
  </div><dialog id="bulkeditdialog"><form id="bulkeditsave"><h2>Edit selected stickers</h2>
    <div class="fields"><label>Collection<select id="bulkcategory"><option value="">Keep current</option>${catalog.collections.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Publication<select id="bulkvisibility"><option value="">Keep current</option><option value="show">Visible</option><option value="hide">Hidden</option></select></label></div>
    <div id="bulknames" class="import-review"></div><div class="bar"><button>Save changes</button><button type="button" class="secondary" id="cancelbulkedit">Cancel</button></div>
  </form></dialog>`;
}

function messengerSection() {
  return `<section id="messenger" tabindex="-1" aria-labelledby="messengerheading">
    <h2 id="messengerheading">Messenger integrations</h2>
    <div class="forms">
      <form id="telegramform">
        <h3>Telegram</h3>
        <small id="telegramstatus">Select up to 50 visible Free stickers to publish a public pack.</small>
        <div class="fields">
          <label>Pack title<input id="telegramtitle" maxlength="64" required></label>
          <label>Pack type<select id="telegramformat"><option value="telegram">Stickers</option><option value="telegram-emoji">Custom emoji</option></select></label>
          <label>Matching emoji<input id="telegramemoji" maxlength="32" value="🙂" required></label>
        </div>
        <div class="bar"><button type="submit" disabled>Publish to Telegram</button><span id="telegramresult" role="status"></span></div>
      </form>
      <form id="whatsappform">
        <h3>WhatsApp Business</h3>
        <small id="whatsappstatus">Select one visible sticker to send to an active customer conversation.</small>
        <label>Recipient number with country code<input id="whatsapprecipient" type="tel" placeholder="+380…" autocomplete="off" maxlength="16" required></label>
        <div class="bar"><button type="submit" disabled>Send WhatsApp sticker</button><span id="whatsappresult" role="status"></span></div>
      </form>
      <form id="discordform"><h3>Discord</h3><small id="discordstatus">Select one visible Free sticker.</small><label>Emoji name<input id="discordname" required pattern="[A-Za-z0-9_]{2,32}" maxlength="32"></label><div class="bar"><button type="submit" disabled>Publish to Discord</button><span id="discordresult" role="status"></span></div></form>
    </div>
  </section>`;
}

async function openMessengerIntegrations() {
  if (!$('messenger')) await load('catalog');
  const section = $('messenger');
  if (!section) return;
  history.replaceState(null, '', '#messenger');
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start' });
}

function renderCatalog() {
  const q = $('filter').value.trim().toLowerCase();
  const category = $('filtercat').value;
  const access = $('filteraccess').value;
  shownStickers = catalog.items.map((item, index) => ({ item, index })).filter(({ item }) =>
    (!category || item.category === category) &&
    (!access || item.premium === (access === 'premium')) &&
    (!q || (item.name + ' ' + EL.t(item.name)).toLowerCase().includes(q)));
  const collections = new Map(catalog.collections.map(c => [c.id, c.name]));
  $('stickertable').innerHTML = table(['Select', 'Stickers', 'Name', 'Collection', 'Access', 'Hidden', 'Action'], shownStickers.map(({ item, index }) => [
    `<input type="checkbox" data-sticker="${esc(item.id)}" aria-label="${esc(EL.t('Select sticker') + ' ' + item.name)}" ${selectedStickers.has(item.id) ? 'checked' : ''}>`,
    `<img loading="lazy" src="${esc(item.preview)}" alt="">`,
    esc(item.name), esc(collections.get(item.category) || item.category), item.premium ? 'Premium' : 'Free', item.hidden ? '✓' : '—',
    `<button class="secondary" onclick="editSticker(${index})">Edit</button>`
  ]));
  updateCatalogSelection();
}

function updateCatalogSelection() {
  const count = selectedStickers.size;
  $('selectioncount').textContent = EL.t('Stickers selected') + ' ' + count;
  const all = $('selectshown');
  const selectedShown = shownStickers.filter(({ item }) => selectedStickers.has(item.id)).length;
  all.disabled = !shownStickers.length;
  all.checked = selectedShown > 0 && selectedShown === shownStickers.length;
  all.indeterminate = selectedShown > 0 && !all.checked;
  $('clearselection').disabled = !count;
  $('setfree').disabled = $('setpremium').disabled = updatingAccess || !count || count > 500;
  $('bulkedit').disabled = updatingAccess || !count || count > 120;

  const items = catalog.items.filter(item => selectedStickers.has(item.id));
  const busy = form => form.dataset.busy === 'true';
  $('telegramform').querySelector('button').disabled = busy($('telegramform')) || !messengerStatus.telegram ||
    !items.length || items.length > 50 || items.some(item => item.hidden || item.premium);
  $('whatsappform').querySelector('button').disabled = busy($('whatsappform')) || !messengerStatus.whatsapp ||
    items.length !== 1 || items.some(item => item.hidden);
  $('discordform').querySelector('button').disabled = busy($('discordform')) || !messengerStatus.discord ||
    items.length !== 1 || items.some(item=>item.hidden||item.premium);
}

function renderImportResult() {
  const result = importPreview || lastImport;
  if (!result) return;
  const { imported = [], duplicates, skipped } = result;
  const issues = duplicates.map(item => `<li><b data-original>${esc(item.name)}</b> · ${EL.t('Matches')} <span data-original>${esc(item.existingName)}</span></li>`)
    .concat(skipped.map(item => `<li><b data-original>${esc(item.name)}</b> · ${esc(EL.t(item.reason))}</li>`));
  $('importresult').innerHTML = `<p><strong>${imported.length}</strong> ${EL.t('Imported')} · <strong>${duplicates.length}</strong> ${EL.t('Duplicates')} · <strong>${skipped.length}</strong> ${EL.t('Skipped')}</p>${issues.length ? `<ul>${issues.join('')}</ul>` : ''}`;
}

function readUpload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, base64: reader.result.split(',', 2)[1] });
    reader.onerror = () => reject(Error('Could not read the selected file'));
    reader.readAsDataURL(file);
  });
}

async function importSelectedFiles(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;
  const files = Array.from($('importfiles').files);
  if (files.length > 120 || files.reduce((bytes, file) => bytes + file.size, 0) > 24 * 1024 * 1024) {
    msg('Select up to 120 files totaling 24 MiB or less', true);
    return;
  }
  const request = {
    category: $('importcategory').value,
    premium: $('importaccess').value === 'premium',
    mode: $('importlayout').value,
    tolerance: Number($('importtolerance').value),
    rows: Number($('importrows').value),
    columns: Number($('importcolumns').value),
    removeBackground: $('importbackground').checked,
    files: []
  };
  button.disabled = true;
  $('importprogress').textContent = 'Processing images…';
  try {
    for (const file of files) request.files.push(await readUpload(file));
    importPreview = await api('/api/admin/stickers/import', request);
    lastImport = undefined;
    if (form.isConnected) { renderImportResult(); renderImportReview(); }
  } catch (err) {
    msg(err.message, true);
  } finally {
    if (form.isConnected) {
      button.disabled = false;
      $('importprogress').textContent = '';
    }
  }
}

function renderImportReview() {
  const target = $('importreview');
  target.replaceChildren();
  if (!importPreview?.candidates.length) return;
  target.innerHTML = `<form id="reviewform"><div class="import-review">${importPreview.candidates.map(sticker => `
    <fieldset><div class="bar"><img src="${esc(sticker.preview)}" width="72" height="72" alt="">
    <label class="check"><input type="checkbox" data-include="${sticker.id}" ${sticker.similarTo ? '' : 'checked'}>Include</label></div>
    ${sticker.similarTo ? `<small>${EL.t('Similar to')} <span data-original>${esc(sticker.similarTo)}</span></small>` : ''}
    <label>Name<input data-name maxlength="100" value="${esc(sticker.name)}" required></label>
    <label class="check"><input type="checkbox" data-paid ${sticker.premium ? 'checked' : ''}>Premium</label>
    <label class="check"><input type="checkbox" data-hidden>Hidden</label></fieldset>`).join('')}</div>
    <div class="bar"><button>Publish selected stickers</button></div>
  </form>`;
  $('reviewform').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const items = [...form.querySelectorAll('[data-include]:checked')].map(check => {
      const row = check.closest('fieldset');
      return { id: Number(check.dataset.include), name: row.querySelector('[data-name]').value,
        premium: row.querySelector('[data-paid]').checked, hidden: row.querySelector('[data-hidden]').checked };
    });
    if (!items.length) return msg('Select stickers from this preview', true);
    form.querySelector('button').disabled = true;
    const draft = importPreview;
    try {
      const result = await api('/api/admin/stickers/publish', { draftId: draft.draftId, items });
      lastImport = { imported: result.imported, duplicates: [...draft.duplicates, ...result.duplicates], skipped: draft.skipped };
      if (importPreview === draft) importPreview = undefined;
      if (selected === 'catalog') await load('catalog');
      msg('Import complete');
    } catch (err) {
      msg(err.message, true);
      if (form.isConnected) form.querySelector('button').disabled = false;
    }
  };
}

async function loadImportHistory() {
  const panel = $('importhistory');
  try {
    const { batches } = await api('/api/admin/stickers/import-history');
    if (!panel.isConnected) return;
    panel.innerHTML = table(['Date', 'Collection', 'Stickers', 'Action'], batches.map(batch => [
      date(batch.created), esc(catalog.collections.find(c => c.id === batch.category)?.name || batch.category),
      batch.count, batch.reverted ? 'Reverted' : `<button class="secondary" data-revert="${batch.id}">Revert batch</button>`
    ]));
    panel.onclick = async event => {
      const id = event.target.dataset.revert;
      if (!id || !confirm(EL.t('Withdraw every sticker from this batch?'))) return;
      event.target.disabled = true;
      try {
        await api('/api/admin/stickers/revert', { id });
        if (selected === 'catalog') await load('catalog');
      } catch (err) { msg(err.message, true); event.target.disabled = false; }
    };
  } catch (err) { if (panel.isConnected) panel.textContent = EL.t(err.message); }
}

async function changeStickerAccess(premium, fields = {}) {
  if (updatingAccess) return;
  const ids = [...selectedStickers];
  updatingAccess = true;
  $('setfree').disabled = $('setpremium').disabled = true;
  try {
    await api('/api/admin/stickers/access', { ids, premium, ...fields });
    msg('Sticker access updated');
    if (selected === 'catalog') await load('catalog');
  } catch (err) {
    msg(err.message, true);
  } finally {
    updatingAccess = false;
    if (selected === 'catalog' && $('selectioncount')) updateCatalogSelection();
  }
}

async function publishSelectedStickers(event, service) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;
  const target = $(service + 'result');
  const fields = service === 'telegram'
    ? { title: $('telegramtitle').value, emoji: $('telegramemoji').value, format: $('telegramformat').value }
    : service === 'discord' ? { name: $('discordname').value } : { recipient: $('whatsapprecipient').value };
  form.dataset.busy = 'true';
  button.disabled = true;
  target.textContent = service === 'telegram' ? 'Publishing…' : 'Sending…';
  try {
    const result = await api('/api/admin/messenger/' + service, { ...fields, ids: [...selectedStickers] });
    if (service === 'telegram') {
      const link = document.createElement('a');
      link.href = result.installUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open pack in Telegram';
      target.replaceChildren(link);
    } else {
      target.textContent = service==='discord' ? `:${result.name}:` : 'WhatsApp accepted the sticker message.';
    }
  } catch (err) {
    target.textContent = err.message;
    msg(err.message, true);
  } finally {
    delete form.dataset.busy;
    if (form.isConnected) updateCatalogSelection();
  }
}

async function setupCatalogTools() {
  const pane = $('bulkimportform');
  const ids = new Set(catalog.items.map(item => item.id));
  for (const id of selectedStickers) if (!ids.has(id)) selectedStickers.delete(id);

  $('importlayout').onchange = () => { $('importgrid').hidden = $('importlayout').value !== 'grid'; };
  pane.onsubmit = importSelectedFiles;
  $('importdrop').ondragover = event => event.preventDefault();
  $('importdrop').ondrop = event => { event.preventDefault(); $('importfiles').files = event.dataTransfer.files; };
  $('bulkedit').onclick = () => {
    $('bulkeditsave').reset();
    $('bulknames').innerHTML = catalog.items.filter(item => selectedStickers.has(item.id)).map(item => `<label>Name<input maxlength="100" value="${esc(item.name)}" data-id="${esc(item.id)}" required></label>`).join('');
    $('bulkeditdialog').showModal();
  };
  $('cancelbulkedit').onclick = () => $('bulkeditdialog').close();
  $('bulkeditsave').onsubmit = event => {
    event.preventDefault();
    const visible = $('bulkvisibility').value;
    const names = Object.fromEntries([...$('bulknames').querySelectorAll('input')].map(input => [input.dataset.id, input.value]));
    changeStickerAccess(undefined, { category: $('bulkcategory').value || undefined, hidden: visible ? visible === 'hide' : undefined, names });
  };
  $('stickertable').onchange = event => {
    const id = event.target.dataset.sticker;
    if (!id) return;
    if (event.target.checked) selectedStickers.add(id);
    else selectedStickers.delete(id);
    updateCatalogSelection();
  };
  $('selectshown').onchange = event => {
    for (const { item } of shownStickers) {
      if (event.target.checked) selectedStickers.add(item.id);
      else selectedStickers.delete(item.id);
    }
    renderCatalog();
  };
  $('clearselection').onclick = () => { selectedStickers.clear(); renderCatalog(); };
  $('setfree').onclick = () => changeStickerAccess(false);
  $('setpremium').onclick = () => changeStickerAccess(true);
  $('telegramform').onsubmit = event => publishSelectedStickers(event, 'telegram');
  $('whatsappform').onsubmit = event => publishSelectedStickers(event, 'whatsapp');
  $('discordform').onsubmit = event => publishSelectedStickers(event, 'discord');
  renderCatalog();
  renderImportResult();
  renderImportReview();
  void loadImportHistory();

  try {
    messengerStatus = await api('/api/admin/messenger');
    if (!pane.isConnected) return;
    if (!messengerStatus.telegram) {
      $('telegramstatus').textContent = 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_STICKER_OWNER_ID in .env, then restart MojiGlobe.';
    }
    if (!messengerStatus.whatsapp) {
      $('whatsappstatus').textContent = 'Set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_GRAPH_API_VERSION in .env, then restart MojiGlobe.';
    }
    if (!messengerStatus.discord) $('discordstatus').textContent = 'Configure the Discord bot and guild ID to publish.';
    updateCatalogSelection();
  } catch (err) {
    if (pane.isConnected) msg(err.message, true);
  }
}
