/* ==========================================================================
   REƧENHA — GOOGLE AUTH + AGENDA UNIFICADA + GRUPOS & CONVITES (SUPABASE)
   Zero acesso anônimo | Perfis com Chave Pix | RLS por Período e Grupo
   ========================================================================== */

(function () {
    'use strict';

    const SUPABASE_URL = 'https://dabpxgzhfjolmdzzmidr.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_-VxjnIN7JDDSjxMZY1NBtg_CrMj0kao';

    const ACTIVE_GROUP_KEY = 'rezenha_active_group_v3';
    const PENDING_INVITE_KEY = 'cronograma_pending_invite_v2';
    const PENDING_GROUP_INVITE_KEY = 'rezenha_pending_group_invite_v3';
    const PENDING_PERIOD_INVITE_KEY = 'rezenha_pending_period_invite_v3';
    const CLIENT_SESSION_ID = 'cli_' + Math.random().toString(36).slice(2, 10);

    let hooks = {
        getState: () => ({}),
        applyRemoteState: () => {},
        applyUserAccent: () => {},
        notify: () => {}
    };

    let supaClient = null;
    let currentUser = null;
    let isBootstrappingAuth = false;
    let pushTimer = null;
    let syncQueuePromise = Promise.resolve();

    // Caches em memória do workspace unificado
    let profilesMap = new Map();       // user_id -> { user_id, display_name, email, avatar_url, pix_key }
    let groupsCache = [];              // [{ id, name, owner_id, invite_token, created_at }]
    let groupMembersMap = new Map();   // grupo_id -> [{ grupo_id, user_id, role, joined_at }]
    let periodosCache = new Map();     // periodo_id -> db row
    let periodoGroupsMap = new Map();  // periodo_id -> [grupo_id]
    let periodoGuestsMap = new Map();  // periodo_id -> [{ periodo_id, user_id, role }]
    let acertosPixCache = [];          // [{ id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at }]
    let activeGroupId = localStorage.getItem(ACTIVE_GROUP_KEY) || '';
    let periodChannels = new Map();    // periodo_id -> RealtimeChannel

    let vizTimer = null;
    let vizIndex = 0;

    const VIZ_SCENES = [
        { hex: '#CE1522', tint: 'rgba(206, 21, 34, 0.09)', badge: 'CRONOGRAMA', caption: '01 / Períodos e grade horária' },
        { hex: '#0078D4', tint: 'rgba(0, 120, 212, 0.09)', badge: 'FINANCEIRO', caption: '02 / Rateio e acertos via Pix' },
        { hex: '#107C10', tint: 'rgba(16, 124, 16, 0.09)', badge: 'GRUPOS',     caption: '03 / Turmas e convites por período' },
        { hex: '#5C2D91', tint: 'rgba(92, 45, 145, 0.09)', badge: 'MODO FOCO',  caption: '04 / Visão dedicada por período' },
        { hex: '#D83B01', tint: 'rgba(216, 59, 1, 0.09)',  badge: 'PERSONALIZÁVEL', caption: '05 / Cores e módulos estilo ERP' }
    ];

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function randomHexToken(bytesLen = 16) {
        const arr = new Uint8Array(bytesLen);
        window.crypto.getRandomValues(arr);
        return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    }

    function copyTextSafe(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).catch(() => {});
            return;
        }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (_) {}
        ta.remove();
    }

    function getUserDisplayName(user) {
        if (!user) return 'Usuário';
        const meta = user.user_metadata || {};
        return meta.full_name || meta.name || (user.email ? user.email.split('@')[0] : 'Usuário');
    }

    function getUserAvatarUrl(user) {
        if (!user) return '';
        const meta = user.user_metadata || {};
        return meta.avatar_url || meta.picture || '';
    }

    function renderAvatarInto(el, user) {
        if (!el) return;
        const pic = getUserAvatarUrl(user);
        const name = getUserDisplayName(user);
        const initial = (name.trim()[0] || '?').toUpperCase();
        if (pic) {
            el.innerHTML = `<img src="${escapeHtml(pic)}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer">`;
        } else {
            el.textContent = initial;
        }
    }

    function setSyncUiStatus(mode, labelText) {
        const dot = document.getElementById('syncDot');
        const lbl = document.getElementById('syncLabel');
        if (dot) {
            dot.className = 'sync-dot';
            if (mode === 'online') dot.classList.add('online');
            else if (mode === 'syncing') dot.classList.add('syncing');
            else if (mode === 'error') dot.classList.add('error');
        }
        if (lbl) lbl.textContent = labelText;
    }

    function captureInviteFromUrl() {
        const url = new URL(window.location.href);
        let changed = false;

        const grpToken = url.searchParams.get('grupo');
        if (grpToken && grpToken.trim().length >= 16) {
            localStorage.setItem(PENDING_GROUP_INVITE_KEY, grpToken.trim());
            url.searchParams.delete('grupo');
            changed = true;
        }

        const perToken = url.searchParams.get('periodo');
        if (perToken && perToken.trim().length >= 16) {
            localStorage.setItem(PENDING_PERIOD_INVITE_KEY, perToken.trim());
            url.searchParams.delete('periodo');
            changed = true;
        }

        const legacyToken = url.searchParams.get('convite');
        if (legacyToken && legacyToken.trim().length >= 16) {
            localStorage.setItem(PENDING_INVITE_KEY, legacyToken.trim());
            url.searchParams.delete('convite');
            changed = true;
        }

        const errDesc = url.searchParams.get('error_description') || new URLSearchParams(url.hash.replace(/^#/, '')).get('error_description');
        if (errDesc) {
            showLandingError(decodeURIComponent(errDesc.replace(/\+/g, ' ')));
            url.searchParams.delete('error');
            url.searchParams.delete('error_code');
            url.searchParams.delete('error_description');
            changed = true;
        }

        if (changed) {
            history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
        }

        updatePendingInviteBanner();
    }

    function showLandingError(msg) {
        const box = document.getElementById('landingAuthError');
        if (!box) return;
        box.style.display = msg ? 'block' : 'none';
        box.textContent = msg || '';
    }

    function applyVizScene(idx) {
        vizIndex = (idx + VIZ_SCENES.length) % VIZ_SCENES.length;
        const scene = VIZ_SCENES[vizIndex];
        const stage = document.getElementById('landingVisualizer');
        if (!stage) return;
        stage.dataset.scene = String(vizIndex);
        stage.style.setProperty('--viz-accent', scene.hex);
        stage.style.setProperty('--viz-tint', scene.tint);

        const badge = document.getElementById('vizSceneBadge');
        if (badge) badge.textContent = scene.badge;

        const cap = document.getElementById('vizSceneCaption');
        if (cap) cap.textContent = scene.caption;

        document.querySelectorAll('#vizSceneDots .viz-dot').forEach((dot, i) => {
            dot.classList.toggle('active', i === vizIndex);
        });
    }

    function setLandingGate(showLanding) {
        document.body.classList.toggle('auth-gate-active', showLanding);
        if (showLanding) {
            applyVizScene(vizIndex);
            if (!vizTimer) {
                vizTimer = setInterval(() => applyVizScene(vizIndex + 1), 3200);
            }
        } else if (vizTimer) {
            clearInterval(vizTimer);
            vizTimer = null;
        }
    }

    function updatePendingInviteBanner() {
        const hasPending = Boolean(
            localStorage.getItem(PENDING_GROUP_INVITE_KEY) ||
            localStorage.getItem(PENDING_PERIOD_INVITE_KEY) ||
            localStorage.getItem(PENDING_INVITE_KEY)
        );
        const landingInvite = document.getElementById('landingInviteNotice');
        if (landingInvite) {
            landingInvite.style.display = (hasPending && !currentUser) ? 'block' : 'none';
        }
    }

    function waitForSupabaseSdk(timeoutMs = 6000) {
        return new Promise((resolve) => {
            if (window.supabase && typeof window.supabase.createClient === 'function') {
                resolve(window.supabase);
                return;
            }
            const start = Date.now();
            const timer = setInterval(() => {
                if (window.supabase && typeof window.supabase.createClient === 'function') {
                    clearInterval(timer);
                    resolve(window.supabase);
                } else if (Date.now() - start > timeoutMs) {
                    clearInterval(timer);
                    resolve(null);
                }
            }, 120);
        });
    }

    // ======================================================================
    // REALTIME POR PERÍODO
    // ======================================================================

    async function leaveAllPeriodChannels() {
        if (pushTimer) {
            clearTimeout(pushTimer);
            pushTimer = null;
        }
        if (supaClient) {
            for (const ch of periodChannels.values()) {
                try { await supaClient.removeChannel(ch); } catch (_) {}
            }
        }
        periodChannels.clear();
    }

    function ensurePeriodChannelSubscribed(periodoId) {
        if (!supaClient || !periodoId || periodChannels.has(periodoId)) return;
        const ch = supaClient
            .channel(`periodo:${periodoId}`, {
                config: { broadcast: { self: false } }
            })
            .on('broadcast', { event: 'period_update' }, (msg) => {
                const body = msg?.payload;
                if (!body || body.sessionId === CLIENT_SESSION_ID) return;
                pullSinglePeriodFromDb(periodoId, body.author || 'Amigo(a)');
            })
            .on('broadcast', { event: 'acertos_update' }, (msg) => {
                const body = msg?.payload;
                if (!body || body.sessionId === CLIENT_SESSION_ID) return;
                refreshAcertosPix();
            })
            .subscribe();
        periodChannels.set(periodoId, ch);
    }

    function syncPeriodChannels() {
        if (!supaClient) return;
        for (const [pid, ch] of periodChannels.entries()) {
            if (!periodosCache.has(pid)) {
                supaClient.removeChannel(ch).catch(() => {});
                periodChannels.delete(pid);
            }
        }
        for (const pid of periodosCache.keys()) {
            ensurePeriodChannelSubscribed(pid);
        }
    }

    // ======================================================================
    // RENDERIZAÇÃO DE CONFIGURAÇÕES (CONTA, CHAVE PIX E GRUPOS)
    // ======================================================================

    function renderSettingsUi() {
        const loggedOutBox = document.getElementById('authLoggedOutBox');
        const loggedInBox = document.getElementById('authLoggedInBox');
        const pixBox = document.getElementById('settingsPixBox');
        updatePendingInviteBanner();

        if (!currentUser) {
            setLandingGate(true);
            if (loggedOutBox) loggedOutBox.style.display = 'block';
            if (loggedInBox) loggedInBox.style.display = 'none';
            if (pixBox) pixBox.style.display = 'none';
            setSyncUiStatus('local', 'Offline');
            return;
        }

        setLandingGate(false);
        if (loggedOutBox) loggedOutBox.style.display = 'none';
        if (loggedInBox) loggedInBox.style.display = 'flex';
        if (pixBox) pixBox.style.display = 'block';

        const displayName = getUserDisplayName(currentUser);
        renderAvatarInto(document.getElementById('sidebarUserAvatar'), currentUser);
        renderAvatarInto(document.getElementById('settingsUserAvatar'), currentUser);

        const sbName = document.getElementById('sidebarUserName');
        if (sbName) sbName.textContent = displayName;
        const stName = document.getElementById('settingsUserName');
        if (stName) stName.textContent = displayName;
        const stEmail = document.getElementById('settingsUserEmail');
        if (stEmail) stEmail.textContent = currentUser.email || '';

        const myProfile = profilesMap.get(currentUser.id);
        const pixInput = document.getElementById('settingsPixKeyInput');
        if (pixInput && document.activeElement !== pixInput) {
            pixInput.value = myProfile?.pix_key || '';
        }

        renderGroupsBox();
    }

    function renderGroupsBox() {
        const select = document.getElementById('activeGroupSelect');
        const manageBox = document.getElementById('groupManageBox');
        const badge = document.getElementById('groupRoleBadge');
        if (!select || !manageBox || !badge) return;

        select.innerHTML = '';
        if (!groupsCache.length) {
            activeGroupId = '';
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'Nenhum grupo';
            select.appendChild(opt);
            select.disabled = true;
            manageBox.style.display = 'none';
            badge.textContent = '0 GRUPOS';
            return;
        }

        select.disabled = false;
        if (!groupsCache.some(g => g.id === activeGroupId)) {
            activeGroupId = groupsCache[0].id;
            localStorage.setItem(ACTIVE_GROUP_KEY, activeGroupId);
        }

        groupsCache.forEach(g => {
            const opt = document.createElement('option');
            opt.value = g.id;
            const isOwner = currentUser && g.owner_id === currentUser.id;
            opt.textContent = `${g.name} ${isOwner ? '(Dono)' : '(Membro)'}`;
            if (g.id === activeGroupId) opt.selected = true;
            select.appendChild(opt);
        });

        const currentGroup = groupsCache.find(g => g.id === activeGroupId);
        if (!currentGroup) {
            manageBox.style.display = 'none';
            return;
        }

        manageBox.style.display = 'flex';
        const isOwner = currentUser && currentGroup.owner_id === currentUser.id;
        badge.textContent = isOwner ? 'DONO' : 'MEMBRO';
        document.getElementById('btnRotateGroupInvite').style.display = isOwner ? 'inline-flex' : 'none';
        document.getElementById('btnDeleteGroup').style.display = isOwner ? 'inline-flex' : 'none';
        renderGroupMembersList(currentGroup, isOwner);
    }

    function renderGroupMembersList(group, isCurrentUserOwner) {
        const listEl = document.getElementById('groupMembersList');
        if (!listEl) return;
        const members = groupMembersMap.get(group.id) || [];
        listEl.innerHTML = '';

        if (!members.length) {
            listEl.innerHTML = '<span style="font-size:11px; color:var(--color-muted);">Nenhum membro encontrado.</span>';
            return;
        }

        members.forEach(m => {
            const prof = profilesMap.get(m.user_id);
            const nameLabel = prof?.display_name || prof?.email || 'Membro';
            const isMe = currentUser && m.user_id === currentUser.id;
            const roleLabel = m.role === 'owner' ? 'Dono' : 'Membro';
            const pixTag = prof?.pix_key ? ` &bull; Pix OK` : '';

            let actionHtml = '';
            if (isCurrentUserOwner && m.role !== 'owner') {
                actionHtml = `<button type="button" class="btn-dynamics btn-dynamics-sm" data-rem-grp-uid="${escapeHtml(m.user_id)}" style="padding:2px 6px; font-size:10px;">Remover</button>`;
            } else if (!isCurrentUserOwner && isMe) {
                actionHtml = `<button type="button" class="btn-dynamics btn-dynamics-sm" data-leave-grp="1" style="padding:2px 6px; font-size:10px;">Sair</button>`;
            }

            const row = document.createElement('div');
            row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding:5px 8px; border:1px solid var(--color-border-subtle); background:var(--color-bg); font-size:12px;';
            row.innerHTML = `
                <span><strong>${escapeHtml(nameLabel)}</strong> ${prof?.email ? `<span style="color:var(--color-muted);">(${escapeHtml(prof.email)})</span>` : ''} &bull; <small>${roleLabel}${pixTag}</small></span>
                ${actionHtml}
            `;

            const remBtn = row.querySelector('[data-rem-grp-uid]');
            if (remBtn) {
                remBtn.addEventListener('click', async () => {
                    await supaClient
                        .from('grupo_membros')
                        .delete()
                        .eq('grupo_id', group.id)
                        .eq('user_id', remBtn.dataset.remGrpUid);
                    hooks.notify('Membro removido do grupo.');
                    await refreshUnifiedWorkspace();
                });
            }

            const leaveBtn = row.querySelector('[data-leave-grp]');
            if (leaveBtn) {
                leaveBtn.addEventListener('click', async () => {
                    await supaClient
                        .from('grupo_membros')
                        .delete()
                        .eq('grupo_id', group.id)
                        .eq('user_id', currentUser.id);
                    hooks.notify(`Você saiu de "${group.name}".`);
                    await refreshUnifiedWorkspace();
                });
            }

            listEl.appendChild(row);
        });
    }

    // ======================================================================
    // CARREGAMENTO & RECONCILIAÇÃO DO WORKSPACE UNIFICADO
    // ======================================================================

    function mapPeriodoRowToResenha(p) {
        return {
            id: p.id,
            ownerId: p.owner_id,
            title: p.title,
            startDateTime: p.start_datetime,
            endDateTime: p.end_datetime,
            location: p.location || '',
            color: p.color || '#CE1522',
            albumUrl: p.album_url || '',
            description: p.description || '',
            links: Array.isArray(p.links) ? p.links : [],
            groupIds: periodoGroupsMap.get(p.id) || [],
            inviteToken: p.invite_token || '',
            visible: true,
            updatedAt: p.updated_at ? new Date(p.updated_at).getTime() : Date.now()
        };
    }

    function buildUnifiedStateFromCaches() {
        const localCurrent = hooks.getState ? hooks.getState() : {};
        const deletedIds = { ...(localCurrent.deletedIds || {}) };
        const resenhas = [];
        const ideasMap = new Map();
        const expensesMap = new Map();
        const periodParticipants = {};

        // Preserva ideias locais avulsas (sem período vinculado) que ainda não foram deletadas
        (localCurrent.ideas || []).forEach(idea => {
            if (idea && !idea.resenhaId && !deletedIds[idea.id]) {
                ideasMap.set(idea.id, idea);
            }
        });

        for (const p of periodosCache.values()) {
            const payload = p.payload && typeof p.payload === 'object' ? p.payload : {};

            if (payload.deletedIds && typeof payload.deletedIds === 'object') {
                for (const [k, ts] of Object.entries(payload.deletedIds)) {
                    if (!deletedIds[k] || ts > deletedIds[k]) {
                        deletedIds[k] = ts;
                    }
                }
            }

            resenhas.push(mapPeriodoRowToResenha(p));

            if (Array.isArray(payload.ideas)) {
                payload.ideas.forEach(idea => {
                    if (!idea || !idea.id) return;
                    if (deletedIds[idea.id] && (idea.updatedAt || 0) <= deletedIds[idea.id]) return;
                    const existing = ideasMap.get(idea.id);
                    if (!existing || (idea.updatedAt || 0) >= (existing.updatedAt || 0)) {
                        ideasMap.set(idea.id, { ...idea, resenhaId: p.id });
                    }
                });
            }

            if (Array.isArray(payload.expenses)) {
                payload.expenses.forEach(exp => {
                    if (!exp || !exp.id) return;
                    if (deletedIds[exp.id] && (exp.updatedAt || 0) <= deletedIds[exp.id]) return;
                    const existing = expensesMap.get(exp.id);
                    if (!existing || (exp.updatedAt || 0) >= (existing.updatedAt || 0)) {
                        expensesMap.set(exp.id, { ...exp, resenhaId: p.id });
                    }
                });
            }

            if (payload.participants && Array.isArray(payload.participants.members) && payload.participants.members.length) {
                periodParticipants[p.id] = payload.participants;
            }
        }

        return {
            deletedIds,
            resenhas,
            ideas: Array.from(ideasMap.values()),
            expenses: Array.from(expensesMap.values()),
            periodParticipants
        };
    }

    async function refreshUnifiedWorkspace() {
        if (!supaClient || !currentUser) return;

        const [
            profRes,
            grpRes,
            grpMemRes,
            perRes,
            perGrpRes,
            perGuestRes,
            acertosRes
        ] = await Promise.all([
            supaClient.from('perfis').select('user_id, display_name, email, avatar_url, pix_key'),
            supaClient.from('grupos').select('id, name, owner_id, invite_token, created_at').order('created_at', { ascending: true }),
            supaClient.from('grupo_membros').select('grupo_id, user_id, role, joined_at').order('joined_at', { ascending: true }),
            supaClient.from('periodos').select('id, owner_id, title, start_datetime, end_datetime, location, color, album_url, description, links, invite_token, payload, updated_by, updated_at, created_at').order('start_datetime', { ascending: true }),
            supaClient.from('periodo_grupos').select('periodo_id, grupo_id'),
            supaClient.from('periodo_convidados').select('periodo_id, user_id, role, joined_at').order('joined_at', { ascending: true }),
            supaClient.from('acertos_pix').select('id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at').order('created_at', { ascending: false })
        ]);

        if (perRes.error) {
            console.error('Erro ao carregar períodos:', perRes.error);
            setSyncUiStatus('error', 'Erro Sinc.');
            return;
        }

        profilesMap = new Map();
        (profRes.data || []).forEach(p => profilesMap.set(p.user_id, p));

        groupsCache = grpRes.data || [];

        groupMembersMap = new Map();
        (grpMemRes.data || []).forEach(m => {
            if (!groupMembersMap.has(m.grupo_id)) groupMembersMap.set(m.grupo_id, []);
            groupMembersMap.get(m.grupo_id).push(m);
        });

        periodoGroupsMap = new Map();
        (perGrpRes.data || []).forEach(pg => {
            if (!periodoGroupsMap.has(pg.periodo_id)) periodoGroupsMap.set(pg.periodo_id, []);
            periodoGroupsMap.get(pg.periodo_id).push(pg.grupo_id);
        });

        periodoGuestsMap = new Map();
        (perGuestRes.data || []).forEach(pc => {
            if (!periodoGuestsMap.has(pc.periodo_id)) periodoGuestsMap.set(pc.periodo_id, []);
            periodoGuestsMap.get(pc.periodo_id).push(pc);
        });

        acertosPixCache = acertosRes.data || [];

        periodosCache = new Map();
        (perRes.data || []).forEach(p => periodosCache.set(p.id, p));

        const unifiedState = buildUnifiedStateFromCaches();
        hooks.applyRemoteState(unifiedState, null, true);
        syncPeriodChannels();

        setSyncUiStatus('online', 'Online');
        renderSettingsUi();
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }
    }

    async function pullSinglePeriodFromDb(periodoId, authorName) {
        if (!supaClient || !currentUser || !periodoId) return;
        const { data: p, error } = await supaClient
            .from('periodos')
            .select('id, owner_id, title, start_datetime, end_datetime, location, color, album_url, description, links, invite_token, payload, updated_by, updated_at, created_at')
            .eq('id', periodoId)
            .maybeSingle();

        if (error || !p) return;
        if (p.updated_by && p.updated_by.startsWith(CLIENT_SESSION_ID + ':')) return;

        periodosCache.set(p.id, p);
        const payload = p.payload && typeof p.payload === 'object' ? p.payload : {};
        const partial = {
            deletedIds: payload.deletedIds || {},
            resenhas: [mapPeriodoRowToResenha(p)],
            ideas: Array.isArray(payload.ideas) ? payload.ideas : [],
            expenses: Array.isArray(payload.expenses) ? payload.expenses : [],
            periodParticipants: payload.participants && Array.isArray(payload.participants.members)
                ? { [p.id]: payload.participants }
                : {}
        };
        hooks.applyRemoteState(partial, authorName || null, false);
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }
    }

    async function handleAuthenticatedSession(user) {
        if (isBootstrappingAuth) return;
        isBootstrappingAuth = true;
        currentUser = user;
        if (user?.user_metadata?.accent_color) {
            hooks.applyUserAccent(user.user_metadata.accent_color);
        }
        setSyncUiStatus('syncing', 'Sincronizando...');

        try {
            // 1. Atualiza perfil sem sobrescrever pix_key existente
            await supaClient.from('perfis').upsert({
                user_id: user.id,
                display_name: getUserDisplayName(user).slice(0, 120),
                email: (user.email || '').slice(0, 160),
                avatar_url: getUserAvatarUrl(user).slice(0, 500),
                updated_at: new Date().toISOString()
            }, { onConflict: 'user_id' });

            // 2. Resgata convites pendentes na ordem (grupo -> período -> sala legada)
            const grpToken = localStorage.getItem(PENDING_GROUP_INVITE_KEY);
            if (grpToken) {
                localStorage.removeItem(PENDING_GROUP_INVITE_KEY);
                const { data: joinedGrpId, error: grpErr } = await supaClient.rpc('entrar_no_grupo_por_convite', {
                    p_token: grpToken
                });
                if (grpErr) {
                    hooks.notify('Convite de grupo inválido ou expirado: ' + grpErr.message);
                } else if (joinedGrpId) {
                    activeGroupId = joinedGrpId;
                    localStorage.setItem(ACTIVE_GROUP_KEY, joinedGrpId);
                    hooks.notify('Você entrou no grupo!');
                }
            }

            const perToken = localStorage.getItem(PENDING_PERIOD_INVITE_KEY);
            if (perToken) {
                localStorage.removeItem(PENDING_PERIOD_INVITE_KEY);
                const { data: joinedPerId, error: perErr } = await supaClient.rpc('entrar_no_periodo_por_convite', {
                    p_token: perToken
                });
                if (perErr) {
                    hooks.notify('Convite de período inválido ou expirado: ' + perErr.message);
                } else if (joinedPerId) {
                    hooks.notify('Convite aceito! Período adicionado à sua agenda.');
                }
            }

            const legacyToken = localStorage.getItem(PENDING_INVITE_KEY);
            if (legacyToken) {
                localStorage.removeItem(PENDING_INVITE_KEY);
                await supaClient.rpc('entrar_na_sala_por_convite', { p_token: legacyToken });
            }

            await refreshUnifiedWorkspace();
        } finally {
            isBootstrappingAuth = false;
        }
    }

    // ======================================================================
    // PERSISTÊNCIA DO ESTADO EM `public.periodos`
    // ======================================================================

    async function syncStateToPeriodos(stateObj) {
        if (!supaClient || !currentUser || !stateObj) return;
        const author = getUserDisplayName(currentUser);
        const tag = `${CLIENT_SESSION_ID}:${author}`;
        const nowIso = new Date().toISOString();
        const resenhas = Array.isArray(stateObj.resenhas) ? stateObj.resenhas : [];
        const resIds = new Set(resenhas.map(r => r.id));

        let hadError = false;

        for (const r of resenhas) {
            if (!r || !r.id) continue;
            const periodPayload = {
                ideas: (stateObj.ideas || []).filter(i => i.resenhaId === r.id),
                expenses: (stateObj.expenses || []).filter(e => e.resenhaId === r.id),
                participants: (stateObj.periodParticipants && stateObj.periodParticipants[r.id]) || {},
                deletedIds: stateObj.deletedIds || {}
            };

            const rowFields = {
                title: (r.title || 'Período').trim().slice(0, 120) || 'Período',
                start_datetime: r.startDateTime || '',
                end_datetime: r.endDateTime || '',
                location: (r.location || '').slice(0, 160),
                color: (r.color || '#CE1522').slice(0, 24),
                album_url: (r.albumUrl || '').slice(0, 500),
                description: (r.description || '').slice(0, 4000),
                links: Array.isArray(r.links) ? r.links : [],
                payload: periodPayload,
                updated_by: tag,
                updated_at: nowIso
            };

            if (!periodosCache.has(r.id)) {
                const { data: inserted, error } = await supaClient
                    .from('periodos')
                    .insert({
                        id: r.id,
                        owner_id: currentUser.id,
                        ...rowFields
                    })
                    .select('id, owner_id, title, start_datetime, end_datetime, location, color, album_url, description, links, invite_token, payload, updated_by, updated_at, created_at')
                    .single();

                if (error) {
                    hadError = true;
                    console.warn('Erro ao criar período:', error);
                } else if (inserted) {
                    periodosCache.set(inserted.id, inserted);
                    if (Array.isArray(r.groupIds) && r.groupIds.length) {
                        await savePeriodGroups(inserted.id, r.groupIds, true);
                    }
                    ensurePeriodChannelSubscribed(inserted.id);
                }
            } else {
                const { error } = await supaClient
                    .from('periodos')
                    .update(rowFields)
                    .eq('id', r.id);

                if (error) {
                    hadError = true;
                    console.warn('Erro ao atualizar período:', error);
                } else {
                    const cached = periodosCache.get(r.id);
                    periodosCache.set(r.id, { ...cached, ...rowFields });
                    const ch = periodChannels.get(r.id);
                    if (ch) {
                        ch.send({
                            type: 'broadcast',
                            event: 'period_update',
                            payload: { sessionId: CLIENT_SESSION_ID, author }
                        }).catch(() => {});
                    }
                }
            }
        }

        // Exclusões de períodos (apenas o dono pode excluir)
        for (const [pid, pRow] of Array.from(periodosCache.entries())) {
            if (!resIds.has(pid) && stateObj.deletedIds && stateObj.deletedIds[pid]) {
                if (pRow.owner_id === currentUser.id) {
                    const { error } = await supaClient.from('periodos').delete().eq('id', pid);
                    if (!error) {
                        periodosCache.delete(pid);
                        periodoGroupsMap.delete(pid);
                        periodoGuestsMap.delete(pid);
                    }
                }
            }
        }

        syncPeriodChannels();
        if (hadError) {
            setSyncUiStatus('error', 'Erro ao Salvar');
        } else {
            setSyncUiStatus('online', 'Online');
        }
    }

    function pushState(stateObj) {
        if (!supaClient || !currentUser) return;
        setSyncUiStatus('syncing', 'Salvando...');
        if (pushTimer) clearTimeout(pushTimer);
        pushTimer = setTimeout(() => {
            syncQueuePromise = syncQueuePromise
                .then(() => syncStateToPeriodos(stateObj))
                .catch(err => console.warn('Erro na fila de sincronização:', err));
        }, 320);
    }

    // ======================================================================
    // APIS PARA APP.JS E FINANCEIRO.JS
    // ======================================================================

    async function saveUserAccent(hex) {
        if (!supaClient || !currentUser || !hex) return;
        try {
            await supaClient.auth.updateUser({ data: { accent_color: hex } });
        } catch (_) {}
    }

    async function saveMyPixKey(rawKey) {
        if (!supaClient || !currentUser) return false;
        const pixKey = String(rawKey || '').trim().slice(0, 140);
        const { error } = await supaClient
            .from('perfis')
            .upsert({
                user_id: currentUser.id,
                display_name: getUserDisplayName(currentUser).slice(0, 120),
                email: (currentUser.email || '').slice(0, 160),
                avatar_url: getUserAvatarUrl(currentUser).slice(0, 500),
                pix_key: pixKey,
                updated_at: new Date().toISOString()
            }, { onConflict: 'user_id' });

        if (error) {
            hooks.notify('Erro ao salvar Chave Pix: ' + error.message);
            return false;
        }

        const existing = profilesMap.get(currentUser.id) || { user_id: currentUser.id };
        profilesMap.set(currentUser.id, { ...existing, pix_key: pixKey });
        hooks.notify(pixKey ? 'Chave Pix salva!' : 'Chave Pix removida.');
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }
        return true;
    }

    async function savePeriodGroups(periodId, desiredGroupIds, silent = false) {
        if (!supaClient || !currentUser || !periodId) return false;
        const pRow = periodosCache.get(periodId);
        if (!pRow || pRow.owner_id !== currentUser.id) return false;

        const currentIds = new Set(periodoGroupsMap.get(periodId) || []);
        const nextIds = new Set(desiredGroupIds || []);

        const toAdd = [...nextIds].filter(id => !currentIds.has(id));
        const toRemove = [...currentIds].filter(id => !nextIds.has(id));

        if (!toAdd.length && !toRemove.length) return true;

        if (toAdd.length) {
            const { error } = await supaClient
                .from('periodo_grupos')
                .insert(toAdd.map(grupo_id => ({ periodo_id: periodId, grupo_id })));
            if (error) {
                if (!silent) hooks.notify('Erro ao vincular grupo: ' + error.message);
                return false;
            }
        }

        if (toRemove.length) {
            const { error } = await supaClient
                .from('periodo_grupos')
                .delete()
                .eq('periodo_id', periodId)
                .in('grupo_id', toRemove);
            if (error) {
                if (!silent) hooks.notify('Erro ao desvincular grupo: ' + error.message);
                return false;
            }
        }

        periodoGroupsMap.set(periodId, [...nextIds]);
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }
        return true;
    }

    function copyPeriodInviteLink(periodId) {
        const pRow = periodosCache.get(periodId);
        if (!pRow || !pRow.invite_token) {
            hooks.notify('Salve o período antes de gerar o link de convite.');
            return;
        }
        const url = `${window.location.origin}${window.location.pathname}?periodo=${encodeURIComponent(pRow.invite_token)}`;
        copyTextSafe(url);
        hooks.notify('Link de convite do período copiado!');
    }

    async function rotatePeriodInviteLink(periodId) {
        if (!supaClient || !currentUser || !periodId) return false;
        const pRow = periodosCache.get(periodId);
        if (!pRow || pRow.owner_id !== currentUser.id) return false;

        const newToken = randomHexToken(16);
        const { data, error } = await supaClient
            .from('periodos')
            .update({ invite_token: newToken })
            .eq('id', periodId)
            .select('invite_token')
            .single();

        if (error) {
            hooks.notify('Erro ao gerar novo link: ' + error.message);
            return false;
        }
        pRow.invite_token = data.invite_token;
        copyPeriodInviteLink(periodId);
        hooks.notify('Novo link do período gerado e copiado!');
        return true;
    }

    async function removePeriodGuest(periodId, guestUserId) {
        if (!supaClient || !currentUser || !periodId || !guestUserId) return false;
        const { error } = await supaClient
            .from('periodo_convidados')
            .delete()
            .eq('periodo_id', periodId)
            .eq('user_id', guestUserId);

        if (error) {
            hooks.notify('Erro ao remover convidado: ' + error.message);
            return false;
        }
        const prev = periodoGuestsMap.get(periodId) || [];
        periodoGuestsMap.set(periodId, prev.filter(g => g.user_id !== guestUserId));
        hooks.notify('Convidado removido do período.');
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }
        return true;
    }

    function getPeriodMembers(periodId) {
        const pRow = periodosCache.get(periodId);
        if (!pRow) {
            return currentUser
                ? [{
                    userId: currentUser.id,
                    name: getUserDisplayName(currentUser),
                    email: currentUser.email || '',
                    pixKey: profilesMap.get(currentUser.id)?.pix_key || ''
                }]
                : [];
        }

        const uidSet = new Set();
        if (pRow.owner_id) uidSet.add(pRow.owner_id);

        (periodoGroupsMap.get(periodId) || []).forEach(gid => {
            (groupMembersMap.get(gid) || []).forEach(m => uidSet.add(m.user_id));
        });

        (periodoGuestsMap.get(periodId) || []).forEach(g => uidSet.add(g.user_id));

        return Array.from(uidSet).map(uid => {
            const prof = profilesMap.get(uid);
            return {
                userId: uid,
                name: prof?.display_name || prof?.email || 'Participante',
                email: prof?.email || '',
                pixKey: prof?.pix_key || ''
            };
        });
    }

    function getPeriodGuests(periodId) {
        return (periodoGuestsMap.get(periodId) || []).map(g => {
            const prof = profilesMap.get(g.user_id);
            return {
                userId: g.user_id,
                role: g.role,
                name: prof?.display_name || prof?.email || 'Convidado',
                email: prof?.email || ''
            };
        });
    }

    function isPeriodOwner(periodId) {
        if (!currentUser || !periodId) return true;
        const pRow = periodosCache.get(periodId);
        return !pRow || pRow.owner_id === currentUser.id;
    }

    // ======================================================================
    // ACERTOS PIX (3 ESTÁGIOS) & STORAGE DE RECIBOS (ETAPA 4)
    // ======================================================================

    function broadcastAcertosUpdate(periodoId) {
        const ch = periodChannels.get(periodoId);
        if (ch) {
            ch.send({
                type: 'broadcast',
                event: 'acertos_update',
                payload: { sessionId: CLIENT_SESSION_ID }
            }).catch(() => {});
        }
    }

    async function refreshAcertosPix() {
        if (!supaClient || !currentUser) return;
        const { data, error } = await supaClient
            .from('acertos_pix')
            .select('id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at')
            .order('created_at', { ascending: false });
        if (!error && data) {
            acertosPixCache = data;
            if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.render === 'function') {
                window.RezenhaFinanceiro.render();
            }
        }
    }

    async function reportPixPayment({ periodoId, fromUserId, toUserId, amountCents, originSummary }) {
        if (!supaClient || !currentUser) return null;
        const { data, error } = await supaClient
            .from('acertos_pix')
            .insert({
                periodo_id: periodoId,
                from_user_id: fromUserId,
                to_user_id: toUserId,
                amount_cents: Math.round(amountCents),
                origin_summary: String(originSummary || '').slice(0, 300),
                status: 'pending'
            })
            .select('id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at')
            .single();

        if (error) {
            hooks.notify('Erro ao informar pagamento: ' + error.message);
            return null;
        }
        acertosPixCache.unshift(data);
        broadcastAcertosUpdate(periodoId);
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.render === 'function') {
            window.RezenhaFinanceiro.render();
        }
        return data;
    }

    async function confirmPixPayment(acertoId, expenseId) {
        if (!supaClient || !currentUser || !acertoId) return false;
        const nowIso = new Date().toISOString();
        const { data, error } = await supaClient
            .from('acertos_pix')
            .update({
                status: 'confirmed',
                confirmed_at: nowIso,
                expense_id: expenseId || ''
            })
            .eq('id', acertoId)
            .select('id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at')
            .single();

        if (error) {
            hooks.notify('Somente quem recebe pode confirmar este recebimento.');
            return false;
        }
        const idx = acertosPixCache.findIndex(a => a.id === acertoId);
        if (idx >= 0) acertosPixCache[idx] = data;
        broadcastAcertosUpdate(data.periodo_id);
        return true;
    }

    async function cancelPixPayment(acertoId) {
        if (!supaClient || !currentUser || !acertoId) return false;
        const { data, error } = await supaClient
            .from('acertos_pix')
            .update({ status: 'cancelled' })
            .eq('id', acertoId)
            .select('id, periodo_id, from_user_id, to_user_id, amount_cents, origin_summary, status, expense_id, created_at, confirmed_at')
            .single();

        if (error) {
            hooks.notify('Erro ao cancelar solicitação: ' + error.message);
            return false;
        }
        const idx = acertosPixCache.findIndex(a => a.id === acertoId);
        if (idx >= 0) acertosPixCache[idx] = data;
        broadcastAcertosUpdate(data.periodo_id);
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.render === 'function') {
            window.RezenhaFinanceiro.render();
        }
        return true;
    }

    async function uploadReceiptImage(periodId, expenseId, blob) {
        if (!supaClient || !currentUser || !periodId || !expenseId || !blob) return null;
        const path = `${periodId}/${expenseId}_${Date.now()}.jpg`;
        const { error } = await supaClient.storage
            .from('recibos')
            .upload(path, blob, {
                contentType: 'image/jpeg',
                upsert: true
            });
        if (error) {
            hooks.notify('Erro ao enviar recibo: ' + error.message);
            return null;
        }
        return path;
    }

    async function getReceiptSignedUrl(path) {
        if (!supaClient || !currentUser || !path) return null;
        const { data, error } = await supaClient.storage
            .from('recibos')
            .createSignedUrl(path, 3600);
        if (error || !data?.signedUrl) {
            hooks.notify('Não foi possível abrir o recibo.');
            return null;
        }
        return data.signedUrl;
    }

    async function deleteReceiptImage(path) {
        if (!supaClient || !currentUser || !path) return false;
        const { error } = await supaClient.storage.from('recibos').remove([path]);
        return !error;
    }

    // ======================================================================
    // EVENTOS DE CONFIGURAÇÕES & AUTH
    // ======================================================================

    function bindEvents() {
        const triggerGoogleLogin = async () => {
            showLandingError('');
            if (!supaClient) {
                hooks.notify('Conectando ao servidor, tente novamente em 1 segundo.');
                return;
            }
            const redirectTo = window.location.origin + window.location.pathname;
            const { error } = await supaClient.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo }
            });
            if (error) {
                showLandingError('Erro no login Google: ' + error.message);
                hooks.notify('Erro no login Google: ' + error.message);
            }
        };

        document.getElementById('btnGoogleLogin').addEventListener('click', triggerGoogleLogin);
        const btnLandingGoogle = document.getElementById('btnLandingGoogle');
        if (btnLandingGoogle) {
            btnLandingGoogle.addEventListener('click', triggerGoogleLogin);
        }

        document.querySelectorAll('#vizSceneDots .viz-dot').forEach(dot => {
            dot.addEventListener('click', () => {
                const idx = Number(dot.dataset.vizIdx) || 0;
                applyVizScene(idx);
                if (vizTimer) {
                    clearInterval(vizTimer);
                    vizTimer = setInterval(() => applyVizScene(vizIndex + 1), 3200);
                }
            });
        });

        document.getElementById('btnGoogleLogout').addEventListener('click', async () => {
            if (!supaClient) return;
            await leaveAllPeriodChannels();
            await supaClient.auth.signOut();
            currentUser = null;
            profilesMap.clear();
            groupsCache = [];
            groupMembersMap.clear();
            periodosCache.clear();
            periodoGroupsMap.clear();
            periodoGuestsMap.clear();
            acertosPixCache = [];
            renderSettingsUi();
            hooks.notify('Você saiu da sua conta Google.');
        });

        document.getElementById('btnSavePixKey').addEventListener('click', () => {
            saveMyPixKey(document.getElementById('settingsPixKeyInput').value);
        });

        document.getElementById('activeGroupSelect').addEventListener('change', (e) => {
            activeGroupId = e.target.value;
            localStorage.setItem(ACTIVE_GROUP_KEY, activeGroupId);
            renderGroupsBox();
        });

        document.getElementById('btnCreateGroup').addEventListener('click', async () => {
            if (!supaClient || !currentUser) return;
            const inp = document.getElementById('newGroupNameInput');
            const name = inp.value.trim();
            if (!name) {
                hooks.notify('Digite um nome para o grupo.');
                return;
            }
            const { data: created, error } = await supaClient
                .from('grupos')
                .insert({ name, owner_id: currentUser.id })
                .select('id, name, owner_id, invite_token, created_at')
                .single();

            if (error) {
                hooks.notify('Erro ao criar grupo: ' + error.message);
                return;
            }
            inp.value = '';
            activeGroupId = created.id;
            localStorage.setItem(ACTIVE_GROUP_KEY, created.id);
            hooks.notify(`Grupo "${created.name}" criado!`);
            await refreshUnifiedWorkspace();
        });

        document.getElementById('btnCopyGroupInvite').addEventListener('click', () => {
            const grp = groupsCache.find(g => g.id === activeGroupId);
            if (!grp || !grp.invite_token) return;
            const url = `${window.location.origin}${window.location.pathname}?grupo=${encodeURIComponent(grp.invite_token)}`;
            copyTextSafe(url);
            hooks.notify(`Link de convite de "${grp.name}" copiado!`);
        });

        document.getElementById('btnRotateGroupInvite').addEventListener('click', async () => {
            const grp = groupsCache.find(g => g.id === activeGroupId);
            if (!supaClient || !grp || !currentUser) return;
            const newToken = randomHexToken(16);
            const { data, error } = await supaClient
                .from('grupos')
                .update({ invite_token: newToken })
                .eq('id', grp.id)
                .select('invite_token')
                .single();

            if (error) {
                hooks.notify('Erro ao gerar novo link: ' + error.message);
                return;
            }
            grp.invite_token = data.invite_token;
            hooks.notify('Link antigo do grupo invalidado! Novo link pronto.');
        });

        document.getElementById('btnDeleteGroup').addEventListener('click', async () => {
            const grp = groupsCache.find(g => g.id === activeGroupId);
            if (!supaClient || !grp || !currentUser) return;
            const deletedName = grp.name;
            const { error } = await supaClient
                .from('grupos')
                .delete()
                .eq('id', grp.id);

            if (error) {
                hooks.notify('Erro ao excluir grupo: ' + error.message);
                return;
            }
            hooks.notify(`Grupo "${deletedName}" excluído.`);
            await refreshUnifiedWorkspace();
        });

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && supaClient && currentUser) {
                refreshUnifiedWorkspace();
            }
        });
    }

    async function init(initHooks) {
        hooks = { ...hooks, ...initHooks };
        captureInviteFromUrl();
        bindEvents();
        setSyncUiStatus('local', 'Entrar (Google)');

        const sdk = await waitForSupabaseSdk();
        if (!sdk) {
            setSyncUiStatus('error', 'Offline');
            return;
        }

        supaClient = sdk.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
            auth: {
                persistSession: true,
                autoRefreshToken: true,
                detectSessionInUrl: true
            }
        });

        const { data: sessionData } = await supaClient.auth.getSession();
        if (sessionData?.session?.user) {
            setLandingGate(false);
            await handleAuthenticatedSession(sessionData.session.user);
        } else {
            setLandingGate(true);
            renderSettingsUi();
        }

        supaClient.auth.onAuthStateChange((event, session) => {
            if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
                if (!currentUser || currentUser.id !== session.user.id) {
                    handleAuthenticatedSession(session.user);
                }
            } else if (event === 'SIGNED_OUT') {
                currentUser = null;
                profilesMap.clear();
                groupsCache = [];
                groupMembersMap.clear();
                periodosCache.clear();
                periodoGroupsMap.clear();
                periodoGuestsMap.clear();
                acertosPixCache = [];
                renderSettingsUi();
            }
        });
    }

    window.CronogramaSync = {
        init,
        pushState,
        saveUserAccent,
        saveMyPixKey,
        getCurrentUser: () => currentUser
            ? {
                id: currentUser.id,
                name: getUserDisplayName(currentUser),
                email: currentUser.email || '',
                pixKey: profilesMap.get(currentUser.id)?.pix_key || ''
            }
            : null,
        getProfile: (uid) => profilesMap.get(uid) || null,
        getGroups: () => groupsCache.slice(),
        getPeriodGroupIds: (periodId) => (periodoGroupsMap.get(periodId) || []).slice(),
        getPeriodGuests,
        getPeriodMembers,
        getRoomMembers: () => [],
        isPeriodOwner,
        hasPersistedPeriod: (periodId) => periodosCache.has(periodId),
        savePeriodGroups,
        copyPeriodInviteLink,
        rotatePeriodInviteLink,
        removePeriodGuest,
        refreshWorkspace: refreshUnifiedWorkspace,
        getAcertosPix: () => acertosPixCache.slice(),
        reportPixPayment,
        confirmPixPayment,
        cancelPixPayment,
        uploadReceiptImage,
        getReceiptSignedUrl,
        deleteReceiptImage,
        getClient: () => supaClient
    };
})();
