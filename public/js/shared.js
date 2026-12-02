// =========================================================================
// TALLY SHARED CLIENT UTILITY (public/js/shared.js)
// =========================================================================

// --- THEME MANAGEMENT (AUTO SUN-SYNCED: 6PM TO 6AM IS DARK MODE) ---
function initTheme() {
  const hour = new Date().getHours();
  const isNight = hour >= 18 || hour < 6; // 6:00 PM to 6:00 AM IST
  const savedTheme = localStorage.getItem('theme');
  const manualDate = localStorage.getItem('theme_manual_date');
  const todayDate = new Date().toISOString().slice(0, 10);

  // If user manually toggled today, honor it; otherwise auto-sync with the clock
  if (savedTheme && manualDate === todayDate) {
    if (savedTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } else {
    // Auto sunset mode: Evening 6 PM to morning 6 AM is Dark Mode
    if (isNight) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('theme', isDark ? 'dark' : 'light');
  localStorage.setItem('theme_manual_date', new Date().toISOString().slice(0, 10));
}

// Run theme check immediately
initTheme();

// --- USER & AUTH MANAGEMENT ---
function getUser() {
  try {
    const raw = sessionStorage.getItem('tally_user') || localStorage.getItem('tally_user');
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function saveUser(user) {
  if (!user) return;
  sessionStorage.setItem('tally_user', JSON.stringify(user));
  localStorage.setItem('tally_user', JSON.stringify(user));
}

function requireAuth(expectedRole = 'MANAGER') {
  const user = getUser();
  if (!user) {
    window.location.replace('/');
    return null;
  }
  if (expectedRole === 'OWNER' && user.role !== 'OWNER') {
    window.location.replace('/billing');
    return null;
  }
  if (expectedRole === 'MANAGER' && user.role === 'OWNER') {
    window.location.replace('/admin');
    return null;
  }
  return user;
}

function logout() {
  sessionStorage.removeItem('tally_user');
  localStorage.removeItem('tally_user');
  window.location.replace('/');
}

function getAuthHeaders() {
  const user = getUser();
  const headers = { 'Content-Type': 'application/json' };
  if (user && user.vendorId) {
    headers['x-vendor-id'] = user.vendorId;
  }
  return headers;
}

// --- GLOBAL SHORTCUT KEYS ---
window.addEventListener('keydown', (e) => {
  // Prevent default only for F2-F6 navigation
  if (e.key === 'F2') { e.preventDefault(); if (window.location.pathname !== '/billing') window.location.href = '/billing'; }
  if (e.key === 'F3') { e.preventDefault(); if (window.location.pathname !== '/stock') window.location.href = '/stock'; }
  if (e.key === 'F4') { e.preventDefault(); if (window.location.pathname !== '/khata') window.location.href = '/khata'; }
  if (e.key === 'F5') { e.preventDefault(); if (window.location.pathname !== '/reports') window.location.href = '/reports'; }
  if (e.key === 'F6') { e.preventDefault(); if (window.location.pathname !== '/settings') window.location.href = '/settings'; }
});

// --- STANDARD VENDOR NAVBAR RENDERER ---
function renderNavbar(activePage = 'billing') {
  const header = document.getElementById('app-header');
  if (!header) return;

  const user = getUser() || {};
  const shopName = user.shopName || (user.name ? `${user.name}'s Store` : 'Store Counter');
  const tagline = user.tagline || 'Retail & Khata Counter';
  const gstin = user.gstin || '';
  const subtext = gstin ? `GSTIN: ${gstin} | Counter POS` : 'Counter POS';
  const userInitial = (user.name || 'U').charAt(0).toUpperCase();

  const navItems = [
    { id: 'billing', label: 'Billing POS', key: 'F2', href: '/billing', icon: 'receipt' },
    { id: 'stock', label: 'Stock Master', key: 'F3', href: '/stock', icon: 'package' },
    { id: 'khata', label: 'Khata Ledger', key: 'F4', href: '/khata', icon: 'book-open' },
    { id: 'reports', label: 'Day Reports', key: 'F5', href: '/reports', icon: 'bar-chart-3' },
    { id: 'settings', label: 'Store Settings', key: 'F6', href: '/settings', icon: 'settings' }
  ];

  let navLinksHtml = navItems.map(item => {
    const isActive = activePage === item.id;
    const activeClasses = isActive
      ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 font-semibold'
      : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200';
    return `
      <a href="${item.href}" class="tab-nav-link py-3.5 px-3 border-b-2 font-medium text-xs flex items-center gap-1.5 transition ${activeClasses}">
        <i data-lucide="${item.icon}" class="w-4 h-4"></i>
        <span>${item.label}</span>
        <span class="text-[10px] font-mono opacity-50 hidden md:inline">[${item.key}]</span>
      </a>
    `;
  }).join('');

  header.innerHTML = `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 flex items-center justify-between">
      <div class="flex items-center gap-4">
        <a href="/billing" class="flex items-center gap-2.5 group">
          <div class="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white font-bold text-sm shadow group-hover:scale-105 transition">
            ${userInitial}
          </div>
          <div>
            <h1 class="font-bold text-sm text-slate-900 dark:text-white leading-tight">${shopName}</h1>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 font-mono leading-none">${subtext}</p>
          </div>
        </a>

        <!-- Desktop Navigation Tabs -->
        <nav class="hidden sm:flex items-center gap-1 ml-4 border-l border-slate-200 dark:border-slate-800 pl-4">
          ${navLinksHtml}
        </nav>
      </div>

      <div class="flex items-center gap-3">
        <!-- Theme Toggle -->
        <button onclick="toggleTheme()" title="Toggle Light/Dark Theme" class="p-2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition">
          <i data-lucide="sun" class="w-4 h-4 hidden dark:block"></i>
          <i data-lucide="moon" class="w-4 h-4 block dark:hidden"></i>
        </button>

        <!-- User Profile Pill -->
        <div class="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
          <div class="text-right hidden sm:block">
            <span class="block text-xs font-semibold text-slate-800 dark:text-slate-200">${user.name || 'Store Admin'}</span>
            <span class="block text-[10px] text-emerald-600 dark:text-emerald-400 font-mono">Store Active</span>
          </div>
          <button onclick="logout()" title="Logout" class="p-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition flex items-center gap-1 text-xs font-medium">
            <i data-lucide="log-out" class="w-4 h-4"></i>
            <span class="hidden md:inline">Logout</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Mobile Navigation Bar -->
    <div class="sm:hidden flex overflow-x-auto border-t border-slate-200 dark:border-slate-800 px-4 bg-slate-50 dark:bg-slate-900">
      ${navLinksHtml}
    </div>
  `;

  if (window.lucide) {
    lucide.createIcons();
  }

  initFloatingBall();
}

// --- FLOATING EDGE BALL & REMINDERS ASSISTANT ---
let remindersCache = [];
let remindersOpen = false;

function getIstTodayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function escapeReminderHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initFloatingBall() {
  if (document.getElementById('floating-assist-ball')) return;

  const ball = document.createElement('button');
  ball.id = 'floating-assist-ball';
  ball.type = 'button';
  ball.setAttribute('aria-label', 'Store Reminders');
  ball.className = 'no-print print:hidden fixed right-4 bottom-20 z-50 w-12 h-12 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-center cursor-pointer transition-all duration-300 ease-out hover:scale-105';
  ball.innerHTML = `
    <span class="w-7 h-7 rounded-full bg-emerald-600 dark:bg-emerald-500 ring-4 ring-emerald-500/20 dark:ring-emerald-400/20 flex items-center justify-center transition-transform duration-300">
      <span class="w-2.5 h-2.5 rounded-full bg-white/95"></span>
    </span>
    <span id="floating-ball-badge" class="hidden absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono flex items-center justify-center shadow">0</span>
  `;

  const panel = document.createElement('div');
  panel.id = 'reminders-assistant-panel';
  panel.className = 'no-print print:hidden fixed right-4 bottom-36 z-50 w-[calc(100vw-2rem)] sm:w-96 max-h-[70vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden origin-bottom-right transition-all duration-300 opacity-0 scale-95 translate-y-3 pointer-events-none';
  panel.style.transitionTimingFunction = 'cubic-bezier(0.16, 1, 0.3, 1)';
  panel.innerHTML = `
    <div class="px-4 py-3 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
      <div class="flex items-center gap-2.5">
        <span class="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-xs">
          <i data-lucide="bell" class="w-3.5 h-3.5"></i>
        </span>
        <div>
          <h3 class="text-xs font-bold text-slate-900 dark:text-white leading-tight">Store Reminders</h3>
          <p id="reminders-header-sub" class="text-[10px] text-slate-500 dark:text-slate-400">Loading reminders...</p>
        </div>
      </div>
      <button type="button" id="btn-close-reminders" class="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition cursor-pointer">
        <i data-lucide="x" class="w-4 h-4"></i>
      </button>
    </div>

    <div id="reminders-chat-feed" class="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[220px] max-h-[340px] bg-slate-50/40 dark:bg-slate-950/30">
    </div>

    <form id="reminders-add-form" class="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2">
      <div class="flex items-center gap-2">
        <input type="date" id="reminder-date-input" required class="px-2.5 py-1.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-emerald-500">
        <span class="text-[10px] text-slate-400">Due date (required)</span>
      </div>
      <div class="flex items-center gap-2">
        <input type="text" id="reminder-text-input" required placeholder="Type a reminder..." class="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-emerald-500">
        <button type="submit" id="btn-send-reminder" class="w-9 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-sm transition cursor-pointer shrink-0">
          <i data-lucide="send" class="w-4 h-4"></i>
        </button>
      </div>
    </form>
  `;

  document.body.appendChild(panel);
  document.body.appendChild(ball);

  const dateInput = document.getElementById('reminder-date-input');
  if (dateInput) dateInput.value = getIstTodayStr();

  let idleTimer = null;
  const setSemi = () => {
    if (remindersOpen) return;
    ball.style.transform = 'translateX(26px) scale(0.9)';
    ball.style.opacity = '0.6';
  };
  const setFull = () => {
    ball.style.transform = 'translateX(0px) scale(1)';
    ball.style.opacity = '1';
  };
  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    if (!remindersOpen) {
      idleTimer = setTimeout(setSemi, 5000);
    }
  };

  const togglePanel = (forceState) => {
    remindersOpen = typeof forceState === 'boolean' ? forceState : !remindersOpen;
    if (remindersOpen) {
      clearTimeout(idleTimer);
      setFull();
      panel.classList.remove('opacity-0', 'scale-95', 'translate-y-3', 'pointer-events-none');
      panel.classList.add('opacity-100', 'scale-100', 'translate-y-0');
      loadReminders();
      setTimeout(() => document.getElementById('reminder-text-input')?.focus(), 150);
    } else {
      panel.classList.add('opacity-0', 'scale-95', 'translate-y-3', 'pointer-events-none');
      panel.classList.remove('opacity-100', 'scale-100', 'translate-y-0');
      resetIdleTimer();
    }
  };

  ball.addEventListener('mouseenter', () => {
    clearTimeout(idleTimer);
    setFull();
  });
  ball.addEventListener('mouseleave', resetIdleTimer);
  ball.addEventListener('touchstart', () => {
    clearTimeout(idleTimer);
    setFull();
  }, { passive: true });
  ball.addEventListener('click', () => togglePanel());
  document.getElementById('btn-close-reminders')?.addEventListener('click', () => togglePanel(false));

  document.getElementById('reminders-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const textEl = document.getElementById('reminder-text-input');
    const dueEl = document.getElementById('reminder-date-input');
    const sendBtn = document.getElementById('btn-send-reminder');
    const text = (textEl?.value || '').trim();
    const dueDate = (dueEl?.value || '').trim();
    if (!text || !dueDate) return;

    if (sendBtn) sendBtn.disabled = true;
    try {
      const res = await fetch('/api/reminders', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ text, dueDate })
      });
      if (res.ok) {
        textEl.value = '';
        await loadReminders();
      }
    } catch (err) {}
    finally {
      if (sendBtn) sendBtn.disabled = false;
    }
  });

  if (window.lucide) lucide.createIcons();
  setFull();
  resetIdleTimer();
  loadReminders();
}

