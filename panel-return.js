/* Shared, same-origin return path and classroom-session relay for Frahoosh pages. */
(function () {
  const scriptUrl = document.currentScript && document.currentScript.src;
  const portalBase = scriptUrl ? new URL('.', scriptUrl) : new URL('.', location.href);

  // Keep a session-bearing page available as a relay when the portal itself
  // is no longer the active tab (for example, schedule -> realtime navigation).
  // The access token is sent only in response to an explicit same-origin
  // BroadcastChannel request; it is never put in a URL or localStorage.
  if ('BroadcastChannel' in window) {
    const classroomSessionChannel = new BroadcastChannel('frahoosh-classroom-session-v1');
    classroomSessionChannel.addEventListener('message', event => {
      const message = event.data || {};
      if (message.type !== 'classroom-session-request' || typeof message.requestId !== 'string') return;
      const accessToken = sessionStorage.getItem('frahoosh_novin_access_token') || '';
      if (!accessToken) return;
      const activeRole = sessionStorage.getItem('frahoosh_novin_role') || '';
      classroomSessionChannel.postMessage({
        type: 'classroom-session-response',
        requestId: message.requestId,
        access_token: accessToken,
        active_role: activeRole
      });
    });
    window.addEventListener('pagehide', () => classroomSessionChannel.close(), { once: true });
  }

  function navigateToPanel(fallbackRole) {
    const storedRole = sessionStorage.getItem('frahoosh_novin_role') || '';
    const queryRole = new URLSearchParams(location.search).get('role') || '';
    const role = storedRole || fallbackRole || queryRole || 'teacher';
    const target = new URL('portal.html', portalBase);
    target.searchParams.set('step', 'panel');
    target.searchParams.set('role', role);
    location.assign(target.href);
  }
  function showPanelReturnConfirmation(fallbackRole) {
    if (document.getElementById('frahooshPanelReturnConfirm')) return;
    const overlay = document.createElement('div');
    overlay.id = 'frahooshPanelReturnConfirm';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(4,10,20,.72);display:grid;place-items:center;padding:18px;font-family:Tahoma,Arial,sans-serif;direction:rtl';
    const dialog = document.createElement('section');
    dialog.setAttribute('role','dialog'); dialog.setAttribute('aria-modal','true');
    dialog.style.cssText = 'width:min(100%,390px);background:#fff;color:#172033;border:1px solid #d8dee9;border-radius:18px;padding:24px 20px;box-shadow:0 24px 70px #0006;text-align:center';
    const title = document.createElement('h2'); title.textContent = 'آیا می‌خواهید این صفحه را ترک کنید؟';
    title.style.cssText = 'font-size:17px;line-height:1.9;margin:0 0 22px;font-weight:700';
    const actions = document.createElement('div'); actions.style.cssText = 'display:flex;justify-content:center;gap:12px;flex-wrap:wrap';
    const yes = document.createElement('button'); yes.type='button'; yes.textContent='بله';
    yes.style.cssText = 'min-width:110px;border:0;border-radius:10px;padding:11px 22px;background:#15803d;color:#fff;font:700 14px Tahoma;cursor:pointer';
    const no = document.createElement('button'); no.type='button'; no.textContent='خیر';
    no.style.cssText = 'min-width:110px;border:1px solid #cbd5e1;border-radius:10px;padding:11px 22px;background:#f8fafc;color:#172033;font:700 14px Tahoma;cursor:pointer';
    yes.onclick=()=>{overlay.remove();navigateToPanel(fallbackRole)};
    no.onclick=()=>overlay.remove();
    overlay.onclick=e=>{if(e.target===overlay)overlay.remove()};
    actions.append(yes,no); dialog.append(title,actions); overlay.append(dialog); document.body.append(overlay); no.focus();
  }
  window.frahooshReturnToPanel = function (fallbackRole, options) {
    if (options && options.confirmed === true) { navigateToPanel(fallbackRole); return; }
    showPanelReturnConfirmation(fallbackRole);
  };
  // Intercept every visible return-to-panel control before page handlers run.
  // Use textContent plus accessible labels so icon wrappers and mobile layouts
  // cannot bypass the guard. The capture listener also covers dynamically
  // created controls and legacy inline location/history handlers.
  document.addEventListener('click', event => {
    const target = event.target;
    const control = target && target.closest
      ? target.closest('button,a,[role="button"],input[type="button"],input[type="submit"]')
      : null;
    if (!control) return;
    const rawLabel = [
      control.textContent, control.getAttribute('aria-label'),
      control.getAttribute('title'), control.value,
      control.getAttribute('data-action')
    ].filter(Boolean).join(' ');
    const label = rawLabel.normalize('NFKC')
      .replace(/[ي]/g, 'ی').replace(/[ك]/g, 'ک')
      .replace(/[\\u200B-\\u200D\\uFEFF]/g, '')
      .replace(/\\s+/g, ' ').trim();
    if (!label.includes('بازگشت به پنل')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    const fallbackRole = sessionStorage.getItem('frahoosh_novin_role')
      || new URLSearchParams(location.search).get('role') || '';
    window.frahooshReturnToPanel(fallbackRole);
  }, true);
})();