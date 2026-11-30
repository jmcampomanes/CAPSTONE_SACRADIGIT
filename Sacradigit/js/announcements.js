/* ============================================
   SacraDigit Admin — Announcements Scripts (AWS Amplify)
   Backed by the Announcement model. Media files
   (images/videos) upload to S3 via Amplify Storage
   under announcements/{filename}.

   The Storage bucket is private (guest IAM grants via
   the Cognito identity pool, not public HTTP read), so
   a bare S3 path can never be used directly as an <img>
   src — it has to be exchanged for a temporary signed
   URL via getUrl() first. That resolution happens at
   render time (not at upload time) and is cached briefly,
   since signed URLs expire and announcements can be
   viewed long after they were uploaded.

   Two kinds share the Announcement model, told apart
   by `kind` in the media JSON (no backend change):
     Announcement — official notice; only the Head Admin
                    publishes; Start + End Date required.
     Post / Update — casual, from the Media team (or any
                    staff); "Post Now" makes it live right
                    away and it archives itself after
                    POST_LIFETIME_DAYS. Parishioners see the
                    two in separate tabs.
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { binNote, isArchiving } from '../../shared/js/recycle-bin.js';
import { isHeadAdmin, currentUser, currentUserName } from '../../shared/js/auth.js';
import { createTimePicker, displayTime } from '../../shared/js/time-picker.js';
import { uploadData, getUrl } from 'aws-amplify/storage';
import { showToast, confirmDialog } from './admin-ui.js';
import { isBanns } from '../../shared/js/banns.js';
import { isPublicBaptism } from '../../shared/js/public-baptism.js';
import { CALL_FOR_HELP } from '../../shared/js/call-for-help.js';
import { reviewOf, canReview, authorStamp, mediaWithReview } from '../../shared/js/announcement-review.js';
import { logActivity } from '../../shared/js/activity-log.js';
import { reasonDialog } from '../../shared/js/staff-ui.js';

document.addEventListener('DOMContentLoaded', () => {

  let announcements = []; // kept in sync via observeQuery, each has .id
  const POST_LIFETIME_DAYS = 14;
  const kindFilter = document.getElementById('ann-kind-filter');
  kindFilter.addEventListener('change', () => renderGrid());

  const grid              = document.getElementById('announcements-grid');
  const announcementsEmpty  = document.getElementById('announcements-empty');
  const announcementsEmptyText = document.getElementById('announcements-empty-text');
  const announcementsCount  = document.getElementById('announcements-count');

  /* ------------------------------------------
     Active / Draft / Archived tabs
  ------------------------------------------ */
  let activeTab = 'active'; // 'active' | 'draft' | 'archived'
  const tabActiveBtn   = document.getElementById('ann-tab-active');
  const tabDraftBtn    = document.getElementById('ann-tab-draft');
  const tabArchivedBtn = document.getElementById('ann-tab-archived');
  const allTabBtns = [tabActiveBtn, tabDraftBtn, tabArchivedBtn];

  allTabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.annTab;
      if (tab === activeTab) return;
      activeTab = tab;
      allTabBtns.forEach(b => {
        const isSelected = b.dataset.annTab === activeTab;
        b.classList.toggle('active', isSelected);
        b.setAttribute('aria-selected', String(isSelected));
      });
      renderGrid();
    });
  });

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
  }

  function formatShortDate(input) {
    if (!input) return '';
    const d = new Date(input);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function audienceClass(audience) {
    return audience === 'All Parishioners' ? 'all' : 'ministry';
  }

  /* Parse the `media` AWSJSON field. Older records stored a bare
     array of {type,url,name} items; newer records store an object
     carrying that same array under `.items` plus the optional
     `eventDate` / `location` badges shown on the trendy post card.
     Both shapes are normalized to one return value so every call
     site can just read `.items` / `.eventDate` / `.location`. */
  function parseMediaField(raw) {
    if (!raw) return { items: [], kind: 'announcement', eventDate: '', eventTime: '', location: '', startDate: '', endDate: '', duration: '' };
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return { items: [], kind: 'announcement', eventDate: '', eventTime: '', location: '', startDate: '', endDate: '', duration: '' }; }
    if (Array.isArray(parsed)) return { items: parsed, kind: 'announcement', eventDate: '', eventTime: '', location: '', startDate: '', endDate: '', duration: '' };
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      kind: parsed.kind === 'post' || parsed.kind === CALL_FOR_HELP ? parsed.kind : 'announcement',
      eventDate: parsed.eventDate || '',
      eventTime: parsed.eventTime || '',
      location: parsed.location || '',
      startDate: parsed.startDate || '',
      endDate: parsed.endDate || '',
      // Legacy field from the first cut of this feature (preset "1w"/
      // "1m"/"2m" instead of an explicit end date) — kept only so
      // posts saved under that scheme still know when to archive
      // until an admin edits them and picks a real End Date.
      duration: parsed.duration || '',
    };
  }

  // "Sunday, October 12, 2026 · 9:00 AM" (time only when one was set)
  function formatEventDate(iso, time12 = '') {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    const date = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    return time12 ? `${date} · ${displayTime(time12)}` : date;
  }

  function formatPlainDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /* ------------------------------------------
     Timeline / Archive — every post now carries a
     required Start Date + End Date, packed into the
     `media` AWSJSON field alongside items/eventDate/
     location (same precedent as those two — no schema
     change needed). Start Date is informational only
     (the post is visible right away); End Date is what
     drives archiving. Once the end of that day passes,
     the post moves to the Archived tab automatically —
     computed client-side, nothing is ever written back.
  ------------------------------------------ */
  function computeLegacyExpiryDate(createdAt, duration) {
    if (!createdAt || !duration) return null;
    const d = new Date(createdAt);
    if (isNaN(d.getTime())) return null;
    switch (duration) {
      case '1w': d.setDate(d.getDate() + 7); break;
      case '1m': d.setMonth(d.getMonth() + 1); break;
      case '2m': d.setMonth(d.getMonth() + 2); break;
      default: return null;
    }
    return d;
  }

  /* Resolves the moment a post archives: its explicit End Date (through
     the end of that day) when set, falling back to the legacy preset-
     duration math for posts saved before End Date existed. Posts with
     neither never auto-archive — they stay in Active until edited. */
  function getEndMoment(a) {
    const { endDate, duration } = parseMediaField(a.media);
    if (endDate) {
      const d = new Date(endDate + 'T23:59:59');
      return isNaN(d.getTime()) ? null : d;
    }
    return computeLegacyExpiryDate(a.createdAt, duration);
  }

  function isExpired(a) {
    const end = getEndMoment(a);
    return end !== null && Date.now() >= end.getTime();
  }

  /* Draft covers two cases: a manually-unpublished post, and a
     published post whose Start Date hasn't arrived yet ("Scheduled").
     That second case is what lets an admin schedule a post ahead of
     time — publish it with a future Start Date and it sits in Draft
     until that date, then moves itself to Active with no further
     action needed. A post past its End Date is Archived regardless
     of its publish state. */
  function getPostStatus(a) {
    if (isExpired(a)) return 'archived';
    if (!a.published) return 'draft';
    const { startDate } = parseMediaField(a.media);
    if (startDate && startDate > todayIso()) return 'scheduled';
    return 'active';
  }

  function matchesTab(a, tab) {
    const status = getPostStatus(a);
    if (tab === 'active') return status === 'active';
    if (tab === 'draft') return status === 'draft' || status === 'scheduled';
    if (tab === 'archived') return status === 'archived';
    return false;
  }

  const CALENDAR_ICON = '<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>';
  const PIN_ICON      = '<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a2 2 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>';
  const MEGAPHONE_ICON = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.4" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z"/></svg>';
  const CAMERA_ICON    = '<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><circle cx="12" cy="13" r="3.5" stroke-width="2"/></svg>';

  function eventBarHtml(eventDate, location, eventTime = '') {
    if (!eventDate && !location) return '';
    return `
      <div class="social-post-eventbar">
        ${eventDate ? `<span class="chip chip-date">${CALENDAR_ICON}${formatEventDate(eventDate, eventTime)}</span>` : ''}
        ${location ? `<span class="chip chip-location">${PIN_ICON}${escapeHtml(location)}</span>` : ''}
      </div>`;
  }

  /* Split a body into paragraphs on blank lines (a single newline
     within a paragraph becomes a <br>), so the detail view reads
     like the multi-paragraph announcements admins actually write
     instead of one unbroken block of text. */
  function bodyParagraphsHtml(text) {
    return (text || '').split(/\n{2,}/).map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  }

  /* Resolve a stored S3 path into a real, fetchable URL.
     Caches each resolved URL for ~55 minutes (signed URLs
     here are issued for 1 hour) so re-renders (observeQuery
     fires on every change) don't re-sign the same path
     repeatedly. Already-resolved URLs (http/data/blob — e.g.
     a local FileReader preview that hasn't been uploaded
     yet) are passed through untouched. */
  const mediaUrlCache = new Map(); // path -> { url, expiresAt }

  async function resolveMediaUrl(path) {
    if (!path) return '';
    if (/^(https?:|data:|blob:)/.test(path)) return path;

    const cached = mediaUrlCache.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.url;

    try {
      const { url } = await getUrl({ path, options: { expiresIn: 3600 } });
      const resolved = url.toString();
      mediaUrlCache.set(path, { url: resolved, expiresAt: Date.now() + 55 * 60 * 1000 });
      return resolved;
    } catch (err) {
      console.error(`Failed to resolve media URL for "${path}":`, err);
      return '';
    }
  }


  /* ------------------------------------------
     PHOTO LIGHTBOX — click a photo (list card
     thumbnail or a media item in the New/Edit
     composer) to view it full-size. Videos are
     left alone; only <img> tags are wired.
  ------------------------------------------ */
  const photoLightbox   = document.getElementById('photo-lightbox');
  const lightboxImg       = document.getElementById('lightbox-img');
  const lightboxCloseBtn    = document.getElementById('lightbox-close');

  function openLightbox(src, alt) {
    if (!src) return;
    lightboxImg.src = src;
    lightboxImg.alt = alt || '';
    photoLightbox.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    if (photoLightbox.classList.contains('hidden')) return;
    photoLightbox.classList.add('hidden');
    lightboxImg.src = '';
    document.body.style.overflow = '';
  }

  lightboxCloseBtn.addEventListener('click', closeLightbox);
  photoLightbox.addEventListener('click', (e) => { if (e.target === photoLightbox) closeLightbox(); });

  // Registered before the other modals' Escape listener below, so
  // closing the lightbox with Escape doesn't also close whatever
  // modal (if any) sits behind it in the same keypress.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !photoLightbox.classList.contains('hidden')) {
      closeLightbox();
      e.stopImmediatePropagation();
    }
  });


  /* --- Live data --- */
  client.models.Announcement.observeQuery().subscribe({
    next: ({ items }) => {
      announcements = items.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      renderGrid();
    },
    error: (err) => {
      console.error('Failed to load announcements:', err);
      showToast("Couldn't load announcements from the database.", true);
    },
  });

  // getPostStatus() is computed from Date.now(), but renderGrid() otherwise
  // only re-runs on a database change or a tab click — so a post that
  // crosses its End Date while this page just sits open (no edits by
  // anyone) stays in Active until something else happens to trigger a
  // re-render. Re-check once a minute, and right away when the tab comes
  // back into focus after being away a while.
  setInterval(renderGrid, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderGrid(); });


  /* ------------------------------------------
     1. RENDER — Announcement card grid
  ------------------------------------------ */
  let renderToken = 0;

  async function renderGrid() {
    const myToken = ++renderToken;

    // Each post's tab is derived from its publish flag + Start/End
    // Date, not stored — Active, Draft (incl. scheduled), or Archived.
    const kindWanted = kindFilter.value;
    const visible = announcements.filter(a => matchesTab(a, activeTab) && (!kindWanted || parseMediaField(a.media).kind === kindWanted));

    if (activeTab === 'archived') {
      announcementsCount.textContent = `${visible.length} archived`;
    } else if (activeTab === 'draft') {
      announcementsCount.textContent = `${visible.length} in Draft`;
    } else {
      announcementsCount.textContent = `${visible.length} published`;
    }

    if (visible.length === 0) {
      grid.innerHTML = '';
      announcementsEmptyText.textContent = activeTab === 'archived'
        ? 'No archived announcements'
        : activeTab === 'draft'
        ? 'No drafts or scheduled posts'
        : 'No published announcements yet';
      announcementsEmpty.classList.remove('hidden');
      return;
    }
    announcementsEmpty.classList.add('hidden');

    // Every media item is resolved up front (not just the first) so
    // the post's photo/video carousel can swipe through all of them
    // without a signed-URL round trip mid-scroll.
    const resolvedMedia = await Promise.all(visible.map(async (a) => {
      const { items } = parseMediaField(a.media);
      const urls = await Promise.all(items.map(m => resolveMediaUrl(m.url)));
      return items.map((m, i) => ({ ...m, resolvedUrl: urls[i] })).filter(m => m.resolvedUrl);
    }));

    // A newer render started while these URLs were resolving — bail
    // out so a stale (possibly reordered) grid never gets painted.
    if (myToken !== renderToken) return;

    grid.innerHTML = visible.map((a, i) => {
      // Posts are managed by whoever runs them (Media/staff); official
      // announcements stay Head Admin only.
      const isPost = parseMediaField(a.media).kind === 'post';
      const adminOnly = isPost ? '' : ' head-admin-only';
      const review = reviewOf(a);
      // Never reviewed means it can't go out from here: it has to be sent for review first.
      const statusActions = canReview(currentUser(), a)
        ? `<button type="button" class="post-icon-btn ann-approve" data-id="${a.id}" title="Approve and publish"><span>Approve</span></button>
           <button type="button" class="post-icon-btn ann-return" data-id="${a.id}" title="Return with a note"><span>Return</span></button>`
        : !a.published && review?.status !== 'approved' ? ''
        : a.published
        ? `<button type="button" class="post-icon-btn ann-unpublish${adminOnly}" data-id="${a.id}" title="Unpublish">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21"/></svg>
            <span>Unpublish</span>
          </button>`
        : `<button type="button" class="post-icon-btn ann-republish${adminOnly}" data-id="${a.id}" title="Republish">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
            <span>Republish</span>
          </button>`;

      const { eventDate, eventTime, location, startDate, endDate } = parseMediaField(a.media);
      const media = resolvedMedia[i];
      const cover = media[0];
      const status = getPostStatus(a);
      const reviewTag = review?.status === 'for-review' ? '<span class="badge badge-amber">For review</span>' : review?.status === 'returned' ? `<span class="badge badge-red" title="${escapeHtml(review.note)}">Returned: ${escapeHtml(review.note)}</span>` : '';

      const coverHtml = cover
        ? (cover.type === 'video'
            ? `<video class="post-card-cover-media" src="${cover.resolvedUrl}" muted></video>`
            : `<img class="post-card-cover-media" src="${cover.resolvedUrl}" alt="${escapeHtml(a.title)}" />`)
        : `<div class="post-card-cover-placeholder">${MEGAPHONE_ICON}</div>`;

      const statusBadge = activeTab === 'archived'
        ? `<span class="post-status-badge archived">Archived</span>`
        : activeTab === 'draft'
        ? (status === 'scheduled'
            ? `<span class="post-status-badge scheduled">Scheduled</span>`
            : reviewTag || `<span class="post-status-badge draft">Draft</span>`)
        : `<span class="post-status-badge live">Live</span>`;

      let metaDateText;
      if (activeTab === 'archived' && endDate) {
        metaDateText = `Ended ${formatPlainDate(endDate)}`;
      } else if (activeTab === 'draft' && status === 'scheduled' && startDate) {
        metaDateText = `Starts ${formatPlainDate(startDate)}`;
      } else {
        metaDateText = formatShortDate(a.createdAt);
      }

      return `
        <article class="post-card ${activeTab === 'active' ? '' : 'unpublished'}" data-id="${a.id}" role="button" tabindex="0" aria-label="View announcement: ${escapeHtml(a.title)}">
          <div class="post-card-cover">
            ${coverHtml}
            ${statusBadge}
            ${isPost ? '<span class="post-kind-tag">Post</span>' : ''}
            ${media.length > 1 ? `<span class="post-card-media-count">${CAMERA_ICON}${media.length}</span>` : ''}
          </div>
          <div class="post-card-body">
            <p class="post-card-title">${escapeHtml(a.title)}</p>
            ${eventBarHtml(eventDate, location, eventTime)}
            <p class="post-card-excerpt">${escapeHtml(a.body)}</p>
            <div class="post-card-meta">
              <span class="announcement-date">${CALENDAR_ICON}${metaDateText}</span>
              <span class="audience-tag ${audienceClass(a.audience)}">${escapeHtml(a.audience)}</span>
            </div>
          </div>
          <div class="post-card-footer">
            <button type="button" class="post-icon-btn ann-edit" data-id="${a.id}" title="Edit">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
              <span>Edit</span>
            </button>
            ${statusActions}
            <button type="button" class="post-icon-btn ann-delete head-admin-only" data-id="${a.id}" title="Delete">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16"/></svg>
            </button>
          </div>
        </article>
      `;
    }).join('');
  }

  grid.addEventListener('click', async (e) => {
    const editBtn       = e.target.closest('.ann-edit');
    const unpublishBtn   = e.target.closest('.ann-unpublish');
    const republishBtn   = e.target.closest('.ann-republish');
    const deleteBtn      = e.target.closest('.ann-delete');

    if (editBtn) { openEditModal(editBtn.dataset.id); return; }

    const approveBtn = e.target.closest('.ann-approve');
    const returnBtn = e.target.closest('.ann-return');
    if (approveBtn || returnBtn) {
      const a = announcements.find(x => x.id === (approveBtn || returnBtn).dataset.id);
      if (!a || !canReview(currentUser(), a)) return;
      const stamp = { reviewedBy: currentUserName() || 'Staff', reviewedAt: new Date().toISOString() };
      try {
        if (approveBtn) {
          const res = await client.models.Announcement.update({ id: a.id, published: true, media: mediaWithReview(a, { ...stamp, status: 'approved' }) });
          if (res.errors) throw new Error(res.errors.map(er => er.message).join('; '));
          showToast(`"${a.title}" approved and published.`);
        } else {
          const note = await reasonDialog({ title: 'Return this post?', message: 'The author will see your note and can fix it.', detail: a.title, input: { label: 'What needs fixing?' }, confirmLabel: 'Return' });
          if (!note) return;
          const res = await client.models.Announcement.update({ id: a.id, media: mediaWithReview(a, { ...stamp, status: 'returned', note }) });
          if (res.errors) throw new Error(res.errors.map(er => er.message).join('; '));
          showToast(`"${a.title}" returned.`);
        }
      } catch (err) {
        console.error('Review failed:', err);
        showToast(err.message || "Couldn't save the review.", true);
      }
      return;
    }

    if (deleteBtn && !isHeadAdmin()) return;
    if ((unpublishBtn || republishBtn) && !isHeadAdmin()) {
      const target = announcements.find(x => x.id === (unpublishBtn || republishBtn).dataset.id);
      if (!target || parseMediaField(target.media).kind !== 'post') return;
    }

    if (unpublishBtn) { openUnpublishModal(unpublishBtn.dataset.id); return; }

    if (deleteBtn) { openDeleteModal(deleteBtn.dataset.id); return; }

    if (republishBtn) {
      const a = announcements.find(x => x.id === republishBtn.dataset.id);
      try {
        const result = await client.models.Announcement.update({ id: republishBtn.dataset.id, published: true });
        if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
        showToast(`"${a ? a.title : 'Announcement'}" republished.`);
      } catch (err) {
        console.error(err);
        showToast(err.message || "Couldn't republish.", true);
      }
      return;
    }

    // Click landed anywhere else on the card — open the full post
    // detail view (with its own full-size photo/video carousel).
    const card = e.target.closest('.post-card');
    if (card) openDetailModal(card.dataset.id);
  });

  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.post-card');
    if (card && e.target === card) {
      e.preventDefault();
      openDetailModal(card.dataset.id);
    }
  });


  /* ------------------------------------------
     1b. ANNOUNCEMENT DETAIL MODAL
     Full post preview — a big photo/video carousel
     (page counter, always-visible prev/next arrows,
     a "View" button that opens the full-size photo
     lightbox) plus title, complete body, audience,
     date, status, and the Edit/Unpublish actions.
  ------------------------------------------ */
  const detailModal      = document.getElementById('detail-modal');
  const detailMediaWrap     = document.getElementById('detail-media');
  const detailMediaScroll    = document.getElementById('detail-media-scroll');
  const detailCounter          = document.getElementById('detail-counter');
  const detailDots                = document.getElementById('detail-dots');
  const detailViewBtn                = document.getElementById('detail-view-btn');
  const detailNavPrev                   = document.getElementById('detail-nav-prev');
  const detailNavNext                      = document.getElementById('detail-nav-next');
  const detailTitle        = document.getElementById('detail-title');
  const detailBody          = document.getElementById('detail-body');
  const detailDate            = document.getElementById('detail-date');
  const detailAudience          = document.getElementById('detail-audience');
  const detailStatus              = document.getElementById('detail-status');
  const detailEventbar    = document.getElementById('detail-eventbar');
  const detailEventDateChip = document.getElementById('detail-event-date-chip');
  const detailEventDateText = document.getElementById('detail-event-date-text');
  const detailLocationChip  = document.getElementById('detail-location-chip');
  const detailLocationText  = document.getElementById('detail-location-text');
  const detailExpiryChip    = document.getElementById('detail-expiry-chip');
  const detailExpiryText    = document.getElementById('detail-expiry-text');
  const detailEditBtn       = document.getElementById('detail-edit-btn');
  const detailUnpublishBtn  = document.getElementById('detail-unpublish-btn');

  let detailMedia = []; // resolved {type,url,name,resolvedUrl} items for the open post
  let detailAnnId = null;

  async function openDetailModal(id) {
    const a = announcements.find(x => x.id === id);
    if (!a) return;
    detailAnnId = id;

    detailTitle.textContent    = a.title;
    detailBody.innerHTML       = bodyParagraphsHtml(a.body);
    detailDate.textContent     = formatShortDate(a.createdAt);
    detailAudience.textContent = a.audience;
    detailAudience.className   = `audience-tag ${audienceClass(a.audience)}`;
    const status = getPostStatus(a);
    const expired = status === 'archived';
    const statusLabel = { archived: 'Archived', draft: 'Draft', scheduled: 'Scheduled', active: '' }[status];
    detailStatus.textContent   = statusLabel;
    detailStatus.className     = `ann-detail-status-badge ${status === 'active' ? 'hidden' : ''}`;

    detailUnpublishBtn.dataset.id = id;
    detailUnpublishBtn.querySelector('span').textContent = a.published ? 'Unpublish' : 'Republish';
    detailUnpublishBtn.classList.toggle('ann-unpublish', a.published);
    detailUnpublishBtn.classList.toggle('ann-republish', !a.published);

    const { items: media, eventDate, eventTime, location, startDate, endDate } = parseMediaField(a.media);
    detailEventDateChip.classList.toggle('hidden', !eventDate);
    detailEventDateText.textContent = eventDate ? formatEventDate(eventDate, eventTime) : '';
    detailLocationChip.classList.toggle('hidden', !location);
    detailLocationText.textContent = location || '';

    const rangeVerb = status === 'archived' ? 'Ran' : status === 'scheduled' ? 'Scheduled to run' : 'Running';
    const rangeLabel = startDate && endDate
      ? `${rangeVerb} ${formatPlainDate(startDate)} – ${formatPlainDate(endDate)}`
      : (endDate ? `${expired ? 'Ended' : 'Until'} ${formatPlainDate(endDate)}` : '');
    detailExpiryChip.classList.toggle('hidden', !rangeLabel);
    detailExpiryChip.classList.toggle('expiring-soon', expired);
    detailExpiryText.textContent = rangeLabel;

    detailEventbar.classList.toggle('hidden', !eventDate && !location && !rangeLabel);

    detailMedia = [];
    detailMediaScroll.innerHTML = '';
    detailMediaWrap.classList.add('hidden');
    openModal(detailModal);

    if (media.length === 0) return;

    // Resolve every attachment for the full carousel here (the card
    // cover thumbnail only ever resolves the first one).
    const resolvedItems = await Promise.all(media.map(async (m) => ({ ...m, resolvedUrl: await resolveMediaUrl(m.url) })));

    // The admin may have closed the modal (or opened a different
    // announcement) while these were resolving.
    if (detailModal.classList.contains('hidden') || detailAnnId !== id) return;

    const items = resolvedItems.filter(m => m.resolvedUrl);
    if (items.length === 0) return;

    detailMedia = items;
    renderDetailMedia();
    detailMediaWrap.classList.remove('hidden');
  }

  function renderDetailMedia() {
    const multi = detailMedia.length > 1;
    detailMediaScroll.innerHTML = detailMedia.map(m => `
      <div class="post-detail-media-slide">
        ${m.type === 'video'
          ? `<video class="post-detail-media-el" src="${m.resolvedUrl}" controls></video>`
          : `<img class="post-detail-media-el" src="${m.resolvedUrl}" alt="${escapeHtml(detailTitle.textContent)}" />`}
      </div>`).join('');
    detailMediaScroll.scrollLeft = 0;

    detailCounter.classList.toggle('hidden', !multi);
    detailCounter.textContent = multi ? `1/${detailMedia.length}` : '';
    detailNavPrev.classList.toggle('hidden', !multi);
    detailNavNext.classList.toggle('hidden', !multi);
    detailDots.innerHTML = multi
      ? detailMedia.map((_, i) => `<span class="dot${i === 0 ? ' active' : ''}" data-index="${i}"></span>`).join('')
      : '';
  }

  // Keep the counter + dots in sync with free scrolling/swiping, not
  // just button clicks.
  detailMediaScroll.addEventListener('scroll', () => {
    if (detailMedia.length < 2) return;
    const index = Math.round(detailMediaScroll.scrollLeft / detailMediaScroll.clientWidth);
    detailCounter.textContent = `${index + 1}/${detailMedia.length}`;
    detailDots.querySelectorAll('.dot').forEach((dot, i) => dot.classList.toggle('active', i === index));
  });

  detailNavPrev.addEventListener('click', () => {
    detailMediaScroll.scrollBy({ left: -detailMediaScroll.clientWidth, behavior: 'smooth' });
  });
  detailNavNext.addEventListener('click', () => {
    detailMediaScroll.scrollBy({ left: detailMediaScroll.clientWidth, behavior: 'smooth' });
  });

  detailDots.addEventListener('click', (e) => {
    const dot = e.target.closest('.dot');
    if (!dot) return;
    detailMediaScroll.scrollTo({ left: Number(dot.dataset.index) * detailMediaScroll.clientWidth, behavior: 'smooth' });
  });

  // Clicking a photo directly (not just the "View" button) also opens
  // the full-size lightbox. Videos already have native controls.
  detailMediaScroll.addEventListener('click', (e) => {
    const img = e.target.closest('.post-detail-media-el');
    if (img && img.tagName === 'IMG') openLightbox(img.src, img.alt);
  });

  detailViewBtn.addEventListener('click', () => {
    if (detailMedia.length === 0) return;
    const index = Math.round(detailMediaScroll.scrollLeft / detailMediaScroll.clientWidth);
    const item = detailMedia[index];
    if (item && item.type !== 'video') openLightbox(item.resolvedUrl, detailTitle.textContent);
  });

  detailEditBtn.addEventListener('click', () => {
    if (!detailAnnId) return;
    closeModal(detailModal);
    openEditModal(detailAnnId);
  });

  detailUnpublishBtn.addEventListener('click', async () => {
    if (!detailAnnId || !isHeadAdmin()) return;
    const a = announcements.find(x => x.id === detailAnnId);
    if (!a) return;
    if (a.published) {
      closeModal(detailModal);
      openUnpublishModal(detailAnnId);
      return;
    }
    if (reviewOf(a)?.status !== 'approved') { showToast('Send this for review first.', true); return; }
    try {
      const result = await client.models.Announcement.update({ id: detailAnnId, published: true });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      showToast(`"${a.title}" republished.`);
      closeModal(detailModal);
    } catch (err) {
      console.error(err);
      showToast(err.message || "Couldn't republish.", true);
    }
  });


  /* ------------------------------------------
     2. NEW / EDIT ANNOUNCEMENT — full-page editor
     Replaces the list view while open (was a pop-up
     that lost everything on a stray outside click).
     Opening it adds a history entry, so the browser's
     Back button returns to the list; leaving with
     unsaved changes asks first.
  ------------------------------------------ */
  const listView       = document.getElementById('ann-list-view');
  const editorView     = document.getElementById('ann-editor-view');
  const modalTitle       = document.getElementById('announcement-modal-title');
  const EDITOR_HASH = '#editor';
  let editorDirty = false;

  editorView.addEventListener('input', () => { editorDirty = true; });
  editorView.addEventListener('change', () => { editorDirty = true; });

  function openEditor() {
    editorDirty = false;
    listView.classList.add('hidden');
    editorView.classList.remove('hidden');
    if (location.hash !== EDITOR_HASH) history.pushState({ annEditor: true }, '', EDITOR_HASH);
    window.scrollTo(0, 0);
    titleInput.focus({ preventScroll: true });
  }

  // Puts the list back. Doesn't touch history — see leaveEditor().
  function showList() {
    editorView.classList.add('hidden');
    listView.classList.remove('hidden');
    editorDirty = false;
    window.scrollTo(0, 0);
  }

  const DISCARD = { title: 'Leave without saving?', message: 'Your changes to this announcement will be lost.', confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', tone: 'danger' };
  const confirmDiscard = async () => !editorDirty || confirmDialog(DISCARD);

  // Back / Cancel / after saving: step back over the #editor history entry.
  async function leaveEditor({ force = false } = {}) {
    if (editorView.classList.contains('hidden')) return;
    if (!force && !(await confirmDiscard())) return;
    editorDirty = false;
    if (location.hash === EDITOR_HASH) history.back(); // popstate below shows the list
    else showList();
  }

  window.addEventListener('popstate', async () => {
    if (editorView.classList.contains('hidden') || location.hash === EDITOR_HASH) return;
    if (editorDirty) {
      history.pushState({ annEditor: true }, '', EDITOR_HASH); // stay put while we ask
      if (await confirmDialog(DISCARD)) { editorDirty = false; history.back(); } // popstate again → list
      return;
    }
    showList();
  });

  // Landed on (or refreshed) …#editor with nothing open: drop the stale hash.
  if (location.hash === EDITOR_HASH) history.replaceState(null, '', location.pathname + location.search);

  // Closing the tab / leaving the page with unsaved work.
  window.addEventListener('beforeunload', (e) => {
    if (editorDirty && !editorView.classList.contains('hidden')) { e.preventDefault(); e.returnValue = ''; }
  });

  document.getElementById('ann-editor-back').addEventListener('click', () => leaveEditor());
  document.getElementById('ann-editor-cancel').addEventListener('click', () => leaveEditor());
  const submitBtn         = document.getElementById('announcement-submit');
  const draftBtn           = document.getElementById('announcement-save-draft');
  const titleInput          = document.getElementById('ann-title');
  const bodyInput            = document.getElementById('ann-body');
  const audienceSelect        = document.getElementById('ann-audience');
  const eventDateInput          = document.getElementById('ann-event-date');
  const eventTimePicker         = createTimePicker(document.getElementById('ann-event-time-picker'));
  const locationInput             = document.getElementById('ann-location');
  const startDateInput            = document.getElementById('ann-start-date');
  const endDateInput              = document.getElementById('ann-end-date');
  const postNowBtn                = document.getElementById('announcement-post-now');
  const endDateWrap               = document.getElementById('ann-end-date-wrap');
  const durationHint              = document.getElementById('ann-duration-hint');
  const kindRadios                = [...document.querySelectorAll('input[name="ann-kind"]')];
  const ANNOUNCEMENT_HINT = durationHint.textContent;

  const currentKind = () => kindRadios.find(r => r.checked)?.value || 'announcement';
  const isMediaAuthor = () => !isHeadAdmin() && currentUser()?.role === 'media';

  /* Posts: no End Date (they archive themselves). Everything goes to a
     second person for review (announcement-review.js). */
  function applyKindUI(kind, { editing = false } = {}) {
    kindRadios.forEach(r => { r.checked = r.value === kind; });
    const isPost = kind === 'post';
    endDateWrap.classList.toggle('hidden', isPost);
    durationHint.textContent = isPost
      ? `Goes live on the Start Date and disappears from the parishioner feed ${POST_LIFETIME_DAYS} days later.`
      : ANNOUNCEMENT_HINT;
    const live = editing && announcements.find(a => a.id === editTargetId)?.published;
    submitBtn.classList.add('hidden');
    postNowBtn.classList.remove('hidden');
    postNowBtn.textContent = live ? 'Save Changes' : 'Send for Review';
    document.getElementById('announcement-emergency')?.classList.toggle('hidden', !isHeadAdmin() || live);
    // The Secretary can't publish official announcements: say so here, and make
    // the draft button her main action, instead of refusing after she's written it.
    const needsReview = true;
    let note = document.getElementById('ann-review-note');
    if (!note) {
      note = document.createElement('p');
      note.id = 'ann-review-note';
      note.className = 'ann-review-note';
      draftBtn.closest('.ann-editor-footer').before(note);
    }
    note.textContent = isMediaAuthor() ? 'The Head Admin reviews your post before it goes out.' : 'The Media team reviews this before it goes out.';
    note.classList.toggle('hidden', !needsReview);
    modalTitle.textContent = `${editing ? 'Edit' : 'New'} ${isPost ? 'Post / Update' : kind === CALL_FOR_HELP ? 'Call for Help' : 'Announcement'}`;
  }
  kindRadios.forEach(r => r.addEventListener('change', () => applyKindUI(currentKind(), { editing: editTargetId !== null })));
  postNowBtn.addEventListener('click', () => saveAnnouncement(true));
  document.getElementById('announcement-emergency')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Publish without a second reviewer?',
      message: 'Use this only for a real emergency. It will be recorded in the Activity Log.',
      confirmLabel: 'Publish Now', tone: 'danger',
    });
    if (ok) saveAnnouncement(true, { emergency: true });
  });

  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };

  function todayIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  const dropzone            = document.getElementById('ann-dropzone');
  const mediaInput            = document.getElementById('ann-media-input');
  const mediaGrid                = document.getElementById('ann-media-grid');

  let editTargetId = null;
  // Each item: { type, name, url (existing, uploaded) OR file (new, pending upload), previewUrl }
  let currentMedia = [];

  function renderMediaGrid() {
    mediaGrid.innerHTML = currentMedia.map((m, i) => `
      <div class="ann-media-item" data-index="${i}">
        ${m.type === 'video'
          ? `<video src="${m.previewUrl}" muted></video><span class="media-video-badge"><svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>`
          : `<img src="${m.previewUrl}" alt="${escapeHtml(m.name)}" />`}
        <button type="button" class="ann-media-remove" data-index="${i}" aria-label="Remove ${escapeHtml(m.name)}">×</button>
      </div>
    `).join('');
  }

  function handleMediaFiles(files) {
    Array.from(files).forEach(file => {
      const isImage = ['image/png', 'image/jpeg'].includes(file.type);
      const isVideo = ['video/mp4', 'video/webm'].includes(file.type);

      if (!isImage && !isVideo) {
        showToast(`"${file.name}" isn't a supported image or video type.`, true);
        return;
      }
      const maxSize = isVideo ? 20 * 1024 * 1024 : 5 * 1024 * 1024;
      if (file.size > maxSize) {
        showToast(`"${file.name}" is too large (max ${isVideo ? '20 MB for videos' : '5 MB for images'}).`, true);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        currentMedia.push({ type: isVideo ? 'video' : 'image', file, name: file.name, previewUrl: reader.result });
        renderMediaGrid();
      };
      reader.readAsDataURL(file);
    });
  }

  mediaInput.addEventListener('change', () => {
    if (mediaInput.files.length > 0) handleMediaFiles(mediaInput.files);
    mediaInput.value = '';
  });

  ['dragover', 'dragenter'].forEach(evt => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });

  ['dragleave', 'dragend'].forEach(evt => {
    dropzone.addEventListener(evt, () => dropzone.classList.remove('dragover'));
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      handleMediaFiles(e.dataTransfer.files);
    }
  });

  mediaGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.ann-media-remove');
    if (btn) {
      currentMedia.splice(parseInt(btn.dataset.index, 10), 1);
      renderMediaGrid();
      return;
    }
    const img = e.target.closest('.ann-media-item img');
    if (img) openLightbox(img.src, img.alt);
  });

  document.getElementById('btn-new-announcement').addEventListener('click', () => {
    editTargetId = null;
    modalTitle.textContent = 'New Announcement';
    submitBtn.textContent = 'Publish Now';
    draftBtn.textContent = 'Save as Draft';
    submitBtn.disabled = false;
    draftBtn.disabled = false;
    titleInput.value = '';
    bodyInput.value = '';
    audienceSelect.value = 'All Parishioners';
    eventDateInput.value = '';
    eventTimePicker.reset();
    locationInput.value = '';
    startDateInput.value = todayIso();
    endDateInput.value = '';
    currentMedia = [];
    renderMediaGrid();
    applyKindUI('announcement');
    openEditor();
  });

  /* Prefill from the Media portal — Post Templates ("Use in
     Announcement") and Content Calendar ("Schedule as Announcement")
     hand over { title, body, startDate } via sessionStorage, then land
     here. A future startDate + "Publish Now" makes the post appear
     automatically on that day (see getPostStatus()'s 'scheduled'). */
  (function applyPrefill() {
    const PREFILL_KEY = 'sacradigit_announcement_prefill';
    let prefill = null;
    try {
      prefill = JSON.parse(sessionStorage.getItem(PREFILL_KEY) || 'null');
      sessionStorage.removeItem(PREFILL_KEY);
    } catch { prefill = null; }
    if (!prefill) return;

    document.getElementById('btn-new-announcement').click();
    titleInput.value = prefill.title || '';
    bodyInput.value = prefill.body || '';
    if (prefill.startDate && prefill.startDate > todayIso()) {
      startDateInput.value = prefill.startDate;
      submitBtn.textContent = 'Schedule Post';
    }
    editorDirty = true; // handed-over text counts as unsaved work
  })();

  async function openEditModal(id) {
    const a = announcements.find(x => x.id === id);
    if (!a) return;
    // Banns carry their Sundays in `media`, which this editor would drop on save.
    if (isBanns(a)) {
      showToast('Marriage banns are edited from the wedding booking on Schedule Offers.', true);
      return;
    }
    // Public baptism dates keep their seats and closing date in `media` too.
    if (isPublicBaptism(a)) {
      showToast('Public baptism dates are edited on Schedule Offers, under Public Baptism Dates.', true);
      return;
    }
    editTargetId = id;
    modalTitle.textContent = 'Edit Announcement';
    submitBtn.textContent = 'Save Changes';
    draftBtn.textContent = 'Save as Draft';
    submitBtn.disabled = false;
    draftBtn.disabled = false;
    titleInput.value = a.title;
    bodyInput.value = a.body;
    audienceSelect.value = a.audience;
    // Existing media items store a bare S3 path in `.url` (kept as-is
    // so it round-trips back to the model unchanged on save) — resolve
    // a real signed URL for `.previewUrl` so the thumbnail actually
    // displays. New items added in this session get a `file` instead
    // until they're uploaded on save, and already have a usable
    // `previewUrl` from the local FileReader preview.
    const { items: existingMedia, kind, eventDate, eventTime, location, startDate, endDate } = parseMediaField(a.media);
    applyKindUI(kind, { editing: true });
    eventDateInput.value = eventDate || '';
    eventTimePicker.set(eventTime);
    locationInput.value = location || '';
    // Posts saved under the old preset-duration scheme (or created
    // before this feature existed) have no explicit Start/End Date —
    // default Start to today and leave End blank so the admin has to
    // actively pick one before saving (matching "required").
    startDateInput.value = startDate || todayIso();
    endDateInput.value = endDate || '';
    currentMedia = await Promise.all(
      existingMedia.map(async (m) => ({ ...m, previewUrl: await resolveMediaUrl(m.url) }))
    );
    renderMediaGrid();
    openEditor();
  }

  async function uploadPendingMedia(mediaList) {
    const uploaded = [];
    for (const m of mediaList) {
      if (m.url) {
        // Already uploaded (kept from a previous edit)
        uploaded.push({ type: m.type, url: m.url, name: m.name });
        continue;
      }

      const path = `announcements/${Date.now()}_${m.name}`;
      await uploadData({ path, data: m.file }).result;

      // Store the bare S3 path, not a resolved URL — the bucket is
      // private, so signed URLs (from getUrl(), see resolveMediaUrl
      // above) expire and must be regenerated at render/edit time,
      // not baked in permanently at upload time.
      uploaded.push({ type: m.type, url: path, name: m.name });
    }
    return uploaded;
  }

  /* Send for Review saves a post unpublished, waiting for a second person
     (announcement-review.js). Save as Draft keeps it unpublished with no
     review. Editing a live post keeps it live. A Head Admin emergency
     publishes straight away and is logged. A post approved with a future
     Start Date shows as Scheduled until that date, then goes Active. */
  async function saveAnnouncement(publishedFlag, { emergency = false } = {}) {
    const kind = currentKind();
    const title    = titleInput.value.trim();
    const body      = bodyInput.value.trim();
    const audience   = audienceSelect.value;
    const eventDate    = eventDateInput.value;
    const eventTime    = eventTimePicker.value();
    const location       = locationInput.value.trim();
    const startDate          = startDateInput.value;
    const endDate                = kind === 'post' && startDate ? addDays(startDate, POST_LIFETIME_DAYS) : endDateInput.value;

    if (!title || !body) {
      showToast('Please fill in both title and body.', true);
      return;
    }

    if (eventTime && !eventDate) {
      showToast('Please pick the Event Date for that Event Time.', true);
      return;
    }

    if (!startDate || !endDate) {
      showToast(kind === 'post' ? 'Please set the Start Date.' : 'Please set both a Start Date and an End Date.', true);
      return;
    }

    if (endDate < startDate) {
      showToast('End Date can\'t be before Start Date.', true);
      return;
    }

    const clickedBtn = !publishedFlag ? draftBtn : kind === 'post' ? postNowBtn : submitBtn;
    const clickedLabel = clickedBtn.textContent;
    submitBtn.disabled = true;
    draftBtn.disabled = true;
    postNowBtn.disabled = true;
    clickedBtn.textContent = 'Saving…';

    try {
      const items = await uploadPendingMedia(currentMedia);
      const existing = announcements.find(a => a.id === editTargetId);
      const live = !!existing?.published;
      // Sending for review, a Head Admin emergency, or leaving the old review as it was.
      const stamp = authorStamp(currentUser());
      const review = emergency ? { ...stamp, status: 'approved', fastTrack: true, reviewedBy: currentUserName(), reviewedAt: new Date().toISOString() }
        : publishedFlag && !live ? stamp
        : reviewOf(existing) || undefined;
      const media = JSON.stringify({ items, kind, eventDate, eventTime, location, startDate, endDate, ...(review ? { review } : {}) });
      const willPublish = emergency || live;

      if (editTargetId !== null) {
        // "Save Changes" leaves whatever publish state the post
        // already had untouched (that's what the separate Unpublish/
        // Republish action on the card is for) — only "Save as Draft"
        // forces it back to a draft.
        const payload = { id: editTargetId, title, body, audience, media, published: publishedFlag && willPublish };
        const result = await client.models.Announcement.update(payload);
        if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
        showToast(emergency ? `"${title}" published.` : !publishedFlag ? `"${title}" saved as draft.` : live ? `"${title}" updated.` : `"${title}" sent for review.`);
      } else {
        const result = await client.models.Announcement.create({ title, body, audience, media, published: emergency });
        if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
        showToast(emergency ? `"${title}" published.` : publishedFlag ? `"${title}" sent for review.` : `"${title}" saved as draft.`);
      }
      if (emergency) logActivity('Approve', `Emergency publish, no second reviewer: ${title}`, { targetType: 'Announcement' });
      leaveEditor({ force: true });
    } catch (err) {
      console.error('Failed to save announcement:', err);
      showToast(err.message || "Couldn't save the announcement.", true);
    } finally {
      submitBtn.disabled = false;
      draftBtn.disabled = false;
      postNowBtn.disabled = false;
      clickedBtn.textContent = clickedLabel;
    }
  }

  submitBtn.addEventListener('click', () => saveAnnouncement(true));
  draftBtn.addEventListener('click', () => saveAnnouncement(false));


  /* ------------------------------------------
     3. UNPUBLISH CONFIRMATION MODAL
  ------------------------------------------ */
  const unpublishModal      = document.getElementById('unpublish-modal');
  const unpublishTargetTitle = document.getElementById('unpublish-target-title');
  let unpublishTargetId = null;

  function openUnpublishModal(id) {
    const a = announcements.find(x => x.id === id);
    if (!a) return;
    unpublishTargetId = id;
    unpublishTargetTitle.textContent = a.title;
    openModal(unpublishModal);
  }

  document.getElementById('unpublish-confirm-submit').addEventListener('click', async () => {
    if (unpublishTargetId === null) return;
    const a = announcements.find(x => x.id === unpublishTargetId);

    try {
      const result = await client.models.Announcement.update({ id: unpublishTargetId, published: false });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      closeModal(unpublishModal);
      showToast(`"${a ? a.title : 'Announcement'}" unpublished.`);
      unpublishTargetId = null;
    } catch (err) {
      console.error(err);
      showToast(err.message || "Couldn't unpublish.", true);
    }
  });


  /* ------------------------------------------
     3b. DELETE CONFIRMATION MODAL
     Permanently removes the record. Note: this does
     NOT delete the announcement's uploaded media from
     S3 — only the database record — matching how
     deletes work elsewhere in the admin (e.g. Cloud
     Access), which are metadata-only deletes.
  ------------------------------------------ */
  const deleteModal      = document.getElementById('delete-modal');
  const deleteTargetTitle = document.getElementById('delete-target-title');
  let deleteTargetId = null;

  function openDeleteModal(id) {
    const a = announcements.find(x => x.id === id);
    if (!a) return;
    deleteTargetId = id;
    deleteTargetTitle.textContent = a.title;
    document.getElementById('delete-note').textContent = binNote('Announcement', 'This cannot be undone.');
    document.getElementById('delete-confirm-submit').textContent = isArchiving('Announcement') ? 'Move to Recycle Bin' : 'Delete Permanently';
    openModal(deleteModal);
  }

  document.getElementById('delete-confirm-submit').addEventListener('click', async () => {
    if (deleteTargetId === null) return;
    const a = announcements.find(x => x.id === deleteTargetId);
    const btn = document.getElementById('delete-confirm-submit');

    btn.disabled = true;
    try {
      const result = await client.models.Announcement.delete({ id: deleteTargetId });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      closeModal(deleteModal);
      showToast(`"${a ? a.title : 'Announcement'}" ${isArchiving('Announcement') ? 'moved to the Recycle Bin' : 'deleted'}.`);
      deleteTargetId = null;
    } catch (err) {
      console.error(err);
      showToast(err.message || "Couldn't delete the announcement.", true);
    } finally {
      btn.disabled = false;
    }
  });


  /* ------------------------------------------
     4. MODAL HELPERS (open/close/escape)
  ------------------------------------------ */
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => { closeModal(unpublishModal); closeModal(deleteModal); closeModal(detailModal); });
  });

  [unpublishModal, deleteModal, detailModal].forEach(m => {
    m.addEventListener('click', (e) => {
      if (e.target === m) closeModal(m);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(unpublishModal); closeModal(deleteModal); closeModal(detailModal); }
  });

  function openModal(m) {
    m.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(m) {
    if (m.classList.contains('hidden')) return;
    m.classList.add('hidden');
    document.body.style.overflow = '';
  }


  /* ------------------------------------------
     5. TOAST NOTIFICATIONS
  ------------------------------------------ */


});