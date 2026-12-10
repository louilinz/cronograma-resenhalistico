/* ==========================================================================
   CRONOGRAMA RESENHALÍSTICO — CORE APPLICATION (VANILLA JS)
   Agenda estilo Google Calendar + Modo Foco de Resenha + Banco de Sub-Resenhas
   ========================================================================== */

(function () {
    'use strict';

    const STORAGE_KEY = 'cronograma_resenhalistico_v1';
    const HOUR_HEIGHT = 56; // deve corresponder a --hour-height no CSS
    const SNAP_MINUTES = 15;

    const RESENHA_COLORS = [
        '#CE1522', // Crimson (Dynamics default)
        '#0078D4', // Dynamics Blue
        '#107C10', // Forest Green
        '#5C2D91', // Royal Purple
        '#D83B01', // Burnt Orange
        '#0F766E', // Teal
        '#B45309', // Amber
        '#111111'  // Pure Black
    ];

    const CATEGORY_COLORS = {
        'Gastronomia': '#D83B01',
        'Passeio': '#107C10',
        'Date': '#CE1522',
        'Cultura': '#5C2D91',
        'Aventura': '#0078D4',
        'Noite': '#111111',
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
        view: 'week',               // 'day' | 'week' | 'month'
        cursorDate: startOfDay(new Date()),
        miniCalMonth: startOfMonth(new Date()),
        focusedResenhaId: null,     // ID da Resenha em Modo Foco (ou null = Agenda Geral)
        drawerTab: 'unscheduled',   // 'unscheduled' | 'all' | 'starred'
        drawerFilterResenha: 'ALL', // 'ALL' | 'NONE' | resenhaId
        drawerSearch: '',
        modalPhotosBuffer: [],
        ideaPhotosBuffer: [],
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

    // Cria uma arte SVG leve em Data URI para os cards de exemplo inicial
    function makeDemoSvgDataUri(label, sublabel, bgHex) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="340" viewBox="0 0 600 340">
            <rect width="600" height="340" fill="${bgHex}"/>
            <rect x="18" y="18" width="564" height="304" fill="none" stroke="#FFFFFF" stroke-width="2"/>
            <text x="40" y="162" fill="#FFFFFF" font-family="Segoe UI, sans-serif" font-size="30" font-weight="700" letter-spacing="1">${label}</text>
            <text x="40" y="202" fill="#FFFFFF" opacity="0.88" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">${sublabel}</text>
        </svg>`;
        return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
    }

    // ======================================================================
    // ESTADO INICIAL E DADOS DEMONSTRATIVOS
    // ======================================================================

    function buildDemoState() {
        const today = startOfDay(new Date());
        // Sábado desta semana para "Sábado a Dois"
        const dow = today.getDay();
        const saturdayOffset = (6 - dow + 7) % 7;
        const sat = addDays(today, saturdayOffset);
        const satStr = toDateStr(sat);

        // Próximo fim de semana (Sexta 18:00 até Domingo 20:00) para exemplo de Viagem
        const nextFri = addDays(sat, 6);
        const nextSat = addDays(sat, 7);
        const nextSun = addDays(sat, 8);

        const nowTs = Date.now();
        const rDateId = 'res_date_sabado';
        const rTripId = 'res_viagem_praia';

        return {
            accentColor: '#CE1522',
            deletedIds: {},
            resenhas: [
                {
                    id: rDateId,
                    title: 'Sábado Juntos (Date Completo)',
                    startDateTime: `${satStr}T14:00`,
                    endDateTime: `${satStr}T23:00`,
                    color: '#CE1522',
                    location: 'Centro & Mirante',
                    description: 'Tarde e noite livres juntos! Ideia é começar com um café tranquilo, ver o pôr do sol e escolher na hora onde jantar.',
                    links: [
                        { label: 'Playlist Spotify', url: 'https://open.spotify.com' }
                    ],
                    photos: [
                        makeDemoSvgDataUri('SÁBADO JUNTOS', 'JANELA 14:00 ÀS 23:00 • ROTEIRO FLEXÍVEL', '#CE1522')
                    ],
                    visible: true,
                    updatedAt: nowTs
                },
                {
                    id: rTripId,
                    title: 'Viagem de Fim de Semana',
                    startDateTime: `${toDateStr(nextFri)}T18:00`,
                    endDateTime: `${toDateStr(nextSun)}T20:00`,
                    color: '#0078D4',
                    location: 'Litoral Norte',
                    description: 'Saída sexta às 18h e retorno domingo até 20h. Colocamos várias opções de praia, trilha e restaurantes no banco para encaixar nos dias.',
                    links: [
                        { label: 'Reserva Pousada', url: 'https://www.booking.com' },
                        { label: 'Rota no Maps', url: 'https://maps.google.com' }
                    ],
                    photos: [
                        makeDemoSvgDataUri('VIAGEM LITORAL', 'SEXTA 18:00 ATÉ DOMINGO 20:00', '#0078D4')
                    ],
                    visible: true,
                    updatedAt: nowTs
                }
            ],
            ideas: [
                {
                    id: 'idea_cafe',
                    resenhaId: rDateId,
                    title: 'Café Especial & Tortas Artesanais',
                    category: 'Gastronomia',
                    durationMinutes: 90,
                    cost: 'R$ 65',
                    location: 'Cafeteria Botânica',
                    starred: true,
                    description: 'Ótimo para abrir a tarde às 14h30. Pedir o iced latte e a torta basca.',
                    links: [{ label: 'Cardápio / Insta', url: 'https://instagram.com' }],
                    photos: [
                        makeDemoSvgDataUri('CAFÉ BOTÂNICA', 'TORTA BASCA + ICED LATTE', '#D83B01')
                    ],
                    scheduledDate: satStr,
                    startTime: '14:30',
                    endTime: '16:00',
                    updatedAt: nowTs
                },
                {
                    id: 'idea_mirante',
                    resenhaId: rDateId,
                    title: 'Pôr do Sol no Mirante',
                    category: 'Passeio',
                    durationMinutes: 90,
                    cost: 'Gratuito',
                    location: 'Mirante da Praça',
                    starred: true,
                    description: 'Chegar umas 17h15 para pegar lugar bom e tirar fotos no fim de tarde.',
                    links: [{ label: 'Localização Maps', url: 'https://maps.google.com' }],
                    photos: [],
                    scheduledDate: satStr,
                    startTime: '17:15',
                    endTime: '18:45',
                    updatedAt: nowTs
                },
                {
                    id: 'idea_massa',
                    resenhaId: rDateId,
                    title: 'Jantar de Massa Fresca à Luz de Velas',
                    category: 'Date',
                    durationMinutes: 120,
                    cost: 'R$ 160',
                    location: 'Trattoria Bela Vista',
                    starred: true,
                    description: 'Arraste este card para as 19h30 ou 20h00 de sábado se bater vontade de comida italiana!',
                    links: [
                        { label: 'Reservas', url: 'https://instagram.com' },
                        { label: 'Google Maps', url: 'https://maps.google.com' }
                    ],
                    photos: [
                        makeDemoSvgDataUri('TRATTORIA', 'ARRASTE PARA A GRADE DE SÁBADO', '#CE1522'),
                        makeDemoSvgDataUri('AMBIENTE', 'MESA NO TERRAÇO • MASSA ARTESANAL', '#111111')
                    ],
                    scheduledDate: null,
                    startTime: null,
                    endTime: null,
                    updatedAt: nowTs
                },
                {
                    id: 'idea_cinema',
                    resenhaId: rDateId,
                    title: 'Sessão de Cinema Cult + Pipoca',
                    category: 'Cultura',
                    durationMinutes: 150,
                    cost: 'R$ 50',
                    location: 'Cine Belas Artes',
                    starred: false,
                    description: 'Alternativa caso chova ou queiramos um programa mais relax antes ou depois do jantar.',
                    links: [{ label: 'Programação', url: 'https://ingresso.com' }],
                    photos: [],
                    scheduledDate: null,
                    startTime: null,
                    endTime: null,
                    updatedAt: nowTs
                },
                {
                    id: 'idea_gelato',
                    resenhaId: rDateId,
                    title: 'Gelato de Pistache Fechando a Noite',
                    category: 'Gastronomia',
                    durationMinutes: 45,
                    cost: 'R$ 38',
                    location: 'Gelateria Centro',
                    starred: false,
                    description: 'Passada rápida de 45 min antes de encerrar às 23h.',
                    links: [],
                    photos: [],
                    scheduledDate: null,
                    startTime: null,
                    endTime: null,
                    updatedAt: nowTs
                },
                {
                    id: 'idea_checkin',
                    resenhaId: rTripId,
                    title: 'Check-in na Pousada & Drinks na Varanda',
                    category: 'Relax',
                    durationMinutes: 90,
                    cost: 'Incluso',
                    location: 'Pousada Mar Azul',
                    starred: false,
                    description: 'Deixar as malas e descansar da estrada.',
                    links: [],
                    photos: [],
                    scheduledDate: toDateStr(nextFri),
                    startTime: '19:00',
                    endTime: '20:30',
                    updatedAt: nowTs
                },
                {
                    id: 'idea_trilha_praia',
                    resenhaId: rTripId,
                    title: 'Trilha Leve + Praia Escondida',
                    category: 'Aventura',
                    durationMinutes: 240,
                    cost: 'Gratuito',
                    location: 'Praia do Bonete',
                    starred: true,
                    description: 'Levar água, protetor solar e snorkel. Melhor ir pela manhã no sábado!',
                    links: [{ label: 'Guia da Trilha', url: 'https://maps.google.com' }],
                    photos: [
                        makeDemoSvgDataUri('PRAIA & TRILHA', 'DURAÇÃO SUGERIDA: 4 HORAS', '#107C10')
                    ],
                    scheduledDate: toDateStr(nextSat),
                    startTime: '09:30',
                    endTime: '13:30',
                    updatedAt: nowTs
                },
                {
                    id: 'idea_almoco_mar',
                    resenhaId: rTripId,
                    title: 'Moqueca Pé na Areia',
                    category: 'Gastronomia',
                    durationMinutes: 120,
                    cost: 'R$ 180',
                    location: 'Quiosque do Pescador',
                    starred: true,
                    description: 'Opção perfeita para encaixar logo depois da praia no sábado ou domingo.',
                    links: [],
                    photos: [],
                    scheduledDate: null,
                    startTime: null,
                    endTime: null,
                    updatedAt: nowTs
                }
            ]
        };
    }

    function normalizeState(raw) {
        const base = raw && typeof raw === 'object' ? raw : {};
        return {
            accentColor: base.accentColor || '#CE1522',
            deletedIds: base.deletedIds && typeof base.deletedIds === 'object' ? base.deletedIds : {},
            resenhas: Array.isArray(base.resenhas) ? base.resenhas : [],
            ideas: Array.isArray(base.ideas) ? base.ideas : []
        };
    }

    function loadInitialState() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved) {
                return normalizeState(JSON.parse(saved));
            }
        } catch (err) {
            console.warn('Falha ao ler localStorage:', err);
        }
        const demo = buildDemoState();
        saveLocalOnly(demo);
        return demo;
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
        applyAccentVisual(state.accentColor);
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

        return {
            accentColor: remote.accentColor || local.accentColor || '#CE1522',
            deletedIds,
            resenhas: mergeCollection(local.resenhas, remote.resenhas),
            ideas: mergeCollection(local.ideas, remote.ideas)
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
        document.documentElement.style.setProperty('--color-highlight', upper);
        const picker = document.getElementById('accentColorPicker');
        if (picker) picker.value = upper;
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
        renderMiniCalendar();
        renderSidebarResenhas();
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

    function renderMiniCalendar() {
        const titleEl = document.getElementById('miniCalTitle');
        const gridEl = document.getElementById('miniCalGrid');
        const mDate = ui.miniCalMonth;
        titleEl.textContent = `${MONTHS_PT[mDate.getMonth()]} ${mDate.getFullYear()}`;

        gridEl.innerHTML = '';
        MINI_DOW_PT.forEach(d => {
            const dowEl = document.createElement('div');
            dowEl.className = 'mini-cal-dow';
            dowEl.textContent = d;
            gridEl.appendChild(dowEl);
        });

        const firstDay = new Date(mDate.getFullYear(), mDate.getMonth(), 1);
        const startGrid = addDays(firstDay, -firstDay.getDay());
        const todayStr = toDateStr(new Date());
        const cursorStr = toDateStr(ui.cursorDate);

        for (let i = 0; i < 42; i++) {
            const cellDate = addDays(startGrid, i);
            const dStr = toDateStr(cellDate);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mini-cal-day';
            if (cellDate.getMonth() !== mDate.getMonth()) btn.classList.add('other-month');
            if (dStr === todayStr) btn.classList.add('is-today');
            else if (dStr === cursorStr) btn.classList.add('is-selected');

            const hasRes = state.resenhas.some(r => r.visible !== false && getResenhaWindowForDate(r, dStr));
            const hasIdea = state.ideas.some(id => id.scheduledDate === dStr);
            if (hasRes || hasIdea) btn.classList.add('has-resenha');

            btn.textContent = cellDate.getDate();
            btn.addEventListener('click', () => {
                ui.cursorDate = startOfDay(cellDate);
                renderAll();
            });
            gridEl.appendChild(btn);
        }
    }

    function renderSidebarResenhas() {
        const container = document.getElementById('resenhaListContainer');
        const exitBtn = document.getElementById('btnExitFocusSidebar');
        exitBtn.style.display = ui.focusedResenhaId ? 'inline-block' : 'none';

        if (!state.resenhas.length) {
            container.innerHTML = `<div class="empty-state-box">Nenhuma Resenha criada ainda. Clique em <strong>+ Nova Resenha</strong> para definir uma viagem ou um dia especial!</div>`;
            return;
        }

        const sorted = [...state.resenhas].sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));
        container.innerHTML = '';

        sorted.forEach(r => {
            const isFocused = ui.focusedResenhaId === r.id;
            const isVisible = r.visible !== false;
            const linkedCount = state.ideas.filter(i => i.resenhaId === r.id).length;

            const card = document.createElement('div');
            card.className = 'resenha-card-mini' + (isFocused ? ' focused' : '');

            card.innerHTML = `
                <div class="resenha-mini-top">
                    <div class="resenha-color-check" data-action="toggle-vis" title="Mostrar/ocultar na agenda"
                         style="background:${isVisible ? escapeHtml(r.color || '#CE1522') : 'transparent'}; border-color:${escapeHtml(r.color || '#CE1522')};">
                        ${isVisible ? '&#10003;' : ''}
                    </div>
                    <div class="resenha-mini-info">
                        <div class="resenha-mini-title">${escapeHtml(r.title)}</div>
                        <div class="resenha-mini-dates">${escapeHtml(formatResenhaRange(r.startDateTime, r.endDateTime))}</div>
                        <div class="resenha-mini-dates">${linkedCount} rolê(s) vinculado(s)</div>
                    </div>
                </div>
                <div class="resenha-mini-actions">
                    <button type="button" class="btn-dynamics btn-dynamics-sm ${isFocused ? 'btn-dynamics-dark' : 'btn-dynamics-primary'}" data-action="focus">
                        ${isFocused ? 'Sair do Foco' : 'Focar Roteiro'}
                    </button>
                    <button type="button" class="btn-dynamics btn-dynamics-sm" data-action="edit" style="flex:0 0 auto;">
                        Editar
                    </button>
                </div>
            `;

            card.querySelector('[data-action="toggle-vis"]').addEventListener('click', () => {
                r.visible = !isVisible;
                r.updatedAt = Date.now();
                commitState();
            });

            card.querySelector('[data-action="focus"]').addEventListener('click', () => {
                if (isFocused) {
                    exitFocusMode();
                } else {
                    enterFocusMode(r.id);
                }
            });

            card.querySelector('[data-action="edit"]').addEventListener('click', () => {
                openResenhaModal(r.id);
            });

            container.appendChild(card);
        });
    }

    function enterFocusMode(resenhaId) {
        const r = state.resenhas.find(x => x.id === resenhaId);
        if (!r) return;
        ui.focusedResenhaId = r.id;
        if (ui.view === 'month') ui.view = 'week';
        const startD = parseLocalDateTime(r.startDateTime);
        ui.cursorDate = startOfDay(startD);
        ui.miniCalMonth = startOfMonth(startD);
        ui.drawerFilterResenha = r.id;
        ui.hasAutoScrolled = false;

        // Abre a gaveta de rolês automaticamente em desktop para facilitar o drag & drop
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

        const linkedIdeas = state.ideas.filter(i => i.resenhaId === focused.id);
        const scheduledCount = linkedIdeas.filter(i => i.scheduledDate).length;
        const bankCount = linkedIdeas.length - scheduledCount;

        const metaParts = [
            `<span><strong>Período:</strong> ${escapeHtml(formatResenhaRange(focused.startDateTime, focused.endDateTime))}</span>`
        ];
        if (focused.location) {
            metaParts.push(`<span><strong>Local:</strong> ${escapeHtml(focused.location)}</span>`);
        }
        metaParts.push(`<span><strong>Roteiro:</strong> ${scheduledCount} na grade • ${bankCount} no banco de ideias</span>`);
        if (focused.photos && focused.photos.length) {
            metaParts.push(`<span><strong>Fotos:</strong> ${focused.photos.length} anexada(s)</span>`);
        }
        if (focused.description) {
            metaParts.push(`<span>${escapeHtml(focused.description)}</span>`);
        }
        document.getElementById('focusMeta').innerHTML = metaParts.join(' &bull; ');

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

        const gridTemplate = `repeat(${days.length}, minmax(135px, 1fr))`;
        headersRow.style.gridTemplateColumns = gridTemplate;
        stripRow.style.gridTemplateColumns = gridTemplate;
        colsGrid.style.gridTemplateColumns = gridTemplate;

        headersRow.innerHTML = '';
        stripRow.innerHTML = '';
        colsGrid.innerHTML = '';

        const visibleResenhas = focused
            ? [focused]
            : state.resenhas.filter(r => r.visible !== false);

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
                tag.textContent = `${r.title} (${minutesToTimeStr(win.startMin)}–${minutesToTimeStr(win.endMin)})`;
                tag.title = focused ? 'Clique para editar a Resenha' : 'Clique para Focar nesta Resenha';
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

            // Eventos / Sub-resenhas agendadas neste dia
            const dayIdeas = state.ideas.filter(idea => {
                if (idea.scheduledDate !== dStr || !idea.startTime) return false;
                if (focused && idea.resenhaId && idea.resenhaId !== focused.id) {
                    // Em modo foco, mostra os rolês da resenha focada + rolês gerais que caem naquele dia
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

            // Eventos de Drop do Banco de Rolês e Drag-to-Create em espaço vazio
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
        return CATEGORY_COLORS[idea.category] || '#CE1522';
    }

    function createTimelineEventElement(idea, startMin, endMin, colIndex, totalCols) {
        const el = document.createElement('div');
        el.className = 'cal-event';
        el.dataset.ideaId = idea.id;

        const topPx = (startMin / 60) * HOUR_HEIGHT;
        const heightPx = Math.max(22, ((endMin - startMin) / 60) * HOUR_HEIGHT);
        const widthPct = 96 / totalCols;
        const leftPct = 2 + colIndex * widthPct;

        el.style.top = `${topPx}px`;
        el.style.height = `${heightPx}px`;
        el.style.left = `${leftPct}%`;
        el.style.width = `calc(${widthPct}% - 3px)`;
        el.style.setProperty('--event-color', getIdeaAccentColor(idea));

        const badges = [];
        if (idea.starred) badges.push('&#9733;');
        if (idea.category) badges.push(escapeHtml(idea.category));
        if (idea.location) badges.push(escapeHtml(idea.location));
        if (idea.photos && idea.photos.length) badges.push(`Fotos (${idea.photos.length})`);
        if (idea.links && idea.links.length) badges.push(`Links (${idea.links.length})`);

        el.innerHTML = `
            <div class="cal-resize-handle top" data-resize="top" title="Arraste para ajustar início"></div>
            <div class="cal-event-header">
                <span class="cal-event-time">${minutesToTimeStr(startMin)} – ${minutesToTimeStr(endMin)}</span>
                <button type="button" class="cal-event-unschedule" title="Devolver ao Banco de Rolês (sem excluir)">&times;</button>
            </div>
            <div class="cal-event-title">${escapeHtml(idea.title)}</div>
            ${heightPx >= 52 && badges.length ? `<div class="cal-event-badges">${badges.join(' &bull; ')}</div>` : ''}
            <div class="cal-resize-handle bottom" data-resize="bottom" title="Arraste para ajustar duração"></div>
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

        // 1. HTML5 Drag & Drop vindo do Banco de Possíveis Rolês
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
        showToast(`"${idea.title}" voltou para o Banco de Possíveis Rolês.`);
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
            state.resenhas.filter(r => r.visible !== false && getResenhaWindowForDate(r, dStr)).forEach(r => {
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

            // Suporte a Drop do Banco de Rolês no dia do mês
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
                const dayRes = state.resenhas.find(r => r.visible !== false && getResenhaWindowForDate(r, dStr));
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
    // GAVETA DIREITA: BANCO DE POSSÍVEIS ROLÊS (CARDS ARRASTÁVEIS + GALERIA)
    // ======================================================================

    function renderDrawerControlsAndList() {
        const select = document.getElementById('drawerResenhaFilter');
        const prevVal = ui.drawerFilterResenha;

        select.innerHTML = `
            <option value="ALL">Todas as Resenhas + Gerais</option>
            <option value="NONE">Apenas Rolês Gerais (sem Resenha)</option>
        `;
        state.resenhas.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = `Resenha: ${r.title}`;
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

        // Contador do topo (ideias ainda no banco)
        const unscheduledTotal = state.ideas.filter(i => !i.scheduledDate).length;
        document.getElementById('drawerToggleLabel').textContent = `ROLÊS (${unscheduledTotal})`;

        const query = ui.drawerSearch.trim().toLowerCase();
        const filtered = state.ideas.filter(idea => {
            if (ui.drawerFilterResenha === 'NONE' && idea.resenhaId) return false;
            if (ui.drawerFilterResenha !== 'ALL' && ui.drawerFilterResenha !== 'NONE') {
                // No filtro de uma Resenha, exibe os rolês dela + rolês gerais sem vínculo para fácil aproveitamento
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
            listEl.innerHTML = `
                <div class="empty-state-box">
                    Nenhum rolê encontrado neste filtro.<br><br>
                    Adicione ideias com fotos, descrições e links e <strong>arraste para os horários da agenda</strong>!
                </div>
            `;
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
        const parentRes = idea.resenhaId ? state.resenhas.find(r => r.id === idea.resenhaId) : null;
        const photos = Array.isArray(idea.photos) ? idea.photos.filter(Boolean) : [];
        const links = Array.isArray(idea.links) ? idea.links.filter(l => l && l.url) : [];

        let galleryHtml = '';
        if (photos.length > 0) {
            const slides = photos.map(src => `<div class="gallery-slide"><img src="${escapeHtml(src)}" alt="${escapeHtml(idea.title)}"></div>`).join('');
            const controls = photos.length > 1 ? `
                <button type="button" class="gallery-btn prev" aria-label="Foto anterior">&#8249;</button>
                <button type="button" class="gallery-btn next" aria-label="Próxima foto">&#8250;</button>
                <span class="gallery-counter">1 / ${photos.length}</span>
            ` : '';
            galleryHtml = `
                <div class="product-gallery" data-total="${photos.length}">
                    <div class="gallery-track">${slides}</div>
                    ${controls}
                </div>
            `;
        }

        const isLongDesc = (idea.description || '').length > 115;

        card.innerHTML = `
            <div class="idea-drag-bar" title="Arraste este card para qualquer horário da grade">
                <span class="idea-cat-badge">
                    <span class="idea-cat-dot" style="background:${escapeHtml(accent)};"></span>
                    <span>&#8942;&#8942; ${escapeHtml(idea.category || 'Rolê')}</span>
                </span>
                <button type="button" class="idea-star-btn ${idea.starred ? 'starred' : ''}" title="Favoritar (Quero muito!)">&#9733;</button>
            </div>
            ${galleryHtml}
            <div class="idea-body">
                <div class="idea-title-row">
                    <h3 class="idea-title">${escapeHtml(idea.title)}</h3>
                    <span class="idea-duration-tag">${formatDuration(idea.durationMinutes)}</span>
                </div>
                <div class="idea-meta-line">
                    ${parentRes ? `<span><strong>Resenha:</strong> ${escapeHtml(parentRes.title)}</span>` : '<span>Geral</span>'}
                    ${idea.location ? `<span>&bull; ${escapeHtml(idea.location)}</span>` : ''}
                    ${idea.cost ? `<span>&bull; ${escapeHtml(idea.cost)}</span>` : ''}
                </div>
                ${idea.description ? `
                    <div class="desc-wrap">
                        <p class="desc-text ${isLongDesc ? 'collapsed' : ''}">${escapeHtml(idea.description)}</p>
                        ${isLongDesc ? `<button type="button" class="btn-expand" data-action="expand">+ Expandir</button>` : ''}
                    </div>
                ` : ''}
                ${links.length ? `
                    <div class="idea-links">
                        ${links.map(l => `<a class="link-chip" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">&#8599; ${escapeHtml(l.label || 'Link')}</a>`).join('')}
                    </div>
                ` : ''}
                ${idea.scheduledDate ? `
                    <div class="idea-scheduled-banner">
                        <span>Na grade: ${idea.scheduledDate.split('-').reverse().slice(0, 2).join('/')} • ${idea.startTime}–${idea.endTime}</span>
                        <button type="button" class="btn-expand" data-action="unschedule">Tirar</button>
                    </div>
                ` : ''}
                <div class="idea-actions">
                    <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-action="schedule">
                        ${idea.scheduledDate ? 'Trocar Horário' : 'Definir Horário'}
                    </button>
                    <button type="button" class="btn-dynamics btn-dynamics-sm" data-action="edit">Editar</button>
                </div>
            </div>
        `;

        // Interações do Card
        card.querySelector('.idea-star-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            idea.starred = !idea.starred;
            idea.updatedAt = Date.now();
            commitState();
        });

        const expandBtn = card.querySelector('[data-action="expand"]');
        if (expandBtn) {
            expandBtn.addEventListener('click', () => {
                const collapsed = expandBtn.previousElementSibling.classList.toggle('collapsed');
                expandBtn.textContent = collapsed ? '+ Expandir' : '− Recolher';
            });
        }

        const unschedBtn = card.querySelector('[data-action="unschedule"]');
        if (unschedBtn) {
            unschedBtn.addEventListener('click', () => unscheduleIdea(idea.id));
        }

        card.querySelector('[data-action="schedule"]').addEventListener('click', () => {
            openIdeaModal(idea.id, { forceScheduleOpen: true });
        });

        card.querySelector('[data-action="edit"]').addEventListener('click', () => {
            openIdeaModal(idea.id);
        });

        // Carrossel de Fotos (Dynamics UI .product-gallery)
        const gal = card.querySelector('.product-gallery');
        if (gal && photos.length > 1) {
            const track = gal.querySelector('.gallery-track');
            const counter = gal.querySelector('.gallery-counter');
            let idx = 0;
            const go = (n) => {
                idx = (n + photos.length) % photos.length;
                track.style.transform = `translateX(-${idx * 100}%)`;
                if (counter) counter.textContent = `${idx + 1} / ${photos.length}`;
            };
            gal.querySelector('.prev').addEventListener('click', (e) => { e.stopPropagation(); go(idx - 1); });
            gal.querySelector('.next').addEventListener('click', (e) => { e.stopPropagation(); go(idx + 1); });
        }

        return card;
    }

    // ======================================================================
    // COMPRESSÃO DE FOTOS, GALERIA DE MINIATURAS E CAMPOS DE LINKS DINÂMICOS
    // ======================================================================

    function compressImageFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (ev) => {
                const img = new Image();
                img.onload = () => {
                    const MAX_DIM = 860;
                    let w = img.width;
                    let h = img.height;
                    if (w > MAX_DIM || h > MAX_DIM) {
                        if (w > h) {
                            h = Math.round((h * MAX_DIM) / w);
                            w = MAX_DIM;
                        } else {
                            w = Math.round((w * MAX_DIM) / h);
                            h = MAX_DIM;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    resolve(canvas.toDataURL('image/jpeg', 0.76));
                };
                img.onerror = reject;
                img.src = ev.target.result;
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    function renderThumbsGrid(containerId, photosArray) {
        const grid = document.getElementById(containerId);
        grid.innerHTML = '';
        photosArray.forEach((src, idx) => {
            const item = document.createElement('div');
            item.className = 'thumb-item';
            item.innerHTML = `
                <img src="${escapeHtml(src)}" alt="Foto ${idx + 1}">
                <button type="button" class="thumb-remove" title="Remover foto">&times;</button>
            `;
            item.querySelector('.thumb-remove').addEventListener('click', () => {
                photosArray.splice(idx, 1);
                renderThumbsGrid(containerId, photosArray);
            });
            grid.appendChild(item);
        });
    }

    function wireDropzone(dropzoneId, fileInputId, thumbsGridId, getBufferFn) {
        const dz = document.getElementById(dropzoneId);
        const fi = document.getElementById(fileInputId);

        dz.addEventListener('click', () => fi.click());
        dz.addEventListener('dragover', (e) => {
            e.preventDefault();
            dz.classList.add('dragover');
        });
        dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
        dz.addEventListener('drop', async (e) => {
            e.preventDefault();
            dz.classList.remove('dragover');
            await handleFiles(e.dataTransfer.files);
        });
        fi.addEventListener('change', async () => {
            await handleFiles(fi.files);
            fi.value = '';
        });

        async function handleFiles(fileList) {
            const buf = getBufferFn();
            for (const file of Array.from(fileList || [])) {
                if (!file.type.startsWith('image/')) continue;
                try {
                    const dataUrl = await compressImageFile(file);
                    buf.push(dataUrl);
                } catch (err) {
                    console.warn('Erro ao processar imagem:', err);
                }
            }
            renderThumbsGrid(thumbsGridId, buf);
        }
    }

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
    // MODAIS: RESENHA PRINCIPAL, SUB-RESENHA (ROLÊ) E ESCOLHA DE HORÁRIO
    // ======================================================================

    function openModal(id) {
        document.getElementById(id).classList.add('open');
    }

    function closeAllModals() {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('open'));
    }

    function renderColorSwatches(selectedColor) {
        const wrap = document.getElementById('resenhaColorSwatches');
        const hidden = document.getElementById('resenhaColor');
        hidden.value = selectedColor;
        wrap.innerHTML = '';
        RESENHA_COLORS.forEach(c => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'color-choice' + (c.toUpperCase() === selectedColor.toUpperCase() ? ' selected' : '');
            btn.style.background = c;
            btn.addEventListener('click', () => renderColorSwatches(c));
            wrap.appendChild(btn);
        });
    }

    function openResenhaModal(resenhaId = null, prefillRange = null) {
        const existing = resenhaId ? state.resenhas.find(r => r.id === resenhaId) : null;
        document.getElementById('resenhaModalTitle').textContent = existing
            ? 'Editar Resenha'
            : 'Nova Resenha (Viagem / Date / Período)';
        document.getElementById('resenhaId').value = existing ? existing.id : '';
        document.getElementById('resenhaTitle').value = existing ? existing.title : '';
        document.getElementById('resenhaLocation').value = existing ? (existing.location || '') : '';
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

        renderColorSwatches(existing ? (existing.color || '#CE1522') : state.accentColor || '#CE1522');

        const linksList = document.getElementById('resenhaLinksList');
        linksList.innerHTML = '';
        (existing?.links || []).forEach(l => addDynamicLinkRow('resenhaLinksList', l.label, l.url));

        ui.modalPhotosBuffer = [...(existing?.photos || [])];
        renderThumbsGrid('resenhaThumbsGrid', ui.modalPhotosBuffer);

        document.getElementById('btnDeleteResenha').style.display = existing ? 'inline-flex' : 'none';
        openModal('resenhaModal');
    }

    function openIdeaModal(ideaId = null, opts = {}) {
        const existing = ideaId ? state.ideas.find(i => i.id === ideaId) : null;
        document.getElementById('ideaModalTitle').textContent = existing
            ? 'Editar Rolê / Sub-Resenha'
            : 'Novo Possível Rolê / Sub-Resenha';
        document.getElementById('ideaId').value = existing ? existing.id : '';
        document.getElementById('ideaTitle').value = existing ? existing.title : '';
        document.getElementById('ideaCategory').value = existing ? (existing.category || 'Gastronomia') : 'Gastronomia';
        document.getElementById('ideaDuration').value = String(existing ? (existing.durationMinutes || 90) : (opts.durationMinutes || 90));
        document.getElementById('ideaCost').value = existing ? (existing.cost || '') : '';
        document.getElementById('ideaLocation').value = existing ? (existing.location || '') : '';
        document.getElementById('ideaStarred').checked = existing ? Boolean(existing.starred) : false;
        document.getElementById('ideaDesc').value = existing ? (existing.description || '') : '';

        // Popula select de Resenhas
        const parentSelect = document.getElementById('ideaResenhaId');
        parentSelect.innerHTML = `<option value="">Geral (qualquer dia / sem resenha fixa)</option>`;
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

        ui.ideaPhotosBuffer = [...(existing?.photos || [])];
        renderThumbsGrid('ideaThumbsGrid', ui.ideaPhotosBuffer);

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

        // Mobile bottom bar
        document.getElementById('mobileBtnSidebar').addEventListener('click', () => {
            document.getElementById('ideasDrawer').classList.add('collapsed');
            document.getElementById('leftSidebar').classList.toggle('mobile-open');
        });
        document.getElementById('mobileBtnNewIdea').addEventListener('click', () => openIdeaModal());
        document.getElementById('mobileBtnDrawer').addEventListener('click', () => {
            document.getElementById('leftSidebar').classList.remove('mobile-open');
            document.getElementById('ideasDrawer').classList.toggle('collapsed');
        });

        // Navegação Hoje / Anterior / Próximo
        document.getElementById('btnToday').addEventListener('click', () => {
            if (ui.focusedResenhaId) exitFocusMode();
            const now = startOfDay(new Date());
            ui.cursorDate = now;
            ui.miniCalMonth = startOfMonth(now);
            renderAll();
            scrollToHour(Math.max(0, new Date().getHours() - 1));
        });

        document.getElementById('btnPrevPeriod').addEventListener('click', () => navigatePeriod(-1));
        document.getElementById('btnNextPeriod').addEventListener('click', () => navigatePeriod(1));

        document.getElementById('miniCalPrev').addEventListener('click', () => {
            ui.miniCalMonth = new Date(ui.miniCalMonth.getFullYear(), ui.miniCalMonth.getMonth() - 1, 1);
            renderMiniCalendar();
        });
        document.getElementById('miniCalNext').addEventListener('click', () => {
            ui.miniCalMonth = new Date(ui.miniCalMonth.getFullYear(), ui.miniCalMonth.getMonth() + 1, 1);
            renderMiniCalendar();
        });

        // Seletor Dia / Semana / Mês
        document.querySelectorAll('#viewSwitcher button').forEach(btn => {
            btn.addEventListener('click', () => {
                ui.view = btn.dataset.view;
                renderAll();
            });
        });

        // Cores de destaque Dynamics UI
        document.querySelectorAll('[data-accent]').forEach(dot => {
            dot.addEventListener('click', () => {
                state.accentColor = dot.dataset.accent;
                commitState();
            });
        });
        document.getElementById('accentColorPicker').addEventListener('input', (e) => {
            state.accentColor = e.target.value;
            commitState();
        });

        // Botões de criação e foco
        document.getElementById('btnNewResenha').addEventListener('click', () => openResenhaModal());
        document.getElementById('btnNewIdeaSidebar').addEventListener('click', () => openIdeaModal());
        document.getElementById('btnNewIdeaDrawer').addEventListener('click', () => openIdeaModal());
        document.getElementById('btnExitFocus').addEventListener('click', exitFocusMode);
        document.getElementById('btnExitFocusSidebar').addEventListener('click', exitFocusMode);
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

        // Links e Fotos nos Modais
        document.getElementById('btnAddResenhaLink').addEventListener('click', () => addDynamicLinkRow('resenhaLinksList'));
        document.getElementById('btnAddIdeaLink').addEventListener('click', () => addDynamicLinkRow('ideaLinksList'));

        wireDropzone('resenhaDropzone', 'resenhaFileInput', 'resenhaThumbsGrid', () => ui.modalPhotosBuffer);
        wireDropzone('ideaDropzone', 'ideaFileInput', 'ideaThumbsGrid', () => ui.ideaPhotosBuffer);

        document.getElementById('btnAddResenhaPhotoUrl').addEventListener('click', () => {
            const inp = document.getElementById('resenhaPhotoUrlInput');
            const val = inp.value.trim();
            if (!val) return;
            ui.modalPhotosBuffer.push(val);
            inp.value = '';
            renderThumbsGrid('resenhaThumbsGrid', ui.modalPhotosBuffer);
        });

        document.getElementById('btnAddIdeaPhotoUrl').addEventListener('click', () => {
            const inp = document.getElementById('ideaPhotoUrlInput');
            const val = inp.value.trim();
            if (!val) return;
            ui.ideaPhotosBuffer.push(val);
            inp.value = '';
            renderThumbsGrid('ideaThumbsGrid', ui.ideaPhotosBuffer);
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

            const record = {
                id,
                title: document.getElementById('resenhaTitle').value.trim(),
                startDateTime: startVal,
                endDateTime: endVal,
                location: document.getElementById('resenhaLocation').value.trim(),
                color: document.getElementById('resenhaColor').value || '#CE1522',
                description: document.getElementById('resenhaDesc').value.trim(),
                links: collectDynamicLinks('resenhaLinksList'),
                photos: [...ui.modalPhotosBuffer],
                visible: true,
                updatedAt: Date.now()
            };

            const idx = state.resenhas.findIndex(r => r.id === id);
            if (idx >= 0) state.resenhas[idx] = record;
            else state.resenhas.push(record);

            closeAllModals();
            if (focusAfterSave) {
                commitState();
                enterFocusMode(id);
            } else {
                commitState();
            }
            showToast(`Resenha "${record.title}" salva!`);
        });

        // Excluir Resenha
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
            if (ui.focusedResenhaId === id) ui.focusedResenhaId = null;
            closeAllModals();
            commitState();
            showToast('Resenha excluída.');
        });

        // Salvar Sub-Resenha / Rolê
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
                photos: [...ui.ideaPhotosBuffer],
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
            showToast(isSched ? `"${record.title}" salvo na grade!` : `"${record.title}" adicionado ao Banco de Rolês!`);
        });

        // Excluir Sub-Resenha
        document.getElementById('btnDeleteIdea').addEventListener('click', () => {
            const id = document.getElementById('ideaId').value;
            if (!id) return;
            state.deletedIds[id] = Date.now();
            state.ideas = state.ideas.filter(i => i.id !== id);
            closeAllModals();
            commitState();
            showToast('Rolê excluído.');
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
                    showToast('Cronograma importado com sucesso!');
                } catch (err) {
                    showToast('Arquivo JSON inválido.');
                }
            };
            reader.readAsText(file);
            e.target.value = '';
        });

        document.getElementById('btnLoadDemoData').addEventListener('click', () => {
            state = buildDemoState();
            ui.focusedResenhaId = null;
            commitState();
            closeAllModals();
            showToast('Roteiro demonstrativo restaurado!');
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
        ui.miniCalMonth = startOfMonth(ui.cursorDate);
        renderAll();
    }

    // ======================================================================
    // INICIALIZAÇÃO E PONTE COM SUPABASE REALTIME (sync.js)
    // ======================================================================

    function init() {
        if (window.innerWidth <= 1024) {
            document.getElementById('ideasDrawer').classList.add('collapsed');
        }
        applyAccentVisual(state.accentColor);
        bindEvents();
        renderAll();

        if (window.CronogramaSync) {
            window.CronogramaSync.init({
                getState: () => state,
                applyRemoteState: (remotePayload, authorName, replaceClean) => {
                    state = replaceClean
                        ? normalizeState(remotePayload)
                        : mergePayloads(state, remotePayload);
                    saveLocalOnly(state);
                    applyAccentVisual(state.accentColor);
                    renderAll();
                    if (authorName) {
                        showToast(`Sincronizado em tempo real (${authorName})`);
                    }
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
