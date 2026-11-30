/* ============================================
   SacraDigit — "SYSTEM GENERATED" watermark on certificates

   When the parish office releases a certificate request, the admin
   portal saves the certificate it produced as a PNG
   (certificateUploads/<type>_<time>.png — see *-certificate-print.js).
   That clean copy stays exactly as the office made it. A parishioner who
   opens it from My Requests sees it through this viewer instead, which:

     • stamps "SYSTEM GENERATED" diagonally across the whole certificate,
     • adds a footer band: who viewed it, when, the reference number, and
       that a copy without the parish seal and signature is for viewing only,
     • shows and downloads ONLY that stamped picture — never the clean file.

   Files the office scanned or uploaded by hand are NOT system generated,
   so they open as they are.

   Honest limit: this runs in the browser, so someone who is determined can
   still fetch the clean file's signed link from the network tab. Closing that
   for good needs the stamped copy to be made on the server (see
   BACKEND_CHANGES.md → "Watermarked certificate copy").
   ============================================ */

// Only the PNGs the print pages produce: certificateUploads/baptismal_1700000000000.png, etc.
const SYSTEM_PATH = /(^|\/)certificateUploads\/(baptismal|confirmation|first_communion|marriage|death)_\d+\.png$/i;

/** True for a certificate the system generated (as opposed to a scan the office uploaded). */
export const isSystemGeneratedCertificate = (path) => SYSTEM_PATH.test(String(path || ''));

export const WATERMARK_TEXT = 'SYSTEM GENERATED';

const longDate = (d) => d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/** The footer sentence, kept in one place so the picture and the screen agree. */
export function footerLines({ viewer, ref, when = new Date() }) {
  return [
    `${WATERMARK_TEXT} COPY — FOR VIEWING ONLY. Not valid as a certified copy without the parish seal and the signature of the parish priest.`,
    `Viewed${viewer ? ` by ${viewer}` : ''} on ${longDate(when)}${ref ? ` · Ref. ${ref}` : ''}`,
  ];
}

/** Draws the certificate image plus the watermark onto a new canvas and returns it. */
export function drawWatermarked(bitmap, { viewer = '', ref = '', when = new Date() } = {}) {
  const W = bitmap.width;
  const H = bitmap.height;
  const [line1, line2] = footerLines({ viewer, ref, when });

  const fs = Math.max(11, Math.round(W * 0.0145));       // footer font size
  const band = Math.round(fs * 4.2);                       // footer height
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H + band;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, W, H);

  // Diagonal tiles over the certificate only (the footer stays readable).
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  const size = Math.round(W * 0.068);
  ctx.font = `800 ${size}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 6);
  const stepX = ctx.measureText(WATERMARK_TEXT).width + size * 1.2;
  const stepY = size * 3.1;
  const reach = Math.hypot(W, H);
  let row = 0;
  for (let y = -reach; y <= reach; y += stepY, row++) {
    const shift = row % 2 ? stepX / 2 : 0;
    for (let x = -reach + shift; x <= reach; x += stepX) {
      // A pale outline under a dark fill keeps the words visible on both dark and light parts of the certificate.
      ctx.lineWidth = Math.max(2, size * 0.07);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.strokeText(WATERMARK_TEXT, x, y);
      ctx.fillStyle = 'rgba(138, 48, 64, 0.30)';
      ctx.fillText(WATERMARK_TEXT, x, y);
    }
  }
  ctx.restore();

  // Footer band.
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, H, W, band);
  ctx.fillStyle = '#8a3040';
  ctx.fillRect(0, H, W, Math.max(2, Math.round(fs * 0.18)));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fs}px Arial, Helvetica, sans-serif`;
  ctx.fillStyle = '#5a1420';
  ctx.fillText(fit(ctx, line1, W - fs * 2), W / 2, H + band * 0.38);
  ctx.font = `400 ${fs}px Arial, Helvetica, sans-serif`;
  ctx.fillStyle = '#374151';
  ctx.fillText(fit(ctx, line2, W - fs * 2), W / 2, H + band * 0.72);
  return canvas;
}

/** Shortens the text with an ellipsis until it fits maxWidth (a very narrow certificate, a long name). */
function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 8 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

const toBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare the certificate.'))), 'image/png'));

