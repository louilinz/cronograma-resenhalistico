/* ==========================================================================
   CRONOGRAMA RESENHALÍSTICO — GOOGLE AUTH + SALAS PRIVADAS (SUPABASE)
   Zero acesso anônimo | RLS por membro autenticado | Realtime Broadcast + DB
   ========================================================================== */

(function () {
    'use strict';

    const SUPABASE_URL = 'https://dabpxgzhfjolmdzzmidr.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_-VxjnIN7JDDSjxMZY1NBtg_CrMj0kao';

    const ACTIVE_ROOM_KEY = 'cronograma_active_room_uuid_v2';
    const PENDING_INVITE_KEY = 'cronograma_pending_invite_v2';
    const CLIENT_SESSION_ID = 'cli_' + Math.random().toString(36).slice(2, 10);

    let hooks = {
        getState: () => ({}),
        applyRemoteState: () => {},
        applyUserAccent: () => {},
        notify: () => {}
    };

    let supaClient = null;
    let currentUser = null;
    let roomsCache = [];
    let roomMembersCache = [];
    let activeRoom = null;
    let activeChannel = null;
    let pushTimer = null;
    let isBootstrappingAuth = false;
    let vizTimer = null;
    let vizIndex = 0;

    const VIZ_SCENES = [
        { hex: '#CE1522', tint: 'rgba(206, 21, 34, 0.09)', badge: 'CRONOGRAMA', caption: '01 / Períodos e grade horária' },
        { hex: '#0078D4', tint: 'rgba(0, 120, 212, 0.09)',  badge: 'ATIVIDADES', caption: '02 / Encaixe fluido de horários' },
        { hex: '#107C10', tint: 'rgba(16, 124, 16, 0.09)',  badge: 'TEMPO REAL', caption: '03 / Salas privadas sincronizadas' },
        { hex: '#5C2D91', tint: 'rgba(92, 45, 145, 0.09)',  badge: 'MODO FOCO',  caption: '04 / Visão dedicada por período' },
        { hex: '#D83B01', tint: 'rgba(216, 59, 1, 0.09)',   badge: 'PERSONALIZÁVEL', caption: '05 / Cores e módulos estilo ERP' }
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
        const token = url.searchParams.get('convite');
        if (token && token.trim().length >= 16) {
            localStorage.setItem(PENDING_INVITE_KEY, token.trim());
            url.searchParams.delete('convite');
            history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
        }

        // Captura eventual erro retornado pelo provedor OAuth na URL
        const errDesc = url.searchParams.get('error_description') || new URLSearchParams(url.hash.replace(/^#/, '')).get('error_description');
        if (errDesc) {
            showLandingError(decodeURIComponent(errDesc.replace(/\+/g, ' ')));
            url.searchParams.delete('error');
            url.searchParams.delete('error_code');
            url.searchParams.delete('error_description');
            history.replaceState(null, '', url.pathname + (url.search ? url.search : ''));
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
        const pending = localStorage.getItem(PENDING_INVITE_KEY);
        const landingInvite = document.getElementById('landingInviteNotice');
        if (landingInvite) {
            landingInvite.style.display = (pending && !currentUser) ? 'block' : 'none';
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

    async function leaveRealtimeChannel() {
        if (pushTimer) {
            clearTimeout(pushTimer);
            pushTimer = null;
        }
        if (activeChannel && supaClient) {
            try {
                await supaClient.removeChannel(activeChannel);
            } catch (_) {}
        }
        activeChannel = null;
    }

    function renderAuthModalState() {
        const loggedOutBox = document.getElementById('authLoggedOutBox');
        const loggedInBox = document.getElementById('authLoggedInBox');
        updatePendingInviteBanner();

        if (!currentUser) {
            setLandingGate(true);
            if (loggedOutBox) loggedOutBox.style.display = 'block';
            if (loggedInBox) loggedInBox.style.display = 'none';
            setSyncUiStatus('local', 'Offline');
            return;
        }

        setLandingGate(false);
        if (loggedOutBox) loggedOutBox.style.display = 'none';
        if (loggedInBox) loggedInBox.style.display = 'flex';

        const displayName = getUserDisplayName(currentUser);
        renderAvatarInto(document.getElementById('sidebarUserAvatar'), currentUser);
        renderAvatarInto(document.getElementById('settingsUserAvatar'), currentUser);

        const sbName = document.getElementById('sidebarUserName');
        if (sbName) sbName.textContent = displayName;
        const stName = document.getElementById('settingsUserName');
        if (stName) stName.textContent = displayName;
        const stEmail = document.getElementById('settingsUserEmail');
        if (stEmail) stEmail.textContent = currentUser.email || '';

        const select = document.getElementById('activeRoomSelect');
        select.innerHTML = '';
        roomsCache.forEach(room => {
            const opt = document.createElement('option');
            opt.value = room.id;
            const isOwner = room.owner_id === currentUser.id;
            opt.textContent = `${room.name} ${isOwner ? '(Dono)' : '(Convidado)'}`;
            if (activeRoom && activeRoom.id === room.id) opt.selected = true;
            select.appendChild(opt);
        });

        const shareBox = document.getElementById('roomShareBox');
        if (!activeRoom) {
            shareBox.style.display = 'none';
        } else {
            shareBox.style.display = 'flex';
            const isOwner = activeRoom.owner_id === currentUser.id;
            document.getElementById('roomRoleBadge').textContent = isOwner ? 'DONO DA SALA' : 'CONVIDADO (EDITOR)';
            document.getElementById('btnRotateInviteLink').style.display = isOwner ? 'inline-flex' : 'none';
            document.getElementById('btnDeleteCurrentRoom').style.display = isOwner ? 'inline-flex' : 'none';
            loadAndRenderRoomMembers(activeRoom.id, isOwner);
        }
    }

    async function loadAndRenderRoomMembers(salaId, isCurrentUserOwner) {
        const listEl = document.getElementById('roomMembersList');
        if (!listEl || !supaClient) return;
        listEl.innerHTML = '<span style="font-size:11px; color:var(--color-muted);">Carregando participantes...</span>';

        const { data, error } = await supaClient
            .from('cronograma_membros')
            .select('user_id, user_email, user_name, role')
            .eq('sala_id', salaId)
            .order('joined_at', { ascending: true });

        if (error || !data) {
            listEl.innerHTML = '<span style="font-size:11px; color:var(--color-danger);">Erro ao carregar participantes.</span>';
            return;
        }

        roomMembersCache = data.map(m => ({
            userId: m.user_id,
            name: m.user_name || m.user_email || 'Participante',
            email: m.user_email || '',
            role: m.role
        }));
        if (window.RezenhaFinanceiro && typeof window.RezenhaFinanceiro.onRoomMembersUpdated === 'function') {
            window.RezenhaFinanceiro.onRoomMembersUpdated();
        }

        listEl.innerHTML = '';
        data.forEach(member => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding:5px 8px; border:1px solid var(--color-border-subtle); background:var(--color-bg); font-size:12px;';

            const isMe = currentUser && member.user_id === currentUser.id;
            const roleLabel = member.role === 'owner' ? 'Dono' : 'Editor';
            const nameLabel = member.user_name || member.user_email || 'Participante';

            let actionHtml = '';
            if (isCurrentUserOwner && member.role !== 'owner') {
                actionHtml = `<button type="button" class="btn-dynamics btn-dynamics-sm" data-remove-uid="${escapeHtml(member.user_id)}" style="padding:2px 6px; font-size:10px;">Remover</button>`;
            } else if (!isCurrentUserOwner && isMe) {
                actionHtml = `<button type="button" class="btn-dynamics btn-dynamics-sm" data-leave-room="1" style="padding:2px 6px; font-size:10px;">Sair da Sala</button>`;
            }

            row.innerHTML = `
                <span><strong>${escapeHtml(nameLabel)}</strong> ${member.user_email ? `<span style="color:var(--color-muted);">(${escapeHtml(member.user_email)})</span>` : ''} &bull; <small>${roleLabel}</small></span>
                ${actionHtml}
            `;

            const remBtn = row.querySelector('[data-remove-uid]');
            if (remBtn) {
                remBtn.addEventListener('click', async () => {
                    await supaClient
                        .from('cronograma_membros')
                        .delete()
                        .eq('sala_id', salaId)
                        .eq('user_id', remBtn.dataset.removeUid);
                    hooks.notify('Participante removido da sala.');
                    loadAndRenderRoomMembers(salaId, isCurrentUserOwner);
                });
            }

            const leaveBtn = row.querySelector('[data-leave-room]');
            if (leaveBtn) {
                leaveBtn.addEventListener('click', async () => {
                    await supaClient
                        .from('cronograma_membros')
                        .delete()
                        .eq('sala_id', salaId)
                        .eq('user_id', currentUser.id);
                    hooks.notify('Você saiu da sala.');
                    await refreshRoomsAndActivate();
                });
            }

            listEl.appendChild(row);
        });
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
            // 1. Se havia um link de convite pendente (?convite=...), resgata agora!
            const pendingToken = localStorage.getItem(PENDING_INVITE_KEY);
            let invitedSalaId = null;
            if (pendingToken) {
                localStorage.removeItem(PENDING_INVITE_KEY);
                const { data: joinedId, error: joinErr } = await supaClient.rpc('entrar_na_sala_por_convite', {
                    p_token: pendingToken
                });
                if (joinErr) {
                    hooks.notify('Convite inválido ou expirado: ' + joinErr.message);
                } else if (joinedId) {
                    invitedSalaId = joinedId;
                    localStorage.setItem(ACTIVE_ROOM_KEY, joinedId);
                    hooks.notify('Convite aceito! Você entrou na sala compartilhada.');
                }
            }

            await refreshRoomsAndActivate(invitedSalaId);
        } finally {
            isBootstrappingAuth = false;
        }
    }

    async function refreshRoomsAndActivate(preferredRoomId = null) {
        if (!supaClient || !currentUser) return;

        const { data: rooms, error } = await supaClient
            .from('cronograma_salas')
            .select('id, name, owner_id, invite_token, payload, updated_by, updated_at')
            .order('created_at', { ascending: true });

        if (error) {
            console.error('Erro ao listar salas:', error);
            setSyncUiStatus('error', 'Erro Salas');
            return;
        }

        roomsCache = rooms || [];

        // Se o usuário ainda não tem nenhuma sala, cria a primeira automaticamente com o estado local atual
        if (roomsCache.length === 0) {
            const initialPayload = hooks.getState();
            const { data: created, error: createErr } = await supaClient
                .from('cronograma_salas')
                .insert({
                    name: 'Meu Cronograma Principal',
                    owner_id: currentUser.id,
                    payload: initialPayload,
                    updated_by: `${CLIENT_SESSION_ID}:${getUserDisplayName(currentUser)}`
                })
                .select('id, name, owner_id, invite_token, payload, updated_by, updated_at')
                .single();

            if (!createErr && created) {
                roomsCache = [created];
            }
        }

        const savedId = preferredRoomId || localStorage.getItem(ACTIVE_ROOM_KEY);
        const target = roomsCache.find(r => r.id === savedId) || roomsCache[0] || null;

        if (target) {
            await activateRoom(target, true);
        } else {
            activeRoom = null;
            setSyncUiStatus('online', getUserDisplayName(currentUser));
        }

        renderAuthModalState();
    }

    async function activateRoom(roomRecord, replaceCleanState) {
        await leaveRealtimeChannel();
        activeRoom = roomRecord;
        localStorage.setItem(ACTIVE_ROOM_KEY, roomRecord.id);

        if (roomRecord.payload && Object.keys(roomRecord.payload).length > 0) {
            hooks.applyRemoteState(roomRecord.payload, null, replaceCleanState);
        }

        activeChannel = supaClient
            .channel(`sala:${roomRecord.id}`, {
                config: { broadcast: { self: false } }
            })
            .on('broadcast', { event: 'state_update' }, (msg) => {
                const body = msg?.payload;
                if (!body || body.sessionId === CLIENT_SESSION_ID || !body.state) return;
                hooks.applyRemoteState(body.state, body.author || 'Amigo(a)', false);
            })
            .on('broadcast', { event: 'db_saved' }, (msg) => {
                const body = msg?.payload;
                if (!body || body.sessionId === CLIENT_SESSION_ID) return;
                pullActiveRoomFromDb(false);
            })
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    setSyncUiStatus('online', `Online • ${roomRecord.name}`);
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    setSyncUiStatus('error', 'Reconectando');
                }
            });

        setSyncUiStatus('online', `Online • ${roomRecord.name}`);
        renderAuthModalState();
    }

    async function pullActiveRoomFromDb(showAuthorToast = false) {
        if (!supaClient || !activeRoom) return;
        const { data, error } = await supaClient
            .from('cronograma_salas')
            .select('id, name, owner_id, invite_token, payload, updated_by, updated_at')
            .eq('id', activeRoom.id)
            .maybeSingle();

        if (error || !data) return;
        activeRoom = data;
        const idx = roomsCache.findIndex(r => r.id === data.id);
        if (idx >= 0) roomsCache[idx] = data;

        if (!data.payload) return;
        if (data.updated_by && data.updated_by.startsWith(CLIENT_SESSION_ID + ':')) return;

        const remoteAuthor = showAuthorToast && data.updated_by
            ? data.updated_by.split(':').slice(1).join(':')
            : null;
        hooks.applyRemoteState(data.payload, remoteAuthor, false);
    }

    async function saveActiveRoomToDb(stateObj) {
        if (!supaClient || !currentUser || !activeRoom) return;
        const author = getUserDisplayName(currentUser);
        const tag = `${CLIENT_SESSION_ID}:${author}`;

        const { error } = await supaClient
            .from('cronograma_salas')
            .update({
                payload: stateObj,
                updated_by: tag
            })
            .eq('id', activeRoom.id);

        if (error) {
            console.warn('Erro ao salvar sala:', error);
            setSyncUiStatus('error', 'Erro ao Salvar');
            hooks.notify('Não foi possível sincronizar: ' + (error.message || 'erro de rede'));
        } else {
            activeRoom.payload = stateObj;
            setSyncUiStatus('online', `Online • ${activeRoom.name}`);
            if (activeChannel) {
                activeChannel.send({
                    type: 'broadcast',
                    event: 'db_saved',
                    payload: { sessionId: CLIENT_SESSION_ID }
                }).catch(() => {});
            }
        }
    }

    function pushState(stateObj) {
        if (!supaClient || !currentUser || !activeRoom) return;
        setSyncUiStatus('syncing', 'Salvando...');

        if (activeChannel) {
            activeChannel.send({
                type: 'broadcast',
                event: 'state_update',
                payload: {
                    sessionId: CLIENT_SESSION_ID,
                    author: getUserDisplayName(currentUser),
                    state: stateObj
                }
            }).catch(() => {});
        }

        if (pushTimer) clearTimeout(pushTimer);
        pushTimer = setTimeout(() => {
            saveActiveRoomToDb(stateObj);
        }, 320);
    }

    async function saveUserAccent(hex) {
        if (!supaClient || !currentUser || !hex) return;
        try {
            await supaClient.auth.updateUser({
                data: { accent_color: hex }
            });
        } catch (_) {}
    }

    function bindModalEvents() {
        // Login com Google via Supabase OAuth (Configurações e Página Inicial Split-Screen)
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

        // Logout
        document.getElementById('btnGoogleLogout').addEventListener('click', async () => {
            if (!supaClient) return;
            await leaveRealtimeChannel();
            await supaClient.auth.signOut();
            currentUser = null;
            roomsCache = [];
            activeRoom = null;
            renderAuthModalState();
            hooks.notify('Você saiu da sua conta Google.');
        });

        // Trocar de Sala Ativa
        document.getElementById('activeRoomSelect').addEventListener('change', async (e) => {
            const nextId = e.target.value;
            const found = roomsCache.find(r => r.id === nextId);
            if (!found) return;
            // Busca versão mais recente do banco ao trocar de sala
            const { data } = await supaClient
                .from('cronograma_salas')
                .select('id, name, owner_id, invite_token, payload, updated_by, updated_at')
                .eq('id', nextId)
                .single();
            await activateRoom(data || found, true);
            hooks.notify(`Sala alterada para "${(data || found).name}".`);
        });

        // Criar Nova Sala Isolada (começa limpa ou com estrutura inicial vazia para o novo grupo!)
        document.getElementById('btnCreateRoom').addEventListener('click', async () => {
            if (!supaClient || !currentUser) return;
            const inp = document.getElementById('newRoomNameInput');
            const name = inp.value.trim();
            if (!name) {
                hooks.notify('Digite um nome para a nova sala.');
                return;
            }
            const cleanBlankPayload = {
                accentColor: hooks.getState()?.accentColor || '#CE1522',
                deletedIds: {},
                resenhas: [],
                ideas: []
            };
            const { data: created, error } = await supaClient
                .from('cronograma_salas')
                .insert({
                    name,
                    owner_id: currentUser.id,
                    payload: cleanBlankPayload,
                    updated_by: `${CLIENT_SESSION_ID}:${getUserDisplayName(currentUser)}`
                })
                .select('id, name, owner_id, invite_token, payload, updated_by, updated_at')
                .single();

            if (error) {
                hooks.notify('Erro ao criar sala: ' + error.message);
                return;
            }
            inp.value = '';
            roomsCache.push(created);
            await activateRoom(created, true);
            hooks.notify(`Nova sala "${created.name}" criada! Copie o link de convite para chamar amigos.`);
        });

        // Copiar Link de Convite da Sala
        document.getElementById('btnCopyInviteLink').addEventListener('click', () => {
            if (!activeRoom || !activeRoom.invite_token) return;
            const inviteUrl = `${window.location.origin}${window.location.pathname}?convite=${encodeURIComponent(activeRoom.invite_token)}`;
            navigator.clipboard?.writeText(inviteUrl);
            hooks.notify('Link de convite copiado! Envie para seus amigos entrarem com o Google.');
        });

        // Invalidar e Regenerar Link de Convite (apenas Dono)
        document.getElementById('btnRotateInviteLink').addEventListener('click', async () => {
            if (!supaClient || !activeRoom || !currentUser) return;
            const newToken = randomHexToken(16);
            const { data, error } = await supaClient
                .from('cronograma_salas')
                .update({ invite_token: newToken })
                .eq('id', activeRoom.id)
                .select('invite_token')
                .single();

            if (error) {
                hooks.notify('Erro ao regenerar link: ' + error.message);
                return;
            }
            activeRoom.invite_token = data.invite_token;
            hooks.notify('Link antigo invalidado! Um novo link de convite foi gerado.');
        });

        // Excluir Sala Atual (apenas Dono)
        document.getElementById('btnDeleteCurrentRoom').addEventListener('click', async () => {
            if (!supaClient || !activeRoom || !currentUser) return;
            if (roomsCache.length <= 1) {
                hooks.notify('Mantenha pelo menos uma sala na sua conta (crie outra antes de excluir esta).');
                return;
            }
            const deletedName = activeRoom.name;
            const { error } = await supaClient
                .from('cronograma_salas')
                .delete()
                .eq('id', activeRoom.id);

            if (error) {
                hooks.notify('Erro ao excluir sala: ' + error.message);
                return;
            }
            hooks.notify(`Sala "${deletedName}" excluída.`);
            await refreshRoomsAndActivate();
        });

        // Ao voltar para a aba no celular/PC, sincroniza versão mais recente
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && supaClient && currentUser && activeRoom) {
                pullActiveRoomFromDb(true);
            }
        });
    }

    async function init(initHooks) {
        hooks = { ...hooks, ...initHooks };
        captureInviteFromUrl();
        bindModalEvents();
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

        // Se chegou por link de convite e ainda não está logado, abre o modal automaticamente
        const { data: sessionData } = await supaClient.auth.getSession();
        if (sessionData?.session?.user) {
            setLandingGate(false);
            await handleAuthenticatedSession(sessionData.session.user);
        } else {
            setLandingGate(true);
            renderAuthModalState();
        }

        supaClient.auth.onAuthStateChange((event, session) => {
            if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
                if (!currentUser || currentUser.id !== session.user.id) {
                    handleAuthenticatedSession(session.user);
                }
            } else if (event === 'SIGNED_OUT') {
                currentUser = null;
                roomsCache = [];
                roomMembersCache = [];
                activeRoom = null;
                renderAuthModalState();
            }
        });
    }

    window.CronogramaSync = {
        init,
        pushState,
        saveUserAccent,
        getCurrentUser: () => currentUser ? { id: currentUser.id, name: getUserDisplayName(currentUser), email: currentUser.email || '' } : null,
        getRoomMembers: () => roomMembersCache.slice()
    };
})();
