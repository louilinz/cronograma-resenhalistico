/* ==========================================================================
   CRONOGRAMA RESENHALÍSTICO — CORE APPLICATION (VANILLA JS)
   Agenda estilo Google Calendar + Modo Foco de Resenha + Banco de Sub-Resenhas
   ========================================================================== */

(function () {
    'use strict';

    const STORAGE_KEY = 'cronograma_resenhalistico_v1';
    const USER_ACCENT_KEY = 'rezenha_personal_accent_v1';
    const HOUR_HEIGHT = 56; // deve corresponder a --hour-height no CSS
    const SNAP_MINUTES = 15;

    const CATEGORY_COLORS = {
        'Gastronomia': '#D83B01',
        'Passeio': '#107C10',
        'Encontro': '#CE1522',
        'Date': '#CE1522',
        'Cultura': '#5C2D91',
        'Aventura': '#0078D4',
        'Noite': '#111111',
        'Descanso': '#0F766E',
        'Relax': '#0F766E',
        'Outro': '#555555'
    };

    const MONTHS_PT = [
        'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
        'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
    ];
    const MONTHS_SHORT_PT = ['Jan.', 'Fev.', 'Mar.', 'Abr.', 'Mai.', 'Jun.', 'Jul.', 'Ago.', 'Set.', 'Out.', 'Nov.', 'Dez.'];
    const DOW_SHORT_PT = ['DOM.', 'SEG.', 'TER.', 'QUA.', 'QUI.', 'SEX.', 'SÁB.'];
    const MINI_DOW_PT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

    // Estado de UI (local ao dispositivo)
    const ui = {
        activeErpModule: 'inicio', // 'inicio' | 'cronograma' | 'financeiro' | 'settings'
        userAccent: localStorage.getItem(USER_ACCENT_KEY) || '#CE1522',
        view: window.innerWidth <= 640 ? 'day' : 'week',
        cursorDate: startOfDay(new Date()),
        activeGroupFilter: '',      // UUID do grupo selecionado ou '' = Todos
        focusedResenhaId: null,     // ID do Período em Modo Foco (ou null = Todos)
        drawerTab: 'unscheduled',   // 'unscheduled' | 'all' | 'starred'
        drawerFilterResenha: 'ALL', // 'ALL' | 'NONE' | resenhaId
        drawerSearch: '',
        pendingSlot: null,          // { dateStr, startMin, endMin }
        hasAutoScrolled: false
    };

    // Estado persistido e sincronizado
    let state = loadInitialState();

    // ======================================================================
    // UTILITÁRIOS DE DATA E HORA
    // ======================================================================

    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function startOfDay(d) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }

    function startOfMonth(d) {
        return new Date(d.getFullYear(), d.getMonth(), 1);
    }

    function addDays(d, n) {
        const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        copy.setDate(copy.getDate() + n);
        return copy;
    }

    function toDateStr(d) {
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }

    function parseDateStr(str) {
        const [y, m, day] = str.split('-').map(Number);
        return new Date(y, m - 1, day);
    }

    function minutesToTimeStr(mins) {
        const clamped = Math.max(0, Math.min(1440, Math.round(mins)));
        if (clamped === 1440) return '23:59';
        const h = Math.floor(clamped / 60);
        const m = clamped % 60;
        return `${pad2(h)}:${pad2(m)}`;
    }

    function timeStrToMinutes(t) {
        if (!t) return 0;
        const [h, m] = t.split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
    }

    function toDateTimeLocalValue(dateObj) {
        return `${toDateStr(dateObj)}T${pad2(dateObj.getHours())}:${pad2(dateObj.getMinutes())}`;
    }

    function parseLocalDateTime(dtStr) {
        // Formato YYYY-MM-DDTHH:MM
        if (!dtStr) return new Date();
        const [dPart, tPart = '00:00'] = dtStr.split('T');
        const [y, m, d] = dPart.split('-').map(Number);
        const [hh, mm] = tPart.split(':').map(Number);
        return new Date(y, m - 1, d, hh || 0, mm || 0);
    }

    function formatDuration(mins) {
        const m = Number(mins) || 60;
        const h = Math.floor(m / 60);
        const rem = m % 60;
        if (h === 0) return `${rem}min`;
        if (rem === 0) return `${h}h`;
        return `${h}h${pad2(rem)}`;
    }

    function formatResenhaRange(startStr, endStr) {
        const s = parseLocalDateTime(startStr);
        const e = parseLocalDateTime(endStr);
        const sameDay = toDateStr(s) === toDateStr(e);
        const sDay = `${pad2(s.getDate())} ${MONTHS_SHORT_PT[s.getMonth()]}`;
        const sTime = `${pad2(s.getHours())}:${pad2(s.getMinutes())}`;
        const eTime = `${pad2(e.getHours())}:${pad2(e.getMinutes())}`;
        if (sameDay) {
            return `${sDay} • ${sTime} às ${eTime}`;
        }
        const eDay = `${pad2(e.getDate())} ${MONTHS_SHORT_PT[e.getMonth()]}`;
        return `${sDay} ${sTime} → ${eDay} ${eTime}`;
    }

    function hexToHsl(hex) {
        const clean = (hex || '#CE1522').replace('#', '');
        const r = parseInt(clean.slice(0, 2), 16) / 255;
        const g = parseInt(clean.slice(2, 4), 16) / 255;
        const b = parseInt(clean.slice(4, 6), 16) / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        let s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
                case g: h = ((b - r) / d + 2) / 6; break;
                default: h = ((r - g) / d + 4) / 6; break;
            }
        }
        return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
    }

    function hslToHex(h, s, l) {
        const hh = ((h % 360) + 360) % 360;
        const ss = Math.max(0, Math.min(100, s)) / 100;
        const ll = Math.max(0, Math.min(100, l)) / 100;
        const a = ss * Math.min(ll, 1 - ll);
        const f = (n) => {
            const k = (n + hh / 30) % 12;
            const c = ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
            return Math.round(255 * c).toString(16).padStart(2, '0');
        };
        return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
    }

    // Gera paleta dinâmica análoga e complementar baseada na cor escolhida pelo usuário
    function generateHarmoniousPalette(baseHex) {
        const [h, rawS, rawL] = hexToHsl(baseHex);
        const s = Math.max(48, Math.min(86, rawS || 70));
        const l = Math.max(30, Math.min(52, rawL || 42));
        return [
            { hex: (baseHex || '#CE1522').toUpperCase(), label: 'Cor principal' },
            { hex: hslToHex(h + 26, s, l), label: 'Análoga (+26°)' },
            { hex: hslToHex(h - 26, s, l), label: 'Análoga (-26°)' },
            { hex: hslToHex(h, s, Math.max(22, l - 14)), label: 'Tom escuro' },
            { hex: hslToHex(h + 180, s, l), label: 'Complementar' },
            { hex: hslToHex(h + 152, s, l), label: 'Complementar dividida A' },
            { hex: hslToHex(h + 208, s, l), label: 'Complementar dividida B' },
            { hex: '#111111', label: 'Neutro' }
        ];
    }

    function hexToRgba(hex, alpha) {
        const clean = (hex || '#CE1522').replace('#', '');
        if (clean.length !== 6) return `rgba(206, 21, 34, ${alpha})`;
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function snapMinutes(mins) {
        return Math.round(mins / SNAP_MINUTES) * SNAP_MINUTES;
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ======================================================================
    // ESTADO INICIAL LIMPO (SEM EXEMPLOS PRÉ-CARREGADOS)
    // ======================================================================

    const LEGACY_DEMO_IDS = new Set([
        'res_date_sabado', 'res_viagem_praia',
        'idea_cafe', 'idea_mirante', 'idea_massa', 'idea_cinema',
        'idea_gelato', 'idea_checkin', 'idea_trilha_praia', 'idea_almoco_mar'
    ]);

    function buildEmptyState() {
        return {
            deletedIds: {},
            resenhas: [],
            ideas: [],
            expenses: [],
            periodParticipants: {}
        };
    }

    function normalizeState(raw) {
        const base = raw && typeof raw === 'object' ? raw : {};
        return {
            deletedIds: base.deletedIds && typeof base.deletedIds === 'object' ? base.deletedIds : {},
            resenhas: Array.isArray(base.resenhas) ? base.resenhas.filter(r => r && !LEGACY_DEMO_IDS.has(r.id)) : [],
            ideas: Array.isArray(base.ideas) ? base.ideas.filter(i => i && !LEGACY_DEMO_IDS.has(i.id)) : [],
            expenses: Array.isArray(base.expenses) ? base.expenses.filter(e => e && e.id) : [],
            periodParticipants: base.periodParticipants && typeof base.periodParticipants === 'object' && !Array.isArray(base.periodParticipants) ? base.periodParticipants : {}
        };
    }

    function loadInitialState() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved) {
                const parsed = normalizeState(JSON.parse(saved));
                saveLocalOnly(parsed);
                return parsed;
            }
        } catch (err) {
            console.warn('Falha ao ler localStorage:', err);
        }
        const empty = buildEmptyState();
        saveLocalOnly(empty);
        return empty;
    }

    function saveLocalOnly(s) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
        } catch (err) {
            showToast('Aviso: limite de armazenamento local atingido (remova fotos muito pesadas).');
        }
    }

    function commitState(skipSyncPush) {
        saveLocalOnly(state);
        renderAll();
        if (!skipSyncPush && window.CronogramaSync) {
            window.CronogramaSync.pushState(state);
        }
    }

    // Merge inteligente entidade-por-entidade para edição simultânea em tempo real
    function mergePayloads(localState, remotePayload) {
        const local = normalizeState(localState);
        const remote = normalizeState(remotePayload);

        const deletedIds = { ...local.deletedIds };
        for (const [id, ts] of Object.entries(remote.deletedIds)) {
            if (!deletedIds[id] || ts > deletedIds[id]) {
                deletedIds[id] = ts;
            }
        }

        function mergeCollection(arrA, arrB) {
            const map = new Map();
            for (const item of arrA) {
                if (!deletedIds[item.id] || (item.updatedAt || 0) > deletedIds[item.id]) {
                    map.set(item.id, item);
                }
            }
            for (const item of arrB) {
                if (deletedIds[item.id] && (item.updatedAt || 0) <= deletedIds[item.id]) {
                    continue;
                }
                const existing = map.get(item.id);
                if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
                    map.set(item.id, item);
                }
            }
            return Array.from(map.values());
        }

        const mergedPeriodParticipants = {};
        const allPeriodKeys = new Set([
            ...Object.keys(local.periodParticipants || {}),
            ...Object.keys(remote.periodParticipants || {})
        ]);
        for (const periodId of allPeriodKeys) {
            const locEntry = local.periodParticipants[periodId];
            const remEntry = remote.periodParticipants[periodId];
            const best = !locEntry
                ? remEntry
                : !remEntry
                    ? locEntry
                    : ((remEntry.updatedAt || 0) >= (locEntry.updatedAt || 0) ? remEntry : locEntry);
            if (!best) continue;
            if (deletedIds[periodId] && (best.updatedAt || 0) <= deletedIds[periodId]) {
                continue;
            }
            mergedPeriodParticipants[periodId] = best;
        }

        return {
            accentColor: remote.accentColor || local.accentColor || '#CE1522',
            deletedIds,
            resenhas: mergeCollection(local.resenhas, remote.resenhas),
            ideas: mergeCollection(local.ideas, remote.ideas),
            expenses: mergeCollection(local.expenses, remote.expenses),
            periodParticipants: mergedPeriodParticipants
        };
    }

    // ======================================================================
    // NOTIFICAÇÕES (TOAST) & TEMA DYNAMICS UI
    // ======================================================================

    function showToast(msg) {
        const container = document.getElementById('toastContainer');
        if (!container) return;
        const el = document.createElement('div');
        el.className = 'dynamics-toast';
        el.textContent = msg;
        container.appendChild(el);
        setTimeout(() => {
            el.remove();
        }, 3200);
    }

    function applyAccentVisual(hex) {
        const upper = (hex || '#CE1522').toUpperCase();
        ui.userAccent = upper;
        document.documentElement.style.setProperty('--color-highlight', upper);
        const picker = document.getElementById('accentColorPicker');
        if (picker) picker.value = upper;
        const hexLbl = document.getElementById('settingsAccentHex');
        if (hexLbl) hexLbl.textContent = upper;
        document.querySelectorAll('#moduleSettings [data-accent]').forEach(btn => {
            btn.classList.toggle('selected', btn.dataset.accent.toUpperCase() === upper);
        });
    }

    function setPersonalAccent(hex, syncToProfile = true) {
        const upper = (hex || '#CE1522').toUpperCase();
        localStorage.setItem(USER_ACCENT_KEY, upper);
        applyAccentVisual(upper);
        if (syncToProfile && window.CronogramaSync && typeof window.CronogramaSync.saveUserAccent === 'function') {
            window.CronogramaSync.saveUserAccent(upper);
        }
    }

    function switchErpModule(modName) {
        const valid = ['inicio', 'cronograma', 'financeiro', 'settings'];
        const prevModule = ui.activeErpModule;
        ui.activeErpModule = valid.includes(modName) ? modName : 'inicio';
        const isHome = ui.activeErpModule === 'inicio';
        const isCron = ui.activeErpModule === 'cronograma';
        const isFin = ui.activeErpModule === 'financeiro';
        const isSet = ui.activeErpModule === 'settings';
        if (isCron && prevModule !== 'cronograma') ui.hasAutoScrolled = false;

        document.getElementById('moduleInicio').style.display = isHome ? 'flex' : 'none';
        document.getElementById('navModInicio').classList.toggle('active', isHome);
        document.getElementById('moduleCronograma').style.display = isCron ? 'flex' : 'none';
        document.getElementById('moduleFinanceiro').style.display = isFin ? 'flex' : 'none';
        document.getElementById('moduleSettings').style.display = isSet ? 'block' : 'none';
        document.getElementById('headerCronogramaControls').style.display = isCron ? 'flex' : 'none';

        document.getElementById('navModCronograma').classList.toggle('active', isCron);
        document.getElementById('navModFinanceiro').classList.toggle('active', isFin);
        document.getElementById('navModSettings').classList.toggle('active', isSet);

        document.getElementById('mobileNavInicio').classList.toggle('active', isHome);
        document.getElementById('mobileNavCronograma').classList.toggle('active', isCron);
        document.getElementById('mobileNavFinanceiro').classList.toggle('active', isFin);
        document.getElementById('mobileNavSettings').classList.toggle('active', isSet);

        const fabWrap = document.getElementById('mobileFabWrap');
        const fabMenu = document.getElementById('mobileFabMenu');
        if (fabMenu) fabMenu.classList.remove('open');
        if (fabWrap) fabWrap.classList.toggle('is-hidden', isSet);

        if (window.innerWidth <= 768) {
            document.getElementById('leftSidebar').classList.remove('mobile-open');
            document.getElementById('ideasDrawer').classList.add('collapsed');
        }
        if (isCron) {
            renderAll();
        } else if (isFin && window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.render === 'function') {
            window.RezenhaFinanceiro.render();
        } else if (isHome && window.RezenhaDashboard && typeof window.RezenhaDashboard.render === 'function') {
            window.RezenhaDashboard.render();
        }
    }

    // ======================================================================
    // CÁLCULO DE DIAS VISÍVEIS (AGENDA GERAL VS MODO FOCO NA RESENHA)
    // ======================================================================

    function getFocusedResenha() {
        if (!ui.focusedResenhaId) return null;
        return state.resenhas.find(r => r.id === ui.focusedResenhaId) || null;
    }

    function getResenhaDaysList(resenha) {
        const start = startOfDay(parseLocalDateTime(resenha.startDateTime));
        const end = startOfDay(parseLocalDateTime(resenha.endDateTime));
        const days = [];
        let cur = start;
        // Limite seguro de 14 colunas caso uma viagem seja muito longa (paginado via cursorDate se > 7)
        const totalDiff = Math.max(0, Math.round((end - start) / 86400000));
        if (totalDiff <= 6) {
            for (let i = 0; i <= totalDiff; i++) {
                days.push(addDays(start, i));
            }
            return days;
        }
        // Se a viagem tiver mais de 7 dias, exibe janela de 7 dias a partir de cursorDate dentro da viagem
        let windowStart = ui.cursorDate < start ? start : ui.cursorDate;
        if (windowStart > end) windowStart = start;
        for (let i = 0; i < 7; i++) {
            const candidate = addDays(windowStart, i);
            if (candidate <= end) days.push(candidate);
        }
        return days.length ? days : [start];
    }

    function getVisibleTimelineDays() {
        const focused = getFocusedResenha();
        if (focused && ui.view !== 'day') {
            return getResenhaDaysList(focused);
        }
        if (ui.view === 'day') {
            return [startOfDay(ui.cursorDate)];
        }
        // Semana padrão (Domingo a Sábado)
        const d = startOfDay(ui.cursorDate);
        const sunday = addDays(d, -d.getDay());
        const days = [];
        for (let i = 0; i < 7; i++) {
            days.push(addDays(sunday, i));
        }
        return days;
    }

    // Verifica interseção de uma Resenha com um dia específico (retorna minutos início/fim no dia)
    function getResenhaWindowForDate(resenha, dateStr) {
        const s = parseLocalDateTime(resenha.startDateTime);
        const e = parseLocalDateTime(resenha.endDateTime);
        const dayStart = parseLocalDateTime(`${dateStr}T00:00`);
        const dayEnd = parseLocalDateTime(`${dateStr}T23:59`);
        if (e < dayStart || s > dayEnd) return null;

        const startMin = toDateStr(s) === dateStr ? s.getHours() * 60 + s.getMinutes() : 0;
        const endMin = toDateStr(e) === dateStr ? e.getHours() * 60 + e.getMinutes() : 1440;
        return { startMin, endMin: Math.max(startMin + 15, endMin) };
    }

    // ======================================================================
    // RENDERIZAÇÃO PRINCIPAL
    // ======================================================================

    function renderAll() {
        // Se a resenha focada foi excluída, sai do foco
        if (ui.focusedResenhaId && !getFocusedResenha()) {
            ui.focusedResenhaId = null;
        }

        renderTopBar();
        renderToolbarGroupFilter();
        renderToolbarPeriodSelect();
        renderFocusBanner();
        renderDrawerControlsAndList();

        const timelineEl = document.getElementById('timelineContainer');
        const monthEl = document.getElementById('monthContainer');

        if (ui.view === 'month' && !getFocusedResenha()) {
            timelineEl.style.display = 'none';
            monthEl.style.display = 'flex';
            renderMonthView();
        } else {
            timelineEl.style.display = 'flex';
            monthEl.style.display = 'none';
            renderTimelineView();
        }

        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.render === 'function') {
            window.RezenhaFinanceiro.render();
        }
        if (window.RezenhaDashboard && typeof window.RezenhaDashboard.render === 'function') {
            window.RezenhaDashboard.render();
        }
    }

    function renderTopBar() {
        const labelEl = document.getElementById('currentPeriodLabel');
        const focused = getFocusedResenha();

        // Atualiza estado dos botões de visualização
        document.querySelectorAll('#viewSwitcher button').forEach(btn => {
            const v = btn.dataset.view;
            if (focused) {
                btn.classList.toggle('active', (v === 'day' && ui.view === 'day') || (v === 'week' && ui.view !== 'day'));
                if (v === 'week') btn.textContent = 'Período';
                if (v === 'month') btn.style.display = 'none';
            } else {
                if (v === 'week') btn.textContent = 'Semana';
                if (v === 'month') btn.style.display = '';
                btn.classList.toggle('active', ui.view === v);
            }
        });

        if (focused) {
            labelEl.textContent = `${focused.title} (${formatResenhaRange(focused.startDateTime, focused.endDateTime)})`;
            return;
        }

        if (ui.view === 'month') {
            labelEl.textContent = `${MONTHS_PT[ui.cursorDate.getMonth()]} de ${ui.cursorDate.getFullYear()}`;
        } else if (ui.view === 'day') {
            labelEl.textContent = `${pad2(ui.cursorDate.getDate())} de ${MONTHS_PT[ui.cursorDate.getMonth()]} ${ui.cursorDate.getFullYear()}`;
        } else {
            const days = getVisibleTimelineDays();
            const first = days[0];
            const last = days[days.length - 1];
            if (first.getMonth() === last.getMonth()) {
                labelEl.textContent = `${first.getDate()} – ${last.getDate()} ${MONTHS_SHORT_PT[first.getMonth()]} ${first.getFullYear()}`;
            } else {
                labelEl.textContent = `${first.getDate()} ${MONTHS_SHORT_PT[first.getMonth()]} – ${last.getDate()} ${MONTHS_SHORT_PT[last.getMonth()]} ${last.getFullYear()}`;
            }
        }
    }

    function getPeriodGroupIds(periodId) {
        if (window.CronogramaSync && typeof window.CronogramaSync.getPeriodGroupIds === 'function') {
            const syncIds = window.CronogramaSync.getPeriodGroupIds(periodId);
            if (syncIds.length) return syncIds;
        }
        const r = state.resenhas.find(x => x.id === periodId);
        return Array.isArray(r?.groupIds) ? r.groupIds : [];
    }

    function getVisibleResenhas() {
        const list = state.resenhas.filter(r => r.visible !== false);
        if (!ui.activeGroupFilter) return list;
        return list.filter(r => getPeriodGroupIds(r.id).includes(ui.activeGroupFilter));
    }

    function renderToolbarGroupFilter() {
        const sel = document.getElementById('toolbarGroupFilter');
        if (!sel) return;
        const groups = window.CronogramaSync && typeof window.CronogramaSync.getGroups === 'function'
            ? window.CronogramaSync.getGroups()
            : [];
        if (!groups.length) {
            ui.activeGroupFilter = '';
            sel.style.display = 'none';
            return;
        }
        sel.style.display = '';
        sel.innerHTML = `<option value="">Todos os grupos</option>`;
        groups.forEach(g => {
            const opt = document.createElement('option');
            opt.value = g.id;
            opt.textContent = g.name;
            if (ui.activeGroupFilter === g.id) opt.selected = true;
            sel.appendChild(opt);
        });
        if (ui.activeGroupFilter && !groups.some(g => g.id === ui.activeGroupFilter)) {
            ui.activeGroupFilter = '';
            sel.value = '';
        }
    }

    function renderToolbarPeriodSelect() {
        const sel = document.getElementById('toolbarPeriodSelect');
        if (!sel) return;
        const sorted = [...getVisibleResenhas()].sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));
        if (!sorted.length) {
            sel.style.display = 'none';
            return;
        }
        sel.style.display = '';
        sel.innerHTML = `<option value="">Todos</option>`;
        sorted.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.title;
            if (ui.focusedResenhaId === r.id) opt.selected = true;
            sel.appendChild(opt);
        });
    }

    function enterFocusMode(resenhaId) {
        const r = state.resenhas.find(x => x.id === resenhaId);
        if (!r) return;
        ui.focusedResenhaId = r.id;
        if (ui.view === 'month') ui.view = 'week';
        const startD = parseLocalDateTime(r.startDateTime);
        ui.cursorDate = startOfDay(startD);
        ui.drawerFilterResenha = r.id;
        ui.hasAutoScrolled = false;

        // Abre a gaveta de atividades automaticamente em desktop para facilitar o drag & drop
        if (window.innerWidth > 1024) {
            document.getElementById('ideasDrawer').classList.remove('collapsed');
        }

        renderAll();
        scrollToHour(Math.max(0, startD.getHours() - 1));
    }

    function exitFocusMode() {
        ui.focusedResenhaId = null;
        ui.drawerFilterResenha = 'ALL';
        renderAll();
    }

    function renderFocusBanner() {
        const banner = document.getElementById('focusBanner');
        const focused = getFocusedResenha();
        if (!focused) {
            banner.classList.remove('active');
            return;
        }
        banner.classList.add('active');
        document.getElementById('focusColorBar').style.background = focused.color || 'var(--color-highlight)';
        document.getElementById('focusTitle').textContent = focused.title;

        const metaParts = [
            `<span>${escapeHtml(formatResenhaRange(focused.startDateTime, focused.endDateTime))}</span>`
        ];
        if (focused.location) {
            metaParts.push(`<span>${escapeHtml(focused.location)}</span>`);
        }
        if (focused.description) {
            metaParts.push(`<span>${escapeHtml(focused.description)}</span>`);
        }
        document.getElementById('focusMeta').innerHTML = metaParts.join(' &bull; ');

        const albumBtn = document.getElementById('btnFocusGooglePhotos');
        if (albumBtn) {
            if (focused.albumUrl) {
                albumBtn.href = focused.albumUrl;
                albumBtn.style.display = 'inline-flex';
            } else {
                albumBtn.style.display = 'none';
            }
        }

        const linksBar = document.getElementById('focusLinksBar');
        linksBar.innerHTML = '';
        (focused.links || []).forEach(lnk => {
            if (!lnk.url) return;
            const a = document.createElement('a');
            a.className = 'link-chip';
            a.href = lnk.url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = `↗ ${lnk.label || 'Link'}`;
            linksBar.appendChild(a);
        });
    }

    // ======================================================================
    // GRADE HORÁRIA (SEMANA / DIA / PERÍODO FOCADO)
    // ======================================================================

    function renderTimeGutter() {
        const gutter = document.getElementById('timeGutter');
        if (gutter.childElementCount === 24) return;
        gutter.innerHTML = '';
        for (let h = 0; h < 24; h++) {
            const div = document.createElement('div');
            div.className = 'time-slot-label';
            div.textContent = `${pad2(h)}:00`;
            gutter.appendChild(div);
        }
    }

    function computeOverlapColumns(events) {
        // Ordena por início e depois maior duração
        const sorted = [...events].sort((a, b) => {
            const diff = a._startMin - b._startMin;
            if (diff !== 0) return diff;
            return (b._endMin - b._startMin) - (a._endMin - a._startMin);
        });

        let cluster = [];
        let clusterMaxEnd = -1;

        function layoutCluster(items) {
            const columns = [];
            items.forEach(ev => {
                let placed = false;
                for (let c = 0; c < columns.length; c++) {
                    if (columns[c] <= ev._startMin) {
                        columns[c] = ev._endMin;
                        ev._colIndex = c;
                        placed = true;
                        break;
                    }
                }
                if (!placed) {
                    ev._colIndex = columns.length;
                    columns.push(ev._endMin);
                }
            });
            const totalCols = Math.max(1, columns.length);
            items.forEach(ev => {
                ev._totalCols = totalCols;
            });
        }

        sorted.forEach(ev => {
            if (cluster.length === 0 || ev._startMin < clusterMaxEnd) {
                cluster.push(ev);
                clusterMaxEnd = Math.max(clusterMaxEnd, ev._endMin);
            } else {
                layoutCluster(cluster);
                cluster = [ev];
                clusterMaxEnd = ev._endMin;
            }
        });
        if (cluster.length) layoutCluster(cluster);
        return sorted;
    }

    function renderTimelineView() {
        renderTimeGutter();
        const days = getVisibleTimelineDays();
        const focused = getFocusedResenha();
        const todayStr = toDateStr(new Date());

        const headersRow = document.getElementById('dayHeadersRow');
        const stripRow = document.getElementById('resenhaStripRow');
        const colsGrid = document.getElementById('dayColumnsGrid');
        const sheet = document.querySelector('.timeline-sheet');

        const minColPx = 128;
        if (sheet) {
            sheet.style.minWidth = `${58 + days.length * minColPx}px`;
        }
        const gridTemplate = `repeat(${days.length}, minmax(0, 1fr))`;
        headersRow.style.gridTemplateColumns = gridTemplate;
        stripRow.style.gridTemplateColumns = gridTemplate;
        colsGrid.style.gridTemplateColumns = gridTemplate;

        headersRow.innerHTML = '';
        stripRow.innerHTML = '';
        colsGrid.innerHTML = '';

        const visibleResenhas = focused
            ? [focused]
            : getVisibleResenhas();

        const hasAnyPeriodInView = days.some(d => {
            const ds = toDateStr(d);
            return visibleResenhas.some(r => getResenhaWindowForDate(r, ds));
        });
        stripRow.style.display = hasAnyPeriodInView ? 'grid' : 'none';

        days.forEach(dayDate => {
            const dStr = toDateStr(dayDate);
            const isToday = dStr === todayStr;

            // 1. Cabeçalho do Dia
            const hCell = document.createElement('div');
            hCell.className = 'day-col-header' + (isToday ? ' is-today' : '');
            const monthSuffix = (days.length > 1 && (dayDate.getDate() === 1 || focused))
                ? ` ${MONTHS_SHORT_PT[dayDate.getMonth()]}`
                : '';
            hCell.innerHTML = `
                <div class="day-dow">${DOW_SHORT_PT[dayDate.getDay()]}${monthSuffix}</div>
                <div class="day-num">${dayDate.getDate()}</div>
            `;
            hCell.title = 'Clique para ver este dia isolado';
            hCell.addEventListener('click', () => {
                ui.cursorDate = startOfDay(dayDate);
                ui.view = ui.view === 'day' ? 'week' : 'day';
                renderAll();
            });
            headersRow.appendChild(hCell);

            // 2. Faixa Superior de Resenhas Ativas no Dia
            const sCell = document.createElement('div');
            sCell.className = 'resenha-strip-cell';
            const dayResenhas = visibleResenhas.filter(r => getResenhaWindowForDate(r, dStr));
            dayResenhas.forEach(r => {
                const win = getResenhaWindowForDate(r, dStr);
                const pill = document.createElement('div');
                pill.className = 'resenha-pill';
                pill.style.background = r.color || '#CE1522';
                pill.style.borderColor = '#000000';
                const timeBadge = `${minutesToTimeStr(win.startMin)}–${minutesToTimeStr(win.endMin)}`;
                pill.innerHTML = `
                    <span title="${escapeHtml(r.title)} (${timeBadge})">${escapeHtml(r.title)} • ${timeBadge}</span>
                    ${!focused ? `<button type="button" class="resenha-pill-focus-btn" data-focus-id="${escapeHtml(r.id)}">Focar</button>` : ''}
                `;
                pill.addEventListener('click', (e) => {
                    if (e.target.dataset.focusId) {
                        e.stopPropagation();
                        enterFocusMode(e.target.dataset.focusId);
                        return;
                    }
                    openResenhaModal(r.id);
                });
                sCell.appendChild(pill);
            });
            stripRow.appendChild(sCell);

            // 3. Coluna Horária do Dia
            const col = document.createElement('div');
            col.className = 'day-column';
            col.dataset.date = dStr;

            // Em Modo Foco: hachura nas horas fora da janela da Resenha
            if (focused) {
                const win = getResenhaWindowForDate(focused, dStr);
                if (win) {
                    if (win.startMin > 0) {
                        const topBlock = document.createElement('div');
                        topBlock.className = 'out-of-window-block';
                        topBlock.style.top = '0px';
                        topBlock.style.height = `${(win.startMin / 60) * HOUR_HEIGHT}px`;
                        col.appendChild(topBlock);
                    }
                    if (win.endMin < 1440) {
                        const botBlock = document.createElement('div');
                        botBlock.className = 'out-of-window-block';
                        botBlock.style.top = `${(win.endMin / 60) * HOUR_HEIGHT}px`;
                        botBlock.style.height = `${((1440 - win.endMin) / 60) * HOUR_HEIGHT}px`;
                        col.appendChild(botBlock);
                    }
                }
            }

            // Janela visual das Resenhas na grade horária
            dayResenhas.forEach(r => {
                const win = getResenhaWindowForDate(r, dStr);
                if (!win) return;
                const backdrop = document.createElement('div');
                backdrop.className = 'resenha-window-backdrop';
                backdrop.style.setProperty('--resenha-color', r.color || '#CE1522');
                backdrop.style.setProperty('--resenha-tint', hexToRgba(r.color || '#CE1522', focused ? 0.04 : 0.07));
                backdrop.style.top = `${(win.startMin / 60) * HOUR_HEIGHT}px`;
                backdrop.style.height = `${((win.endMin - win.startMin) / 60) * HOUR_HEIGHT}px`;

                const tag = document.createElement('span');
                tag.className = 'resenha-window-tag';
                tag.textContent = r.title;
                tag.title = `${r.title} (${minutesToTimeStr(win.startMin)}–${minutesToTimeStr(win.endMin)})`;
                tag.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    if (focused) openResenhaModal(r.id);
                    else enterFocusMode(r.id);
                });
                backdrop.appendChild(tag);
                col.appendChild(backdrop);
            });

            // Linha de hora atual
            if (isToday) {
                const now = new Date();
                const nowMin = now.getHours() * 60 + now.getMinutes();
                const nowLine = document.createElement('div');
                nowLine.className = 'now-indicator';
                nowLine.style.top = `${(nowMin / 60) * HOUR_HEIGHT}px`;
                col.appendChild(nowLine);
            }

            // Eventos / Atividades agendadas neste dia
            const dayIdeas = state.ideas.filter(idea => {
                if (idea.scheduledDate !== dStr || !idea.startTime) return false;
                if (focused && idea.resenhaId && idea.resenhaId !== focused.id) {
                    // Em modo foco, mostra as atividades do período focado + atividades gerais que caem naquele dia
                    return false;
                }
                return true;
            }).map(idea => {
                const sMin = timeStrToMinutes(idea.startTime);
                const eMin = idea.endTime ? timeStrToMinutes(idea.endTime) : Math.min(1440, sMin + (Number(idea.durationMinutes) || 60));
                return {
                    idea,
                    _startMin: sMin,
                    _endMin: Math.max(sMin + 15, eMin)
                };
            });

            const positioned = computeOverlapColumns(dayIdeas);
            positioned.forEach(item => {
                const el = createTimelineEventElement(item.idea, item._startMin, item._endMin, item._colIndex, item._totalCols);
                col.appendChild(el);
            });

            // Eventos de Drop da gaveta de atividades e Drag-to-Create em espaço vazio
            attachColumnInteractions(col, dStr);
            colsGrid.appendChild(col);
        });

        if (!ui.hasAutoScrolled) {
            ui.hasAutoScrolled = true;
            if (focused) {
                const s = parseLocalDateTime(focused.startDateTime);
                scrollToHour(Math.max(0, s.getHours() - 1));
            } else {
                scrollToHour(8);
            }
        }
    }

    function scrollToHour(hour) {
        const scroller = document.getElementById('timeGridScroll');
        if (!scroller) return;
        requestAnimationFrame(() => {
            scroller.scrollTop = Math.max(0, hour * HOUR_HEIGHT - 16);
        });
    }

    function getIdeaAccentColor(idea) {
        if (idea.resenhaId) {
            const parent = state.resenhas.find(r => r.id === idea.resenhaId);
            if (parent && parent.color) return parent.color;
        }
        return CATEGORY_COLORS[idea.category] || ui.userAccent || '#CE1522';
    }

    function createTimelineEventElement(idea, startMin, endMin, colIndex, totalCols) {
        const el = document.createElement('div');
        el.className = 'cal-event';
        el.dataset.ideaId = idea.id;

        const topPx = (startMin / 60) * HOUR_HEIGHT;
        const heightPx = Math.max(22, ((endMin - startMin) / 60) * HOUR_HEIGHT);
        const widthPct = 94 / totalCols;
        const leftPct = 3 + colIndex * widthPct;

        el.style.top = `${topPx}px`;
        el.style.height = `${heightPx}px`;
        el.style.left = `${leftPct}%`;
        el.style.width = `calc(${widthPct}% - 3px)`;
        el.style.setProperty('--event-color', getIdeaAccentColor(idea));

        el.innerHTML = `
            <div class="cal-resize-handle top" data-resize="top" title="Ajustar início"></div>
            <div class="cal-event-header">
                <span class="cal-event-time">${minutesToTimeStr(startMin)} – ${minutesToTimeStr(endMin)}</span>
                <button type="button" class="cal-event-unschedule" title="Remover do horário">&times;</button>
            </div>
            <div class="cal-event-title">${escapeHtml(idea.title)}</div>
            <div class="cal-resize-handle bottom" data-resize="bottom" title="Ajustar duração"></div>
        `;

        // Botão devolver ao banco
        el.querySelector('.cal-event-unschedule').addEventListener('pointerdown', e => e.stopPropagation());
        el.querySelector('.cal-event-unschedule').addEventListener('click', e => {
            e.stopPropagation();
            unscheduleIdea(idea.id);
        });

        // Mover ou Redimensionar via Pointer Events
        el.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            const resizeDir = e.target.dataset.resize || null;
            startEventPointerInteraction(e, el, idea, startMin, endMin, resizeDir);
        });

        return el;
    }

    // ======================================================================
    // INTERAÇÕES NA GRADE: MOVER, REDIMENSIONAR, DROP DO BANCO E CRIAR ARRASTANDO
    // ======================================================================

    function startEventPointerInteraction(downEv, eventEl, idea, origStartMin, origEndMin, resizeDir) {
        const scroller = document.getElementById('timeGridScroll');
        const startClientX = downEv.clientX;
        const startClientY = downEv.clientY;
        const startScrollTop = scroller.scrollTop;
        const duration = origEndMin - origStartMin;

        let moved = false;
        let currentTargetDate = idea.scheduledDate;
        let newStart = origStartMin;
        let newEnd = origEndMin;
        let ghost = null;

        function onMove(ev) {
            const dx = ev.clientX - startClientX;
            const dy = (ev.clientY - startClientY) + (scroller.scrollTop - startScrollTop);
            if (!moved && Math.hypot(dx, dy) < 5) return;

            if (!moved) {
                moved = true;
                eventEl.classList.add('dragging');
            }

            const deltaMins = snapMinutes((dy / HOUR_HEIGHT) * 60);

            if (resizeDir === 'bottom') {
                newStart = origStartMin;
                newEnd = Math.max(origStartMin + 15, Math.min(1440, origEndMin + deltaMins));
                eventEl.style.height = `${((newEnd - newStart) / 60) * HOUR_HEIGHT}px`;
                const tLabel = eventEl.querySelector('.cal-event-time');
                if (tLabel) tLabel.textContent = `${minutesToTimeStr(newStart)} – ${minutesToTimeStr(newEnd)}`;
            } else if (resizeDir === 'top') {
                newEnd = origEndMin;
                newStart = Math.max(0, Math.min(origEndMin - 15, origStartMin + deltaMins));
                eventEl.style.top = `${(newStart / 60) * HOUR_HEIGHT}px`;
                eventEl.style.height = `${((newEnd - newStart) / 60) * HOUR_HEIGHT}px`;
                const tLabel = eventEl.querySelector('.cal-event-time');
                if (tLabel) tLabel.textContent = `${minutesToTimeStr(newStart)} – ${minutesToTimeStr(newEnd)}`;
            } else {
                // Movendo para outro horário ou outra coluna de dia
                newStart = Math.max(0, Math.min(1440 - duration, origStartMin + deltaMins));
                newEnd = newStart + duration;

                const hoveredCol = findDayColumnAtPoint(ev.clientX, ev.clientY);
                if (hoveredCol) {
                    currentTargetDate = hoveredCol.dataset.date;
                    if (!ghost) {
                        ghost = document.createElement('div');
                        ghost.className = 'slot-ghost';
                    }
                    if (ghost.parentElement !== hoveredCol) {
                        hoveredCol.appendChild(ghost);
                    }
                    ghost.style.top = `${(newStart / 60) * HOUR_HEIGHT}px`;
                    ghost.style.height = `${((newEnd - newStart) / 60) * HOUR_HEIGHT}px`;
                    ghost.textContent = `${minutesToTimeStr(newStart)} – ${minutesToTimeStr(newEnd)} • ${idea.title}`;
                }
            }
        }

        function onUp() {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            eventEl.classList.remove('dragging');
            if (ghost) ghost.remove();

            if (!moved) {
                openIdeaModal(idea.id);
                return;
            }

            idea.scheduledDate = currentTargetDate;
            idea.startTime = minutesToTimeStr(newStart);
            idea.endTime = minutesToTimeStr(newEnd);
            idea.durationMinutes = newEnd - newStart;
            idea.updatedAt = Date.now();
            commitState();
        }

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    }

    function findDayColumnAtPoint(clientX, clientY) {
        const cols = document.querySelectorAll('.day-column');
        for (const col of cols) {
            const rect = col.getBoundingClientRect();
            if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top - 40 && clientY <= rect.bottom + 40) {
                return col;
            }
        }
        return null;
    }

    function clientYToColumnMinutes(col, clientY) {
        const rect = col.getBoundingClientRect();
        const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
        return snapMinutes((relY / HOUR_HEIGHT) * 60);
    }

    function attachColumnInteractions(col, dateStr) {
        let dropGhost = null;

        // 1. HTML5 Drag & Drop vindo da gaveta de Atividades
        col.addEventListener('dragover', (e) => {
            const draggedIdeaId = window.__draggingIdeaId;
            if (!draggedIdeaId) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            col.classList.add('drag-target-active');

            const idea = state.ideas.find(i => i.id === draggedIdeaId);
            const dur = idea ? (Number(idea.durationMinutes) || 90) : 90;
            const startMin = Math.max(0, Math.min(1440 - dur, clientYToColumnMinutes(col, e.clientY)));
            const endMin = startMin + dur;

            if (!dropGhost) {
                dropGhost = document.createElement('div');
                dropGhost.className = 'slot-ghost';
                col.appendChild(dropGhost);
            }
            dropGhost.style.top = `${(startMin / 60) * HOUR_HEIGHT}px`;
            dropGhost.style.height = `${(dur / 60) * HOUR_HEIGHT}px`;
            dropGhost.textContent = `${minutesToTimeStr(startMin)} – ${minutesToTimeStr(endMin)} • ${idea ? idea.title : 'Agendar'}`;
        });

        col.addEventListener('dragleave', (e) => {
            if (!col.contains(e.relatedTarget)) {
                col.classList.remove('drag-target-active');
                if (dropGhost) {
                    dropGhost.remove();
                    dropGhost = null;
                }
            }
        });

        col.addEventListener('drop', (e) => {
            e.preventDefault();
            col.classList.remove('drag-target-active');
            if (dropGhost) {
                dropGhost.remove();
                dropGhost = null;
            }
            const ideaId = window.__draggingIdeaId || e.dataTransfer.getData('text/plain');
            window.__draggingIdeaId = null;
            const idea = state.ideas.find(i => i.id === ideaId);
            if (!idea) return;

            const dur = Number(idea.durationMinutes) || 90;
            const startMin = Math.max(0, Math.min(1440 - dur, clientYToColumnMinutes(col, e.clientY)));
            const endMin = startMin + dur;

            idea.scheduledDate = dateStr;
            idea.startTime = minutesToTimeStr(startMin);
            idea.endTime = minutesToTimeStr(endMin);
            // Se estiver em Modo Foco e a ideia era geral, vincula opcionalmente ou mantém
            const focused = getFocusedResenha();
            if (focused && !idea.resenhaId) {
                idea.resenhaId = focused.id;
            }
            idea.updatedAt = Date.now();
            commitState();
            showToast(`"${idea.title}" agendado para ${minutesToTimeStr(startMin)}–${minutesToTimeStr(endMin)}!`);
        });

        // 2. Arrastar em espaço vazio da coluna para selecionar intervalo e criar/aplicar
        col.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (e.target.closest('.cal-event') || e.target.closest('.resenha-window-tag')) return;

            const anchorMin = clientYToColumnMinutes(col, e.clientY);
            let curStart = anchorMin;
            let curEnd = Math.min(1440, anchorMin + 60);
            let draggingSlot = false;

            const ghost = document.createElement('div');
            ghost.className = 'slot-ghost';

            function onMove(ev) {
                if (!draggingSlot && Math.abs(ev.clientY - e.clientY) > 5) {
                    draggingSlot = true;
                    col.appendChild(ghost);
                }
                if (!draggingSlot) return;
                const m = clientYToColumnMinutes(col, ev.clientY);
                curStart = Math.min(anchorMin, m);
                curEnd = Math.max(anchorMin + 15, Math.max(anchorMin, m));
                ghost.style.top = `${(curStart / 60) * HOUR_HEIGHT}px`;
                ghost.style.height = `${((curEnd - curStart) / 60) * HOUR_HEIGHT}px`;
                ghost.textContent = `${minutesToTimeStr(curStart)} – ${minutesToTimeStr(curEnd)}`;
            }

            function onUp() {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                ghost.remove();
                openSlotActionModal(dateStr, curStart, curEnd);
            }

            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });
    }

    function unscheduleIdea(ideaId) {
        const idea = state.ideas.find(i => i.id === ideaId);
        if (!idea) return;
        idea.scheduledDate = null;
        idea.startTime = null;
        idea.endTime = null;
        idea.updatedAt = Date.now();
        commitState();
        showToast(`"${idea.title}" movido para Pendentes.`);
    }

    // ======================================================================
    // VISÃO MENSAL (MONTH VIEW)
    // ======================================================================

    function renderMonthView() {
        const grid = document.getElementById('monthCellsGrid');
        grid.innerHTML = '';

        const firstOfMonth = new Date(ui.cursorDate.getFullYear(), ui.cursorDate.getMonth(), 1);
        const startGrid = addDays(firstOfMonth, -firstOfMonth.getDay());
        const todayStr = toDateStr(new Date());

        for (let i = 0; i < 42; i++) {
            const cellDate = addDays(startGrid, i);
            const dStr = toDateStr(cellDate);
            const cell = document.createElement('div');
            cell.className = 'month-cell';
            if (cellDate.getMonth() !== firstOfMonth.getMonth()) cell.classList.add('other-month');
            if (dStr === todayStr) cell.classList.add('is-today');

            cell.innerHTML = `
                <div class="month-cell-top">
                    <span class="month-day-num" title="Abrir este dia">${cellDate.getDate()}</span>
                </div>
            `;

            cell.querySelector('.month-day-num').addEventListener('click', (e) => {
                e.stopPropagation();
                ui.cursorDate = startOfDay(cellDate);
                ui.view = 'day';
                renderAll();
            });

            // Resenhas visíveis no dia
            getVisibleResenhas().filter(r => getResenhaWindowForDate(r, dStr)).forEach(r => {
                const tag = document.createElement('div');
                tag.className = 'month-item is-resenha';
                tag.style.setProperty('--item-color', r.color || '#CE1522');
                tag.textContent = r.title;
                tag.title = 'Clique para Focar nesta Resenha';
                tag.addEventListener('click', (e) => {
                    e.stopPropagation();
                    enterFocusMode(r.id);
                });
                cell.appendChild(tag);
            });

            // Sub-resenhas agendadas no dia
            state.ideas
                .filter(id => id.scheduledDate === dStr)
                .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''))
                .forEach(idea => {
                    const item = document.createElement('div');
                    item.className = 'month-item';
                    item.style.setProperty('--item-color', getIdeaAccentColor(idea));
                    item.textContent = `${idea.startTime || ''} ${idea.title}`;
                    item.addEventListener('click', (e) => {
                        e.stopPropagation();
                        openIdeaModal(idea.id);
                    });
                    cell.appendChild(item);
                });

            // Clique em célula vazia abre escolha de horário padrão (14:00–16:00)
            cell.addEventListener('click', () => {
                openSlotActionModal(dStr, 14 * 60, 16 * 60);
            });

            // Suporte a Drop da gaveta de Atividades no dia do mês
            cell.addEventListener('dragover', (e) => {
                if (!window.__draggingIdeaId) return;
                e.preventDefault();
                cell.classList.add('drag-over');
            });
            cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
            cell.addEventListener('drop', (e) => {
                e.preventDefault();
                cell.classList.remove('drag-over');
                const ideaId = window.__draggingIdeaId || e.dataTransfer.getData('text/plain');
                window.__draggingIdeaId = null;
                const idea = state.ideas.find(x => x.id === ideaId);
                if (!idea) return;
                const dur = Number(idea.durationMinutes) || 90;
                const dayRes = getVisibleResenhas().find(r => getResenhaWindowForDate(r, dStr));
                const win = dayRes ? getResenhaWindowForDate(dayRes, dStr) : null;
                const startMin = win ? win.startMin : 14 * 60;
                const endMin = Math.min(1440, startMin + dur);

                idea.scheduledDate = dStr;
                idea.startTime = minutesToTimeStr(startMin);
                idea.endTime = minutesToTimeStr(endMin);
                idea.updatedAt = Date.now();
                commitState();
                showToast(`"${idea.title}" agendado em ${pad2(cellDate.getDate())}/${pad2(cellDate.getMonth() + 1)} às ${idea.startTime}!`);
            });

            grid.appendChild(cell);
        }
    }

    // ======================================================================
    // GAVETA DIREITA: ATIVIDADES (CARDS ARRASTÁVEIS)
    // ======================================================================

    function renderDrawerControlsAndList() {
        const select = document.getElementById('drawerResenhaFilter');
        const prevVal = ui.drawerFilterResenha;

        select.innerHTML = `
            <option value="ALL">Todos os períodos</option>
            <option value="NONE">Sem período</option>
        `;
        state.resenhas.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.title;
            select.appendChild(opt);
        });

        if ([...select.options].some(o => o.value === prevVal)) {
            select.value = prevVal;
        } else {
            ui.drawerFilterResenha = 'ALL';
            select.value = 'ALL';
        }

        document.querySelectorAll('#drawerStatusTabs .drawer-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === ui.drawerTab);
        });

        // Contador de atividades não agendadas
        const unscheduledTotal = state.ideas.filter(i => !i.scheduledDate).length;
        document.getElementById('drawerToggleLabel').textContent = `Atividades (${unscheduledTotal})`;

        const query = ui.drawerSearch.trim().toLowerCase();
        const filtered = state.ideas.filter(idea => {
            if (ui.drawerFilterResenha === 'NONE' && idea.resenhaId) return false;
            if (ui.drawerFilterResenha !== 'ALL' && ui.drawerFilterResenha !== 'NONE') {
                // No filtro de um Período, exibe as atividades dele + atividades gerais sem vínculo
                if (idea.resenhaId && idea.resenhaId !== ui.drawerFilterResenha) return false;
            }
            if (ui.drawerTab === 'unscheduled' && idea.scheduledDate) return false;
            if (ui.drawerTab === 'starred' && !idea.starred) return false;

            if (query) {
                const hay = `${idea.title} ${idea.description || ''} ${idea.location || ''} ${idea.category || ''}`.toLowerCase();
                if (!hay.includes(query)) return false;
            }
            return true;
        }).sort((a, b) => {
            if (Boolean(b.starred) !== Boolean(a.starred)) return b.starred ? 1 : -1;
            return (b.updatedAt || 0) - (a.updatedAt || 0);
        });

        const listEl = document.getElementById('ideasList');
        listEl.innerHTML = '';

        if (!filtered.length) {
            listEl.innerHTML = `<div class="empty-state-box">Nenhuma atividade.</div>`;
            return;
        }

        filtered.forEach(idea => {
            listEl.appendChild(createIdeaDrawerCard(idea));
        });
    }

    function createIdeaDrawerCard(idea) {
        const card = document.createElement('article');
        card.className = 'idea-card' + (idea.scheduledDate ? ' is-scheduled' : '');
        card.draggable = true;

        card.addEventListener('dragstart', (e) => {
            window.__draggingIdeaId = idea.id;
            e.dataTransfer.setData('text/plain', idea.id);
            e.dataTransfer.effectAllowed = 'move';
        });
        card.addEventListener('dragend', () => {
            window.__draggingIdeaId = null;
        });

        const accent = getIdeaAccentColor(idea);
        const links = Array.isArray(idea.links) ? idea.links.filter(l => l && l.url) : [];
        const metaItems = [];
        if (idea.location) metaItems.push(escapeHtml(idea.location));
        if (idea.cost) metaItems.push(escapeHtml(idea.cost));

        const isLongDesc = (idea.description || '').length > 100;

        card.innerHTML = `
            <div class="idea-drag-bar" title="Arraste para a grade">
                <span class="idea-cat-badge">
                    <span class="idea-cat-dot" style="background:${escapeHtml(accent)};"></span>
                    <span>&#8942;&#8942; ${escapeHtml(idea.category || 'Atividade')}</span>
                </span>
                <button type="button" class="idea-star-btn ${idea.starred ? 'starred' : ''}" title="Favorito">&#9733;</button>
            </div>
            <div class="idea-body" style="cursor:pointer;">
                <div class="idea-title-row">
                    <h3 class="idea-title">${escapeHtml(idea.title)}</h3>
                    <span class="idea-duration-tag">${formatDuration(idea.durationMinutes)}</span>
                </div>
                ${metaItems.length ? `<div class="idea-meta-line">${metaItems.join(' &bull; ')}</div>` : ''}
                ${idea.description ? `
                    <div class="desc-wrap">
                        <p class="desc-text ${isLongDesc ? 'collapsed' : ''}">${escapeHtml(idea.description)}</p>
                        ${isLongDesc ? `<button type="button" class="btn-expand" data-action="expand">+ Mais</button>` : ''}
                    </div>
                ` : ''}
                ${links.length ? `
                    <div class="idea-links">
                        ${links.map(l => `<a class="link-chip" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">&#8599; ${escapeHtml(l.label || 'Link')}</a>`).join('')}
                    </div>
                ` : ''}
                ${idea.scheduledDate ? `
                    <div class="idea-scheduled-banner">
                        <span>${idea.scheduledDate.split('-').reverse().slice(0, 2).join('/')} • ${idea.startTime}–${idea.endTime}</span>
                        <button type="button" class="btn-expand" data-action="unschedule">Remover</button>
                    </div>
                ` : ''}
                <div class="idea-actions">
                    <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-action="schedule">
                        ${idea.scheduledDate ? 'Reagendar' : 'Agendar'}
                    </button>
                </div>
            </div>
        `;

        card.querySelector('.idea-star-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            idea.starred = !idea.starred;
            idea.updatedAt = Date.now();
            commitState();
        });

        card.querySelector('.idea-body').addEventListener('click', (e) => {
            if (e.target.closest('a') || e.target.closest('button')) return;
            openIdeaModal(idea.id);
        });

        const expandBtn = card.querySelector('[data-action="expand"]');
        if (expandBtn) {
            expandBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const collapsed = expandBtn.previousElementSibling.classList.toggle('collapsed');
                expandBtn.textContent = collapsed ? '+ Mais' : '− Menos';
            });
        }

        const unschedBtn = card.querySelector('[data-action="unschedule"]');
        if (unschedBtn) {
            unschedBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                unscheduleIdea(idea.id);
            });
        }

        card.querySelector('[data-action="schedule"]').addEventListener('click', (e) => {
            e.stopPropagation();
            openIdeaModal(idea.id, { forceScheduleOpen: true });
        });

        return card;
    }

    // ======================================================================
    // CAMPOS DE LINKS DINÂMICOS
    // ======================================================================

    function addDynamicLinkRow(containerId, label = '', url = '') {
        const list = document.getElementById(containerId);
        const row = document.createElement('div');
        row.className = 'dynamic-link-row';
        row.innerHTML = `
            <input type="text" class="lnk-label" placeholder="Rótulo (ex: Instagram)" value="${escapeHtml(label)}">
            <input type="url" class="lnk-url" placeholder="https://..." value="${escapeHtml(url)}">
            <button type="button" class="btn-dynamics btn-dynamics-sm" title="Remover link">&times;</button>
        `;
        row.querySelector('button').addEventListener('click', () => row.remove());
        list.appendChild(row);
    }

    function collectDynamicLinks(containerId) {
        const rows = document.querySelectorAll(`#${containerId} .dynamic-link-row`);
        const out = [];
        rows.forEach(r => {
            const label = r.querySelector('.lnk-label').value.trim();
            let url = r.querySelector('.lnk-url').value.trim();
            if (!url) return;
            if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
            out.push({ label: label || 'Link', url });
        });
        return out;
    }

    // ======================================================================
    // MODAIS: PERÍODO, ATIVIDADE E HORÁRIO
    // ======================================================================

    function openModal(id) {
        document.getElementById('mobileFabMenu')?.classList.remove('open');
        document.getElementById(id).classList.add('open');
    }

    function closeAllModals() {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('open'));
    }

    function renderColorSwatches(selectedColor) {
        const wrap = document.getElementById('resenhaColorSwatches');
        const hidden = document.getElementById('resenhaColor');
        const palette = generateHarmoniousPalette(ui.userAccent);
        const chosen = (selectedColor || palette[0].hex).toUpperCase();
        hidden.value = chosen;
        wrap.innerHTML = '';
        palette.forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'color-choice' + (item.hex === chosen ? ' selected' : '');
            btn.style.background = item.hex;
            btn.title = `${item.label} (${item.hex})`;
            btn.addEventListener('click', () => renderColorSwatches(item.hex));
            wrap.appendChild(btn);
        });
    }

    function openResenhaModal(resenhaId = null, prefillRange = null) {
        const existing = resenhaId ? state.resenhas.find(r => r.id === resenhaId) : null;
        document.getElementById('resenhaModalTitle').textContent = existing ? 'Editar Período' : 'Novo Período';
        document.getElementById('resenhaId').value = existing ? existing.id : '';
        document.getElementById('resenhaTitle').value = existing ? existing.title : '';
        document.getElementById('resenhaLocation').value = existing ? (existing.location || '') : '';
        document.getElementById('resenhaAlbumUrl').value = existing ? (existing.albumUrl || '') : '';
        document.getElementById('resenhaDesc').value = existing ? (existing.description || '') : '';

        if (existing) {
            document.getElementById('resenhaStart').value = existing.startDateTime;
            document.getElementById('resenhaEnd').value = existing.endDateTime;
        } else if (prefillRange) {
            document.getElementById('resenhaStart').value = `${prefillRange.dateStr}T${minutesToTimeStr(prefillRange.startMin)}`;
            document.getElementById('resenhaEnd').value = `${prefillRange.dateStr}T${minutesToTimeStr(prefillRange.endMin)}`;
        } else {
            const base = startOfDay(ui.cursorDate);
            const s = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0);
            const e = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 22, 0);
            document.getElementById('resenhaStart').value = toDateTimeLocalValue(s);
            document.getElementById('resenhaEnd').value = toDateTimeLocalValue(e);
        }

        renderColorSwatches(existing ? (existing.color || ui.userAccent) : ui.userAccent);

        const linksList = document.getElementById('resenhaLinksList');
        linksList.innerHTML = '';
        (existing?.links || []).forEach(l => addDynamicLinkRow('resenhaLinksList', l.label, l.url));

        const isOwner = !existing || !window.CronogramaSync || window.CronogramaSync.isPeriodOwner(existing.id);

        // Grupos concatenáveis no Período
        const groupsListEl = document.getElementById('resenhaGroupsList');
        groupsListEl.innerHTML = '';
        const groups = window.CronogramaSync && typeof window.CronogramaSync.getGroups === 'function'
            ? window.CronogramaSync.getGroups()
            : [];
        const activeGrpIds = new Set(existing ? getPeriodGroupIds(existing.id) : (ui.activeGroupFilter ? [ui.activeGroupFilter] : []));

        if (!groups.length) {
            groupsListEl.innerHTML = '<span style="font-size:11px; color:var(--color-muted);">Crie grupos em Configurações para vincular aqui.</span>';
        } else {
            groups.forEach(g => {
                const lbl = document.createElement('label');
                lbl.className = 'resenha-group-chip';
                lbl.innerHTML = `
                    <input type="checkbox" data-res-grp="${escapeHtml(g.id)}" ${activeGrpIds.has(g.id) ? 'checked' : ''} ${isOwner ? '' : 'disabled'}>
                    <span>${escapeHtml(g.name)}</span>
                `;
                groupsListEl.appendChild(lbl);
            });
        }

        // Convite direto e convidados do período (após persistido)
        const inviteBox = document.getElementById('resenhaDirectInviteBox');
        const hasPersisted = Boolean(existing && window.CronogramaSync?.hasPersistedPeriod?.(existing.id));
        if (hasPersisted) {
            inviteBox.style.display = 'block';
            document.getElementById('btnRotatePeriodInvite').style.display = isOwner ? 'inline-flex' : 'none';
            renderResenhaGuestsList(existing.id, isOwner);
        } else {
            inviteBox.style.display = 'none';
        }

        document.getElementById('btnDeleteResenha').style.display = (existing && isOwner) ? 'inline-flex' : 'none';
        openModal('resenhaModal');
    }

    function renderResenhaGuestsList(periodId, isOwner) {
        const listEl = document.getElementById('resenhaGuestsList');
        if (!listEl) return;
        const guests = window.CronogramaSync && typeof window.CronogramaSync.getPeriodGuests === 'function'
            ? window.CronogramaSync.getPeriodGuests(periodId)
            : [];
        listEl.innerHTML = '';
        if (!guests.length) {
            listEl.innerHTML = '<span style="font-size:11px; color:var(--color-muted);">Nenhum convidado avulso neste período.</span>';
            return;
        }
        guests.forEach(g => {
            const row = document.createElement('div');
            row.className = 'resenha-guest-row';
            row.innerHTML = `
                <span><strong>${escapeHtml(g.name)}</strong> ${g.email ? `<span style="color:var(--color-muted);">(${escapeHtml(g.email)})</span>` : ''}</span>
                ${isOwner ? `<button type="button" class="btn-dynamics btn-dynamics-sm" data-rem-guest="${escapeHtml(g.userId)}" style="padding:2px 6px; font-size:10px;">Remover</button>` : ''}
            `;
            const remBtn = row.querySelector('[data-rem-guest]');
            if (remBtn) {
                remBtn.addEventListener('click', async () => {
                    const ok = await window.CronogramaSync.removePeriodGuest(periodId, remBtn.dataset.remGuest);
                    if (ok) renderResenhaGuestsList(periodId, isOwner);
                });
            }
            listEl.appendChild(row);
        });
    }

    function openIdeaModal(ideaId = null, opts = {}) {
        const existing = ideaId ? state.ideas.find(i => i.id === ideaId) : null;
        document.getElementById('ideaModalTitle').textContent = existing ? 'Editar Atividade' : 'Nova Atividade';
        document.getElementById('ideaId').value = existing ? existing.id : '';
        document.getElementById('ideaTitle').value = existing ? existing.title : '';
        const catMap = { Date: 'Encontro', Relax: 'Descanso' };
        const normalizedCat = existing ? (catMap[existing.category] || existing.category || 'Gastronomia') : 'Gastronomia';
        document.getElementById('ideaCategory').value = normalizedCat;
        document.getElementById('ideaDuration').value = String(existing ? (existing.durationMinutes || 90) : (opts.durationMinutes || 90));
        document.getElementById('ideaCost').value = existing ? (existing.cost || '') : '';
        document.getElementById('ideaLocation').value = existing ? (existing.location || '') : '';
        document.getElementById('ideaStarred').checked = existing ? Boolean(existing.starred) : false;
        document.getElementById('ideaDesc').value = existing ? (existing.description || '') : '';

        const parentSelect = document.getElementById('ideaResenhaId');
        parentSelect.innerHTML = `<option value="">Nenhum</option>`;
        state.resenhas.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.title;
            parentSelect.appendChild(opt);
        });

        if (existing) {
            parentSelect.value = existing.resenhaId || '';
        } else if (ui.focusedResenhaId) {
            parentSelect.value = ui.focusedResenhaId;
        } else if (ui.drawerFilterResenha !== 'ALL' && ui.drawerFilterResenha !== 'NONE') {
            parentSelect.value = ui.drawerFilterResenha;
        }

        // Campos de agendamento
        const schedCheck = document.getElementById('ideaIsScheduled');
        const schedFields = document.getElementById('ideaScheduleFields');
        const shouldSchedule = Boolean(existing?.scheduledDate || opts.prefillSlot || opts.forceScheduleOpen);
        schedCheck.checked = shouldSchedule;
        schedFields.style.display = shouldSchedule ? 'block' : 'none';

        const focused = getFocusedResenha();
        const defaultDateStr = opts.prefillSlot?.dateStr
            || existing?.scheduledDate
            || (focused ? toDateStr(parseLocalDateTime(focused.startDateTime)) : toDateStr(ui.cursorDate));
        const defaultStartMin = opts.prefillSlot?.startMin != null
            ? opts.prefillSlot.startMin
            : (existing?.startTime ? timeStrToMinutes(existing.startTime) : (focused ? parseLocalDateTime(focused.startDateTime).getHours() * 60 : 15 * 60));
        const dur = Number(document.getElementById('ideaDuration').value) || 90;
        const defaultEndMin = opts.prefillSlot?.endMin != null
            ? opts.prefillSlot.endMin
            : (existing?.endTime ? timeStrToMinutes(existing.endTime) : Math.min(1440, defaultStartMin + dur));

        document.getElementById('ideaDate').value = defaultDateStr;
        document.getElementById('ideaStartTime').value = minutesToTimeStr(defaultStartMin);
        document.getElementById('ideaEndTime').value = minutesToTimeStr(defaultEndMin);

        const linksList = document.getElementById('ideaLinksList');
        linksList.innerHTML = '';
        (existing?.links || []).forEach(l => addDynamicLinkRow('ideaLinksList', l.label, l.url));

        document.getElementById('btnDeleteIdea').style.display = existing ? 'inline-flex' : 'none';
        openModal('ideaModal');
    }

    function openSlotActionModal(dateStr, startMin, endMin) {
        ui.pendingSlot = { dateStr, startMin, endMin };
        const d = parseDateStr(dateStr);
        document.getElementById('slotActionSummary').textContent =
            `${DOW_SHORT_PT[d.getDay()]} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} • ${minutesToTimeStr(startMin)} às ${minutesToTimeStr(endMin)}`;

        const focused = getFocusedResenha();
        const unscheduled = state.ideas.filter(i => {
            if (i.scheduledDate) return false;
            if (focused && i.resenhaId && i.resenhaId !== focused.id) return false;
            return true;
        });

        const section = document.getElementById('slotQuickPickSection');
        const list = document.getElementById('slotQuickPickList');
        list.innerHTML = '';

        if (!unscheduled.length) {
            section.style.display = 'none';
        } else {
            section.style.display = 'block';
            unscheduled.forEach(idea => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'btn-dynamics btn-dynamics-sm';
                btn.style.justifyContent = 'space-between';
                btn.style.width = '100%';
                btn.innerHTML = `
                    <span>${idea.starred ? '&#9733; ' : ''}${escapeHtml(idea.title)}</span>
                    <span style="color:var(--color-muted);">${formatDuration(idea.durationMinutes)}</span>
                `;
                btn.addEventListener('click', () => {
                    idea.scheduledDate = dateStr;
                    idea.startTime = minutesToTimeStr(startMin);
                    const dur = endMin - startMin > 15 ? (endMin - startMin) : (Number(idea.durationMinutes) || 90);
                    idea.endTime = minutesToTimeStr(Math.min(1440, startMin + dur));
                    if (focused && !idea.resenhaId) idea.resenhaId = focused.id;
                    idea.updatedAt = Date.now();
                    closeAllModals();
                    commitState();
                    showToast(`"${idea.title}" aplicado às ${idea.startTime}!`);
                });
                list.appendChild(btn);
            });
        }

        openModal('slotActionModal');
    }

    // ======================================================================
    // BINDINGS DE EVENTOS E FORMULÁRIOS
    // ======================================================================

    function bindEvents() {
        // Fechar modais
        document.querySelectorAll('[data-close-modal]').forEach(el => {
            el.addEventListener('click', closeAllModals);
        });
        document.querySelectorAll('.modal-overlay').forEach(overlay => {
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) closeAllModals();
            });
        });

        // Sidebar & Gaveta toggles
        document.getElementById('btnToggleSidebar').addEventListener('click', () => {
            const sb = document.getElementById('leftSidebar');
            if (window.innerWidth <= 768) sb.classList.toggle('mobile-open');
            else sb.classList.toggle('collapsed');
        });

        const toggleDrawer = () => document.getElementById('ideasDrawer').classList.toggle('collapsed');
        document.getElementById('btnToggleDrawer').addEventListener('click', toggleDrawer);
        document.getElementById('btnCloseDrawer').addEventListener('click', toggleDrawer);

        // Navegação de Módulos ERP (Cronograma / Financeiro / Configurações)
        document.getElementById('navModInicio').addEventListener('click', (e) => {
            e.preventDefault();
            switchErpModule('inicio');
        });
        document.getElementById('navModCronograma').addEventListener('click', (e) => {
            e.preventDefault();
            switchErpModule('cronograma');
        });
        document.getElementById('navModFinanceiro').addEventListener('click', (e) => {
            e.preventDefault();
            switchErpModule('financeiro');
        });
        document.getElementById('navModSettings').addEventListener('click', (e) => {
            e.preventDefault();
            switchErpModule('settings');
        });
        document.getElementById('navUserAccount').addEventListener('click', () => {
            switchErpModule('settings');
        });

        // Mobile bottom bar real + FAB contextual
        document.getElementById('mobileNavInicio').addEventListener('click', () => switchErpModule('inicio'));
        document.getElementById('mobileNavCronograma').addEventListener('click', () => switchErpModule('cronograma'));
        document.getElementById('mobileNavFinanceiro').addEventListener('click', () => switchErpModule('financeiro'));
        document.getElementById('mobileNavSettings').addEventListener('click', () => switchErpModule('settings'));

        const fabBtn = document.getElementById('mobileFabBtn');
        const fabMenu = document.getElementById('mobileFabMenu');
        const fabWrap = document.getElementById('mobileFabWrap');
        fabBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (ui.activeErpModule === 'financeiro') {
                fabMenu.classList.remove('open');
                if (state.resenhas.length && window.RezenhaFinanceiro?.openNewExpense) {
                    window.RezenhaFinanceiro.openNewExpense();
                } else {
                    openResenhaModal();
                }
                return;
            }
            document.getElementById('mobileFabExpense').style.display = state.resenhas.length ? 'block' : 'none';
            fabMenu.classList.toggle('open');
        });
        document.getElementById('mobileFabPeriod').addEventListener('click', () => {
            fabMenu.classList.remove('open');
            openResenhaModal();
        });
        document.getElementById('mobileFabIdea').addEventListener('click', () => {
            fabMenu.classList.remove('open');
            openIdeaModal();
        });
        document.getElementById('mobileFabExpense').addEventListener('click', () => {
            fabMenu.classList.remove('open');
            if (window.RezenhaFinanceiro?.openNewExpense) window.RezenhaFinanceiro.openNewExpense();
        });
        document.addEventListener('click', (e) => {
            if (fabMenu.classList.contains('open') && !fabWrap.contains(e.target)) {
                fabMenu.classList.remove('open');
            }
        });

        // Navegação Hoje / Anterior / Próximo
        document.getElementById('btnToday').addEventListener('click', () => {
            if (ui.focusedResenhaId) exitFocusMode();
            const now = startOfDay(new Date());
            ui.cursorDate = now;
            renderAll();
            scrollToHour(Math.max(0, new Date().getHours() - 1));
        });

        document.getElementById('btnPrevPeriod').addEventListener('click', () => navigatePeriod(-1));
        document.getElementById('btnNextPeriod').addEventListener('click', () => navigatePeriod(1));

        // Filtro por Grupo e Seletor de Período em Foco na subbar do Cronograma
        document.getElementById('toolbarGroupFilter').addEventListener('change', (e) => {
            ui.activeGroupFilter = e.target.value;
            if (ui.focusedResenhaId && !getVisibleResenhas().some(r => r.id === ui.focusedResenhaId)) {
                ui.focusedResenhaId = null;
            }
            renderAll();
        });

        document.getElementById('toolbarPeriodSelect').addEventListener('change', (e) => {
            const val = e.target.value;
            if (!val) exitFocusMode();
            else enterFocusMode(val);
        });

        // Seletor Dia / Semana / Mês
        document.querySelectorAll('#viewSwitcher button').forEach(btn => {
            btn.addEventListener('click', () => {
                ui.view = btn.dataset.view;
                renderAll();
            });
        });

        // Cor de destaque individual do usuário (exclusivamente em Configurações)
        document.querySelectorAll('#moduleSettings [data-accent]').forEach(dot => {
            dot.addEventListener('click', () => {
                setPersonalAccent(dot.dataset.accent, true);
            });
        });
        let colorDebounce = null;
        document.getElementById('accentColorPicker').addEventListener('input', (e) => {
            applyAccentVisual(e.target.value);
            localStorage.setItem(USER_ACCENT_KEY, e.target.value.toUpperCase());
            if (colorDebounce) clearTimeout(colorDebounce);
            colorDebounce = setTimeout(() => {
                setPersonalAccent(e.target.value, true);
            }, 400);
        });

        // Botões de criação e foco
        document.getElementById('btnNewResenha').addEventListener('click', () => openResenhaModal());
        document.getElementById('btnNewIdeaSidebar').addEventListener('click', () => openIdeaModal());
        document.getElementById('btnNewIdeaDrawer').addEventListener('click', () => openIdeaModal());
        document.getElementById('btnExitFocus').addEventListener('click', exitFocusMode);
        document.getElementById('btnEditFocusedResenha').addEventListener('click', () => {
            if (ui.focusedResenhaId) openResenhaModal(ui.focusedResenhaId);
        });

        // Controles da Gaveta
        document.getElementById('drawerResenhaFilter').addEventListener('change', (e) => {
            ui.drawerFilterResenha = e.target.value;
            renderDrawerControlsAndList();
        });
        document.querySelectorAll('#drawerStatusTabs .drawer-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                ui.drawerTab = btn.dataset.tab;
                renderDrawerControlsAndList();
            });
        });
        document.getElementById('drawerSearchInput').addEventListener('input', (e) => {
            ui.drawerSearch = e.target.value;
            renderDrawerControlsAndList();
        });

        // Modal de ação rápida em slot selecionado
        document.getElementById('btnSlotNewIdea').addEventListener('click', () => {
            const slot = ui.pendingSlot;
            closeAllModals();
            openIdeaModal(null, {
                prefillSlot: slot,
                durationMinutes: slot ? Math.max(30, slot.endMin - slot.startMin) : 90
            });
        });
        document.getElementById('btnSlotNewResenha').addEventListener('click', () => {
            const slot = ui.pendingSlot;
            closeAllModals();
            openResenhaModal(null, slot);
        });

        // Links nos Modais & Convite de Período
        document.getElementById('btnAddResenhaLink').addEventListener('click', () => addDynamicLinkRow('resenhaLinksList'));
        document.getElementById('btnAddIdeaLink').addEventListener('click', () => addDynamicLinkRow('ideaLinksList'));
        document.getElementById('btnCopyPeriodInvite').addEventListener('click', () => {
            const pid = document.getElementById('resenhaId').value;
            if (pid && window.CronogramaSync) window.CronogramaSync.copyPeriodInviteLink(pid);
        });
        document.getElementById('btnRotatePeriodInvite').addEventListener('click', () => {
            const pid = document.getElementById('resenhaId').value;
            if (pid && window.CronogramaSync) window.CronogramaSync.rotatePeriodInviteLink(pid);
        });

        document.getElementById('ideaIsScheduled').addEventListener('change', (e) => {
            document.getElementById('ideaScheduleFields').style.display = e.target.checked ? 'block' : 'none';
        });

        // Quando muda duração ou hora de início no modal, ajusta hora fim automaticamente
        document.getElementById('ideaDuration').addEventListener('change', syncModalEndTimeFromDuration);
        document.getElementById('ideaStartTime').addEventListener('change', syncModalEndTimeFromDuration);

        // Salvar Resenha Principal
        let focusAfterSave = false;
        document.querySelectorAll('#resenhaForm button[type="submit"]').forEach(btn => {
            btn.addEventListener('click', () => {
                focusAfterSave = btn.dataset.focusAfter === 'true';
            });
        });

        document.getElementById('resenhaForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const id = document.getElementById('resenhaId').value || uid('res');
            const startVal = document.getElementById('resenhaStart').value;
            const endVal = document.getElementById('resenhaEnd').value;

            if (parseLocalDateTime(endVal) <= parseLocalDateTime(startVal)) {
                showToast('A data/hora de fim precisa ser posterior ao início.');
                return;
            }

            let albumUrl = document.getElementById('resenhaAlbumUrl').value.trim();
            if (albumUrl && !/^https?:\/\//i.test(albumUrl)) albumUrl = 'https://' + albumUrl;

            const existingRes = state.resenhas.find(r => r.id === id);
            const selectedGroupIds = Array.from(document.querySelectorAll('#resenhaGroupsList input[data-res-grp]:checked'))
                .map(el => el.dataset.resGrp);

            const record = {
                id,
                ownerId: existingRes?.ownerId || '',
                inviteToken: existingRes?.inviteToken || '',
                title: document.getElementById('resenhaTitle').value.trim(),
                startDateTime: startVal,
                endDateTime: endVal,
                location: document.getElementById('resenhaLocation').value.trim(),
                color: document.getElementById('resenhaColor').value || ui.userAccent,
                albumUrl,
                description: document.getElementById('resenhaDesc').value.trim(),
                links: collectDynamicLinks('resenhaLinksList'),
                groupIds: selectedGroupIds,
                visible: true,
                updatedAt: Date.now()
            };

            const idx = state.resenhas.findIndex(r => r.id === id);
            if (idx >= 0) state.resenhas[idx] = record;
            else state.resenhas.push(record);

            if (window.CronogramaSync?.hasPersistedPeriod?.(id) && window.CronogramaSync.isPeriodOwner(id)) {
                window.CronogramaSync.savePeriodGroups(id, selectedGroupIds);
            }

            closeAllModals();
            if (focusAfterSave) {
                commitState();
                enterFocusMode(id);
            } else {
                commitState();
            }
            showToast(`"${record.title}" salvo!`);
        });

        // Excluir Período
        document.getElementById('btnDeleteResenha').addEventListener('click', () => {
            const id = document.getElementById('resenhaId').value;
            if (!id) return;
            const now = Date.now();
            state.deletedIds[id] = now;
            state.resenhas = state.resenhas.filter(r => r.id !== id);
            state.ideas.forEach(idea => {
                if (idea.resenhaId === id) {
                    idea.resenhaId = '';
                    idea.updatedAt = now;
                }
            });
            state.expenses.forEach(exp => {
                if (exp.resenhaId === id) {
                    state.deletedIds[exp.id] = now;
                }
            });
            state.expenses = state.expenses.filter(exp => exp.resenhaId !== id);
            if (state.periodParticipants && state.periodParticipants[id]) {
                delete state.periodParticipants[id];
            }
            if (ui.focusedResenhaId === id) ui.focusedResenhaId = null;
            closeAllModals();
            commitState();
            showToast('Período excluído.');
        });

        // Salvar Atividade
        document.getElementById('ideaForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const id = document.getElementById('ideaId').value || uid('idea');
            const isSched = document.getElementById('ideaIsScheduled').checked;
            let dur = Number(document.getElementById('ideaDuration').value) || 90;
            let sDate = null;
            let sTime = null;
            let eTime = null;

            if (isSched) {
                sDate = document.getElementById('ideaDate').value;
                sTime = document.getElementById('ideaStartTime').value || '14:00';
                eTime = document.getElementById('ideaEndTime').value || minutesToTimeStr(Math.min(1440, timeStrToMinutes(sTime) + dur));
                const diff = timeStrToMinutes(eTime) - timeStrToMinutes(sTime);
                if (diff > 0) dur = diff;
            }

            const record = {
                id,
                resenhaId: document.getElementById('ideaResenhaId').value || '',
                title: document.getElementById('ideaTitle').value.trim(),
                category: document.getElementById('ideaCategory').value,
                durationMinutes: dur,
                cost: document.getElementById('ideaCost').value.trim(),
                location: document.getElementById('ideaLocation').value.trim(),
                starred: document.getElementById('ideaStarred').checked,
                description: document.getElementById('ideaDesc').value.trim(),
                links: collectDynamicLinks('ideaLinksList'),
                scheduledDate: sDate,
                startTime: sTime,
                endTime: eTime,
                updatedAt: Date.now()
            };

            const idx = state.ideas.findIndex(i => i.id === id);
            if (idx >= 0) state.ideas[idx] = record;
            else state.ideas.push(record);

            closeAllModals();
            commitState();
            showToast(`"${record.title}" salvo!`);
        });

        // Excluir Atividade
        document.getElementById('btnDeleteIdea').addEventListener('click', () => {
            const id = document.getElementById('ideaId').value;
            if (!id) return;
            state.deletedIds[id] = Date.now();
            state.ideas = state.ideas.filter(i => i.id !== id);
            closeAllModals();
            commitState();
            showToast('Atividade excluída.');
        });

        // Exportar / Importar JSON & Demo Data
        document.getElementById('btnExportJson').addEventListener('click', () => {
            const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `cronograma-resenhalistico-${toDateStr(new Date())}.json`;
            a.click();
            URL.revokeObjectURL(url);
        });

        document.getElementById('importJsonInput').addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (ev) => {
                try {
                    const imported = normalizeState(JSON.parse(ev.target.result));
                    state = imported;
                    ui.focusedResenhaId = null;
                    commitState();
                    closeAllModals();
                    showToast('Cronograma importado!');
                } catch (err) {
                    showToast('Arquivo JSON inválido.');
                }
            };
            reader.readAsText(file);
            e.target.value = '';
        });
    }

    function syncModalEndTimeFromDuration() {
        const sTime = document.getElementById('ideaStartTime').value;
        const dur = Number(document.getElementById('ideaDuration').value) || 90;
        if (!sTime) return;
        const endMin = Math.min(1440, timeStrToMinutes(sTime) + dur);
        document.getElementById('ideaEndTime').value = minutesToTimeStr(endMin);
    }

    function navigatePeriod(dir) {
        const focused = getFocusedResenha();
        if (focused && ui.view !== 'day') {
            ui.cursorDate = addDays(ui.cursorDate, dir * 7);
        } else if (ui.view === 'day') {
            ui.cursorDate = addDays(ui.cursorDate, dir);
        } else if (ui.view === 'month') {
            ui.cursorDate = new Date(ui.cursorDate.getFullYear(), ui.cursorDate.getMonth() + dir, 1);
        } else {
            ui.cursorDate = addDays(ui.cursorDate, dir * 7);
        }
        renderAll();
    }

    // ======================================================================
    // INICIALIZAÇÃO E PONTE COM SUPABASE REALTIME (sync.js)
    // ======================================================================

    window.RezenhaApp = {
        getState: () => state,
        commitState,
        uid,
        escapeHtml,
        showToast,
        openModal,
        closeAllModals,
        openResenhaModal,
        getFocusedResenhaId: () => ui.focusedResenhaId,
        getActiveModule: () => ui.activeErpModule,
        getIdeaAccentColor,
        openIdeaModal,
        focusPeriod: (periodId) => {
            switchErpModule('cronograma');
            enterFocusMode(periodId);
        },
        openDay: (dateStr) => {
            ui.focusedResenhaId = null;
            ui.drawerFilterResenha = 'ALL';
            ui.cursorDate = parseDateStr(dateStr);
            ui.view = 'day';
            switchErpModule('cronograma');
        },
        openCronogramaWithGroup: (groupId) => {
            ui.activeGroupFilter = groupId || '';
            ui.focusedResenhaId = null;
            switchErpModule('cronograma');
        },
        openCronogramaDrawer: () => {
            switchErpModule('cronograma');
            document.getElementById('ideasDrawer').classList.remove('collapsed');
        },
        switchErpModule,
        toDateStr,
        formatResenhaRange
    };

    function init() {
        if (window.innerWidth <= 1024) {
            document.getElementById('ideasDrawer').classList.add('collapsed');
        }
        applyAccentVisual(ui.userAccent);
        bindEvents();
        renderAll();
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.init === 'function') {
            window.RezenhaFinanceiro.init();
        }
        if (window.RezenhaDashboard && typeof window.RezenhaDashboard.init === 'function') {
            window.RezenhaDashboard.init();
        }
        switchErpModule('inicio');

        if (window.CronogramaSync) {
            window.CronogramaSync.init({
                getState: () => state,
                applyRemoteState: (remotePayload, authorName, replaceClean) => {
                    state = replaceClean
                        ? normalizeState(remotePayload)
                        : mergePayloads(state, remotePayload);
                    saveLocalOnly(state);
                    renderAll();
                    if (authorName) {
                        showToast(`Sincronizado (${authorName})`);
                    }
                },
                applyUserAccent: (hex) => {
                    if (hex) setPersonalAccent(hex, false);
                },
                notify: showToast
            });
        }

        // Atualiza a linha de hora atual a cada minuto
        setInterval(() => {
            if (ui.view !== 'month') renderTimelineView();
        }, 60000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