/** Downloads the image at url, stamps it, and resolves with a PNG blob. Rejects if the file can't be read (e.g. storage blocks it). */
export async function watermarkedCertificateBlob(url, opts) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('The certificate file could not be loaded.');
  const bitmap = await createImageBitmap(await res.blob());
  try { return await toBlob(drawWatermarked(bitmap, opts)); } finally { bitmap.close?.(); }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Opens the certificate in an in-page viewer with the watermark.
 *   url     signed link to the clean PNG
 *   title   e.g. "Baptismal Certificate"
 *   viewer  the signed-in person's name
 *   ref     the request's reference number
 * Resolves once the viewer is closed.
 */
export function openWatermarkedViewer({ url, title = 'Certificate', viewer = '', ref = '' }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', `${title} — system generated copy`);
    wrap.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:12px;';
    wrap.innerHTML = `
      <div style="background:#fff;color:#1f2937;border-radius:14px;width:min(960px,100%);max-height:100%;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.35);font-family:Inter,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #e5e7eb;">
          <div style="min-width:0;">
            <p style="margin:0;font-size:15px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(title)}</p>
            <p style="margin:2px 0 0;font-size:12px;color:#6b7280;">System-generated copy for viewing. The signed and sealed original is kept at the parish office.</p>
          </div>
          <span style="display:flex;gap:8px;flex-shrink:0;">
            <a data-download style="display:none;border:1px solid #d1d5db;background:#fff;border-radius:10px;padding:8px 14px;font-size:13px;color:#1f2937;text-decoration:none;cursor:pointer;">Download</a>
            <button type="button" data-close style="border:none;background:#1e2a4a;color:#fff;border-radius:10px;padding:8px 16px;font-size:13px;font-weight:600;cursor:pointer;">Close</button>
          </span>
        </div>
        <div data-stage style="overflow:auto;padding:12px;background:#f3f4f6;min-height:160px;display:flex;justify-content:center;align-items:flex-start;">
          <p data-status style="margin:48px 0;font-size:14px;color:#6b7280;" role="status">Preparing your certificate…</p>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const $ = (s) => wrap.querySelector(s);
    const stage = $('[data-stage]');
    let blobUrl = '';
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      wrap.remove();
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
      resolve();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'Tab') {
        // Keep keyboard focus inside the dialog: Download (once it shows) and Close are its only controls.
        const items = [$('[data-download]'), $('[data-close]')].filter((el) => el.style.display !== 'none');
        const i = items.indexOf(document.activeElement);
        e.preventDefault();
        items[(i + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    $('[data-close]').addEventListener('click', close);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    $('[data-close]').focus();

    const imgStyle = 'max-width:100%;height:auto;display:block;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.18);-webkit-user-drag:none;';
    watermarkedCertificateBlob(url, { viewer, ref })
      .then((blob) => {
        blobUrl = URL.createObjectURL(blob);
        stage.innerHTML = `<img src="${blobUrl}" alt="${esc(title)} (system generated copy)" style="${imgStyle}" draggable="false" />`;
        const dl = $('[data-download]');
        dl.href = blobUrl;
        dl.download = `${title.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'certificate'}-system-generated.png`;
        dl.style.display = 'inline-block';
      })
      .catch((err) => {
        // The stamped picture couldn't be made (most often storage refusing a cross-site read). Still never
        // show it bare: lay the same words over the picture, and offer no download.
        console.warn('Watermarked copy unavailable, showing an overlay instead:', err);
        const [line1, line2] = footerLines({ viewer, ref });
        stage.innerHTML = `
          <div style="position:relative;max-width:100%;">
            <img src="${esc(url)}" alt="${esc(title)} (system generated copy)" style="${imgStyle}" draggable="false" />
            <div aria-hidden="true" style="position:absolute;inset:0;overflow:hidden;pointer-events:none;display:flex;align-items:center;justify-content:center;">
              <span style="transform:rotate(-30deg);white-space:nowrap;font:800 clamp(28px,8vw,76px) Georgia,serif;color:rgba(138,48,64,.3);-webkit-text-stroke:2px rgba(255,255,255,.55);">${WATERMARK_TEXT}</span>
            </div>
            <p style="margin:8px 0 0;padding:8px 10px;background:#f4f1ea;border-top:3px solid #8a3040;font-size:12px;color:#5a1420;text-align:center;"><b>${esc(line1)}</b><br>${esc(line2)}</p>
          </div>`;
      });
  });
}