async function loadReminders() {
  try {
    const res = await fetch('/api/reminders', { headers: getAuthHeaders() });
    if (res.ok) {
      remindersCache = await res.json();
    }
  } catch (err) {
    remindersCache = [];
  }
  renderRemindersFeed();
}

function renderRemindersFeed() {
  const feed = document.getElementById('reminders-chat-feed');
  const badge = document.getElementById('floating-ball-badge');
  const sub = document.getElementById('reminders-header-sub');
  const todayStr = getIstTodayStr();

  const pendingCount = remindersCache.filter(r => !r.isDone).length;
  if (badge) {
    if (pendingCount > 0) {
      badge.textContent = pendingCount;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
  if (sub) {
    sub.textContent = pendingCount === 0 ? 'All caught up' : `${pendingCount} pending reminder${pendingCount > 1 ? 's' : ''}`;
  }
  if (!feed) return;

  if (remindersCache.length === 0) {
    feed.innerHTML = `
      <div class="py-10 text-center space-y-1.5">
        <div class="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
          <i data-lucide="check-circle-2" class="w-5 h-5"></i>
        </div>
        <p class="text-xs font-semibold text-slate-700 dark:text-slate-300">No reminders yet</p>
        <p class="text-[11px] text-slate-400">Pick a date and type a note below.</p>
      </div>
    `;
    if (window.lucide) lucide.createIcons();
    return;
  }

  feed.innerHTML = remindersCache.map(r => {
    const isOverdue = !r.isDone && r.dueDate < todayStr;
    const isToday = !r.isDone && r.dueDate === todayStr;
    const dateLabel = isToday ? 'Today' : (isOverdue ? `Overdue (${r.dueDate})` : r.dueDate);
    const pillClass = r.isDone
      ? 'bg-slate-100 dark:bg-slate-800 text-slate-400'
      : (isOverdue
        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
        : (isToday
          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'));

    return `
      <div class="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs flex items-start gap-2.5 ${r.isDone ? 'opacity-60' : ''}">
        <button type="button" onclick="toggleReminderDone(${r.id})" title="Mark Done" class="mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition ${r.isDone ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600 hover:border-emerald-500'}">
          ${r.isDone ? '<i data-lucide="check" class="w-2.5 h-2.5"></i>' : ''}
        </button>
        <div class="flex-1 min-w-0">
          <p class="text-xs text-slate-800 dark:text-slate-200 break-words ${r.isDone ? 'line-through text-slate-400' : 'font-medium'}">${escapeReminderHtml(r.text)}</p>
          <span class="inline-block mt-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${pillClass}">${dateLabel}</span>
        </div>
        <button type="button" onclick="deleteReminder(${r.id})" title="Delete" class="p-1 text-slate-400 hover:text-rose-500 rounded cursor-pointer shrink-0">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `;
  }).join('');

  if (window.lucide) lucide.createIcons();
}

async function toggleReminderDone(id) {
  try {
    const res = await fetch(`/api/reminders/${id}/toggle`, {
      method: 'PUT',
      headers: getAuthHeaders()
    });
    if (res.ok) await loadReminders();
  } catch (err) {}
}

async function deleteReminder(id) {
  try {
    const res = await fetch(`/api/reminders/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) await loadReminders();
  } catch (err) {}
}
