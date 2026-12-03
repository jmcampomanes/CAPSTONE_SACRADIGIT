/* ============================================
   SacraDigit Admin — Families
   Runs after dashboard.js. Families worked out from the
   archive records and certificate requests (families-build.js).
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { buildFamilies } from './families-build.js';

const PAGE = 40;

async function listAll(model) {
  const items = [];
  let nextToken;
  do {
    const res = await client.models[model].list({ limit: 1000, nextToken });
    if (res.errors?.length) throw new Error(res.errors.map((e) => e.message).join('; '));
    items.push(...res.data);
    nextToken = res.nextToken;
  } while (nextToken);
  return items;
}

document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const shortDate = (iso) => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? new Date(`${iso}T00:00:00`) : null;
    return d && !isNaN(d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  };
  const status = $('fm-status'), list = $('fm-list'), more = $('fm-more');

  let shown = PAGE;
  let fromRecords = null; // buildFamilies() result

  /* ---------- families from records ---------- */

  const memberHtml = (m) => `
    <li class="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-medium text-gray-900">${esc(m.name)}</span>
      ${m.roles.length ? `<span class="text-xs text-gray-500">${esc(m.roles.join(' · '))}</span>` : ''}
      <span class="text-xs text-gray-600">${m.records.length
        ? m.records.map((r) => `${esc(r.label)}${r.date ? ` (${esc(shortDate(r.date))})` : ''}${r.hasFile ? '' : ' – no file'}`).join(', ')
        : 'No archive record yet'}</span>
    </li>`;

  const recordFamilyHtml = (f) => `
    <details class="panel">
      <summary class="panel-header" style="cursor:pointer">
        <h2 class="panel-title">${esc(f.name)} family</h2>
        <p class="text-sm text-gray-600">${f.members.length} people · ${f.recordCount} record${f.recordCount === 1 ? '' : 's'}</p>
      </summary>
      <ul class="px-5 pb-3 divide-y divide-gray-100">${f.members.map(memberHtml).join('')}</ul>
    </details>`;

  const singlesHtml = (g) => `
    <details>
      <summary class="text-sm font-semibold text-gray-800" style="cursor:pointer">${esc(g.surname)} <span class="font-normal text-gray-500">· ${g.members.length}</span></summary>
      <ul class="pt-1 divide-y divide-gray-100">${g.members.map(memberHtml).join('')}</ul>
    </details>`;

  /* ---------- render ---------- */

  function render() {
    const q = norm($('fm-search').value);
    $('fm-singles-panel').classList.add('hidden');
    more.classList.add('hidden');

    $('fm-note').textContent = 'Worked out from marriage records and from the parents named on certificate requests. A person appears under a family once a record names their spouse or parents.';
    if (!fromRecords) return;
    const matchFam = (f) => !q || norm(f.name).includes(q) || f.members.some((m) => norm(m.name).includes(q));
    const fams = fromRecords.families.filter(matchFam);
    const singlesCount = fromRecords.singles.reduce((n, g) => n + g.members.length, 0);
    $('fm-summary').textContent = `${fams.length} of ${fromRecords.families.length} families · ${fromRecords.people} people · ${singlesCount} with no family link`;
    list.innerHTML = fams.length
      ? fams.slice(0, shown).map(recordFamilyHtml).join('')
      : `<p class="text-sm text-gray-600 px-1">${fromRecords.families.length ? 'No family matches that search.' : 'No families in the records yet. They appear once a marriage record or a certificate request names a couple or a child’s parents.'}</p>`;
    more.classList.toggle('hidden', fams.length <= shown);
    const groups = fromRecords.singles
      .map((g) => ({ ...g, members: g.members.filter((m) => !q || norm(g.surname).includes(q) || norm(m.name).includes(q)) }))
      .filter((g) => g.members.length);
    $('fm-singles-panel').classList.toggle('hidden', !groups.length);
    $('fm-singles-list').innerHTML = groups.slice(0, 200).map(singlesHtml).join('');
  }

  async function load() {
    status.textContent = 'Loading the records…';
    try {
      const [records, requests] = await Promise.all([listAll('ParishRecord'), listAll('CertificateRequest')]);
      fromRecords = buildFamilies(records, requests);
    } catch (err) {
      console.error('Could not load families from records:', err);
      status.textContent = 'Could not load the records. Check your connection and try again.';
      return;
    }
    status.textContent = '';
    render();
  }

  $('fm-search').addEventListener('input', () => { shown = PAGE; render(); });
  more.addEventListener('click', () => { shown += PAGE; render(); });
  load();
});
