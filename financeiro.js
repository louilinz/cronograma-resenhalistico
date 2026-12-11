/* ==========================================================================
   REƧENHA — MÓDULO FINANCEIRO (ESTILO TRICOUNT / DYNAMICS UI)
   Participantes por Período, CRUD de Despesas/Acertos, Saldos e Quem Paga Quem
   ========================================================================== */

(function () {
    'use strict';

    let initialized = false;
    let selectedPeriodId = '';
    let activeTab = 'expenses'; // 'expenses' | 'balances' | 'settlements'
    let modalSplitDraft = new Map(); // participantId -> { checked: boolean, exactCents: number }
    let isMultiPayerMode = false;
    let modalPayersDraft = new Map(); // participantId -> { checked: boolean, amountCents: number }
    let modalPeriodId = '';
    let pendingReceiptBlob = null;
    let pendingReceiptName = '';
    let existingReceiptPath = '';
    let removeExistingReceipt = false;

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

    function buildRoomMemberSeeds(periodId) {
        const periodMembers = syncApi() && typeof syncApi().getPeriodMembers === 'function'
            ? syncApi().getPeriodMembers(periodId)
            : [];
        if (periodMembers.length) {
            return periodMembers.map(m => ({
                userId: m.userId,
                name: m.name || m.email || 'Participante',
                pixKey: m.pixKey || ''
            }));
        }
        const roomMembers = syncApi() && typeof syncApi().getRoomMembers === 'function'
            ? syncApi().getRoomMembers()
            : [];
        if (roomMembers.length) {
            return roomMembers.map(m => ({
                userId: m.userId,
                name: m.name || m.email || 'Participante',
                pixKey: m.pixKey || ''
            }));
        }
        const cur = syncApi() && typeof syncApi().getCurrentUser === 'function'
            ? syncApi().getCurrentUser()
            : null;
        if (cur) {
            return [{ userId: cur.id, name: cur.name || cur.email || 'Eu', pixKey: cur.pixKey || '' }];
        }
        return [{ userId: null, name: 'Eu', pixKey: '' }];
    }

    function mergeRoomMembersIntoPeriod(periodId, touchTimestamp) {
        if (!periodId) return [];
        const entry = getPeriodParticipantsEntry(periodId);
        const seeds = buildRoomMemberSeeds(periodId);
        let changed = false;

        if (!entry.members.length) {
            entry.members = seeds.map((s, idx) => ({
                id: s.userId ? `part_u_${s.userId}` : (idx === 0 ? 'part_local_me' : app().uid('part')),
                name: s.name,
                userId: s.userId,
                pixKey: s.pixKey || '',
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
                    if ((s.pixKey || '') !== (existing.pixKey || '')) {
                        existing.pixKey = s.pixKey || '';
                        changed = true;
                    }
                } else {
                    entry.members.push({
                        id: `part_u_${s.userId}`,
                        name: s.name,
                        userId: s.userId,
                        pixKey: s.pixKey || '',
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

    function getExpensePayers(exp) {
        if (!exp) return [];
        if (Array.isArray(exp.payers) && exp.payers.length) {
            const valid = exp.payers
                .filter(p => p && p.participantId && (Number(p.amountCents) || 0) > 0)
                .map(p => ({ participantId: p.participantId, amountCents: Number(p.amountCents) || 0 }));
            if (valid.length) return valid;
        }
        if (exp.paidBy) {
            return [{ participantId: exp.paidBy, amountCents: Number(exp.amountCents) || 0 }];
        }
        return [];
    }

    function formatPayersLabel(payers, members) {
        if (!payers.length) return 'Desconhecido';
        if (payers.length === 1) return getMemberName(members, payers[0].participantId);
        if (payers.length === 2) {
            return `${getMemberName(members, payers[0].participantId)} e ${getMemberName(members, payers[1].participantId)}`;
        }
        return `${getMemberName(members, payers[0].participantId)} + ${payers.length - 1}`;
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
            if (myId) {
                getExpensePayers(exp).forEach(p => {
                    if (p.participantId === myId) myBalanceCents += p.amountCents;
                });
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
        const kpiGrid = document.getElementById('finKpiGrid');
        if (kpiGrid) kpiGrid.style.display = activeTab === 'settlements' ? 'none' : 'grid';

        document.getElementById('finTabExpenses').style.display = activeTab === 'expenses' ? 'block' : 'none';
        document.getElementById('finTabBalances').style.display = activeTab === 'balances' ? 'block' : 'none';
        document.getElementById('finTabSettlements').style.display = activeTab === 'settlements' ? 'block' : 'none';

        if (activeTab === 'expenses') {
            renderExpensesList(expenses, members, activePeriod.id);
        } else if (activeTab === 'balances') {
            renderBalancesTab(expenses, members, activePeriod);
        } else {
            renderSettlementsTab();
        }
    }

    function compressReceiptImage(file, maxSize = 1200, quality = 0.78) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                let w = img.width;
                let h = img.height;
                if (w > maxSize || h > maxSize) {
                    if (w >= h) {
                        h = Math.round((h * maxSize) / w);
                        w = maxSize;
                    } else {
                        w = Math.round((w * maxSize) / h);
                        h = maxSize;
                    }
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                canvas.toBlob((blob) => {
                    if (blob) resolve(blob);
                    else reject(new Error('Falha ao comprimir imagem.'));
                }, 'image/jpeg', quality);
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('Imagem inválida.'));
            };
            img.src = url;
        });
    }

    async function openReceiptPreviewByPath(path) {
        if (!path || !syncApi() || typeof syncApi().getReceiptSignedUrl !== 'function') return;
        const signedUrl = await syncApi().getReceiptSignedUrl(path);
        if (!signedUrl) return;
        document.getElementById('finReceiptViewImg').src = signedUrl;
        app().openModal('finReceiptViewModal');
    }

    function copyPixText(pixKey) {
        if (!pixKey) return;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(pixKey)
                .then(() => app().showToast('Chave Pix copiada!'))
                .catch(() => {
                    if (fallbackCopyText(pixKey)) app().showToast('Chave Pix copiada!');
                });
        } else if (fallbackCopyText(pixKey)) {
            app().showToast('Chave Pix copiada!');
        }
    }

    function getLivePixKey(member) {
        if (!member) return '';
        if (member.userId && syncApi() && typeof syncApi().getProfile === 'function') {
            const prof = syncApi().getProfile(member.userId);
            if (prof && typeof prof.pix_key === 'string') return prof.pix_key;
        }
        return member.pixKey || '';
    }

    function buildPeriodOriginSummary(period, expenses) {
        const titles = [];
        expenses.forEach(e => {
            if (e.type !== 'settlement' && e.title && !titles.includes(e.title)) {
                titles.push(e.title);
            }
        });
        if (!titles.length) return period.title || 'Período';
        const shown = titles.slice(0, 3).join(', ');
        const extra = titles.length > 3 ? ` +${titles.length - 3}` : '';
        return `${period.title}: ${shown}${extra}`.slice(0, 280);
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

            const payers = getExpensePayers(exp);
            let metaText = '';
            let badgeHtml = '';

            if (isSettle) {
                const payerName = getMemberName(members, exp.paidBy);
                const toName = getMemberName(members, exp.paidTo);
                metaText = `${esc(payerName)} pagou para ${esc(toName)}`;
                badgeHtml = '<span class="fin-badge is-accent">Acerto</span>';
            } else {
                metaText = `Pago por ${esc(formatPayersLabel(payers, members))}`;
                const act = exp.activityId ? ideasById.get(exp.activityId) : null;
                if (act) {
                    badgeHtml = `<span class="fin-badge">${esc(act.title)}</span>`;
                }
            }

            const splitLabel = isSettle
                ? 'Transferência'
                : `${(exp.splits || []).length}x ${exp.splitMode === 'exact' ? 'Exato' : 'Igual'}`;

            const receiptBadgeHtml = exp.receiptPath
                ? '<button type="button" class="fin-badge is-receipt" data-view-receipt="1">Recibo</button>'
                : '';

            row.innerHTML = `
                <div class="fin-expense-left">
                    <div class="fin-expense-date">${esc(formatShortDate(exp.date))}</div>
                    <div class="fin-expense-info">
                        <div class="fin-expense-title-row">
                            <span class="fin-expense-title">${esc(exp.title)}</span>
                            ${badgeHtml}
                            ${receiptBadgeHtml}
                        </div>
                        <div class="fin-expense-meta">${metaText}</div>
                    </div>
                </div>
                <div class="fin-expense-right">
                    <span class="fin-expense-amount">${formatBRL(exp.amountCents)}</span>
                    <span class="fin-expense-split-info">${esc(splitLabel)}</span>
                </div>
            `;

            const recBtn = row.querySelector('[data-view-receipt]');
            if (recBtn) {
                recBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openReceiptPreviewByPath(exp.receiptPath);
                });
            }

            row.addEventListener('click', () => openExpenseModal(exp.id));
            list.appendChild(row);
        });
    }

    function computeAllBalances(expenses, members) {
        const map = new Map();
        const memberById = new Map(members.map(m => [m.id, m]));

        const ensureEntry = (id) => {
            if (!id) return null;
            if (!map.has(id)) {
                const mem = memberById.get(id);
                map.set(id, {
                    id,
                    userId: mem?.userId || null,
                    pixKey: getLivePixKey(mem),
                    name: getMemberName(members, id),
                    paidCents: 0,
                    owedCents: 0,
                    netCents: 0
                });
            }
            return map.get(id);
        };

        members.forEach(m => {
            if (m.active !== false) ensureEntry(m.id);
        });

        expenses.forEach(exp => {
            const amt = Number(exp.amountCents) || 0;
            if (exp.type === 'settlement') {
                const from = ensureEntry(exp.paidBy);
                const to = ensureEntry(exp.paidTo);
                if (from) from.netCents += amt;
                if (to) to.netCents -= amt;
                return;
            }

            getExpensePayers(exp).forEach(p => {
                const payer = ensureEntry(p.participantId);
                if (payer) {
                    payer.paidCents += p.amountCents;
                    payer.netCents += p.amountCents;
                }
            });

            (exp.splits || []).forEach(s => {
                const share = Number(s.amountCents) || 0;
                const debtor = ensureEntry(s.participantId);
                if (debtor) {
                    debtor.owedCents += share;
                    debtor.netCents -= share;
                }
            });
        });

        return Array.from(map.values()).sort((a, b) => {
            if (b.netCents !== a.netCents) return b.netCents - a.netCents;
            return a.name.localeCompare(b.name);
        });
    }

    function computeMinimalTransfers(balances) {
        const debtors = balances
            .filter(b => b.netCents < 0)
            .map(b => ({ id: b.id, userId: b.userId || null, pixKey: b.pixKey || '', name: b.name, amountCents: -b.netCents }))
            .sort((a, b) => b.amountCents - a.amountCents);

        const creditors = balances
            .filter(b => b.netCents > 0)
            .map(b => ({ id: b.id, userId: b.userId || null, pixKey: b.pixKey || '', name: b.name, amountCents: b.netCents }))
            .sort((a, b) => b.amountCents - a.amountCents);

        const transfers = [];
        let di = 0;
        let ci = 0;

        while (di < debtors.length && ci < creditors.length) {
            const d = debtors[di];
            const c = creditors[ci];
            const transfer = Math.min(d.amountCents, c.amountCents);
            if (transfer > 0) {
                transfers.push({
                    fromId: d.id,
                    fromUserId: d.userId,
                    fromName: d.name,
                    toId: c.id,
                    toUserId: c.userId,
                    toPixKey: c.pixKey,
                    toName: c.name,
                    amountCents: transfer
                });
            }
            d.amountCents -= transfer;
            c.amountCents -= transfer;
            if (d.amountCents <= 0) di += 1;
            if (c.amountCents <= 0) ci += 1;
        }

        return transfers;
    }

    function registerQuickSettlement(transfer, periodIdOverride = null) {
        const targetPeriodId = periodIdOverride || selectedPeriodId;
        if (!targetPeriodId || !transfer || transfer.amountCents <= 0) return;
        const st = app().getState();
        const entry = getPeriodParticipantsEntry(targetPeriodId);
        if (!entry.updatedAt) entry.updatedAt = Date.now();

        if (!Array.isArray(st.expenses)) st.expenses = [];
        st.expenses.push({
            id: app().uid('exp'),
            resenhaId: targetPeriodId,
            type: 'settlement',
            title: 'Acerto',
            amountCents: transfer.amountCents,
            date: app().toDateStr(new Date()),
            paidBy: transfer.fromId,
            payers: [{ participantId: transfer.fromId, amountCents: transfer.amountCents }],
            paidTo: transfer.toId,
            splitMode: 'equal',
            splits: [],
            activityId: '',
            updatedAt: Date.now()
        });

        app().commitState();
        app().showToast('Acerto confirmado!');
    }

    function findMatchingPendingAcerto(periodId, transfer) {
        if (!transfer.fromUserId || !transfer.toUserId) return null;
        const acertos = syncApi() && typeof syncApi().getAcertosPix === 'function'
            ? syncApi().getAcertosPix()
            : [];
        return acertos.find(a =>
            a.status === 'pending' &&
            a.periodo_id === periodId &&
            a.from_user_id === transfer.fromUserId &&
            a.to_user_id === transfer.toUserId &&
            Number(a.amount_cents) === Number(transfer.amountCents)
        ) || null;
    }

    async function confirmReceiptForAcerto(acerto) {
        if (!acerto || !syncApi() || typeof syncApi().confirmPixPayment !== 'function') return;
        const settlementId = app().uid('exp');
        const ok = await syncApi().confirmPixPayment(acerto.id, settlementId);
        if (!ok) return;

        const st = app().getState();
        const members = mergeRoomMembersIntoPeriod(acerto.periodo_id, true);
        const fromMem = members.find(m => m.userId === acerto.from_user_id);
        const toMem = members.find(m => m.userId === acerto.to_user_id);
        const fromId = fromMem ? fromMem.id : `part_u_${acerto.from_user_id}`;
        const toId = toMem ? toMem.id : `part_u_${acerto.to_user_id}`;

        if (!Array.isArray(st.expenses)) st.expenses = [];
        st.expenses.push({
            id: settlementId,
            resenhaId: acerto.periodo_id,
            type: 'settlement',
            title: 'Acerto Pix',
            amountCents: Number(acerto.amount_cents),
            date: app().toDateStr(new Date()),
            paidBy: fromId,
            payers: [{ participantId: fromId, amountCents: Number(acerto.amount_cents) }],
            paidTo: toId,
            splitMode: 'equal',
            splits: [],
            activityId: '',
            updatedAt: Date.now()
        });

        app().commitState();
        app().showToast('Recebimento confirmado!');
    }

    async function handleTransferStageAction(transfer, periodId, originSummary) {
        const cur = syncApi() && typeof syncApi().getCurrentUser === 'function'
            ? syncApi().getCurrentUser()
            : null;

        if (cur && transfer.toUserId && cur.id === transfer.toUserId) {
            registerQuickSettlement(transfer, periodId);
            return;
        }

        if (cur && transfer.fromUserId && transfer.toUserId && syncApi() && typeof syncApi().reportPixPayment === 'function') {
            const created = await syncApi().reportPixPayment({
                periodoId: periodId,
                fromUserId: transfer.fromUserId,
                toUserId: transfer.toUserId,
                amountCents: transfer.amountCents,
                originSummary
            });
            if (created) {
                app().showToast(`Pagamento informado! Aguardando ${transfer.toName} confirmar.`);
            }
            return;
        }

        registerQuickSettlement(transfer, periodId);
    }

    function fallbackCopyText(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch (_) {
            ok = false;
        }
        ta.remove();
        return ok;
    }

    function copySummaryToClipboard(activePeriod, expenses, balances, transfers) {
        const regularExpenses = expenses.filter(e => e.type !== 'settlement');
        const expenseCount = regularExpenses.length;
        const totalCents = regularExpenses.reduce((acc, e) => acc + (Number(e.amountCents) || 0), 0);

        const lines = [
            `*REƧENHA — ${activePeriod.title}*`,
            `Total: ${formatBRL(totalCents)} (${expenseCount} ${expenseCount === 1 ? 'despesa' : 'despesas'})`,
            '',
            '*Saldos:*'
        ];

        balances.forEach(b => {
            const valStr = b.netCents > 0
                ? `+${formatBRL(b.netCents)}`
                : formatBRL(b.netCents);
            lines.push(`• ${b.name}: ${valStr}`);
        });

        lines.push('', '*Quem paga quem:*');
        if (!transfers.length) {
            lines.push('Contas quitadas!');
        } else {
            transfers.forEach(t => {
                lines.push(`• ${t.fromName} → ${t.toName}: ${formatBRL(t.amountCents)}`);
            });
        }

        const text = lines.join('\n');
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text)
                .then(() => app().showToast('Resumo copiado!'))
                .catch(() => {
                    if (fallbackCopyText(text)) app().showToast('Resumo copiado!');
                    else app().showToast('Não foi possível copiar automaticamente.');
                });
        } else if (fallbackCopyText(text)) {
            app().showToast('Resumo copiado!');
        } else {
            app().showToast('Não foi possível copiar automaticamente.');
        }
    }

    function renderBalancesTab(expenses, members, activePeriod) {
        const container = document.getElementById('finBalancesContainer');
        const esc = app().escapeHtml;

        if (!expenses.length) {
            container.innerHTML = '<div class="fin-empty-state"><p>Nenhuma despesa lançada neste período.</p></div>';
            return;
        }

        const balances = computeAllBalances(expenses, members);
        const transfers = computeMinimalTransfers(balances);
        const maxAbs = Math.max(1, ...balances.map(b => Math.abs(b.netCents)));

        container.innerHTML = '';
        const stack = document.createElement('div');
        stack.className = 'fin-balances-stack';

        // 1. Cartão de Saldos por Participante
        const balancesBox = document.createElement('div');
        balancesBox.className = 'dashboard-box';
        balancesBox.innerHTML = `
            <div class="dashboard-box-header">
                <span>Saldos</span>
                <button type="button" class="btn-dynamics btn-dynamics-sm fin-header-btn" data-fin-copy="1">Copiar Resumo</button>
            </div>
            <div class="dashboard-box-body">
                <div class="fin-balance-list"></div>
            </div>
        `;

        balancesBox.querySelector('[data-fin-copy]').addEventListener('click', () => {
            copySummaryToClipboard(activePeriod, expenses, balances, transfers);
        });

        const balList = balancesBox.querySelector('.fin-balance-list');
        balances.forEach(b => {
            const pct = Math.min(50, Math.round((Math.abs(b.netCents) / maxAbs) * 50));
            const statusCls = b.netCents > 0 ? 'is-positive' : (b.netCents < 0 ? 'is-negative' : 'is-zero');
            const valText = (b.netCents > 0 ? '+' : '') + formatBRL(b.netCents);
            const barHtml = b.netCents !== 0
                ? `<div class="fin-balance-bar ${statusCls}" style="width:${pct}%;"></div>`
                : '';

            const row = document.createElement('div');
            row.className = 'fin-balance-row';
            row.innerHTML = `
                <div class="fin-balance-top">
                    <span class="fin-balance-name">${esc(b.name)}</span>
                    <span class="fin-balance-val ${statusCls}">${valText}</span>
                </div>
                <div class="fin-balance-track">${barHtml}</div>
                <div class="fin-balance-sub">Pagou ${formatBRL(b.paidCents)} &bull; Parte ${formatBRL(b.owedCents)}</div>
            `;
            balList.appendChild(row);
        });

        // 2. Cartão Quem Paga Quem (Simplificação de Dívidas)
        const transfersBox = document.createElement('div');
        transfersBox.className = 'dashboard-box';
        const badgeText = transfers.length
            ? `${transfers.length} ${transfers.length === 1 ? 'transferência' : 'transferências'}`
            : 'Quitado';

        transfersBox.innerHTML = `
            <div class="dashboard-box-header">
                <span>Quem paga quem</span>
                <span class="fin-header-badge">${esc(badgeText)}</span>
            </div>
            <div class="dashboard-box-body"></div>
        `;

        const tBody = transfersBox.querySelector('.dashboard-box-body');
        if (!transfers.length) {
            tBody.innerHTML = '<div class="fin-settled-banner">Contas quitadas! Nenhum acerto pendente.</div>';
        } else {
            const tList = document.createElement('div');
            tList.className = 'fin-transfer-list';
            const curUser = syncApi() && typeof syncApi().getCurrentUser === 'function' ? syncApi().getCurrentUser() : null;
            const originSummary = buildPeriodOriginSummary(activePeriod, expenses);

            transfers.forEach(t => {
                const pending = findMatchingPendingAcerto(activePeriod.id, t);
                const isRecipient = Boolean(curUser && t.toUserId === curUser.id);
                const isPayer = Boolean(curUser && t.fromUserId === curUser.id);

                const row = document.createElement('div');
                row.className = 'fin-transfer-row';

                let actionsHtml = '';
                if (pending) {
                    if (isRecipient) {
                        actionsHtml = `
                            <span class="fin-stage-badge is-pending">Aguardando confirmação</span>
                            <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-t-act="confirm-receipt">Confirmar Recebimento</button>
                            <button type="button" class="btn-dynamics btn-dynamics-sm" data-t-act="cancel-pending">Recusar</button>
                        `;
                    } else if (isPayer) {
                        actionsHtml = `
                            <span class="fin-stage-badge is-pending">Aguardando ${esc(t.toName)}</span>
                            <button type="button" class="btn-dynamics btn-dynamics-sm" data-t-act="cancel-pending">Cancelar</button>
                        `;
                    } else {
                        actionsHtml = `<span class="fin-stage-badge is-pending">Aguardando ${esc(t.toName)}</span>`;
                    }
                } else {
                    const btnLabel = isRecipient ? 'Confirmar Recebimento' : 'Informar Pagamento';
                    actionsHtml = `<button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-t-act="stage1">${btnLabel}</button>`;
                }

                row.innerHTML = `
                    <div class="fin-transfer-route">
                        <strong>${esc(t.fromName)}</strong>
                        <span class="fin-transfer-arrow" aria-hidden="true">&rarr;</span>
                        <strong>${esc(t.toName)}</strong>
                    </div>
                    <div class="fin-transfer-right">
                        <span class="fin-transfer-amount">${formatBRL(t.amountCents)}</span>
                        ${actionsHtml}
                    </div>
                `;

                const s1Btn = row.querySelector('[data-t-act="stage1"]');
                if (s1Btn) {
                    s1Btn.addEventListener('click', () => handleTransferStageAction(t, activePeriod.id, originSummary));
                }
                const confBtn = row.querySelector('[data-t-act="confirm-receipt"]');
                if (confBtn && pending) {
                    confBtn.addEventListener('click', () => confirmReceiptForAcerto(pending));
                }
                const cancelBtn = row.querySelector('[data-t-act="cancel-pending"]');
                if (cancelBtn && pending) {
                    cancelBtn.addEventListener('click', () => syncApi().cancelPixPayment(pending.id));
                }
                tList.appendChild(row);
            });

            tBody.appendChild(tList);
        }

        stack.appendChild(balancesBox);
        stack.appendChild(transfersBox);
        container.appendChild(stack);
    }

    function renderSettlementsTab() {
        const container = document.getElementById('finSettlementsContainer');
        const esc = app().escapeHtml;
        const st = app().getState();
        const periods = getSortedPeriods();
        const curUser = syncApi() && typeof syncApi().getCurrentUser === 'function' ? syncApi().getCurrentUser() : null;
        const myUid = curUser ? curUser.id : null;
        const acertos = syncApi() && typeof syncApi().getAcertosPix === 'function' ? syncApi().getAcertosPix() : [];

        container.innerHTML = '';
        const stack = document.createElement('div');
        stack.className = 'fin-balances-stack';

        // Coleta todas as transferências pendentes em todos os períodos
        const myDebts = [];
        const myReceivables = [];

        periods.forEach(p => {
            const pExpenses = (st.expenses || []).filter(e => e.resenhaId === p.id);
            if (!pExpenses.length) return;
            const members = mergeRoomMembersIntoPeriod(p.id, false);
            const myPartId = findMyParticipantId(members);
            const balances = computeAllBalances(pExpenses, members);
            const transfers = computeMinimalTransfers(balances);
            const originSummary = buildPeriodOriginSummary(p, pExpenses);

            transfers.forEach(t => {
                const isMineToPay = myUid ? (t.fromUserId === myUid) : (t.fromId === myPartId);
                const isMineToReceive = myUid ? (t.toUserId === myUid) : (t.toId === myPartId);
                if (isMineToPay) myDebts.push({ period: p, transfer: t, originSummary });
                else if (isMineToReceive) myReceivables.push({ period: p, transfer: t, originSummary });
            });
        });

        // 1. Aguardando sua confirmação (como recebedor)
        const pendingToConfirm = myUid
            ? acertos.filter(a => a.status === 'pending' && a.to_user_id === myUid)
            : [];

        if (pendingToConfirm.length) {
            const box = document.createElement('div');
            box.className = 'dashboard-box';
            box.innerHTML = `
                <div class="dashboard-box-header">
                    <span>Aguardando sua confirmação</span>
                    <span class="fin-header-badge">${pendingToConfirm.length}</span>
                </div>
                <div class="dashboard-box-body"><div class="fin-settlement-list"></div></div>
            `;
            const listEl = box.querySelector('.fin-settlement-list');

            pendingToConfirm.forEach(a => {
                const prof = syncApi()?.getProfile?.(a.from_user_id);
                const fromName = prof?.display_name || prof?.email || 'Participante';
                const card = document.createElement('div');
                card.className = 'fin-settlement-card';
                card.innerHTML = `
                    <div class="fin-settlement-top">
                        <div class="fin-settlement-main">
                            <div class="fin-settlement-title">${esc(fromName)} &rarr; Você</div>
                            <div class="fin-settlement-amount">${formatBRL(a.amount_cents)}</div>
                            <div class="fin-settlement-origin">Origem: ${esc(a.origin_summary || 'Período')}</div>
                        </div>
                        <div class="fin-settlement-actions">
                            <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-s-act="confirm">Confirmar Recebimento</button>
                            <button type="button" class="btn-dynamics btn-dynamics-sm" data-s-act="reject">Recusar</button>
                        </div>
                    </div>
                `;
                card.querySelector('[data-s-act="confirm"]').addEventListener('click', () => confirmReceiptForAcerto(a));
                card.querySelector('[data-s-act="reject"]').addEventListener('click', () => syncApi().cancelPixPayment(a.id));
                listEl.appendChild(card);
            });
            stack.appendChild(box);
        }

        // 2. O que você deve (consolidado)
        const debtsBox = document.createElement('div');
        debtsBox.className = 'dashboard-box';
        debtsBox.innerHTML = `
            <div class="dashboard-box-header">
                <span>O que você deve</span>
                <span class="fin-header-badge">${myDebts.length}</span>
            </div>
            <div class="dashboard-box-body"></div>
        `;
        const debtsBody = debtsBox.querySelector('.dashboard-box-body');
        if (!myDebts.length) {
            debtsBody.innerHTML = '<div class="fin-settled-banner">Você não tem pagamentos pendentes.</div>';
        } else {
            const listEl = document.createElement('div');
            listEl.className = 'fin-settlement-list';

            myDebts.forEach(({ period, transfer, originSummary }) => {
                const pending = findMatchingPendingAcerto(period.id, transfer);
                const pixKey = transfer.toPixKey || '';
                const card = document.createElement('div');
                card.className = 'fin-settlement-card';

                const actionHtml = pending
                    ? `<span class="fin-stage-badge is-pending">Aguardando confirmação</span>
                       <button type="button" class="btn-dynamics btn-dynamics-sm" data-d-act="cancel">Cancelar</button>`
                    : `<button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-d-act="pay">Confirmar Pagamento</button>`;

                const pixHtml = pixKey
                    ? `<div class="fin-pix-copy-box">
                           <span class="fin-pix-code">${esc(pixKey)}</span>
                           <button type="button" class="btn-dynamics btn-dynamics-sm" data-d-act="copy-pix">Copiar Pix</button>
                       </div>`
                    : `<div class="fin-pix-copy-box">
                           <span class="fin-pix-code" style="color:var(--color-muted);">Chave Pix não cadastrada por ${esc(transfer.toName)}</span>
                       </div>`;

                card.innerHTML = `
                    <div class="fin-settlement-top">
                        <div class="fin-settlement-main">
                            <div class="fin-settlement-title">${esc(transfer.toName)}</div>
                            <div class="fin-settlement-amount">${formatBRL(transfer.amountCents)}</div>
                            <div class="fin-settlement-origin">Origem: ${esc(originSummary)}</div>
                        </div>
                        <div class="fin-settlement-actions">${actionHtml}</div>
                    </div>
                    ${pixHtml}
                `;

                const payBtn = card.querySelector('[data-d-act="pay"]');
                if (payBtn) {
                    payBtn.addEventListener('click', () => handleTransferStageAction(transfer, period.id, originSummary));
                }
                const cancelBtn = card.querySelector('[data-d-act="cancel"]');
                if (cancelBtn && pending) {
                    cancelBtn.addEventListener('click', () => syncApi().cancelPixPayment(pending.id));
                }
                const copyBtn = card.querySelector('[data-d-act="copy-pix"]');
                if (copyBtn) {
                    copyBtn.addEventListener('click', () => copyPixText(pixKey));
                }

                listEl.appendChild(card);
            });

            debtsBody.appendChild(listEl);
        }
        stack.appendChild(debtsBox);

        // 3. O que têm para te pagar
        if (myReceivables.length) {
            const recBox = document.createElement('div');
            recBox.className = 'dashboard-box';
            recBox.innerHTML = `
                <div class="dashboard-box-header">
                    <span>A receber</span>
                    <span class="fin-header-badge">${myReceivables.length}</span>
                </div>
                <div class="dashboard-box-body"><div class="fin-settlement-list"></div></div>
            `;
            const recList = recBox.querySelector('.fin-settlement-list');

            myReceivables.forEach(({ period, transfer, originSummary }) => {
                const pending = findMatchingPendingAcerto(period.id, transfer);
                const card = document.createElement('div');
                card.className = 'fin-settlement-card';
                card.innerHTML = `
                    <div class="fin-settlement-top">
                        <div class="fin-settlement-main">
                            <div class="fin-settlement-title">${esc(transfer.fromName)}</div>
                            <div class="fin-settlement-amount">${formatBRL(transfer.amountCents)}</div>
                            <div class="fin-settlement-origin">Origem: ${esc(originSummary)}</div>
                        </div>
                        <div class="fin-settlement-actions">
                            ${pending ? '<span class="fin-stage-badge is-pending">Informado</span>' : ''}
                            <button type="button" class="btn-dynamics btn-dynamics-primary btn-dynamics-sm" data-r-act="confirm">Confirmar Recebimento</button>
                        </div>
                    </div>
                `;
                card.querySelector('[data-r-act="confirm"]').addEventListener('click', () => {
                    if (pending) confirmReceiptForAcerto(pending);
                    else registerQuickSettlement(transfer, period.id);
                });
                recList.appendChild(card);
            });
            stack.appendChild(recBox);
        }

        container.appendChild(stack);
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
                        (e.paidBy === member.id ||
                         e.paidTo === member.id ||
                         getExpensePayers(e).some(p => p.participantId === member.id) ||
                         (e.splits || []).some(s => s.participantId === member.id))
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
            getExpensePayers(existingExpense).forEach(p => referencedIds.add(p.participantId));
            (existingExpense.splits || []).forEach(s => referencedIds.add(s.participantId));
        }
        const filtered = allMembers.filter(m => m.active !== false || referencedIds.has(m.id));
        return filtered.length ? filtered : allMembers;
    }

    function syncMultiPayerUi() {
        const isSettle = document.getElementById('finExpenseType').value === 'settlement';
        const memberCount = document.getElementById('finExpensePaidBy').options.length;
        const toggleBtn = document.getElementById('btnFinToggleMultiPayer');
        const paidBySel = document.getElementById('finExpensePaidBy');
        const multiSec = document.getElementById('finMultiPayersSection');

        if (isSettle) {
            isMultiPayerMode = false;
            toggleBtn.style.display = 'none';
            multiSec.style.display = 'none';
            paidBySel.disabled = false;
            return;
        }

        toggleBtn.style.display = memberCount > 1 ? 'inline-block' : 'none';
        if (memberCount <= 1) isMultiPayerMode = false;
        toggleBtn.classList.toggle('active', isMultiPayerMode);
        toggleBtn.textContent = isMultiPayerMode ? '1 Pagador' : '+ Pagadores';
        paidBySel.disabled = isMultiPayerMode;
        multiSec.style.display = isMultiPayerMode ? 'block' : 'none';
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
        syncMultiPayerUi();
    }

    function updateMultiPayersValidation(members) {
        const valEl = document.getElementById('finMultiPayersValidation');
        const totalCents = toCents(document.getElementById('finExpenseAmount').value);
        const checked = members.filter(m => modalPayersDraft.get(m.id)?.checked);

        valEl.classList.remove('is-ok', 'is-err');
        if (!checked.length) {
            valEl.classList.add('is-err');
            valEl.textContent = 'Selecione pelo menos 1 pagador.';
            return;
        }

        const sumCents = checked.reduce((acc, m) => acc + (modalPayersDraft.get(m.id)?.amountCents || 0), 0);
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

    function renderMultiPayersRows(members) {
        const list = document.getElementById('finMultiPayersList');
        const esc = app().escapeHtml;
        list.innerHTML = '';

        members.forEach(m => {
            const draft = modalPayersDraft.get(m.id) || { checked: false, amountCents: 0 };
            const row = document.createElement('div');
            row.className = 'fin-split-row';
            row.innerHTML = `
                <label class="fin-split-check">
                    <input type="checkbox" data-payer-id="${esc(m.id)}" ${draft.checked ? 'checked' : ''}>
                    <span>${esc(m.name)}</span>
                </label>
                <input type="number" class="fin-split-exact-input" step="0.01" min="0" value="${formatInputVal(draft.amountCents)}" ${draft.checked ? '' : 'disabled'}>
            `;

            const chk = row.querySelector('input[type="checkbox"]');
            const numInput = row.querySelector('.fin-split-exact-input');

            chk.addEventListener('change', () => {
                draft.checked = chk.checked;
                if (!chk.checked) draft.amountCents = 0;
                modalPayersDraft.set(m.id, draft);
                renderMultiPayersRows(members);
            });
            numInput.addEventListener('input', () => {
                draft.amountCents = toCents(numInput.value);
                modalPayersDraft.set(m.id, draft);
                updateMultiPayersValidation(members);
            });

            list.appendChild(row);
        });

        updateMultiPayersValidation(members);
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

    function updateReceiptUi() {
        const metaEl = document.getElementById('finReceiptMeta');
        const nameEl = document.getElementById('finReceiptFileName');
        const attachBtn = document.getElementById('btnFinAttachReceipt');
        if (!metaEl || !nameEl || !attachBtn) return;

        if (pendingReceiptBlob) {
            metaEl.style.display = 'flex';
            nameEl.textContent = pendingReceiptName || 'recibo.jpg';
            attachBtn.textContent = 'Trocar Recibo';
        } else if (existingReceiptPath && !removeExistingReceipt) {
            metaEl.style.display = 'flex';
            nameEl.textContent = 'Recibo anexado';
            attachBtn.textContent = 'Trocar Recibo';
        } else {
            metaEl.style.display = 'none';
            nameEl.textContent = '';
            attachBtn.textContent = '+ Anexar Recibo';
        }
    }

    function populateExpenseModalForPeriod(periodId, existing = null) {
        modalPeriodId = periodId;
        const st = app().getState();
        const members = getExpenseEligibleMembers(modalPeriodId, existing);

        // Preenche selects Pago por (começa indefinido em nova despesa) & Para
        const paidBySel = document.getElementById('finExpensePaidBy');
        const paidToSel = document.getElementById('finExpensePaidTo');
        paidBySel.innerHTML = '<option value="">Selecionar...</option>';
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

        paidBySel.value = existing ? (existing.paidBy || '') : '';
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
            .filter(i => i.resenhaId === modalPeriodId)
            .forEach(i => {
                const opt = document.createElement('option');
                opt.value = i.id;
                opt.textContent = i.title;
                actSel.appendChild(opt);
            });
        actSel.value = existing && existing.activityId ? existing.activityId : '';

        // Divisão e Pagadores
        const existingPayers = getExpensePayers(existing);
        isMultiPayerMode = Boolean(existing && existing.type !== 'settlement' && existingPayers.length > 1);
        modalPayersDraft = new Map();
        const existingPayersMap = new Map(existingPayers.map(p => [p.participantId, p.amountCents]));
        members.forEach(m => {
            if (existing && existing.type !== 'settlement' && existingPayers.length) {
                const amt = existingPayersMap.get(m.id) || 0;
                modalPayersDraft.set(m.id, { checked: amt > 0, amountCents: amt });
            } else {
                const isSel = Boolean(paidBySel.value && m.id === paidBySel.value);
                modalPayersDraft.set(m.id, { checked: isSel, amountCents: isSel && existing ? (Number(existing.amountCents) || 0) : 0 });
            }
        });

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
        renderMultiPayersRows(members);
        renderSplitRows(members);
    }

    function openExpenseModal(expenseId = null) {
        if (!selectedPeriodId) return;
        const st = app().getState();
        const existing = expenseId ? (st.expenses || []).find(e => e.id === expenseId) : null;
        const targetPeriodId = existing ? existing.resenhaId : selectedPeriodId;
        const periods = getSortedPeriods();
        const period = periods.find(r => r.id === targetPeriodId) || periods[0];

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

        const periodSel = document.getElementById('finExpensePeriodId');
        periodSel.innerHTML = '';
        periods.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.title;
            if (p.id === targetPeriodId) opt.selected = true;
            periodSel.appendChild(opt);
        });

        pendingReceiptBlob = null;
        pendingReceiptName = '';
        existingReceiptPath = existing?.receiptPath || '';
        removeExistingReceipt = false;
        document.getElementById('finReceiptInput').value = '';
        updateReceiptUi();

        populateExpenseModalForPeriod(targetPeriodId, existing);
        app().openModal('finExpenseModal');
    }

    async function handleSaveExpense(e) {
        e.preventDefault();
        const targetPeriodId = modalPeriodId || selectedPeriodId;
        if (!targetPeriodId) return;

        const st = app().getState();
        const id = document.getElementById('finExpenseId').value || app().uid('exp');
        const existing = (st.expenses || []).find(x => x.id === id);
        const members = getExpenseEligibleMembers(targetPeriodId, existing);

        const type = document.getElementById('finExpenseType').value === 'settlement' ? 'settlement' : 'expense';
        const title = document.getElementById('finExpenseTitle').value.trim();
        const amountCents = toCents(document.getElementById('finExpenseAmount').value);
        const date = document.getElementById('finExpenseDate').value;
        let paidBy = document.getElementById('finExpensePaidBy').value;

        if (!title || amountCents <= 0 || !date) {
            app().showToast('Preencha título, valor e data.');
            return;
        }

        let paidTo = null;
        let splitMode = 'equal';
        let splits = [];
        let payers = [];
        let activityId = '';

        if (type === 'settlement') {
            if (!paidBy) {
                app().showToast('Selecione o pagador.');
                return;
            }
            paidTo = document.getElementById('finExpensePaidTo').value;
            if (!paidTo || paidTo === paidBy) {
                app().showToast('Selecione um recebedor diferente do pagador.');
                return;
            }
            payers = [{ participantId: paidBy, amountCents }];
        } else {
            if (isMultiPayerMode) {
                payers = members
                    .filter(m => modalPayersDraft.get(m.id)?.checked && (modalPayersDraft.get(m.id)?.amountCents || 0) > 0)
                    .map(m => ({ participantId: m.id, amountCents: modalPayersDraft.get(m.id).amountCents }));
                const payerSum = payers.reduce((acc, p) => acc + p.amountCents, 0);
                if (!payers.length || payerSum !== amountCents) {
                    app().showToast('A soma dos pagadores precisa fechar com o valor total.');
                    return;
                }
                paidBy = payers[0].participantId;
            } else {
                if (!paidBy) {
                    app().showToast('Selecione quem pagou.');
                    return;
                }
                payers = [{ participantId: paidBy, amountCents }];
            }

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

        // Upload / remoção de recibo no Storage
        let receiptPath = existingReceiptPath || '';
        if (removeExistingReceipt && existingReceiptPath) {
            syncApi()?.deleteReceiptImage?.(existingReceiptPath);
            receiptPath = '';
        }
        if (pendingReceiptBlob) {
            if (existingReceiptPath && !removeExistingReceipt) {
                syncApi()?.deleteReceiptImage?.(existingReceiptPath);
            }
            const uploadedPath = await syncApi()?.uploadReceiptImage?.(targetPeriodId, id, pendingReceiptBlob);
            if (uploadedPath) receiptPath = uploadedPath;
        }

        // Garante que participantes do período sejam persistidos no state antes de salvar
        const entry = getPeriodParticipantsEntry(targetPeriodId);
        if (!entry.updatedAt) entry.updatedAt = Date.now();

        const record = {
            id,
            resenhaId: targetPeriodId,
            type,
            title,
            amountCents,
            date,
            paidBy,
            payers,
            paidTo,
            splitMode,
            splits,
            activityId,
            receiptPath,
            updatedAt: Date.now()
        };

        if (!Array.isArray(st.expenses)) st.expenses = [];
        const idx = st.expenses.findIndex(x => x.id === id);
        if (idx >= 0) st.expenses[idx] = record;
        else st.expenses.push(record);

        selectedPeriodId = targetPeriodId;
        app().closeAllModals();
        app().commitState();
        app().showToast(`"${record.title}" salvo!`);
    }

    function handleDeleteExpense() {
        const id = document.getElementById('finExpenseId').value;
        if (!id) return;
        const st = app().getState();
        const existing = (st.expenses || []).find(e => e.id === id);
        if (existing?.receiptPath) {
            syncApi()?.deleteReceiptImage?.(existing.receiptPath);
        }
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
                const t = btn.dataset.finTab;
                activeTab = (t === 'balances' || t === 'settlements') ? t : 'expenses';
                render();
            });
        });

        document.getElementById('finExpensePeriodId').addEventListener('change', (e) => {
            const nextPid = e.target.value;
            if (!nextPid) return;
            const id = document.getElementById('finExpenseId').value;
            const st = app().getState();
            const existing = id ? (st.expenses || []).find(x => x.id === id) : null;
            populateExpenseModalForPeriod(nextPid, existing);
        });

        document.getElementById('btnFinAttachReceipt').addEventListener('click', () => {
            document.getElementById('finReceiptInput').click();
        });

        document.getElementById('finReceiptInput').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                pendingReceiptBlob = await compressReceiptImage(file);
                pendingReceiptName = file.name || 'recibo.jpg';
                removeExistingReceipt = false;
                updateReceiptUi();
            } catch (err) {
                app().showToast('Não foi possível processar a imagem.');
            }
            e.target.value = '';
        });

        document.getElementById('btnFinViewReceipt').addEventListener('click', () => {
            if (pendingReceiptBlob) {
                const objUrl = URL.createObjectURL(pendingReceiptBlob);
                document.getElementById('finReceiptViewImg').src = objUrl;
                app().openModal('finReceiptViewModal');
            } else if (existingReceiptPath && !removeExistingReceipt) {
                openReceiptPreviewByPath(existingReceiptPath);
            }
        });

        document.getElementById('btnFinRemoveReceipt').addEventListener('click', () => {
            if (pendingReceiptBlob) {
                pendingReceiptBlob = null;
                pendingReceiptName = '';
            } else if (existingReceiptPath) {
                removeExistingReceipt = true;
            }
            updateReceiptUi();
        });

        document.getElementById('finExpenseType').addEventListener('change', toggleExpenseModalTypeFields);

        const getModalMembers = () => {
            const pid = modalPeriodId || selectedPeriodId;
            if (!pid) return [];
            const id = document.getElementById('finExpenseId').value;
            const st = app().getState();
            const existing = id ? (st.expenses || []).find(e => e.id === id) : null;
            return getExpenseEligibleMembers(pid, existing);
        };

        const refreshSplitFromModal = () => {
            if (!(modalPeriodId || selectedPeriodId)) return;
            const members = getModalMembers();
            renderSplitRows(members);
            if (isMultiPayerMode) {
                updateMultiPayersValidation(members);
            }
        };

        document.getElementById('btnFinToggleMultiPayer').addEventListener('click', () => {
            if (!(modalPeriodId || selectedPeriodId)) return;
            const members = getModalMembers();
            isMultiPayerMode = !isMultiPayerMode;
            if (isMultiPayerMode) {
                const totalCents = toCents(document.getElementById('finExpenseAmount').value);
                const selectedPaidBy = document.getElementById('finExpensePaidBy').value;
                const currentSum = members.reduce((acc, m) => acc + (modalPayersDraft.get(m.id)?.checked ? (modalPayersDraft.get(m.id)?.amountCents || 0) : 0), 0);
                if (currentSum === 0 && selectedPaidBy) {
                    members.forEach(m => {
                        const isCur = m.id === selectedPaidBy;
                        modalPayersDraft.set(m.id, { checked: isCur, amountCents: isCur ? totalCents : 0 });
                    });
                }
                syncMultiPayerUi();
                renderMultiPayersRows(members);
            } else {
                const firstChecked = members.find(m => modalPayersDraft.get(m.id)?.checked);
                if (firstChecked) {
                    document.getElementById('finExpensePaidBy').value = firstChecked.id;
                }
                syncMultiPayerUi();
            }
        });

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

    function getGlobalSnapshot() {
        if (!app()) {
            return { myNetCents: 0, myDebts: [], myReceivables: [], pendingToConfirm: [], periodStats: {} };
        }
        const st = app().getState();
        const periods = getSortedPeriods();
        const curUser = syncApi() && typeof syncApi().getCurrentUser === 'function' ? syncApi().getCurrentUser() : null;
        const myUid = curUser ? curUser.id : null;
        const acertos = syncApi() && typeof syncApi().getAcertosPix === 'function' ? syncApi().getAcertosPix() : [];

        let myNetCents = 0;
        const myDebts = [];
        const myReceivables = [];
        const periodStats = {};

        periods.forEach(p => {
            const pExpenses = (st.expenses || []).filter(e => e.resenhaId === p.id);
            const members = mergeRoomMembersIntoPeriod(p.id, false);
            const activeMembers = members.filter(m => m.active !== false);
            const myPartId = findMyParticipantId(members);
            const regular = pExpenses.filter(e => e.type !== 'settlement');
            const totalCents = regular.reduce((acc, e) => acc + (Number(e.amountCents) || 0), 0);

            periodStats[p.id] = {
                totalCents,
                expenseCount: regular.length,
                participantCount: activeMembers.length || members.length
            };

            if (!pExpenses.length) return;
            const balances = computeAllBalances(pExpenses, members);
            const myBal = balances.find(b => myUid ? b.userId === myUid : b.id === myPartId);
            if (myBal) myNetCents += myBal.netCents;

            const transfers = computeMinimalTransfers(balances);
            const originSummary = buildPeriodOriginSummary(p, pExpenses);

            transfers.forEach(t => {
                const pending = findMatchingPendingAcerto(p.id, t);
                const isMineToPay = myUid ? (t.fromUserId === myUid) : (t.fromId === myPartId);
                const isMineToReceive = myUid ? (t.toUserId === myUid) : (t.toId === myPartId);
                if (isMineToPay) myDebts.push({ period: p, transfer: t, originSummary, pending });
                else if (isMineToReceive) myReceivables.push({ period: p, transfer: t, originSummary, pending });
            });
        });

        const pendingToConfirm = myUid
            ? acertos.filter(a => a.status === 'pending' && a.to_user_id === myUid)
            : [];

        return { myNetCents, myDebts, myReceivables, pendingToConfirm, periodStats };
    }

    function openTab(tabName, periodId = null) {
        if (periodId) selectedPeriodId = periodId;
        activeTab = (tabName === 'balances' || tabName === 'settlements') ? tabName : 'expenses';
        app().switchErpModule('financeiro');
        render();
    }

    function openNewExpense(periodId = null) {
        if (periodId) selectedPeriodId = periodId;
        app().switchErpModule('financeiro');
        render();
        openExpenseModal();
    }

    function onRoomMembersUpdated() {
        if (!app()) return;
        if (selectedPeriodId) {
            mergeRoomMembersIntoPeriod(selectedPeriodId, false);
        }
        render();
        if (document.getElementById('finParticipantsModal')?.classList.contains('open')) {
            renderParticipantsModalList();
        }
        if (window.RezenhaDashboard && typeof window.RezenhaDashboard.render === 'function') {
            window.RezenhaDashboard.render();
        }
    }

    window.RezenhaFinanceiro = {
        init,
        render,
        onRoomMembersUpdated,
        getGlobalSnapshot,
        openTab,
        openNewExpense,
        confirmReceiptForAcerto,
        copyPixText,
        formatBRL
    };

    if (window.RezenhaApp) {
        init();
    }
})();
