/* ==========================================================================
   REƧENHA — MÓDULO FINANCEIRO (ESTILO TRICOUNT / DYNAMICS UI)
   Parte 1: Participantes por Período + CRUD de Despesas/Acertos (Igual/Exato)
   ========================================================================== */

(function () {
    'use strict';

    let initialized = false;
    let selectedPeriodId = '';
    let activeTab = 'expenses'; // 'expenses' | 'balances'
    let modalSplitDraft = new Map(); // participantId -> { checked: boolean, exactCents: number }

    function app() {
        return window.RezenhaApp;
    }

    function syncApi() {
        return window.CronogramaSync;
    }

    function toCents(val) {
        const cleaned = String(val ?? '').trim().replace(',', '.');
        const num = Number.parseFloat(cleaned);
        if (!Number.isFinite(num) || num <= 0) return 0;
        return Math.round(num * 100);
    }

    function formatBRL(cents) {
        const sign = cents < 0 ? '-' : '';
        const abs = Math.abs(Math.round(cents || 0));
        const reais = (abs / 100).toFixed(2).replace('.', ',');
        return `${sign}R$ ${reais}`;
    }

    function formatInputVal(cents) {
        return ((Math.max(0, Math.round(cents || 0))) / 100).toFixed(2);
    }

    function formatShortDate(dateStr) {
        if (!dateStr || !dateStr.includes('-')) return '—';
        const [, m, d] = dateStr.split('-');
        return `${d}/${m}`;
    }

    function distributeEqualCents(totalCents, ids) {
        const count = ids.length;
        if (!count) return [];
        const base = Math.floor(totalCents / count);
        let rem = totalCents - base * count;
        return ids.map(participantId => {
            const extra = rem > 0 ? 1 : 0;
            if (rem > 0) rem -= 1;
            return { participantId, amountCents: base + extra };
        });
    }

    function getSortedPeriods() {
        const st = app().getState();
        return [...(st.resenhas || [])].sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));
    }

    function resolveSelectedPeriod(periods) {
        if (!periods.length) {
            selectedPeriodId = '';
            return null;
        }
        const stillExists = periods.find(p => p.id === selectedPeriodId);
        if (stillExists) return stillExists;

        const focusedId = app().getFocusedResenhaId();
        const focused = focusedId && periods.find(p => p.id === focusedId);
        const chosen = focused || periods[0];
        selectedPeriodId = chosen.id;
        return chosen;
    }

    function getPeriodParticipantsEntry(periodId) {
        const st = app().getState();
        if (!st.periodParticipants) st.periodParticipants = {};
        if (!st.periodParticipants[periodId]) {
            st.periodParticipants[periodId] = { members: [], updatedAt: 0 };
        }
        return st.periodParticipants[periodId];
    }

    function buildRoomMemberSeeds() {
        const roomMembers = syncApi() && typeof syncApi().getRoomMembers === 'function'
            ? syncApi().getRoomMembers()
            : [];
        if (roomMembers.length) {
            return roomMembers.map(m => ({
                userId: m.userId,
                name: m.name || m.email || 'Participante'
            }));
        }
        const cur = syncApi() && typeof syncApi().getCurrentUser === 'function'
            ? syncApi().getCurrentUser()
            : null;
        if (cur) {
            return [{ userId: cur.id, name: cur.name || cur.email || 'Eu' }];
        }
        return [{ userId: null, name: 'Eu' }];
    }

    function mergeRoomMembersIntoPeriod(periodId, touchTimestamp) {
        if (!periodId) return [];
        const entry = getPeriodParticipantsEntry(periodId);
        const seeds = buildRoomMemberSeeds();
        let changed = false;

        if (!entry.members.length) {
            entry.members = seeds.map((s, idx) => ({
                id: s.userId ? `part_u_${s.userId}` : (idx === 0 ? 'part_local_me' : app().uid('part')),
                name: s.name,
                userId: s.userId,
                active: true
            }));
            changed = true;
        } else {
            seeds.forEach(s => {
                if (!s.userId) return;
                const existing = entry.members.find(m => m.userId === s.userId);
                if (existing) {
                    if (s.name && existing.name !== s.name) {
                        existing.name = s.name;
                        changed = true;
                    }
                } else {
                    entry.members.push({
                        id: `part_u_${s.userId}`,
                        name: s.name,
                        userId: s.userId,
                        active: true
                    });
                    changed = true;
                }
            });
        }

        if (changed && touchTimestamp) {
            entry.updatedAt = Date.now();
        }
        return entry.members;
    }

    function getActiveMembers(periodId) {
        const members = mergeRoomMembersIntoPeriod(periodId, false);
        const active = members.filter(m => m.active !== false);
        return active.length ? active : members;
    }

    function getMemberName(members, participantId) {
        const found = members.find(m => m.id === participantId);
        return found ? found.name : 'Desconhecido';
    }

    function findMyParticipantId(members) {
        const cur = syncApi() && typeof syncApi().getCurrentUser === 'function'
            ? syncApi().getCurrentUser()
            : null;
        if (cur) {
            const byUid = members.find(m => m.userId === cur.id);
            if (byUid) return byUid.id;
        }
        const localMe = members.find(m => m.id === 'part_local_me');
        if (localMe) return localMe.id;
        return members.length ? members[0].id : '';
    }

    function computeUserKpis(expenses, myId) {
        let totalCents = 0;
        let myShareCents = 0;
        let myBalanceCents = 0;

        expenses.forEach(exp => {
            const amt = Number(exp.amountCents) || 0;
            if (exp.type === 'settlement') {
                if (myId) {
                    if (exp.paidBy === myId) myBalanceCents += amt;
                    if (exp.paidTo === myId) myBalanceCents -= amt;
                }
                return;
            }

            totalCents += amt;
            if (myId && exp.paidBy === myId) {
                myBalanceCents += amt;
            }
            (exp.splits || []).forEach(s => {
                if (myId && s.participantId === myId) {
                    const share = Number(s.amountCents) || 0;
                    myShareCents += share;
                    myBalanceCents -= share;
                }
            });
        });

        return { totalCents, myShareCents, myBalanceCents };
    }

    // ======================================================================
    // RENDERIZAÇÃO PRINCIPAL DO MÓDULO
    // ======================================================================

    function render() {
        if (!app()) return;
        const periods = getSortedPeriods();
        const select = document.getElementById('finPeriodSelect');
        const emptyBox = document.getElementById('finEmptyNoPeriods');
        const contentBox = document.getElementById('finPeriodContent');
        const btnNewExp = document.getElementById('btnFinNewExpense');
        const btnParts = document.getElementById('btnFinParticipants');

        const activePeriod = resolveSelectedPeriod(periods);

        select.innerHTML = '';
        if (!activePeriod) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'Sem períodos';
            select.appendChild(opt);
            select.disabled = true;
            btnNewExp.disabled = true;
            btnParts.disabled = true;
            emptyBox.style.display = 'flex';
            contentBox.style.display = 'none';
            return;
        }

        select.disabled = false;
        btnNewExp.disabled = false;
        btnParts.disabled = false;
        emptyBox.style.display = 'none';
        contentBox.style.display = 'block';

        periods.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.title;
            if (p.id === activePeriod.id) opt.selected = true;
            select.appendChild(opt);
        });

        const members = mergeRoomMembersIntoPeriod(activePeriod.id, false);
        const st = app().getState();
        const expenses = (st.expenses || [])
            .filter(e => e.resenhaId === activePeriod.id)
            .sort((a, b) => {
                const dateCmp = (b.date || '').localeCompare(a.date || '');
                if (dateCmp !== 0) return dateCmp;
                return (b.updatedAt || 0) - (a.updatedAt || 0);
            });

        const myId = findMyParticipantId(members);
        const kpis = computeUserKpis(expenses, myId);

        document.getElementById('finKpiTotal').textContent = formatBRL(kpis.totalCents);
        document.getElementById('finKpiMyShare').textContent = formatBRL(kpis.myShareCents);

        const balEl = document.getElementById('finKpiMyBalance');
        balEl.textContent = (kpis.myBalanceCents > 0 ? '+' : '') + formatBRL(kpis.myBalanceCents);
        balEl.classList.remove('is-positive', 'is-negative');
        if (kpis.myBalanceCents > 0) balEl.classList.add('is-positive');
        else if (kpis.myBalanceCents < 0) balEl.classList.add('is-negative');

        document.querySelectorAll('#finTabs .fin-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.finTab === activeTab);
        });
        document.getElementById('finTabExpenses').style.display = activeTab === 'expenses' ? 'block' : 'none';
        document.getElementById('finTabBalances').style.display = activeTab === 'balances' ? 'block' : 'none';

        if (activeTab === 'expenses') {
            renderExpensesList(expenses, members, activePeriod.id);
        } else {
            renderBalancesPlaceholder();
        }
    }

    function renderExpensesList(expenses, members, periodId) {
        const list = document.getElementById('finExpensesList');
        const esc = app().escapeHtml;
        list.innerHTML = '';

        if (!expenses.length) {
            list.innerHTML = '<div class="fin-empty-state"><p>Nenhuma despesa lançada neste período.</p></div>';
            return;
        }

        const st = app().getState();
        const ideasById = new Map((st.ideas || []).filter(i => i.resenhaId === periodId).map(i => [i.id, i]));

        expenses.forEach(exp => {
            const row = document.createElement('div');
            const isSettle = exp.type === 'settlement';
            row.className = 'fin-expense-row' + (isSettle ? ' is-settlement' : '');

            const payerName = getMemberName(members, exp.paidBy);
            let metaText = '';
            let badgeHtml = '';

            if (isSettle) {
                const toName = getMemberName(members, exp.paidTo);
                metaText = `${esc(payerName)} pagou para ${esc(toName)}`;
                badgeHtml = '<span class="fin-badge is-accent">Acerto</span>';
            } else {
                metaText = `Pago por ${esc(payerName)}`;
                const act = exp.activityId ? ideasById.get(exp.activityId) : null;
                if (act) {
                    badgeHtml = `<span class="fin-badge">${esc(act.title)}</span>`;
                }
            }

            const splitLabel = isSettle
                ? 'Transferência'
                : `${(exp.splits || []).length}x ${exp.splitMode === 'exact' ? 'Exato' : 'Igual'}`;

            row.innerHTML = `
                <div class="fin-expense-left">
                    <div class="fin-expense-date">${esc(formatShortDate(exp.date))}</div>
                    <div class="fin-expense-info">
                        <div class="fin-expense-title-row">
                            <span class="fin-expense-title">${esc(exp.title)}</span>
                            ${badgeHtml}
                        </div>
                        <div class="fin-expense-meta">${metaText}</div>
                    </div>
                </div>
                <div class="fin-expense-right">
                    <span class="fin-expense-amount">${formatBRL(exp.amountCents)}</span>
                    <span class="fin-expense-split-info">${esc(splitLabel)}</span>
                </div>
            `;

            row.addEventListener('click', () => openExpenseModal(exp.id));
            list.appendChild(row);
        });
    }

    function renderBalancesPlaceholder() {
        const container = document.getElementById('finBalancesContainer');
        container.innerHTML = `
            <div class="fin-empty-state">
                <p>Cálculo de saldos e sugestão de acertos (Quem paga quem) serão ativados na Parte 2.</p>
            </div>
        `;
    }

    // ======================================================================
    // MODAL: PARTICIPANTES DO PERÍODO
    // ======================================================================

    function renderParticipantsModalList() {
        if (!selectedPeriodId) return;
        const members = mergeRoomMembersIntoPeriod(selectedPeriodId, false);
        const list = document.getElementById('finParticipantsList');
        const esc = app().escapeHtml;
        list.innerHTML = '';

        members.forEach(member => {
            const row = document.createElement('div');
            row.className = 'fin-participant-row';
            const tag = member.userId ? 'Sala' : 'Convidado';
            const canRemove = !member.userId;

            row.innerHTML = `
                <label class="fin-participant-check">
                    <input type="checkbox" ${member.active !== false ? 'checked' : ''}>
                    <span>${esc(member.name)}</span>
                </label>
                <div class="fin-participant-actions">
                    <span class="fin-badge">${tag}</span>
                    ${canRemove ? '<button type="button" class="btn-dynamics btn-dynamics-sm" data-rem-part="1">&times;</button>' : ''}
                </div>
            `;

            const chk = row.querySelector('input[type="checkbox"]');
            chk.addEventListener('change', () => {
                const activeCount = members.filter(m => m.active !== false).length;
                if (!chk.checked && activeCount <= 1) {
                    chk.checked = true;
                    app().showToast('Mantenha pelo menos 1 participante ativo.');
                    return;
                }
                member.active = chk.checked;
                getPeriodParticipantsEntry(selectedPeriodId).updatedAt = Date.now();
                app().commitState();
            });

            const remBtn = row.querySelector('[data-rem-part]');
            if (remBtn) {
                remBtn.addEventListener('click', () => {
                    const st = app().getState();
                    const inUse = (st.expenses || []).some(e =>
                        e.resenhaId === selectedPeriodId &&
                        (e.paidBy === member.id || e.paidTo === member.id || (e.splits || []).some(s => s.participantId === member.id))
                    );
                    if (inUse) {
                        app().showToast('Participante possui despesas lançadas; desmarque-o em vez de excluir.');
                        return;
                    }
                    const entry = getPeriodParticipantsEntry(selectedPeriodId);
                    entry.members = entry.members.filter(m => m.id !== member.id);
                    entry.updatedAt = Date.now();
                    app().commitState();
                    renderParticipantsModalList();
                });
            }

            list.appendChild(row);
        });
    }

    function openParticipantsModal() {
        if (!selectedPeriodId) return;
        document.getElementById('finNewParticipantName').value = '';
        renderParticipantsModalList();
        app().openModal('finParticipantsModal');
    }

    // ======================================================================
    // MODAL: DESPESA / ACERTO (CRUD + DIVISÃO IGUAL OU EXATA)
    // ======================================================================

    function getExpenseEligibleMembers(periodId, existingExpense) {
        const allMembers = mergeRoomMembersIntoPeriod(periodId, false);
        const referencedIds = new Set();
        if (existingExpense) {
            if (existingExpense.paidBy) referencedIds.add(existingExpense.paidBy);
            if (existingExpense.paidTo) referencedIds.add(existingExpense.paidTo);
            (existingExpense.splits || []).forEach(s => referencedIds.add(s.participantId));
        }
        const filtered = allMembers.filter(m => m.active !== false || referencedIds.has(m.id));
        return filtered.length ? filtered : allMembers;
    }

    function toggleExpenseModalTypeFields() {
        const type = document.getElementById('finExpenseType').value;
        const isSettle = type === 'settlement';
        document.getElementById('finActivityRow').style.display = isSettle ? 'none' : 'flex';
        document.getElementById('finSettlementRecipientRow').style.display = isSettle ? 'flex' : 'none';
        document.getElementById('finSplitSection').style.display = isSettle ? 'none' : 'block';

        const titleInput = document.getElementById('finExpenseTitle');
        if (isSettle && !titleInput.value.trim()) {
            titleInput.value = 'Acerto';
        }
    }

    function renderSplitRows(members) {
        const mode = document.getElementById('finSplitMode').value;
        const totalCents = toCents(document.getElementById('finExpenseAmount').value);
        const list = document.getElementById('finSplitParticipantsList');
        const esc = app().escapeHtml;
        list.innerHTML = '';

        const checkedIds = members
            .filter(m => modalSplitDraft.get(m.id)?.checked)
            .map(m => m.id);
        const equalMap = new Map(distributeEqualCents(totalCents, checkedIds).map(x => [x.participantId, x.amountCents]));

        members.forEach(m => {
            const draft = modalSplitDraft.get(m.id) || { checked: true, exactCents: 0 };
            const row = document.createElement('div');
            row.className = 'fin-split-row';

            if (mode === 'equal') {
                const shareCents = draft.checked ? (equalMap.get(m.id) || 0) : 0;
                row.innerHTML = `
                    <label class="fin-split-check">
                        <input type="checkbox" data-part-id="${esc(m.id)}" ${draft.checked ? 'checked' : ''}>
                        <span>${esc(m.name)}</span>
                    </label>
                    <span class="fin-split-equal-val">${formatBRL(shareCents)}</span>
                `;
                row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
                    draft.checked = e.target.checked;
                    modalSplitDraft.set(m.id, draft);
                    renderSplitRows(members);
                });
            } else {
                row.innerHTML = `
                    <label class="fin-split-check">
                        <input type="checkbox" data-part-id="${esc(m.id)}" ${draft.checked ? 'checked' : ''}>
                        <span>${esc(m.name)}</span>
                    </label>
                    <input type="number" class="fin-split-exact-input" step="0.01" min="0" value="${formatInputVal(draft.exactCents)}" ${draft.checked ? '' : 'disabled'}>
                `;
                const chk = row.querySelector('input[type="checkbox"]');
                const numInput = row.querySelector('.fin-split-exact-input');

                chk.addEventListener('change', () => {
                    draft.checked = chk.checked;
                    if (!chk.checked) draft.exactCents = 0;
                    modalSplitDraft.set(m.id, draft);
                    renderSplitRows(members);
                });
                numInput.addEventListener('input', () => {
                    draft.exactCents = toCents(numInput.value);
                    modalSplitDraft.set(m.id, draft);
                    updateSplitValidation(members);
                });
            }

            list.appendChild(row);
        });

        updateSplitValidation(members);
    }

    function updateSplitValidation(members) {
        const valEl = document.getElementById('finSplitValidation');
        const mode = document.getElementById('finSplitMode').value;
        const totalCents = toCents(document.getElementById('finExpenseAmount').value);
        const checked = members.filter(m => modalSplitDraft.get(m.id)?.checked);

        valEl.classList.remove('is-ok', 'is-err');
        if (!checked.length) {
            valEl.classList.add('is-err');
            valEl.textContent = 'Selecione pelo menos 1 participante.';
            return;
        }

        if (mode === 'equal') {
            valEl.textContent = `Dividido igualmente entre ${checked.length}.`;
            return;
        }

        const sumCents = checked.reduce((acc, m) => acc + (modalSplitDraft.get(m.id)?.exactCents || 0), 0);
        const diff = totalCents - sumCents;
        if (diff === 0 && totalCents > 0) {
            valEl.classList.add('is-ok');
            valEl.textContent = `Soma exata: ${formatBRL(sumCents)}`;
        } else if (diff > 0) {
            valEl.classList.add('is-err');
            valEl.textContent = `Falta ${formatBRL(diff)} para fechar ${formatBRL(totalCents)}.`;
        } else {
            valEl.classList.add('is-err');
            valEl.textContent = `Excede ${formatBRL(Math.abs(diff))} de ${formatBRL(totalCents)}.`;
        }
    }

    function openExpenseModal(expenseId = null) {
        if (!selectedPeriodId) return;
        const st = app().getState();
        const existing = expenseId ? (st.expenses || []).find(e => e.id === expenseId) : null;
        const members = getExpenseEligibleMembers(selectedPeriodId, existing);
        const period = (st.resenhas || []).find(r => r.id === selectedPeriodId);

        document.getElementById('finExpenseModalTitle').textContent = existing ? 'Editar Despesa' : 'Nova Despesa';
        document.getElementById('finExpenseId').value = existing ? existing.id : '';
        document.getElementById('btnDeleteFinExpense').style.display = existing ? 'inline-flex' : 'none';

        document.getElementById('finExpenseType').value = existing ? (existing.type || 'expense') : 'expense';
        document.getElementById('finExpenseTitle').value = existing ? existing.title : '';
        document.getElementById('finExpenseAmount').value = existing ? formatInputVal(existing.amountCents) : '';

        const defaultDate = period && period.startDateTime
            ? period.startDateTime.slice(0, 10)
            : app().toDateStr(new Date());
        document.getElementById('finExpenseDate').value = existing ? (existing.date || defaultDate) : defaultDate;

        // Preenche selects Pago por & Para
        const paidBySel = document.getElementById('finExpensePaidBy');
        const paidToSel = document.getElementById('finExpensePaidTo');
        paidBySel.innerHTML = '';
        paidToSel.innerHTML = '';
        members.forEach(m => {
            const o1 = document.createElement('option');
            o1.value = m.id;
            o1.textContent = m.name;
            paidBySel.appendChild(o1);

            const o2 = document.createElement('option');
            o2.value = m.id;
            o2.textContent = m.name;
            paidToSel.appendChild(o2);
        });

        const myId = findMyParticipantId(members);
        paidBySel.value = existing ? existing.paidBy : (myId || (members[0]?.id || ''));
        if (existing && existing.paidTo) {
            paidToSel.value = existing.paidTo;
        } else {
            const other = members.find(m => m.id !== paidBySel.value) || members[0];
            if (other) paidToSel.value = other.id;
        }

        // Atividades vinculadas ao período
        const actSel = document.getElementById('finExpenseActivityId');
        actSel.innerHTML = '<option value="">Nenhuma</option>';
        (st.ideas || [])
            .filter(i => i.resenhaId === selectedPeriodId)
            .forEach(i => {
                const opt = document.createElement('option');
                opt.value = i.id;
                opt.textContent = i.title;
                actSel.appendChild(opt);
            });
        actSel.value = existing && existing.activityId ? existing.activityId : '';

        // Divisão
        const splitMode = existing && existing.splitMode === 'exact' ? 'exact' : 'equal';
        document.getElementById('finSplitMode').value = splitMode;

        modalSplitDraft = new Map();
        const existingSplitsMap = new Map((existing?.splits || []).map(s => [s.participantId, Number(s.amountCents) || 0]));
        members.forEach(m => {
            if (existing && existing.type !== 'settlement') {
                const hasSplit = existingSplitsMap.has(m.id);
                modalSplitDraft.set(m.id, {
                    checked: hasSplit,
                    exactCents: hasSplit ? existingSplitsMap.get(m.id) : 0
                });
            } else {
                modalSplitDraft.set(m.id, { checked: true, exactCents: 0 });
            }
        });

        toggleExpenseModalTypeFields();
        renderSplitRows(members);
        app().openModal('finExpenseModal');
    }

    function handleSaveExpense(e) {
        e.preventDefault();
        if (!selectedPeriodId) return;

        const st = app().getState();
        const id = document.getElementById('finExpenseId').value || app().uid('exp');
        const existing = (st.expenses || []).find(x => x.id === id);
        const members = getExpenseEligibleMembers(selectedPeriodId, existing);

        const type = document.getElementById('finExpenseType').value === 'settlement' ? 'settlement' : 'expense';
        const title = document.getElementById('finExpenseTitle').value.trim();
        const amountCents = toCents(document.getElementById('finExpenseAmount').value);
        const date = document.getElementById('finExpenseDate').value;
        const paidBy = document.getElementById('finExpensePaidBy').value;

        if (!title || amountCents <= 0 || !date || !paidBy) {
            app().showToast('Preencha título, valor, data e pagador.');
            return;
        }

        let paidTo = null;
        let splitMode = 'equal';
        let splits = [];
        let activityId = '';

        if (type === 'settlement') {
            paidTo = document.getElementById('finExpensePaidTo').value;
            if (!paidTo || paidTo === paidBy) {
                app().showToast('Selecione um recebedor diferente do pagador.');
                return;
            }
        } else {
            activityId = document.getElementById('finExpenseActivityId').value || '';
            splitMode = document.getElementById('finSplitMode').value === 'exact' ? 'exact' : 'equal';
            const checkedMembers = members.filter(m => modalSplitDraft.get(m.id)?.checked);
            if (!checkedMembers.length) {
                app().showToast('Selecione pelo menos 1 participante na divisão.');
                return;
            }
            if (splitMode === 'equal') {
                splits = distributeEqualCents(amountCents, checkedMembers.map(m => m.id));
            } else {
                splits = checkedMembers.map(m => ({
                    participantId: m.id,
                    amountCents: modalSplitDraft.get(m.id)?.exactCents || 0
                }));
                const sumCents = splits.reduce((acc, s) => acc + s.amountCents, 0);
                if (sumCents !== amountCents) {
                    app().showToast('A soma dos valores exatos precisa fechar com o total.');
                    return;
                }
            }
        }

        // Garante que participantes do período sejam persistidos no state antes de salvar
        const entry = getPeriodParticipantsEntry(selectedPeriodId);
        if (!entry.updatedAt) entry.updatedAt = Date.now();

        const record = {
            id,
            resenhaId: selectedPeriodId,
            type,
            title,
            amountCents,
            date,
            paidBy,
            paidTo,
            splitMode,
            splits,
            activityId,
            updatedAt: Date.now()
        };

        if (!Array.isArray(st.expenses)) st.expenses = [];
        const idx = st.expenses.findIndex(x => x.id === id);
        if (idx >= 0) st.expenses[idx] = record;
        else st.expenses.push(record);

        app().closeAllModals();
        app().commitState();
        app().showToast(`"${record.title}" salvo!`);
    }

    function handleDeleteExpense() {
        const id = document.getElementById('finExpenseId').value;
        if (!id) return;
        const st = app().getState();
        st.deletedIds[id] = Date.now();
        st.expenses = (st.expenses || []).filter(e => e.id !== id);
        app().closeAllModals();
        app().commitState();
        app().showToast('Despesa excluída.');
    }

    // ======================================================================
    // EVENTOS & INICIALIZAÇÃO
    // ======================================================================

    function bindEvents() {
        document.getElementById('finPeriodSelect').addEventListener('change', (e) => {
            selectedPeriodId = e.target.value;
            render();
        });

        document.getElementById('btnFinCreatePeriod').addEventListener('click', () => {
            app().switchErpModule('cronograma');
            app().openResenhaModal();
        });

        document.getElementById('btnFinNewExpense').addEventListener('click', () => openExpenseModal());
        document.getElementById('btnFinParticipants').addEventListener('click', openParticipantsModal);

        document.querySelectorAll('#finTabs .fin-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                activeTab = btn.dataset.finTab === 'balances' ? 'balances' : 'expenses';
                render();
            });
        });

        document.getElementById('finExpenseType').addEventListener('change', toggleExpenseModalTypeFields);

        const refreshSplitFromModal = () => {
            if (!selectedPeriodId) return;
            const id = document.getElementById('finExpenseId').value;
            const st = app().getState();
            const existing = id ? (st.expenses || []).find(e => e.id === id) : null;
            const members = getExpenseEligibleMembers(selectedPeriodId, existing);
            renderSplitRows(members);
        };

        document.getElementById('finSplitMode').addEventListener('change', () => {
            const mode = document.getElementById('finSplitMode').value;
            if (mode === 'exact') {
                const totalCents = toCents(document.getElementById('finExpenseAmount').value);
                const checkedIds = Array.from(modalSplitDraft.entries())
                    .filter(([, v]) => v.checked)
                    .map(([k]) => k);
                const sumCurrent = checkedIds.reduce((acc, k) => acc + (modalSplitDraft.get(k)?.exactCents || 0), 0);
                if (totalCents > 0 && sumCurrent === 0 && checkedIds.length) {
                    distributeEqualCents(totalCents, checkedIds).forEach(s => {
                        const d = modalSplitDraft.get(s.participantId);
                        if (d) d.exactCents = s.amountCents;
                    });
                }
            }
            refreshSplitFromModal();
        });

        document.getElementById('finExpenseAmount').addEventListener('input', refreshSplitFromModal);
        document.getElementById('finExpenseForm').addEventListener('submit', handleSaveExpense);
        document.getElementById('btnDeleteFinExpense').addEventListener('click', handleDeleteExpense);

        document.getElementById('btnAddFinParticipant').addEventListener('click', () => {
            if (!selectedPeriodId) return;
            const input = document.getElementById('finNewParticipantName');
            const name = input.value.trim();
            if (!name) return;

            const entry = getPeriodParticipantsEntry(selectedPeriodId);
            const duplicate = entry.members.some(m => m.name.trim().toLowerCase() === name.toLowerCase());
            if (duplicate) {
                app().showToast('Já existe um participante com esse nome.');
                return;
            }
            entry.members.push({
                id: app().uid('part'),
                name,
                userId: null,
                active: true
            });
            entry.updatedAt = Date.now();
            input.value = '';
            app().commitState();
            renderParticipantsModalList();
        });

        document.getElementById('finNewParticipantName').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('btnAddFinParticipant').click();
            }
        });

        document.getElementById('btnSyncRoomParticipants').addEventListener('click', () => {
            if (!selectedPeriodId) return;
            mergeRoomMembersIntoPeriod(selectedPeriodId, true);
            app().commitState();
            renderParticipantsModalList();
            app().showToast('Participantes da sala sincronizados.');
        });
    }

    function init() {
        if (initialized || !app()) return;
        initialized = true;
        bindEvents();
        render();
    }

    function onRoomMembersUpdated() {
        if (!app() || !selectedPeriodId) return;
        mergeRoomMembersIntoPeriod(selectedPeriodId, false);
        render();
        if (document.getElementById('finParticipantsModal')?.classList.contains('open')) {
            renderParticipantsModalList();
        }
    }

    window.RezenhaFinanceiro = {
        init,
        render,
        onRoomMembersUpdated
    };

    if (window.RezenhaApp) {
        init();
    }
})();
