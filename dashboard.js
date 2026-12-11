/* ==========================================================================
   REƧENHA — MÓDULO INÍCIO (DASHBOARD UNIFICADO — DYNAMICS UI)
   Cruza dados de Cronograma, Financeiro, Grupos e Perfis/Pix
   ========================================================================== */

(function () {
    'use strict';

    let initialized = false;
    let spotlightPeriodId = '';

    const DOW_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

    function app() {
        return window.RezenhaApp;
    }

    function fin() {
        return window.RezenhaFinanceiro;
    }

    function syncApi() {
        return window.CronogramaSync;
    }

    function parseLocalDt(dtStr) {
        if (!dtStr) return null;
        const [dPart, tPart = '00:00'] = dtStr.split('T');
        const [y, m, d] = dPart.split('-').map(Number);
        const [hh, mm] = tPart.split(':').map(Number);
        return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0);
    }

    function formatBRL(cents) {
        if (fin() && typeof fin().formatBRL === 'function') return fin().formatBRL(cents);
        const sign = cents < 0 ? '-' : '';
        const abs = Math.abs(Math.round(cents || 0));
        return `${sign}R$ ${(abs / 100).toFixed(2).replace('.', ',')}`;
    }

    function pickSpotlightPeriod(periods, now) {
        if (!periods.length) return { period: null, status: 'none', countdown: '—', sub: 'Crie seu primeiro período' };
        const sorted = [...periods].sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));

        // 1. Em andamento agora
        const active = sorted.find(p => {
            const s = parseLocalDt(p.startDateTime);
            const e = parseLocalDt(p.endDateTime);
            return s && e && s <= now && now <= e;
        });
        if (active) {
            return { period: active, status: 'EM ANDAMENTO', countdown: 'Agora', sub: active.title };
        }

        // 2. Próximo futuro
        const upcoming = sorted.find(p => {
            const s = parseLocalDt(p.startDateTime);
            return s && s > now;
        });
        if (upcoming) {
            const s = parseLocalDt(upcoming.startDateTime);
            const startDay = new Date(s.getFullYear(), s.getMonth(), s.getDate());
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const diffDays = Math.round((startDay - today) / 86400000);
            const countdown = diffDays === 0 ? 'Hoje' : (diffDays === 1 ? 'Amanhã' : `Em ${diffDays} dias`);
            return { period: upcoming, status: 'PRÓXIMO', countdown, sub: upcoming.title };
        }

        // 3. Mais recente passado
        const last = sorted[sorted.length - 1];
        return { period: last, status: 'ÚLTIMO', countdown: 'Concluído', sub: last.title };
    }

    function render() {
        if (!app()) return;
        const st = app().getState();
        const esc = app().escapeHtml;
        const now = new Date();
        const curUser = syncApi() && typeof syncApi().getCurrentUser === 'function' ? syncApi().getCurrentUser() : null;
        const snap = fin() && typeof fin().getGlobalSnapshot === 'function'
            ? fin().getGlobalSnapshot()
            : { myNetCents: 0, myDebts: [], myReceivables: [], pendingToConfirm: [], periodStats: {} };

        const periods = Array.isArray(st.resenhas) ? st.resenhas : [];
        const ideas = Array.isArray(st.ideas) ? st.ideas : [];

        // Saudação & data
        const firstName = curUser && curUser.name ? curUser.name.split(' ')[0] : '';
        const dateTag = `${DOW_PT[now.getDay()]}, ${String(now.getDate()).padStart(2, '0')} ${MONTHS_SHORT[now.getMonth()]}`;
        document.getElementById('dashGreeting').textContent = firstName ? `Olá, ${firstName} • ${dateTag}` : `Início • ${dateTag}`;

        // Botão + Despesa desabilitado quando não há períodos
        document.getElementById('btnDashNewExpense').disabled = periods.length === 0;

        // Aviso discreto de Chave Pix
        const pixAlert = document.getElementById('dashPixAlert');
        pixAlert.style.display = (curUser && !curUser.pixKey) ? 'flex' : 'none';

        // KPI 1: Próximo Período
        const spot = pickSpotlightPeriod(periods, now);
        spotlightPeriodId = spot.period ? spot.period.id : '';
        document.getElementById('dashKpiNextVal').textContent = spot.countdown;
        document.getElementById('dashKpiNextSub').textContent = spot.sub;

        // KPI 2: Saldo Geral
        const balValEl = document.getElementById('dashKpiBalanceVal');
        balValEl.textContent = (snap.myNetCents > 0 ? '+' : '') + formatBRL(snap.myNetCents);
        balValEl.classList.remove('is-positive', 'is-negative');
        if (snap.myNetCents > 0) balValEl.classList.add('is-positive');
        else if (snap.myNetCents < 0) balValEl.classList.add('is-negative');
        document.getElementById('dashKpiBalanceSub').textContent =
            snap.myNetCents > 0 ? 'Você tem a receber' : (snap.myNetCents < 0 ? 'Você tem a pagar' : 'Contas em dia');

        // KPI 3: Acertos Pendentes
        const pendingCount = snap.pendingToConfirm.length + snap.myDebts.length;
        document.getElementById('dashKpiAcertosVal').textContent = String(pendingCount);
        if (snap.pendingToConfirm.length) {
            document.getElementById('dashKpiAcertosSub').textContent = `${snap.pendingToConfirm.length} aguardando sua confirmação`;
        } else if (snap.myDebts.length) {
            document.getElementById('dashKpiAcertosSub').textContent = `${snap.myDebts.length} pagamento(s) aberto(s)`;
        } else {
            document.getElementById('dashKpiAcertosSub').textContent = 'Nenhuma pendência';
        }

        // KPI 4: Atividades Pendentes (sem horário na grade)
        const unscheduled = ideas.filter(i => !i.scheduledDate);
        document.getElementById('dashKpiBacklogVal').textContent = String(unscheduled.length);
        document.getElementById('dashKpiBacklogSub').textContent = unscheduled.length
            ? `${ideas.length - unscheduled.length} já agendada(s)`
            : 'Tudo encaixado na grade';

        renderSpotlight(spot, ideas, snap.periodStats, esc);
        renderUpcomingActivities(ideas, periods, now, esc);
        renderAcertosCard(snap, esc);
        renderOverviewCard(periods, ideas, snap.periodStats, esc);
    }

    function renderSpotlight(spot, ideas, periodStats, esc) {
        const badgeEl = document.getElementById('dashSpotlightBadge');
        const body = document.getElementById('dashSpotlightBody');
        badgeEl.textContent = spot.period ? spot.status : 'VAZIO';

        if (!spot.period) {
            body.innerHTML = `
                <div class="dash-empty-note">Nenhum período cadastrado ainda. Crie uma viagem ou rolê para organizar horários e dividir despesas.</div>
                <div class="dash-actions-row" style="margin-top:10px;">
                    <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-dash-act="new-period">+ Novo Período</button>
                </div>
            `;
            body.querySelector('[data-dash-act="new-period"]').addEventListener('click', () => app().openResenhaModal());
            return;
        }

        const p = spot.period;
        const pIdeas = ideas.filter(i => i.resenhaId === p.id);
        const schedCount = pIdeas.filter(i => i.scheduledDate).length;
        const pct = pIdeas.length ? Math.round((schedCount / pIdeas.length) * 100) : 0;
        const pStat = periodStats[p.id] || { totalCents: 0, expenseCount: 0, participantCount: 1 };

        const groups = syncApi() && typeof syncApi().getGroups === 'function' ? syncApi().getGroups() : [];
        const pGrpIds = syncApi() && typeof syncApi().getPeriodGroupIds === 'function' ? syncApi().getPeriodGroupIds(p.id) : [];
        const grpNames = groups.filter(g => pGrpIds.includes(g.id)).map(g => g.name);
        const grpLine = grpNames.length ? ` &bull; ${esc(grpNames.join(', '))}` : '';

        body.innerHTML = `
            <div class="dash-spotlight">
                <div class="dash-spotlight-head">
                    <div class="dash-spotlight-bar" style="background:${esc(p.color || 'var(--color-highlight)')};"></div>
                    <div>
                        <h3 class="dash-spotlight-title">${esc(p.title)}</h3>
                        <div class="dash-spotlight-meta">
                            ${esc(app().formatResenhaRange(p.startDateTime, p.endDateTime))}${p.location ? ` &bull; ${esc(p.location)}` : ''}${grpLine}
                        </div>
                    </div>
                </div>

                <div class="dash-spotlight-metrics">
                    <div class="dash-mini-metric">
                        <span>Roteiro</span>
                        <strong>${schedCount}/${pIdeas.length} agendadas</strong>
                    </div>
                    <div class="dash-mini-metric">
                        <span>Total Gasto</span>
                        <strong>${formatBRL(pStat.totalCents)}</strong>
                    </div>
                    <div class="dash-mini-metric">
                        <span>Pessoas</span>
                        <strong>${pStat.participantCount}</strong>
                    </div>
                </div>

                <div class="dash-progress-wrap">
                    <div class="dash-progress-head">
                        <span>Progresso do roteiro</span>
                        <span>${pct}%</span>
                    </div>
                    <div class="dash-progress-track">
                        <div class="dash-progress-fill" style="width:${pct}%; background:${esc(p.color || 'var(--color-highlight)')};"></div>
                    </div>
                </div>

                <div class="dash-actions-row">
                    <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-dash-act="focus">Abrir Roteiro</button>
                    <button type="button" class="btn-dynamics btn-dynamics-dark btn-dynamics-sm" data-dash-act="fin">Financeiro</button>
                    ${p.albumUrl ? `<a class="btn-dynamics btn-dynamics-sm" href="${esc(p.albumUrl)}" target="_blank" rel="noopener noreferrer">&#8599; Google Fotos</a>` : ''}
                </div>
            </div>
        `;

        body.querySelector('[data-dash-act="focus"]').addEventListener('click', () => app().focusPeriod(p.id));
        body.querySelector('[data-dash-act="fin"]').addEventListener('click', () => fin()?.openTab('expenses', p.id));
    }

    function renderUpcomingActivities(ideas, periods, now, esc) {
        const body = document.getElementById('dashUpcomingBody');
        const todayStr = app().toDateStr(now);
        const limitDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
        const limitStr = app().toDateStr(limitDate);
        const periodMap = new Map(periods.map(p => [p.id, p]));

        const upcoming = ideas
            .filter(i => i.scheduledDate && i.scheduledDate >= todayStr && i.scheduledDate <= limitStr)
            .sort((a, b) => {
                const dc = (a.scheduledDate || '').localeCompare(b.scheduledDate || '');
                if (dc !== 0) return dc;
                return (a.startTime || '').localeCompare(b.startTime || '');
            })
            .slice(0, 6);

        const countEl = document.getElementById('dashUpcomingCount');
        if (countEl) countEl.textContent = upcoming.length ? `(${upcoming.length})` : '';

        if (!upcoming.length) {
            body.innerHTML = '<div class="dash-empty-note">Nenhuma atividade agendada para os próximos 7 dias.</div>';
            return;
        }

        body.innerHTML = '';
        const list = document.createElement('div');
        list.className = 'dash-list';

        upcoming.forEach(idea => {
            const [, m, d] = idea.scheduledDate.split('-');
            const p = idea.resenhaId ? periodMap.get(idea.resenhaId) : null;
            const row = document.createElement('div');
            row.className = 'dash-list-row';
            row.innerHTML = `
                <div class="dash-list-left">
                    <span class="dash-time-tag">${esc(`${d}/${m} ${idea.startTime || ''}`.trim())}</span>
                    <div style="min-width:0;">
                        <div class="dash-row-title">${esc(idea.title)}</div>
                        <div class="dash-row-sub">${p ? esc(p.title) : esc(idea.category || 'Atividade')}</div>
                    </div>
                </div>
                <span class="fin-badge">${esc(idea.category || '')}</span>
            `;
            row.addEventListener('click', () => app().openIdeaModal(idea.id));
            list.appendChild(row);
        });

        body.appendChild(list);
    }

    function renderAcertosCard(snap, esc) {
        const body = document.getElementById('dashAcertosBody');
        const box = document.getElementById('dashBoxAcertos');
        const countEl = document.getElementById('dashAcertosCount');
        body.innerHTML = '';

        const pendingTotal = snap.pendingToConfirm.length + snap.myDebts.length;
        const hasActionable = pendingTotal > 0 || snap.myReceivables.length > 0;
        if (box) box.classList.toggle('is-settled-compact', !hasActionable);
        if (countEl) countEl.textContent = pendingTotal ? `(${pendingTotal})` : (!hasActionable ? '— Quitado' : '');

        if (!hasActionable) {
            body.innerHTML = '<div class="fin-settled-banner">Tudo quitado em todos os seus períodos.</div>';
            return;
        }

        const list = document.createElement('div');
        list.className = 'dash-list';

        // 1. Confirmações pendentes (prioridade máxima)
        snap.pendingToConfirm.slice(0, 3).forEach(a => {
            const prof = syncApi()?.getProfile?.(a.from_user_id);
            const fromName = prof?.display_name || prof?.email || 'Participante';
            const card = document.createElement('div');
            card.className = 'fin-settlement-card';
            card.innerHTML = `
                <div class="fin-settlement-top">
                    <div class="fin-settlement-main">
                        <div class="fin-settlement-title">${esc(fromName)} informou pagamento</div>
                        <div class="fin-settlement-amount">${formatBRL(a.amount_cents)}</div>
                        <div class="fin-settlement-origin">${esc(a.origin_summary || 'Período')}</div>
                    </div>
                    <div class="fin-settlement-actions">
                        <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-da-confirm="1">Confirmar</button>
                    </div>
                </div>
            `;
            card.querySelector('[data-da-confirm]').addEventListener('click', () => fin()?.confirmReceiptForAcerto(a));
            list.appendChild(card);
        });

        // 2. O que você deve
        snap.myDebts.slice(0, 3).forEach(({ transfer, originSummary, pending }) => {
            const card = document.createElement('div');
            card.className = 'fin-settlement-card';
            const pixKey = transfer.toPixKey || '';
            card.innerHTML = `
                <div class="fin-settlement-top">
                    <div class="fin-settlement-main">
                        <div class="fin-settlement-title">Pagar ${esc(transfer.toName)}</div>
                        <div class="fin-settlement-amount">${formatBRL(transfer.amountCents)}</div>
                        <div class="fin-settlement-origin">${esc(originSummary)}</div>
                    </div>
                    <div class="fin-settlement-actions">
                        ${pending
                            ? '<span class="fin-stage-badge is-pending">Aguardando</span>'
                            : (pixKey ? '<button type="button" class="btn-dynamics btn-dynamics-sm" data-da-pix="1">Copiar Pix</button>' : '')}
                    </div>
                </div>
            `;
            const pixBtn = card.querySelector('[data-da-pix]');
            if (pixBtn) pixBtn.addEventListener('click', () => fin()?.copyPixText(pixKey));
            list.appendChild(card);
        });

        // 3. Resumo de recebíveis se não houver dívidas/pendências suficientes
        if (!snap.pendingToConfirm.length && !snap.myDebts.length && snap.myReceivables.length) {
            snap.myReceivables.slice(0, 3).forEach(({ transfer, originSummary }) => {
                const row = document.createElement('div');
                row.className = 'dash-list-row';
                row.innerHTML = `
                    <div style="min-width:0;">
                        <div class="dash-row-title">${esc(transfer.fromName)} te deve ${formatBRL(transfer.amountCents)}</div>
                        <div class="dash-row-sub">${esc(originSummary)}</div>
                    </div>
                    <span class="fin-badge">A receber</span>
                `;
                row.addEventListener('click', () => fin()?.openTab('settlements'));
                list.appendChild(row);
            });
        }

        body.appendChild(list);
    }

    function renderOverviewCard(periods, ideas, periodStats, esc) {
        const body = document.getElementById('dashOverviewBody');
        const countEl = document.getElementById('dashOverviewCount');
        if (countEl) countEl.textContent = periods.length ? `(${periods.length})` : '';
        body.innerHTML = '';

        const groups = syncApi() && typeof syncApi().getGroups === 'function' ? syncApi().getGroups() : [];
        if (groups.length) {
            const chips = document.createElement('div');
            chips.className = 'dash-group-chips';
            groups.forEach(g => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'dash-group-pill';
                btn.textContent = g.name;
                btn.title = `Filtrar Cronograma por ${g.name}`;
                btn.addEventListener('click', () => app().openCronogramaWithGroup(g.id));
                chips.appendChild(btn);
            });
            body.appendChild(chips);
        }

        if (!periods.length) {
            const empty = document.createElement('div');
            empty.className = 'dash-empty-note';
            empty.textContent = 'Seus períodos aparecerão aqui com resumo de atividades e gastos.';
            body.appendChild(empty);
            return;
        }

        const list = document.createElement('div');
        list.className = 'dash-list';
        const sorted = [...periods].sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || '')).slice(0, 5);

        sorted.forEach(p => {
            const pIdeasCount = ideas.filter(i => i.resenhaId === p.id).length;
            const stat = periodStats[p.id] || { totalCents: 0, participantCount: 1 };
            const row = document.createElement('div');
            row.className = 'dash-list-row';
            row.style.borderLeft = `4px solid ${p.color || 'var(--color-highlight)'}`;
            row.innerHTML = `
                <div style="min-width:0;">
                    <div class="dash-row-title">${esc(p.title)}</div>
                    <div class="dash-row-sub">${pIdeasCount} ativ. &bull; ${formatBRL(stat.totalCents)} &bull; ${stat.participantCount} pess.</div>
                </div>
                <button type="button" class="btn-dynamics btn-dynamics-sm" data-ov-fin="1">Fin.</button>
            `;
            row.addEventListener('click', () => app().focusPeriod(p.id));
            row.querySelector('[data-ov-fin]').addEventListener('click', (e) => {
                e.stopPropagation();
                fin()?.openTab('expenses', p.id);
            });
            list.appendChild(row);
        });

        body.appendChild(list);
    }

    function bindEvents() {
        document.getElementById('btnDashNewPeriod').addEventListener('click', () => app().openResenhaModal());
        document.getElementById('btnDashNewIdea').addEventListener('click', () => app().openIdeaModal());
        document.getElementById('btnDashNewExpense').addEventListener('click', () => fin()?.openNewExpense());
        document.getElementById('btnDashSetupPix').addEventListener('click', () => app().switchErpModule('settings'));

        document.getElementById('dashKpiNextPeriod').addEventListener('click', () => {
            if (spotlightPeriodId) app().focusPeriod(spotlightPeriodId);
            else app().openResenhaModal();
        });
        document.getElementById('dashKpiNetBalance').addEventListener('click', () => fin()?.openTab('settlements'));
        document.getElementById('dashKpiPendingAcertos').addEventListener('click', () => fin()?.openTab('settlements'));
        document.getElementById('dashKpiBacklog').addEventListener('click', () => app().openCronogramaDrawer());

        document.getElementById('btnDashOpenCronograma').addEventListener('click', () => app().switchErpModule('cronograma'));
        document.getElementById('btnDashOpenAcertos').addEventListener('click', () => fin()?.openTab('settlements'));
        document.getElementById('btnDashOpenSettings').addEventListener('click', () => app().switchErpModule('settings'));

        document.querySelectorAll('.dash-collapsible .dashboard-box-header').forEach(hdr => {
            hdr.addEventListener('click', (e) => {
                if (window.innerWidth > 768) return;
                if (e.target.closest('button') && !e.target.closest('.dash-collapse-btn')) return;
                const box = hdr.closest('.dash-collapsible');
                if (!box) return;
                const collapsed = box.classList.toggle('is-mobile-collapsed');
                const btn = box.querySelector('.dash-collapse-btn');
                if (btn) {
                    btn.textContent = collapsed ? '+' : '−';
                    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                }
            });
        });
    }

    function init() {
        if (initialized || !app()) return;
        initialized = true;
        bindEvents();
        render();
    }

    window.RezenhaDashboard = {
        init,
        render
    };

    if (window.RezenhaApp) {
        init();
    }
})();
