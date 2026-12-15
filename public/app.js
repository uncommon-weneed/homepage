// 전역 상태 관리
        let user = null;
        let postsData = [];
        let commentsData = [];
        let siteSettings = {};
        let timelineData = [];
        let bucketData = [];
        
        let currentView = 'home';
        let currentBoardTab = '전체';
        let boardCurrentPage = 1;
        const postsPerPage = 10;
        let isEditMode = false;
                let activePost = null;
        let currentCalDate = new Date();
        let currentSelectedCalDate = '';

        // 양력 주요 공휴일 (월-일)
        const krHolidays = ["01-01", "03-01", "05-05", "06-06", "08-15", "10-03", "10-09", "12-25"];

        // ================= [보안 유틸리티: XSS 방지 & 안전 URL] =================
        function escapeHtml(str) {
            if (str === null || str === undefined) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function safeUrl(url, fallback = '') {
            if (!url) return fallback;
            const trimmed = String(url).trim();
            if (
                trimmed.startsWith('/api/images/') ||
                trimmed.startsWith('https://') ||
                trimmed.startsWith('http://') ||
                trimmed.startsWith('blob:') ||
                trimmed.startsWith('data:image/')
            ) {
                return trimmed;
            }
            return fallback;
        }

        // ================= [이미지 고속 최적화: 클라이언트 자동 리사이징 & WebP 압축] =================
        async function compressImageFile(file, { maxSize = 1440, quality = 0.82 } = {}) {
            if (!file || !file.type || !file.type.startsWith('image/')) return file;
            // 작은 GIF 애니메이션은 원본 유지
            if (file.type === 'image/gif' && file.size < 3 * 1024 * 1024) return file;
            // 이미 충분히 작은 WebP는 재압축 생략
            if (file.type === 'image/webp' && file.size < 180 * 1024) return file;

            try {
                const bitmap = typeof createImageBitmap === 'function'
                    ? await createImageBitmap(file)
                    : await new Promise((resolve, reject) => {
                        const img = new Image();
                        const objUrl = URL.createObjectURL(file);
                        img.onload = () => { URL.revokeObjectURL(objUrl); resolve(img); };
                        img.onerror = (err) => { URL.revokeObjectURL(objUrl); reject(err); };
                        img.src = objUrl;
                    });

                let w = bitmap.width;
                let h = bitmap.height;
                if (w > maxSize || h > maxSize) {
                    const ratio = Math.min(maxSize / w, maxSize / h);
                    w = Math.max(1, Math.round(w * ratio));
                    h = Math.max(1, Math.round(h * ratio));
                }

                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(bitmap, 0, 0, w, h);
                if (typeof bitmap.close === 'function') bitmap.close();

                const toBlobAsync = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));
                let blob = await toBlobAsync('image/webp', quality);
                let outMime = 'image/webp';
                let outExt = 'webp';

                if (!blob || blob.type !== 'image/webp') {
                    blob = await toBlobAsync('image/jpeg', quality);
                    outMime = 'image/jpeg';
                    outExt = 'jpg';
                }
                if (!blob || blob.size >= file.size) return file;

                const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '');
                return new File([blob], `${baseName}.${outExt}`, { type: outMime, lastModified: Date.now() });
            } catch (err) {
                return file;
            }
        }

        // ================= [PC / 모바일 화면 모드 제어] =================
        (function syncViewModeFromUrl() {
            try {
                const m = new URLSearchParams(location.search).get('mode');
                if (m === 'auto' || m === 'mobile' || m === 'pc') {
                    localStorage.setItem('couple_view_mode', m);
                }
            } catch (e) {}
        })();
        let currentViewMode = localStorage.getItem('couple_view_mode') || 'auto';

        function applyViewMode(mode) {
            currentViewMode = mode;
            document.body.classList.add('mode-switching');
            document.body.classList.remove('force-pc', 'force-mobile');
            if (mode === 'pc') document.body.classList.add('force-pc');
            if (mode === 'mobile') document.body.classList.add('force-mobile');
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    document.body.classList.remove('mode-switching');
                    if (typeof _liveMap !== 'undefined' && _liveMap) _liveMap.invalidateSize();
                    if (typeof _destLeafletMap !== 'undefined' && _destLeafletMap) _destLeafletMap.invalidateSize();
                });
            });

            const quickBtn = document.getElementById('quickViewModeBtn');
            if (quickBtn) {
                if (mode === 'mobile') {
                    quickBtn.innerHTML = '<i class="fa-solid fa-desktop"></i>';
                    quickBtn.title = 'PC 버전으로 전환';
                } else if (mode === 'pc') {
                    quickBtn.innerHTML = '<i class="fa-solid fa-mobile-screen-button"></i>';
                    quickBtn.title = '모바일 버전으로 전환';
                } else {
                    const isCurrentlyMobile = window.innerWidth < 992;
                    quickBtn.innerHTML = isCurrentlyMobile
                        ? '<i class="fa-solid fa-desktop"></i>'
                        : '<i class="fa-solid fa-mobile-screen-button"></i>';
                    quickBtn.title = isCurrentlyMobile ? 'PC 버전으로 전환' : '모바일 버전으로 전환';
                }
            }

            ['Auto', 'Pc', 'Mobile'].forEach((k) => {
                const btn = document.getElementById(`modeBtn${k}`);
                if (btn) btn.classList.toggle('active', mode === k.toLowerCase());
            });
        }

        function setViewMode(mode) {
            localStorage.setItem('couple_view_mode', mode);
            applyViewMode(mode);
            const label = mode === 'pc' ? 'PC 버전' : mode === 'mobile' ? '모바일 버전' : '자동 반응형 모드';
            showToast(`${label}으로 전환되었습니다.`);
        }

        function toggleViewModeQuick() {
            const isMobileNow = document.body.classList.contains('force-mobile') ||
                (!document.body.classList.contains('force-pc') && window.innerWidth < 992);
            setViewMode(isMobileNow ? 'pc' : 'mobile');
        }

        // 확인 모달 핸들러 (삭제 / 쿠폰 사용 등 동적 텍스트·아이콘·색상 완벽 지원)
        let confirmAction = null;
        function showConfirm(
            action,
            title = '정말 삭제하시겠습니까?',
            desc = '이 작업은 되돌릴 수 없습니다.',
            btnText = '삭제하기',
            btnColor = '#FC8181',
            iconClass = 'fa-circle-exclamation'
        ) {
            confirmAction = action;
            const titleEl = document.getElementById('confirmTitle');
            const descEl = document.getElementById('confirmDesc');
            const btnEl = document.getElementById('confirmBtn');
            const iconEl = document.getElementById('confirmIcon');
            if (titleEl) titleEl.innerText = title;
            if (descEl) descEl.innerText = desc;
            if (btnEl) {
                btnEl.innerText = btnText;
                btnEl.style.background = btnColor;
            }
            if (iconEl) {
                iconEl.className = `fa-solid ${iconClass}`;
                iconEl.style.color = btnColor;
            }
            showModal('confirmModal');
        }
        document.getElementById('confirmBtn').addEventListener('click', () => {
            if (confirmAction) confirmAction();
            hideModal('confirmModal');
        });

        function showAuthWall() {
            const app = document.getElementById('app-container');
            if (app) {
                app.classList.remove('app-ready');
                app.style.display = 'none';
            }
            const wall = document.getElementById('auth-wall');
            if (wall) {
                wall.style.display = 'flex';
                wall.style.opacity = '1';
            }
        }

        function showAppShell() {
            const wall = document.getElementById('auth-wall');
            if (wall) wall.style.display = 'none';
            const app = document.getElementById('app-container');
            if (app) {
                app.style.display = '';
                app.classList.add('app-ready');
            }
        }

        // 초기화 진입점 (서버 HttpOnly 세션 쿠키 검증)
        document.addEventListener('DOMContentLoaded', async () => {
            // 테마, 다크모드, 화면 모드, PC 레이아웃 복원
            const savedTheme = localStorage.getItem('couple_theme') || 'default';
            if (savedTheme !== 'default') document.body.classList.add(`theme-${savedTheme}`);
            applyDarkMode(localStorage.getItem('couple_dark_mode') === 'true', false);
            applyViewMode(currentViewMode);
            applyPcLayout(localStorage.getItem('couple_pc_layout') || 'default', false);
            initLightboxSwipe();
            initMobileSheetSwipeDismiss();

            try {
                user = JSON.parse(localStorage.getItem('couple_user') || 'null');
            } catch (e) {
                user = null;
            }

            // 서버 세션 유효성 확인 (/api/me)
            let serverAuthenticated = false;
            try {
                const meRes = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
                serverAuthenticated = meRes.ok;
            } catch (e) {
                serverAuthenticated = false;
            }

            if (!serverAuthenticated) {
                localStorage.removeItem('couple_user');
                user = null;
                showAuthWall();
                return;
            }

            if (user && user.fullName && user.fullName !== "우리") {
                showAppShell();
                initApp();
            } else {
                user = user || { username: 'ourlove', fullName: '우리' };
                const wall = document.getElementById('auth-wall');
                if (wall) wall.style.display = 'none';
                showModal('authorSelectModal');
            }
        });

        // 토스트 알림 헬퍼
        let _toastTimer = null;
        function showToast(msg) {
            const toast = document.getElementById('toast');
            const msgEl = document.getElementById('toastMsg');
            if (!toast || !msgEl) return;
            msgEl.innerText = msg;
            toast.classList.remove('toast-success', 'toast-info', 'toast-warn', 'toast-love');
            const m = String(msg || '');
            let tone = 'toast-love';
            if (/실패|오류|없습니다|필요|입력해|최소|잠금|거절/.test(m)) tone = 'toast-warn';
            else if (/저장|완료|성공|등록|추가|전송|적용|공지/.test(m)) tone = 'toast-success';
            else if (/전환|수정|이동|복사|동기화|검색|열렸|시작/.test(m)) tone = 'toast-info';
            toast.classList.add(tone);
            toast.classList.add('show');
            if (_toastTimer) clearTimeout(_toastTimer);
            _toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
        }

        // ================= [인증 및 로그인 엔진] =================
        async function submitLogin() {
            const pwInput = document.getElementById('l_pw');
            const pw = pwInput ? pwInput.value.trim() : '';
            if (!pw) return showToast("비밀번호를 입력해주세요.");

            showToast("암호 확인 중...");
            try {
                const res = await fetch('/api/login', { 
                    method: 'POST', 
                    headers: { 'Content-Type': 'application/json' }, 
                    body: JSON.stringify({ password: pw, pw: pw }) 
                });
                
                if (res.ok) {
                    user = await res.json(); 
                    document.getElementById('auth-wall').style.opacity = '0';
                    setTimeout(() => { 
                        document.getElementById('auth-wall').style.display = 'none'; 
                        showModal('authorSelectModal'); 
                    }, 400);
                } else { 
                    let errMsg = "비밀번호가 올바르지 않습니다.";
                    try {
                        const d = await res.json(); 
                        if (d && d.error) errMsg = d.error;
                    } catch(e) {}
                    showToast(errMsg); 
                }
            } catch(netErr) {
                showToast("서버 연결에 실패했습니다. 네트워크 상태를 확인해주세요.");
            }
        }

        function setAuthorName(name) {
            user = user || { username: 'ourlove' };
            user.fullName = name;
            localStorage.setItem('couple_user', JSON.stringify(user));
            hideModal('authorSelectModal');
            syncOrSubscribeWebPush();
            renderChatQuickReplies();
            recordAccessLog('프로필 선택');
            showAppShell();
            initApp();
            updateSidebarProfile();
            renderChatQuickReplies();
            renderWriteMoodTags();
            renderBoardTagFilterBar();
            initMobileCategorySwipe();
            checkDirectInstallUrl();
            recordAccessLog('앱 접속');
            initFloatingHeartDrag();
            showToast(`${name}님 환영합니다! 💖`);
        }

        async function handleLogout() {
            try {
                await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
            } catch (e) {}
            localStorage.removeItem('couple_user');
            location.reload();
        }

        // ================= [앱 초기화 및 타이머] =================

        // ================= [PC 사이드바: 남자친구/여자친구 진입 시 상대방 애칭 및 사진 동적 전환 (v4.9)] =================
        function getSidebarStatusSettingKey() {
            const full = String((user && user.fullName) || '').trim();
            const isBoyfriend = (full === '효니' || full === '남자친구' || full.includes('효') || full.toLowerCase() === 'hyoni');
            const isGirlfriend = (full === '히니' || full === '여자친구' || full.includes('히') || full.includes('희') || full.includes('여') || full.toLowerCase() === 'hini');
            if (isBoyfriend) return { key: 'sidebar_desc_hini', defaultText: '소중한 내 여자친구 💕' };
            if (isGirlfriend) return { key: 'sidebar_desc_hyoni', defaultText: '든든한 내 남자친구 💖' };
            return { key: 'sidebar_desc_default', defaultText: '함께 사랑하는 중 💕' };
        }

        function applySidebarCardVisibility() {
            const card = document.getElementById('sidebarProfileCard');
            const restoreBtn = document.getElementById('sidebarProfileRestoreBtn');
            const isHidden = localStorage.getItem('our_story_sidebar_card_hidden') === '1';
            if (card) card.classList.toggle('is-hidden', isHidden);
            if (restoreBtn) restoreBtn.style.display = isHidden ? 'inline-flex' : 'none';
        }

        function toggleSidebarProfileCard(hide, ev) {
            if (ev) ev.stopPropagation();
            localStorage.setItem('our_story_sidebar_card_hidden', hide ? '1' : '0');
            if (hide) closeSidebarStatusEditor();
            applySidebarCardVisibility();
            showToast(hide ? '좌측 하단 프로필 카드를 접었어요.' : '프로필 카드를 다시 표시했어요! 💖', 'info');
        }

        function openSidebarStatusEditor(ev) {
            if (ev) ev.stopPropagation();
            const editor = document.getElementById('sidebarStatusEditor');
            const bubble = document.getElementById('sidebarStatusBubble');
            const input = document.getElementById('sidebarStatusInput');
            if (!editor || !input) return;
            const { key, defaultText } = getSidebarStatusSettingKey();
            const raw = siteSettings[key];
            const currentVal = (raw === '__EMPTY__') ? '' : (raw || defaultText);
            input.value = currentVal;
            if (bubble) bubble.style.display = 'none';
            editor.style.display = 'flex';
            setTimeout(() => { input.focus(); input.select(); }, 20);
        }

        function closeSidebarStatusEditor() {
            const editor = document.getElementById('sidebarStatusEditor');
            if (editor) editor.style.display = 'none';
            updateSidebarProfile();
        }

        async function saveSidebarStatus() {
            const input = document.getElementById('sidebarStatusInput');
            if (!input) return;
            const { key } = getSidebarStatusSettingKey();
            const trimmed = input.value.trim();
            const saveVal = trimmed ? trimmed : '__EMPTY__';
            siteSettings[key] = saveVal;
            const editor = document.getElementById('sidebarStatusEditor');
            if (editor) editor.style.display = 'none';
            updateSidebarProfile();
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key, value: saveVal })
                });
                showToast(trimmed ? '사이드바 상태메시지를 저장했어요! ✨' : '상태메시지를 깔끔하게 비웠어요.', 'success');
            } catch (_) {
                showToast('상태메시지 저장 중 오류가 발생했어요.', 'warn');
            }
        }

        async function clearSidebarStatus() {
            const input = document.getElementById('sidebarStatusInput');
            if (input) input.value = '';
            await saveSidebarStatus();
        }

        function updateSidebarProfile() {
            applySidebarCardVisibility();
            if (!user || !user.fullName) return;
            const sideName = document.getElementById('sidebarUserName');
            const sideAvatar = document.getElementById('sidebarAvatar');
            const sideAvatarWrap = document.getElementById('sidebarAvatarWrap');
            const sideDdayBadge = document.getElementById('sidebarDdayBadge');
            const sideDday = document.getElementById('sidebarDdayText');
            const sideBubble = document.getElementById('sidebarStatusBubble');
            const sideEditor = document.getElementById('sidebarStatusEditor');

            // 접속자 확인: 남자친구(효니/정효재) or 여자친구(히니/정희원)
            const full = String(user.fullName || '').trim();
            const isBoyfriend = (full === '효니' || full === '남자친구' || full.includes('효') || full.toLowerCase() === 'hyoni');
            const isGirlfriend = (full === '히니' || full === '여자친구' || full.includes('히') || full.includes('희') || full.includes('여') || full.toLowerCase() === 'hini');

            let partnerName = '우리와 함께';
            let partnerPhoto = '';
            let targetPhotoKey = 'profile_1';

            const defaultHiniImg = '/icon-192.png?v=5.0';
            const defaultHyoniImg = '/icon-192.png?v=5.0';

            if (isBoyfriend) {
                partnerName = '히니와 함께 💖';
                partnerPhoto = siteSettings.profile_1 || defaultHiniImg;
                targetPhotoKey = 'profile_1';
            } else if (isGirlfriend) {
                partnerName = '효니와 함께 💖';
                partnerPhoto = siteSettings.profile_2 || defaultHyoniImg;
                targetPhotoKey = 'profile_2';
            } else {
                partnerName = `${full}와 함께 💖`;
                partnerPhoto = siteSettings.profile_1 || siteSettings.profile_2 || defaultHiniImg;
                targetPhotoKey = 'profile_1';
            }

            const { key: descKey, defaultText: defaultDesc } = getSidebarStatusSettingKey();
            const rawDesc = siteSettings[descKey];
            const partnerDesc = (rawDesc === '__EMPTY__') ? '' : (rawDesc || defaultDesc);

            if (sideName) sideName.innerText = partnerName;
            if (sideAvatar && partnerPhoto) {
                sideAvatar.onerror = () => {
                    sideAvatar.onerror = null;
                    sideAvatar.src = isGirlfriend ? defaultHyoniImg : defaultHiniImg;
                };
                sideAvatar.src = partnerPhoto;
            }

            // D-Day는 별도 뱃지로 분리하여 상태메시지 공간 확보
            if (sideDdayBadge) {
                if (siteSettings.dday_date) {
                    const start = new Date(siteSettings.dday_date);
                    const now = new Date();
                    start.setHours(0, 0, 0, 0);
                    now.setHours(0, 0, 0, 0);
                    const diffDays = Math.ceil((now - start) / (1000 * 60 * 60 * 24)) + 1;
                    sideDdayBadge.innerText = diffDays > 0 ? `D+${diffDays}일` : `D${diffDays}일`;
                } else {
                    sideDdayBadge.innerText = 'D+♥';
                }
            }

            // 상태메시지 말풍선 (비우기 선택 시 깔끔하게 숨김)
            const isEditing = sideEditor && sideEditor.style.display !== 'none';
            if (sideDday) sideDday.innerText = partnerDesc;
            if (sideBubble && !isEditing) {
                sideBubble.style.display = partnerDesc ? 'block' : 'none';
            }

            // 아바타 클릭 시에만 상대방 프로필 사진 교체
            if (sideAvatarWrap) {
                sideAvatarWrap.onclick = (ev) => {
                    if (ev) ev.stopPropagation();
                    triggerSiteImgUpload(targetPhotoKey);
                };
                sideAvatarWrap.title = `클릭하여 ${partnerName} 사진 교체하기`;
            }

            // 상단 헤더 & 채팅창 헤더에 현재 로그인한 본인 프로필 표시
            const myAvatarUrl = isBoyfriend
                ? (siteSettings.profile_2 || defaultHyoniImg)
                : (siteSettings.profile_1 || defaultHiniImg);
            const myDisplayLabel = isBoyfriend ? '효니' : (isGirlfriend ? '히니' : full);
            const hdrAvatar = document.getElementById('headerUserAvatar');
            const hdrLabel = document.getElementById('headerUserLabel');
            const chatMePill = document.getElementById('chatHeaderMePill');
            if (hdrAvatar) {
                hdrAvatar.onerror = () => {
                    hdrAvatar.onerror = null;
                    hdrAvatar.src = isBoyfriend ? defaultHyoniImg : defaultHiniImg;
                };
                hdrAvatar.src = myAvatarUrl;
            }
            if (hdrLabel) hdrLabel.innerText = myDisplayLabel;
            if (chatMePill) chatMePill.innerText = `나: ${myDisplayLabel}`;
        }

        function initApp() {
            startClock();
            initPlannerDate();
            registerServiceWorker();
            updateNotifPermStatusUI();
            loadBootstrapData();
            startBannerSlider();
            startNotificationPolling();
            updateSidebarProfile();
            
            if (siteSettings.floating_heart_emoji) {
                currentHeartEmoji = siteSettings.floating_heart_emoji;
                const hIcon = document.getElementById('floatingHeartIcon');
                if (hIcon) hIcon.innerText = currentHeartEmoji;
            }
            if (siteSettings.floating_heart_text) {
                currentHeartText = siteSettings.floating_heart_text;
                const hText = document.getElementById('floatingHeartText');
                const hInput = document.getElementById('settingHeartText');
                if (hText) hText.innerText = currentHeartText;
                if (hInput) hInput.value = currentHeartText;
            }

            // 이전에 보고 있던 탭으로 자동 복원
            const lastView = sessionStorage.getItem('couple_active_view') || 'home';
            if (lastView !== 'home') {
                const navLabelMap = {
                    'home': '홈',
                    'calendar': '캘린더',
                    'planner': '플래너',
                    'places': '장소·지도',
                    'couple': '커플존',
                    'board': '스토리'
                };
                const label = navLabelMap[lastView] || '홈';
                const navBtn = Array.from(document.querySelectorAll('.nav-item')).find(n => n.innerText.includes(label));
                switchView(lastView, navBtn);
            }
        }

        function startClock() {
            const updateClock = () => {
                const now = new Date();
                const days = ['일', '월', '화', '수', '목', '금', '토'];
                const isNarrow = window.innerWidth < 430 || document.body.classList.contains('force-mobile');
                const formatted = isNarrow
                    ? `${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}(${days[now.getDay()]})`
                    : `${now.getFullYear()}. ${String(now.getMonth() + 1).padStart(2, '0')}. ${String(now.getDate()).padStart(2, '0')} (${days[now.getDay()]})`;
                const clockEl = document.getElementById('top-clock');
                if (clockEl) clockEl.innerText = formatted;
            };
            updateClock();
            setInterval(updateClock, 30000);
            window.addEventListener('resize', updateClock);
        }

        // 뷰 전환 (홈 / 캘린더 / 스토리)
        function switchView(viewId, btnElement) {
            currentView = viewId;
            sessionStorage.setItem('couple_active_view', viewId);

            document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
            if (btnElement) {
                btnElement.classList.add('active');
            } else {
                const navLabelMap = {
                    'home': '홈',
                    'calendar': '캘린더',
                    'planner': '플래너',
                    'places': '장소·지도',
                    'couple': '커플존',
                    'board': '스토리'
                };
                const label = navLabelMap[viewId] || '홈';
                const targetNav = Array.from(document.querySelectorAll('.nav-item')).find(n => n.innerText.includes(label));
                if (targetNav) targetNav.classList.add('active');
            }
            
            const target = document.getElementById(`view-${viewId}`);
            if (window._viewSwitchTimer) {
                clearTimeout(window._viewSwitchTimer);
                window._viewSwitchTimer = null;
            }
            const currentActive = document.querySelector('.view-section.active');
            if (currentActive && currentActive !== target) {
                document.querySelectorAll('.view-section').forEach(sec => {
                    if (sec !== currentActive && sec !== target) {
                        sec.classList.remove('active', 'view-leaving', 'view-entering');
                    }
                });
                currentActive.classList.add('view-leaving');
                window._viewSwitchTimer = setTimeout(() => {
                    window._viewSwitchTimer = null;
                    document.querySelectorAll('.view-section').forEach(sec => {
                        if (sec !== target) sec.classList.remove('active', 'view-leaving', 'view-entering');
                    });
                    if (target) {
                        target.classList.remove('view-leaving');
                        target.classList.add('active', 'view-entering');
                        requestAnimationFrame(() => {
                            void target.offsetWidth;
                            target.classList.remove('view-entering');
                        });
                    }
                }, 130);
            } else if (target) {
                document.querySelectorAll('.view-section').forEach(sec => {
                    if (sec !== target) sec.classList.remove('active', 'view-leaving', 'view-entering');
                });
                target.classList.remove('view-leaving');
                target.classList.add('active', 'view-entering');
                requestAnimationFrame(() => {
                    void target.offsetWidth;
                    target.classList.remove('view-entering');
                });
            }

            if (viewId === 'home') {
                renderHomeUpcomingSchedule();
                try { renderHomeMiniCalendar(); renderHomeStatsRibbon(); } catch (_) {}
                renderHomePlannerSummary();
                renderHomePlacesSummary();
                renderHomeQaSummary();
                renderHomeCouponSummary();
            }
            if (viewId === 'calendar') renderCalendar();
            if (viewId === 'board') renderBoardList();
            if (viewId === 'planner') renderPlannerView();
            if (viewId === 'places') renderPlacesList();
            if (viewId === 'couple') renderCoupleView();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        // 현재 게시판 탭에 대응하는 글쓰기 카테고리/라벨 매핑 (v5.8)
        function getBoardTabWriteMeta() {
            const tab = (typeof currentBoardMainCat !== 'undefined' && currentBoardMainCat) ? currentBoardMainCat : '전체';
            if (tab === '다이어리') return { cat: '다이어리', btn: '📝 다이어리 쓰기', title: '<i class="fa-solid fa-book-open" style="color:var(--primary);"></i> 다이어리 쓰기', allowed: ['다이어리'] };
            if (tab === '게시판') return { cat: '게시판', btn: '💬 게시판 글쓰기', title: '<i class="fa-solid fa-comments" style="color:var(--primary);"></i> 게시판 글쓰기', allowed: ['게시판', '편지'] };
            if (tab === '여행일정') return { cat: '일정', btn: '📅 일정 추가', title: '<i class="fa-regular fa-calendar-plus" style="color:var(--primary);"></i> 일정 추가', allowed: ['일정'] };
            if (tab === '갤러리') return { cat: '갤러리', btn: '📸 갤러리 올리기', title: '<i class="fa-solid fa-camera-retro" style="color:var(--primary);"></i> 사진 올리기', allowed: ['갤러리'] };
            return { cat: '게시판', btn: '새 글 쓰기', title: '<i class="fa-solid fa-pen-fancy" style="color:var(--primary);"></i> 글쓰기', allowed: ['게시판', '다이어리', '갤러리', '편지', '일정'] };
        }

        function updateBoardWriteButtonLabel() {
            const btn = document.getElementById('boardContextWriteBtn');
            if (!btn) return;
            const meta = getBoardTabWriteMeta();
            const span = btn.querySelector('span');
            if (span) span.textContent = meta.btn;
        }

        function openCurrentBoardWriteModal() {
            const todayStr = new Date().toISOString().split('T')[0];
            const meta = getBoardTabWriteMeta();
            openWriteModal(meta.cat, todayStr, { boardScoped: true, boardMeta: meta });
        }

        // FAB 클릭 시 각 메뉴 전용 작성 기능으로만 엄격 분기 (v5.9)
        function handleFabClick() {
            const todayStr = new Date().toISOString().split('T')[0];
            if (currentView === 'calendar') {
                openWriteModal('일정', currentSelectedCalDate || todayStr);
            } else if (currentView === 'board') {
                openCurrentBoardWriteModal();
            } else if (currentView === 'planner') {
                const packSec = document.getElementById('plannerTabSectionPacking');
                const noteSec = document.getElementById('plannerTabSectionNotes');
                if (packSec && packSec.style.display !== 'none') {
                    openAddPackingItemModal();
                } else if (noteSec && noteSec.style.display !== 'none') {
                    const memoEl = document.getElementById('plannerNotesTextarea') || noteSec.querySelector('textarea');
                    if (memoEl) { memoEl.focus(); showToast('데이트 메모를 바로 입력해 보세요 💡'); }
                } else {
                    openAddPlannerSlotModal();
                }
            } else if (currentView === 'places') {
                openAddPlaceModal();
            } else if (currentView === 'couple') {
                const couponSec = document.getElementById('coupleSectionCoupons');
                const capSec = document.getElementById('coupleSectionCapsules');
                const recapSec = document.getElementById('coupleSectionRecap');
                const rouletteSec = document.getElementById('coupleSectionRoulette');
                if (couponSec && couponSec.style.display !== 'none') {
                    openAddCouponModal();
                } else if (capSec && capSec.style.display !== 'none') {
                    openAddCapsuleModal();
                } else if (recapSec && recapSec.style.display !== 'none') {
                    openPlannerAddCostQuick();
                } else if (rouletteSec && rouletteSec.style.display !== 'none') {
                    if (typeof spinDateRoulette === 'function') spinDateRoulette();
                } else {
                    const qaInput = document.querySelector('#coupleSectionQa textarea, #coupleSectionQa input[type="text"]');
                    if (qaInput) { qaInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); qaInput.focus(); }
                    else showToast('오늘의 질문에 답변을 남겨보세요 💌');
                }
            } else {
                openWriteModal('게시판', todayStr);
            }
        }

        // 사생활 보호 모드 제거 (통합 단일 메뉴 시스템 적용)

        // 화면 편집 모드 토글
        function toggleEditMode() {
            isEditMode = !isEditMode;
            const btn = document.getElementById('editToggleBtn');
            document.body.classList.toggle('edit-mode', isEditMode);
            if (btn) btn.classList.toggle('active', isEditMode);
            showToast(isEditMode ? "편집 모드가 활성화되었습니다." : "편집 모드가 종료되었습니다.");
        }

        // 테마 컬러 변경
        function setTheme(themeName, el) {
            document.body.classList.remove('theme-green', 'theme-lavender', 'theme-blue');
            if (themeName !== 'default') {
                document.body.classList.add(`theme-${themeName}`);
            }
            localStorage.setItem('couple_theme', themeName);
            document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
            if (el) el.classList.add('active');
            showToast("테마 색상이 변경되었습니다. ✨");
        }

        // ================= [배너 슬라이더 & 다중 사진 & 일시정지 & 네모 비율 제어] =================
        let currentSlide = 0;
        let isBannerPaused = false;
        let bannerIntervalTimer = null;
        let bannerImagesList = [];
        let currentBannerRatio = localStorage.getItem('couple_banner_ratio') || 'rect';

        function initBannerSlider() {
            // 1. 배너 이미지 목록 로드
            try {
                if (siteSettings.banner_images) {
                    bannerImagesList = JSON.parse(siteSettings.banner_images);
                }
            } catch(e) {}

            if (!Array.isArray(bannerImagesList) || bannerImagesList.length === 0) {
                bannerImagesList = [
                    siteSettings.banner_1 || '/icon-512.png?v=5.0',
                    siteSettings.banner_2 || '/icon-512.png?v=5.0'
                ].filter(Boolean);
            }

            // 2. 배너 비율 복원 (네모 or 직사각형)
            applyBannerRatioClass(currentBannerRatio);

            renderBannerImages();
            startBannerSlider();
            renderSettingBannerThumbs();
        }

        function applyBannerRatioClass(ratio) {
            const wrap = document.getElementById('bannerWrap');
            if (!wrap) return;
            wrap.classList.remove('banner-square', 'banner-rect');
            if (ratio === 'square') {
                wrap.classList.add('banner-square');
            } else {
                wrap.classList.add('banner-rect');
            }

            const btnRect = document.getElementById('btnBannerRatioRect');
            const btnSquare = document.getElementById('btnBannerRatioSquare');
            if (btnRect && btnSquare) {
                if (ratio === 'square') {
                    btnSquare.style.background = 'var(--primary-light)';
                    btnSquare.style.color = 'var(--primary)';
                    btnSquare.style.borderColor = 'var(--primary)';
                    btnRect.style.background = '#F8FAFD';
                    btnRect.style.color = 'var(--text-main)';
                    btnRect.style.borderColor = 'var(--border-light)';
                } else {
                    btnRect.style.background = 'var(--primary-light)';
                    btnRect.style.color = 'var(--primary)';
                    btnRect.style.borderColor = 'var(--primary)';
                    btnSquare.style.background = '#F8FAFD';
                    btnSquare.style.color = 'var(--text-main)';
                    btnSquare.style.borderColor = 'var(--border-light)';
                }
            }
        }

        function setBannerRatio(ratio) {
            currentBannerRatio = ratio;
            localStorage.setItem('couple_banner_ratio', ratio);
            applyBannerRatioClass(ratio);
            showToast(ratio === 'square' ? "배너가 정사각 네모(1:1) 비율로 설정되었습니다." : "배너가 와이드 직사각형 비율로 설정되었습니다.");
        }

        function renderBannerImages() {
            const track = document.getElementById('slideTrack');
            const counter = document.getElementById('bannerCounterChip');
            if (!track) return;

            if (currentSlide >= bannerImagesList.length) currentSlide = 0;

            track.innerHTML = bannerImagesList.map((url, idx) => `
                <img src="${safeUrl(url)}" class="banner-img ${idx === currentSlide ? 'active' : ''}" alt="메인 배경 사진 ${idx + 1}" decoding="async" ${idx === currentSlide ? 'fetchpriority="high"' : 'loading="lazy"'}>
            `).join('');

            if (counter) {
                counter.innerText = `${currentSlide + 1} / ${bannerImagesList.length}`;
            }
        }

        function nextBannerSlide(e) {
            if (e) e.stopPropagation();
            if (bannerImagesList.length <= 1) return;
            currentSlide = (currentSlide + 1) % bannerImagesList.length;
            updateBannerSlideView();
        }

        function prevBannerSlide(e) {
            if (e) e.stopPropagation();
            if (bannerImagesList.length <= 1) return;
            currentSlide = (currentSlide - 1 + bannerImagesList.length) % bannerImagesList.length;
            updateBannerSlideView();
        }

        function updateBannerSlideView() {
            const banners = document.querySelectorAll('#slideTrack .banner-img');
            banners.forEach((b, idx) => b.classList.toggle('active', idx === currentSlide));
            const counter = document.getElementById('bannerCounterChip');
            if (counter) counter.innerText = `${currentSlide + 1} / ${bannerImagesList.length}`;
        }

        function toggleBannerAutoSlide() {
            isBannerPaused = !isBannerPaused;
            const btn = document.getElementById('bannerPlayPauseBtn');
            if (btn) {
                btn.innerHTML = isBannerPaused ? '<i class="fa-solid fa-play"></i>' : '<i class="fa-solid fa-pause"></i>';
                btn.title = isBannerPaused ? '자동 슬라이드 재생' : '자동 슬라이드 일시정지';
            }
            showToast(isBannerPaused ? "배너 넘어가기가 일시정지되었습니다." : "배너 자동 넘어가기가 시작되었습니다.");
        }

        function startBannerSlider() {
            if (bannerIntervalTimer) clearInterval(bannerIntervalTimer);
            bannerIntervalTimer = setInterval(() => {
                if (!isBannerPaused && bannerImagesList.length > 1) {
                    nextBannerSlide();
                }
            }, 6500);
        }

        // 새 배너 사진 추가 업로드 창 열기
        function openBannerUploadDialog() {
            currentImgKey = 'banner_add';
            const input = document.getElementById('siteImgFileInput');
            if (input) input.click();
        }

        function renderSettingBannerThumbs() {
            const listEl = document.getElementById('settingBannerThumbsList');
            const countEl = document.getElementById('settingBannerCount');
            if (countEl) countEl.innerText = bannerImagesList.length;
            if (!listEl) return;

            if (bannerImagesList.length === 0) {
                listEl.innerHTML = `<span style="font-size:0.85rem; color:var(--text-muted);">등록된 배너 사진이 없습니다.</span>`;
                return;
            }

            listEl.innerHTML = bannerImagesList.map((url, idx) => `
                <div style="position:relative; width:72px; height:72px; border-radius:10px; overflow:hidden; border:2px solid var(--border-light); flex-shrink:0;">
                    <img src="${url}" style="width:100%; height:100%; object-fit:cover;" decoding="async" loading="lazy">
                    <button type="button" onclick="deleteBannerImage(${idx})" title="이 사진 삭제" style="position:absolute; top:2px; right:2px; background:rgba(0,0,0,0.6); color:white; border:none; border-radius:50%; width:20px; height:20px; display:flex; align-items:center; justify-content:center; font-size:0.7rem; cursor:pointer;">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                    <span style="position:absolute; bottom:2px; left:2px; background:rgba(0,0,0,0.6); color:white; font-size:0.65rem; padding:1px 5px; border-radius:4px; font-weight:800;">${idx+1}</span>
                </div>
            `).join('');
        }

        async function deleteBannerImage(idx) {
            if (bannerImagesList.length <= 1) {
                return showToast("배너 사진은 최소 1장 이상 유지되어야 합니다.");
            }
            showConfirm(async () => {
                bannerImagesList.splice(idx, 1);
                if (currentSlide >= bannerImagesList.length) currentSlide = 0;
                renderBannerImages();
                renderSettingBannerThumbs();
                await fetch('/api/settings', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({ key: 'banner_images', value: JSON.stringify(bannerImagesList) })
                });
                showToast("배너 사진이 삭제되었습니다.");
            });
        }

        // ================= [Z-Stack Layer Dismiss Engine] =================
        // 요구사항: 빈 공간 클릭 시 최상위 팝업만 닫혀야 하며, 아래 캘린더 슬라이드가 전부 닫히지 않도록 엄격 분리!
        const _modalHideTimers = {};
        function showModal(id) {
            const el = document.getElementById(id);
            if (!el) return;
            if (_modalHideTimers[id]) { clearTimeout(_modalHideTimers[id]); delete _modalHideTimers[id]; }
            el.classList.remove('is-leaving');
            const sheet = el.querySelector('.modal-content');
            if (sheet) { sheet.style.transform = ''; sheet.style.transition = ''; }
            if (id === 'settingsModal') loadAccessLogs(false);
            el.style.display = 'flex';
            requestAnimationFrame(() => {
                void el.offsetWidth;
                el.classList.add('active');
            });
        }

        function hideModal(id) {
            const el = document.getElementById(id);
            if (!el || el.style.display === 'none') return;
            if (_modalHideTimers[id]) clearTimeout(_modalHideTimers[id]);
            el.classList.add('is-leaving');
            el.classList.remove('active');
            const finish = () => {
                if (!el.classList.contains('active')) {
                    el.style.display = 'none';
                    el.classList.remove('is-leaving');
                    const sheet = el.querySelector('.modal-content');
                    if (sheet) { sheet.style.transform = ''; sheet.style.transition = ''; }
                }
                delete _modalHideTimers[id];
            };
            _modalHideTimers[id] = setTimeout(finish, 260);
        }

        let lightboxImages = [];
        let lightboxIdx = 0;

        function updateLightboxView() {
            const img = document.getElementById('lightboxImg');
            const counter = document.getElementById('lightboxCounter');
            const prevBtn = document.getElementById('lightboxPrev');
            const nextBtn = document.getElementById('lightboxNext');
            const currentUrl = lightboxImages[lightboxIdx] || '';
            if (img && currentUrl) img.src = safeUrl(currentUrl);
            const multi = lightboxImages.length > 1;
            if (counter) {
                counter.style.display = multi ? 'inline-flex' : 'none';
                counter.innerText = `${lightboxIdx + 1} / ${lightboxImages.length}`;
            }
            if (prevBtn) prevBtn.style.display = multi ? 'flex' : 'none';
            if (nextBtn) nextBtn.style.display = multi ? 'flex' : 'none';
        }

        let _lightboxHideTimer = null;
        function openLightbox(url, list = null, idx = 0) {
            lightboxImages = Array.isArray(list) && list.length > 0 ? list : (url ? [url] : []);
            lightboxIdx = Math.max(0, Math.min(idx, lightboxImages.length - 1));
            updateLightboxView();
            const box = document.getElementById('lightbox');
            if (!box) return;
            if (_lightboxHideTimer) { clearTimeout(_lightboxHideTimer); _lightboxHideTimer = null; }
            box.classList.remove('is-leaving');
            box.style.opacity = '';
            box.style.display = 'flex';
            requestAnimationFrame(() => {
                void box.offsetWidth;
                box.classList.add('active');
            });
        }

        function openPostLightbox(postId, idx = 0) {
            const p = (postsData || []).find(item => Number(item.id) === Number(postId));
            const list = p ? parseImageUrls(p.image_url) : [];
            if (list.length > 0) openLightbox(list[idx] || list[0], list, idx);
        }

        function moveLightbox(dir, e) {
            if (e) e.stopPropagation();
            if (lightboxImages.length <= 1) return;
            lightboxIdx = (lightboxIdx + dir + lightboxImages.length) % lightboxImages.length;
            updateLightboxView();
        }

        function downloadLightboxImage(e) {
            if (e) e.stopPropagation();
            const url = lightboxImages[lightboxIdx];
            if (!url) return;
            const a = document.createElement('a');
            a.href = url;
            a.download = `our-story-photo-${Date.now()}.webp`;
            a.target = '_blank';
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast('사진 다운로드를 시작합니다 📸');
        }

        function closeLightbox() {
            const box = document.getElementById('lightbox');
            if (!box || box.style.display === 'none') return;
            if (_lightboxHideTimer) clearTimeout(_lightboxHideTimer);
            box.classList.add('is-leaving');
            box.classList.remove('active');
            _lightboxHideTimer = setTimeout(() => {
                if (!box.classList.contains('active')) {
                    box.style.display = 'none';
                    box.classList.remove('is-leaving');
                }
                _lightboxHideTimer = null;
            }, 220);
        }

        // 글로벌 클릭 이벤트 핸들러: 정밀 독립 레이어 디스미스 엔진
        // [해결]: 게시글 상세 모달(detailModal) 등 팝업의 바깥 빈 영역을 눌렀을 때
        // 오직 해당 모달만 닫히고, 아래에 열려있는 캘린더 슬라이드 패널(그 날의 일정 목록)은 절대 닫히지 않고 그대로 유지됩니다.
        document.addEventListener('click', (e) => {
            // 1. 클릭한 대상이 활성화된 모달의 어두운 배경(.modal-overlay)인 경우
            if (e.target && e.target.classList.contains('modal-overlay') && e.target.classList.contains('active')) {
                // authorSelectModal은 프로필 필수 선택창이므로 바깥 클릭 닫기 제외
                if (e.target.id !== 'authorSelectModal') {
                    hideModal(e.target.id);
                    // 상세 모달만 닫고 이벤트 전파를 즉시 중단하여 아래 캘린더 패널 보존!
                    e.stopPropagation();
                    return;
                }
            }

            // 2. 모달 내부(.modal-content)를 클릭한 경우에도 외부로 이벤트 전파 차단
            if (e.target && e.target.closest('.modal-content')) {
                return;
            }

            // 3. 캘린더 슬라이드 패널은 빈 공간 터치로 제멋대로 닫히지 않고,
            // 오직 슬라이드 상단의 접기 버튼(^), 동일 날짜 셀 재클릭(토글), 또는 다른 날짜 탭 시에만 단정하게 제어됩니다.
        });

        // 전역 단축키: Ctrl+K (커맨드 팔레트), 라이트박스 ←/→, ESC 순차 닫기
        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                const cmdEl = document.getElementById('cmdPaletteModal');
                if (cmdEl && cmdEl.classList.contains('active')) closeCmdPalette();
                else openCmdPalette();
                return;
            }
            const lb = document.getElementById('lightbox');
            if (lb && lb.classList.contains('active')) {
                if (e.key === 'ArrowLeft') { e.preventDefault(); moveLightbox(-1); return; }
                if (e.key === 'ArrowRight') { e.preventDefault(); moveLightbox(1); return; }
                if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); return; }
            }
            if (e.key === 'Escape') {
                const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active')).filter(
                    m => !(m.id === 'chatModal' && document.body.classList.contains('pc-layout-split'))
                );
                if (activeModals.length > 0) {
                    const topModal = activeModals[activeModals.length - 1];
                    if (topModal.id !== 'authorSelectModal') {
                        if (topModal.id === 'chatModal') closeChatModal();
                        else hideModal(topModal.id);
                    }
                } else {
                    closeCalSlidePanel();
                }
            }
        });

        // ================= [설정 로드 & D-Day 기념일 계산] =================
        function applySettingsToUI() {
            initBannerSlider();
            try { applyChatRoomPreferences(); renderNextMilestone(); } catch (_) {}
            if (siteSettings.profile_1) document.getElementById('profile1').src = siteSettings.profile_1;
            if (siteSettings.profile_2) document.getElementById('profile2').src = siteSettings.profile_2;
            try {
                localStorage.setItem('our_story_media_cache_v1', JSON.stringify({
                    banner_images: bannerImagesList || [],
                    profile_1: siteSettings.profile_1 || '',
                    profile_2: siteSettings.profile_2 || ''
                }));
            } catch (_) {}

            const names = siteSettings.couple_names || "정희원 & 정효재";
            document.getElementById('coupleNamesText').innerText = names;
            document.getElementById('settingNames').value = names;

            if (siteSettings.dday_date) {
                document.getElementById('settingDday').value = siteSettings.dday_date;
                calculateDday(siteSettings.dday_date);
            }

            const ntfyInput = document.getElementById('settingNtfyTopic');
            if (ntfyInput) ntfyInput.value = siteSettings.push_ntfy_topic || '';
            const ntfyHyoni = document.getElementById('settingNtfyTopicHyoni');
            if (ntfyHyoni) ntfyHyoni.value = siteSettings.push_ntfy_topic_hyoni || '';
            const ntfyHini = document.getElementById('settingNtfyTopicHini');
            if (ntfyHini) ntfyHini.value = siteSettings.push_ntfy_topic_hini || '';

            try { timelineData = siteSettings.timeline_data ? JSON.parse(siteSettings.timeline_data) : []; } catch(e){}
            try { bucketData = siteSettings.bucket_list ? JSON.parse(siteSettings.bucket_list) : []; } catch(e){}
            renderTimeline();
            renderBucketList();
            previewAnniversaries();
            updateSidebarProfile();
            if (siteSettings.floating_heart_emoji) {
                currentHeartEmoji = siteSettings.floating_heart_emoji;
                const hIcon = document.getElementById('floatingHeartIcon');
                if (hIcon) hIcon.innerText = currentHeartEmoji;
            }
            if (siteSettings.floating_heart_text) {
                currentHeartText = siteSettings.floating_heart_text;
                const hText = document.getElementById('floatingHeartText');
                const hInput = document.getElementById('settingHeartText');
                if (hText) hText.innerText = currentHeartText;
                if (hInput) hInput.value = currentHeartText;
            }
        }

        async function loadSettings() {
            try {
                const res = await fetch('/api/settings', { cache: 'no-store' });
                if (!res.ok) return;
                siteSettings = await res.json();
                    if (typeof syncPlaceSubcatsFromSettings === 'function') syncPlaceSubcatsFromSettings();
                applySettingsToUI();
            } catch(e) {}
        }

        // [v2 성능 최적화] 초기 7개 API 호출을 단 1회 /api/bootstrap 배치 요청으로 통합
        async function loadBootstrapData() {
            const targetDate = currentPlannerDate || getFormattedDate(new Date());
            try {
                const res = await fetch(`/api/bootstrap?date=${encodeURIComponent(targetDate)}`, { cache: 'no-store' });
                if (!res.ok) throw new Error('bootstrap_failed');
                const data = await res.json();

                if (data.settings && typeof data.settings === 'object') {
                    siteSettings = data.settings;
                    if (typeof syncPlaceSubcatsFromSettings === 'function') syncPlaceSubcatsFromSettings();
                    applySettingsToUI();
                }
                if (Array.isArray(data.posts)) postsData = data.posts;
                if (Array.isArray(data.comments)) commentsData = data.comments;
                if (document.getElementById('view-calendar').classList.contains('active')) renderCalendar();
                if (document.getElementById('view-board').classList.contains('active')) renderBoardList();
                renderHomeUpcomingSchedule();
                try { renderHomeMiniCalendar(); renderHomeStatsRibbon(); } catch (_) {}
                if (postsData.length > 0) localStorage.setItem('last_post_id', postsData[0].id);
                checkUpcomingSchedule();

                if (data.todayPlan && data.todayPlan.plan_date) {
                    plannerData[targetDate] = {
                        plan_date: data.todayPlan.plan_date,
                        title: data.todayPlan.title || `${targetDate} 데이트 계획`,
                        timetable: typeof data.todayPlan.timetable_json === 'string' ? JSON.parse(data.todayPlan.timetable_json || '[]') : (data.todayPlan.timetable || []),
                        packing_items: typeof data.todayPlan.packing_items_json === 'string' ? JSON.parse(data.todayPlan.packing_items_json || '[]') : (data.todayPlan.packing_items || []),
                        notes: data.todayPlan.notes || ''
                    };
                }
                renderPlannerView();

                if (Array.isArray(data.places)) placesData = data.places;
                renderPlacesList();
                renderHomePlacesSummary();

                if (Array.isArray(data.questions)) questionsData = data.questions;
                renderQuestionsList();
                renderHomeQaSummary();

                if (Array.isArray(data.coupons)) couponsData = data.coupons;
                renderCouponsList();
                renderHomeCouponSummary();

                if (Array.isArray(data.capsules)) capsulesData = data.capsules;
                renderCapsulesList();
                renderMoodWidgets();
            try { prewarmTopImages(); } catch (_) {}

                if (data.chatReadState && typeof data.chatReadState === 'object') {
                    chatReadState = data.chatReadState;
                }
                if (Array.isArray(data.chats)) {
                    chatMessages = data.chats;
                    const lastChat = chatMessages[chatMessages.length - 1];
                    const lastReadId = parseInt(localStorage.getItem('last_read_chat_id') || '0', 10);
                    if (lastChat && lastReadId > 0) {
                        const myName = (user && user.fullName) ? user.fullName : '';
                        unreadChatCount = chatMessages.filter(m => m.id > lastReadId && m.sender !== myName && !m.is_deleted).length;
                    } else if (lastChat) {
                        localStorage.setItem('last_read_chat_id', String(lastChat.id));
                        unreadChatCount = 0;
                    }
                    updateChatUnreadBadge();
                }
                if (document.body.classList.contains('pc-layout-split') && window.innerWidth >= 900 && !document.body.classList.contains('force-mobile')) {
                    renderChatMessages();
                }
                handleDeepLinkUrl(window.location.href);
            } catch (e) {
                // 구버전 서버 호환용 폴백
                loadSettings();
                loadPosts();
                loadPlannerData();
                loadPlacesData();
                loadQuestionsData();
                loadCouponsData();
                loadChatMessages(0);
            }
        }

        function calculateDday(dateStr) {
            const start = new Date(dateStr);
            const now = new Date();
            start.setHours(0,0,0,0);
            now.setHours(0,0,0,0);
            const diffDays = Math.ceil((now - start) / (1000 * 60 * 60 * 24)) + 1;
            const text = diffDays > 0 ? `D+${diffDays}` : `D${diffDays}`;
            document.getElementById('ddayText').innerText = text;
            const sideDday = document.getElementById('sidebarDdayText');
            if (sideDday) sideDday.innerText = `${text} 만나는 중`;
        }

        // 다가오는 기념일 자동 계산 함수
        function previewAnniversaries() {
            const dateStr = document.getElementById('settingDday').value;
            if (!dateStr) return;
            const start = new Date(dateStr);
            const now = new Date();
            start.setHours(0,0,0,0);
            now.setHours(0,0,0,0);

            const targets = [
                { title: '100일', days: 100 },
                { title: '200일', days: 200 },
                { title: '300일', days: 300 },
                { title: '1주년 (365일)', days: 365 },
                { title: '500일', days: 500 },
                { title: '2주년 (730일)', days: 730 },
                { title: '1000일', days: 1000 }
            ];

            const wrap = document.getElementById('anniversaryListWrap');
            if (!wrap) return;

            wrap.innerHTML = targets.map(item => {
                const targetDate = new Date(start.getTime() + (item.days - 1) * 24 * 60 * 60 * 1000);
                const diff = Math.ceil((targetDate - now) / (1000 * 60 * 60 * 24));
                const dateFmt = `${targetDate.getFullYear()}.${String(targetDate.getMonth()+1).padStart(2,'0')}.${String(targetDate.getDate()).padStart(2,'0')}`;
                const diffTxt = diff === 0 ? '오늘!' : (diff > 0 ? `D-${diff}` : `D+${Math.abs(diff)}`);
                const color = diff >= 0 && diff <= 30 ? 'var(--primary)' : 'var(--text-muted)';
                return `
                    <div class="anniversary-item">
                        <span><b style="color:var(--text-main);">${item.title}</b> (${dateFmt})</span>
                        <span class="anniversary-days" style="color:${color};">${diffTxt}</span>
                    </div>
                `;
            }).join('');
        }

        async function saveSettings() {
            const dday = document.getElementById('settingDday').value;
            const names = document.getElementById('settingNames').value.trim();
            await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'dday_date', value:dday}) });
            await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'couple_names', value:names}) });
            hideModal('settingsModal');
            loadSettings();
            showToast("설정이 저장되었습니다. ✨");
        }

        // 백업 데이터 내보내기 (JSON 파일 다운로드)
        function exportDataBackup() {
            const backupPayload = {
                siteSettings,
                postsData,
                commentsData,
                exportedAt: new Date().toISOString()
            };
            const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Our_Story_Backup_${new Date().toISOString().split('T')[0]}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast("백업 파일이 생성되어 다운로드되었습니다.");
        }

        // ================= [타임라인(역사) 로직] =================
        function renderTimeline() {
            timelineData.sort((a,b) => new Date(b.date) - new Date(a.date));
            document.getElementById('timelineList').innerHTML = timelineData.map((t, idx) => `
                <div class="tl-item">
                    <div class="tl-line"></div>
                    <div class="tl-dot"></div>
                    <div class="tl-content">
                        <div class="tl-date">
                            <span>${t.date}</span>
                            <button class="edit-mode-only-inline btn-close" style="font-size: 0.95rem; width: 24px; height: 24px;" onclick="deleteTimelineItem(${idx})" title="삭제"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <div class="tl-desc">${escapeHtml(t.desc)}</div>
                    </div>
                </div>
            `).join('');
        }

        async function addTimelineItem() {
            const date = document.getElementById('tlDate').value;
            const desc = document.getElementById('tlDesc').value.trim();
            if (!date || !desc) return showToast('날짜와 내용을 모두 입력해주세요.');
            timelineData.push({date, desc});
            await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'timeline_data', value:JSON.stringify(timelineData)}) });
            hideModal('addTimelineModal');
            document.getElementById('tlDate').value = '';
            document.getElementById('tlDesc').value = '';
            renderTimeline();
            showToast("우리의 새로운 역사가 추가되었습니다! 🎈");
        }

        function deleteTimelineItem(idx) {
            showConfirm(async () => {
                timelineData.splice(idx, 1);
                await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'timeline_data', value:JSON.stringify(timelineData)}) });
                renderTimeline();
                showToast("삭제되었습니다.");
            });
        }

        // ================= [버킷리스트 로직 (미니멀 체크 & 숨김 액션)] =================
        function renderBucketList() {
            const wrap = document.getElementById('bucketListWrap');
            if (bucketData.length === 0) {
                wrap.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:20px 0; font-weight:600;">함께 하고 싶은 버킷리스트를 추가해보세요! 🌟</div>';
                updateBucketProgress(0, 0);
                return;
            }

            const doneCount = bucketData.filter(b => b.done).length;
            updateBucketProgress(doneCount, bucketData.length);

            wrap.innerHTML = bucketData.map((b, idx) => `
                <div class="bucket-item ${b.done ? 'done' : ''}">
                    <div class="bucket-left" onclick="toggleBucket(${idx})">
                        <div class="bucket-custom-check">
                            ${b.done ? '<i class="fa-solid fa-check"></i>' : ''}
                        </div>
                        <span class="bucket-text">${escapeHtml(b.title)}</span>
                    </div>
                    <div class="bucket-actions">
                        <button class="bucket-del-btn" onclick="deleteBucket(${idx})" title="삭제"><i class="fa-regular fa-trash-can"></i></button>
                    </div>
                </div>
            `).join('');
        }

        function updateBucketProgress(done, total) {
            const percent = total === 0 ? 0 : Math.round((done / total) * 100);
            const pBar = document.getElementById('bucketProgressBar');
            const pTxt = document.getElementById('bucketPercent');
            const sTxt = document.getElementById('bucketStatsText');
            if (pBar) pBar.style.width = `${percent}%`;
            if (pTxt) pTxt.innerText = `${percent}%`;
            if (sTxt) sTxt.innerText = `${done}개 완료 / 총 ${total}개`;
        }

        async function addBucketItem() {
            const input = document.getElementById('bucketTitle');
            const title = input.value.trim();
            if (!title) return;
            bucketData.push({ title, done: false });
            await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'bucket_list', value:JSON.stringify(bucketData)}) });
            hideModal('addBucketModal');
            input.value = '';
            renderBucketList();
            showToast("버킷리스트에 추가되었습니다! 🎉");
        }

        async function toggleBucket(idx) {
            bucketData[idx].done = !bucketData[idx].done;
            await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'bucket_list', value:JSON.stringify(bucketData)}) });
            renderBucketList();
            if (bucketData[idx].done) showToast("소중한 목표를 달성했어요! 축하해요! 🥳");
        }

        function deleteBucket(idx) {
            showConfirm(async () => {
                bucketData.splice(idx, 1);
                await fetch('/api/settings', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:'bucket_list', value:JSON.stringify(bucketData)}) });
                renderBucketList();
                showToast("버킷리스트가 삭제되었습니다.");
            });
        }

        // ================= [관리자 사진 업로드 (R2)] =================
        let currentImgKey = '';
        function triggerSiteImgUpload(key) {
            currentImgKey = key;
            document.getElementById('siteImgFileInput').click();
        }
        async function handleSiteImgSelected(e) {
            const rawFile = e.target.files[0];
            if (!rawFile || !currentImgKey) return;
            const targetKey = currentImgKey;

            showToast("사진 최적화 및 업로드 중...");
            const isBanner = targetKey === 'banner_add' || targetKey.startsWith('banner');
            const compressed = await compressImageFile(rawFile, {
                maxSize: isBanner ? 1600 : 512,
                quality: isBanner ? 0.85 : 0.84
            });

            // 0ms 즉시 미리보기 (Optimistic UI)
            const previewUrl = URL.createObjectURL(compressed);
            const targetImgEl = targetKey === 'profile_1'
                ? document.getElementById('profile1')
                : targetKey === 'profile_2'
                    ? document.getElementById('profile2')
                    : null;
            if (targetImgEl) {
                targetImgEl.src = previewUrl;
                targetImgEl.classList.add('img-uploading');
            }

            const fd = new FormData();
            fd.append('key', targetKey);
            fd.append('image', compressed);
            try {
                const res = await fetch('/api/admin/site-image', { method: 'POST', body: fd });
                if (res.ok) {
                    const data = await res.json();
                    if (targetKey === 'banner_add' && data && data.imageUrl) {
                        bannerImagesList.push(data.imageUrl);
                        currentSlide = bannerImagesList.length - 1;
                        renderBannerImages();
                        renderSettingBannerThumbs();
                        await fetch('/api/settings', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ key: 'banner_images', value: JSON.stringify(bannerImagesList) })
                        });
                        showToast("새로운 배너 사진이 빠르게 등록되었습니다! 🖼️");
                    } else if (data && data.imageUrl) {
                        siteSettings[targetKey] = data.imageUrl;
                        if (targetImgEl) targetImgEl.src = data.imageUrl;
                        updateSidebarProfile();
                        showToast("사진이 즉시 변경되었습니다! ✨");
                    }
                } else {
                    const errData = await res.json().catch(() => ({}));
                    showToast(errData.error || '업로드에 실패했습니다.');
                    if (targetImgEl && siteSettings[targetKey]) targetImgEl.src = siteSettings[targetKey];
                }
            } catch (err) {
                showToast('네트워크 오류로 업로드에 실패했습니다.');
                if (targetImgEl && siteSettings[targetKey]) targetImgEl.src = siteSettings[targetKey];
            } finally {
                if (targetImgEl) targetImgEl.classList.remove('img-uploading');
                URL.revokeObjectURL(previewUrl);
                e.target.value = ''; // 동일 파일 재선택 가능하도록 초기화
            }
        }

        // ================= [캘린더 렌더링 & 슬라이드 인라인 패널] =================
        function parsePostDateRange(rawDate) {
            const s = String(rawDate || '').trim();
            if (!s) return { start: '', end: '', isRange: false };
            if (s.includes('~')) {
                const [d1, d2] = s.split('~').map(x => x.trim());
                if (d1 && d2 && d2 >= d1) return { start: d1, end: d2, isRange: d2 > d1 };
                return { start: d1 || '', end: d1 || '', isRange: false };
            }
            return { start: s, end: s, isRange: false };
        }

        function postMatchesDate(p, dateStr) {
            const raw = (p.author || '').split('|')[4] || '';
            const r = parsePostDateRange(raw);
            if (!r.start) return false;
            return dateStr >= r.start && dateStr <= r.end;
        }

        function renderCalendar() {
            const prefs = typeof getAdminPrefs === 'function' ? getAdminPrefs() : {};
            const weekStart = Number(prefs.calWeekStart || 0);
            const maxPreviews = Number(prefs.calMaxPills || 3);
            const useRibbon = (prefs.calRibbonStyle || 'ribbon') === 'ribbon';

            const year = currentCalDate.getFullYear();
            const month = currentCalDate.getMonth();
            document.getElementById('cal-month-year').innerText = `${year}. ${String(month + 1).padStart(2, '0')}`;
            
            const rawFirstDay = new Date(year, month, 1).getDay();
            const firstDay = weekStart === 1 ? (rawFirstDay === 0 ? 6 : rawFirstDay - 1) : rawFirstDay;
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const grid = document.getElementById('calendar-days');
            
            const daysArr = weekStart === 1 ? ['월', '화', '수', '목', '금', '토', '일'] : ['일', '월', '화', '수', '목', '금', '토'];
            let html = daysArr.map((d) => `<div class="cal-day-name" style="${d === '일' ? 'color:#FC8181' : (d === '토' ? 'color:#63B3ED' : '')}">${d}</div>`).join('');
            const todayStr = new Date().toISOString().split('T')[0];

            for (let i = 0; i < firstDay; i++) {
                html += `<div class="cal-cell empty"></div>`;
            }
            
            for (let d = 1; d <= daysInMonth; d++) {
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const dateMD = `${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const dayOfWeek = new Date(year, month, d).getDay();
                const colIdx = (firstDay + d - 1) % 7;
                
                const isHoliday = krHolidays.includes(dateMD) || dayOfWeek === 0;
                // 긴 일정(여행) 최우선 -> 일반 일정 -> 최신순
                const dayPosts = postsData.filter(p => postMatchesDate(p, dateStr)).slice().sort((a, b) => {
                    const ra = parsePostDateRange((a.author || '').split('|')[4]);
                    const rb = parsePostDateRange((b.author || '').split('|')[4]);
                    if (ra.isRange && !rb.isRange) return -1;
                    if (!ra.isRange && rb.isRange) return 1;
                    if (ra.isRange && rb.isRange) return a.id - b.id;
                    const catA = (a.author || '').split('|')[3] || '';
                    const catB = (b.author || '').split('|')[3] || '';
                    if (catA === '일정' && catB !== '일정') return -1;
                    if (catA !== '일정' && catB === '일정') return 1;
                    return b.id - a.id;
                });
                let previews = '';
                
                const visiblePosts = dayPosts.slice(0, maxPreviews);
                visiblePosts.forEach(p => {
                    const prts = (p.author || '').split('|');
                    const postTitle = escapeHtml(prts[2] || '기록');
                    const cat = prts[3] || '일상';
                    const range = parsePostDateRange(prts[4]);
                    
                    if (range.isRange && useRibbon) {
                        const baseColor = prts[5] || (cat === '여행' ? '#38B2AC' : 'var(--secondary)');
                        const posCls = dateStr === range.start ? 'span-start' : (dateStr === range.end ? 'span-end' : 'span-mid');
                        const capCls = (colIdx === 0 && posCls === 'span-mid' ? ' week-start-cap' : '') + (colIdx === 6 && posCls !== 'span-end' ? ' week-end-cap' : '');
                        const showLabel = (dateStr === range.start || colIdx === 0);
                        const tripBadge = dateStr === range.start ? formatTripRangeBadge(prts[4]) : '';
                        const labelHtml = showLabel ? `✈️ ${postTitle}${tripBadge ? ' · ' + tripBadge : ''}` : '&nbsp;';
                        previews += `<span class="cal-span-bar ${posCls}${capCls}" title="${postTitle} (${prts[4]})" style="background:linear-gradient(90deg, ${baseColor}, ${baseColor}dd);">${labelHtml}</span>`;
                    } else if (cat === '일정' || range.isRange) {
                        const customColor = prts[5] || 'var(--secondary)';
                        previews += `<span class="cal-pill" title="${postTitle}" style="color:white; background:${customColor};">${range.isRange ? '✈️' : '📅'} ${postTitle}</span>`;
                    } else if (cat === '다이어리') {
                        previews += `<span class="cal-pill" title="${postTitle}" style="color:var(--primary-dark); background:var(--primary-light);">📝 ${postTitle}</span>`;
                    } else if (cat === '갤러리') {
                        previews += `<span class="cal-pill" title="${postTitle}" style="color:#7B341E; background:#FEEBC8;">📸 ${postTitle}</span>`;
                    } else {
                        previews += `<span class="cal-pill" title="${postTitle}" style="color:#22543D; background:#C6F6D5;">🌿 ${postTitle}</span>`;
                    }
                });
                
                if (dayPosts.length > maxPreviews) {
                    previews += `<span class="cal-more-badge">+${dayPosts.length - maxPreviews}개</span>`;
                }
                
                const isTodayClass = dateStr === todayStr ? 'today' : '';
                const holidayClass = isHoliday ? 'holiday' : '';
                const isSelectedClass = dateStr === currentSelectedCalDate ? 'selected' : '';
                
                html += `
                    <div class="cal-cell ${isTodayClass} ${holidayClass} ${isSelectedClass}" data-date="${dateStr}" onclick="openDayView('${dateStr}')">
                        <span style="margin-bottom:2px;">${d}</span>
                        <div class="cal-preview">${previews}</div>
                    </div>
                `;
            }
            grid.innerHTML = html;

            if (currentSelectedCalDate) {
                updateCalSlideContent(currentSelectedCalDate);
            }
        }

        function changeMonth(offset) {
            currentCalDate.setMonth(currentCalDate.getMonth() + offset);
            closeCalSlidePanel();
            renderCalendar();
        }

        // 캘린더 날짜 클릭 시 슬라이드 다운 토글 (팝업 완벽 대체)
        function openDayView(dateStr) {
            const panel = document.getElementById('calDaySlidePanel');
            
            // 동일한 날짜 재클릭 시 접기 토글
            if (currentSelectedCalDate === dateStr && panel.classList.contains('open')) {
                closeCalSlidePanel();
                return;
            }

            currentSelectedCalDate = dateStr;

            // 셀 하이라이트 스타일 업데이트
            document.querySelectorAll('.cal-cell').forEach(c => c.classList.remove('selected'));
            const targetCell = document.querySelector(`.cal-cell[data-date="${dateStr}"]`);
            if (targetCell) targetCell.classList.add('selected');

            updateCalSlideContent(dateStr);

            // 슬라이드 열기 (자동 스크롤 제거하여 날짜 클릭 시 화면 위치 그대로 유지!)
            panel.classList.add('open');
        }

        function updateCalSlideContent(dateStr) {
            const parts = dateStr.split('-');
            const dayOfWeekName = ['일', '월', '화', '수', '목', '금', '토'][new Date(parts[0], parts[1] - 1, parts[2]).getDay()];
            document.getElementById('calSlideTitle').innerText = `${parts[0]}년 ${parts[1]}월 ${parts[2]}일 (${dayOfWeekName})`;
            
            // [요청 반영]: 해당 일자의 모든 글 중 '일정'을 최우선으로 상단 배치하고 슬라이드에 표시
            const dayPosts = postsData.filter(p => postMatchesDate(p, dateStr)).slice().sort((a, b) => {
                const catA = (a.author || '').split('|')[3] || '';
                const catB = (b.author || '').split('|')[3] || '';
                if (catA === '일정' && catB !== '일정') return -1;
                if (catA !== '일정' && catB === '일정') return 1;
                return b.id - a.id;
            });

            const subtitleEl = document.getElementById('calSlideSubtitle');
            const listEl = document.getElementById('calSlideEntryList');

            if (dayPosts.length === 0) {
                subtitleEl.innerText = '등록된 기록 없음';
                listEl.innerHTML = `
                    <div style="text-align:center; padding:35px 20px; color:var(--text-muted);">
                        <i class="fa-regular fa-calendar-xmark" style="font-size:2.4rem; margin-bottom:10px; opacity:0.4;"></i>
                        <p style="font-size:1rem; font-weight:700;">등록된 일정이나 다이어리가 없습니다.</p>
                        <p style="font-size:0.85rem; margin-top:5px;">아래 버튼을 눌러 오늘을 특별하게 기록해보세요!</p>
                    </div>
                `;
            } else {
                subtitleEl.innerText = `총 ${dayPosts.length}개의 기록`;
                listEl.innerHTML = dayPosts.map(p => {
                    const prts = (p.author || '').split('|');
                    const author = prts[0] || '익명';
                    const title = prts[2] || '무제';
                    const cat = prts[3] || '일상';
                    let color = 'var(--primary)';
                    let badgeBg = 'var(--primary-light)';
                    let badgeColor = 'var(--primary-dark)';
                    let icon = 'fa-pen-nib';

                    if (cat === '일정') {
                        color = prts[5] || 'var(--secondary)';
                        badgeBg = color;
                        badgeColor = 'white';
                        icon = 'fa-calendar-check';
                    } else if (cat === '다이어리') {
                        color = 'var(--primary)';
                        badgeBg = 'var(--primary-light)';
                        badgeColor = 'var(--primary-dark)';
                        icon = 'fa-book-open';
                    } else if (cat === '갤러리') {
                        color = '#ED8936';
                        badgeBg = '#FEEBC8';
                        badgeColor = '#7B341E';
                        icon = 'fa-camera-retro';
                    } else {
                        color = '#38A169';
                        badgeBg = '#C6F6D5';
                        badgeColor = '#22543D';
                        icon = 'fa-seedling';
                    }
                    const timeDisplay = formatPostDateTime(prts[4], prts[6]);

                    return `
                        <div class="cal-slide-item" style="border-left-color:${color};" onclick="openDetail(${p.id})">
                            <div class="cal-slide-item-left">
                                <div class="cal-slide-badge-row">
                                    <span class="cal-slide-badge" style="background:${badgeBg}; color:${badgeColor};">
                                        <i class="fa-solid ${cat === '일정' ? 'fa-clock' : 'fa-pen-nib'}"></i> ${cat} · ${author}
                                    </span>
                                    ${timeDisplay ? `<span class="cal-slide-time"><i class="fa-regular fa-clock"></i> ${timeDisplay}</span>` : ''}
                                </div>
                                <div class="cal-slide-item-title">${escapeHtml(title)}</div>
                                ${p.content ? `<div class="cal-slide-item-snippet">${escapeHtml(p.content)}</div>` : ''}
                            </div>
                            ${(() => {
                        const imgList = parseImageUrls(p.image_url);
                        if (imgList.length === 0) return '';
                        return `
                            <div style="position:relative; flex-shrink:0; margin-left:14px;">
                                <img src="${imgList[0]}" class="cal-slide-item-thumb" style="margin-left:0;" alt="기록 사진" decoding="async" loading="lazy">
                                ${imgList.length > 1 ? `<span class="cal-multi-badge">${imgList.length}</span>` : ''}
                            </div>
                        `;
                    })()}
                        </div>
                    `;
                }).join('');
            }
        }

        function closeCalSlidePanel() {
            const panel = document.getElementById('calDaySlidePanel');
            if (panel) panel.classList.remove('open');
            currentSelectedCalDate = '';
            document.querySelectorAll('.cal-cell').forEach(c => c.classList.remove('selected'));
        }

        function toggleScheduleColor(selectEl) {
            const wrap = document.getElementById('colorSelectGroup');
            if (selectEl.value === '일정') wrap.style.display = 'flex';
            else wrap.style.display = 'none';
        }

        // ================= [글쓰기 모달 열기 & 날짜 분기 처리] =================
        // 요구사항: 캘린더에서 작성 시 해당 날짜, 스토리/홈에서 작성 시 오늘 날짜로 자동 설정
        // 글쓰기 입력 폼 완벽 초기화 (이전에 썼던 기록이나 잔여 텍스트 완전 제거)

        // ================= [요구사항 1: 글작성 카테고리 칩 선택 & 드롭존 제어] =================
        function selectWriteCategory(cat) {
            const normCat = (cat === '긴 여행일정' || cat === '여행') ? '일정' : cat;
            const hiddenCat = document.getElementById('postCategory');
            if (hiddenCat) hiddenCat.value = normCat;

            document.querySelectorAll('#writeCategoryChips .cat-chip-item').forEach(item => {
                item.classList.toggle('active', item.getAttribute('data-cat') === normCat);
            });

            const dateGroup = document.getElementById('writeDateGroup');
            const dateLabel = document.getElementById('writeDateLabel');
            const endSep = document.getElementById('writeEndDateSep');
            const endInput = document.getElementById('postEndDate');
            const assistRow = document.getElementById('tripDurationAssistRow');
            const colorGroup = document.getElementById('colorSelectGroup');
            const dropzone = document.getElementById('writeDropzone');
            const contentInput = document.getElementById('postContent');

            const isSchedule = normCat === '일정';
            const needsDate = (normCat === '다이어리' || isSchedule);
            if (dateGroup) dateGroup.style.display = needsDate ? 'block' : 'none';
            if (endSep) endSep.style.display = isSchedule ? 'inline' : 'none';
            if (endInput) endInput.style.display = isSchedule ? 'block' : 'none';
            if (assistRow) assistRow.style.display = isSchedule ? 'flex' : 'none';
            if (dateLabel) {
                dateLabel.innerHTML = isSchedule
                    ? '<i class="fa-regular fa-calendar" style="color: var(--primary);"></i> 날짜 · 기간'
                    : '<i class="fa-regular fa-calendar" style="color: var(--primary);"></i> 날짜';
            }
            if (colorGroup) colorGroup.style.display = isSchedule ? 'flex' : 'none';
            const naverExtras = document.getElementById('writeNaverCalExtras');
            if (naverExtras) naverExtras.style.display = isSchedule ? 'block' : 'none';

            if (isSchedule) {
                const startEl = document.getElementById('postDate');
                if (startEl && !startEl.value) startEl.value = new Date().toISOString().split('T')[0];
                updateTripDurationPreview();
            }

            if (dropzone) dropzone.style.borderColor = (normCat === '갤러리') ? 'var(--primary)' : '';
            if (contentInput) contentInput.placeholder = '내용 입력';
        }

        // ================= [요구사항 2: 게시글 수정 시 카테고리 선택 핸들러] =================
        function selectEditCategory(cat) {
            const normalizedCat = (cat === '일상') ? '게시판' : ((cat === '긴 여행일정' || cat === '여행') ? '일정' : cat);
            const hiddenCat = document.getElementById('editCategory');
            if (hiddenCat) hiddenCat.value = normalizedCat;

            document.querySelectorAll('#editCategoryChips .cat-chip-item').forEach(item => {
                item.classList.toggle('active', item.getAttribute('data-cat') === normalizedCat);
            });

            const isCal = normalizedCat === '일정';
            const dateGroup = document.getElementById('editDateGroup');
            const endSep = document.getElementById('editEndDateSep');
            const endInput = document.getElementById('editEndDate');
            const colorGroup = document.getElementById('editColorGroup');
            const extras = document.getElementById('editNaverCalExtras');

            if (dateGroup) dateGroup.style.display = (normalizedCat === '다이어리' || isCal) ? 'block' : 'none';
            if (endSep) endSep.style.display = isCal ? 'inline' : 'none';
            if (endInput) endInput.style.display = isCal ? 'block' : 'none';
            if (colorGroup) colorGroup.style.display = isCal ? 'flex' : 'none';
            if (extras) extras.style.display = isCal ? 'block' : 'none';
        }

        // [다중 사진 첨부]: 선택된 파일 배열 보관 및 실시간 프리뷰 렌더링
        let writeSelectedFiles = [];

        function handleWriteImagePreview(e) {
            const files = Array.from(e.target.files || []);
            if (files.length === 0) return;
            writeSelectedFiles = files;
            renderWriteImagePreviews();
        }

        function renderWriteImagePreviews() {
            const idleEl = document.getElementById('writeDropzoneIdle');
            const previewWrap = document.getElementById('writeDropzonePreview');
            const previewTitle = document.getElementById('writePreviewTitle');
            const previewList = document.getElementById('writePreviewList');

            if (!writeSelectedFiles || writeSelectedFiles.length === 0) {
                if (idleEl) idleEl.style.display = 'block';
                if (previewWrap) previewWrap.style.display = 'none';
                return;
            }

            if (idleEl) idleEl.style.display = 'none';
            if (previewWrap) previewWrap.style.display = 'flex';
            if (previewTitle) previewTitle.innerHTML = `<i class="fa-solid fa-circle-check"></i> 총 <b>${writeSelectedFiles.length}</b>장의 사진이 선택되었습니다.`;

            if (previewList) {
                previewList.innerHTML = '';
                writeSelectedFiles.forEach((file, idx) => {
                    const reader = new FileReader();
                    reader.onload = function(evt) {
                        const thumbDiv = document.createElement('div');
                        thumbDiv.className = 'write-preview-thumb-item';
                        thumbDiv.innerHTML = `
                            <img src="${evt.target.result}" alt="${file.name}" decoding="async" loading="lazy">
                            <span class="write-thumb-index">${idx + 1}</span>
                        `;
                        previewList.appendChild(thumbDiv);
                    };
                    reader.readAsDataURL(file);
                });
            }
        }

        function clearWriteImage(e) {
            if (e) e.stopPropagation();
            writeSelectedFiles = [];
            const input = document.getElementById('postImage');
            if (input) input.value = '';
            renderWriteImagePreviews();
        }

        function resetWriteForm() {
            const titleEl = document.getElementById('postTitle');
            const contentEl = document.getElementById('postContent');
            const imgEl = document.getElementById('postImage');
            if (titleEl) titleEl.value = '';
            if (contentEl) contentEl.value = '';
            if (imgEl) imgEl.value = '';
            writeSelectedFiles = [];
            clearWriteImage();
            if (typeof resetWriteExtraFields === 'function') resetWriteExtraFields();
        }

        function openWriteModal(catDefault, targetDate, opts = null) {
            if (!targetDate) {
                if (currentView === 'calendar' && currentSelectedCalDate) {
                    targetDate = currentSelectedCalDate;
                } else {
                    targetDate = new Date().toISOString().split('T')[0];
                }
            }

            const ctx = (currentView === 'calendar') ? 'calendar' : (currentView === 'board' ? 'board' : 'home');
            const boardMeta = (opts && opts.boardScoped && opts.boardMeta) ? opts.boardMeta : (ctx === 'board' ? getBoardTabWriteMeta() : null);
            const chips = document.querySelectorAll('#writeCategoryChips .cat-chip-item');
            let firstVisible = null;
            chips.forEach((chip) => {
                const chipCat = chip.getAttribute('data-cat');
                let show = false;
                if (boardMeta && Array.isArray(boardMeta.allowed)) {
                    show = boardMeta.allowed.includes(chipCat) || (catDefault && chipCat === catDefault);
                } else {
                    const allowed = String(chip.getAttribute('data-ctx') || 'home,board,calendar').split(',');
                    show = allowed.includes(ctx) || (catDefault && chipCat === catDefault);
                }
                chip.style.display = show ? 'flex' : 'none';
                if (show && !firstVisible) firstVisible = chipCat;
            });
            const titleEl = document.querySelector('#writeModal .modal-title');
            if (titleEl) {
                if (boardMeta && boardMeta.title) titleEl.innerHTML = boardMeta.title;
                else if (ctx === 'calendar') titleEl.innerHTML = '<i class="fa-regular fa-calendar-plus" style="color:var(--primary);"></i> 캘린더 일정 · 기록 남기기';
                else titleEl.innerHTML = '<i class="fa-solid fa-pen-fancy" style="color:var(--primary);"></i> 새로운 기록 남기기';
            }
            const rawCat = catDefault || (boardMeta && boardMeta.cat) || firstVisible || (ctx === 'calendar' ? '일정' : '게시판');
            const chosenCat = (rawCat === '긴 여행일정' || rawCat === '여행') ? '일정' : rawCat;
            resetWriteForm();
            selectWriteCategory(chosenCat);
            if (typeof renderWriteMoodTags === 'function') renderWriteMoodTags();
            const dateInput = document.getElementById('postDate');
            if (dateInput) dateInput.value = targetDate;
            showModal('writeModal');
        }

        function setBoardCategory(cat, btnEl) {
            currentBoardTab = cat;
            boardCurrentPage = 1; // 탭 변경 시 1페이지로 리셋
            document.querySelectorAll('.board-tab').forEach(b => b.classList.remove('active'));
            btnEl.classList.add('active');
            renderBoardList();
        }

        function changeBoardPage(newPage) {
            boardCurrentPage = newPage;
            renderBoardList();
            const boardEl = document.getElementById('view-board');
            if (boardEl) {
                boardEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }


        // ================= [다중 사진 파싱 & 인스타그램 감성 캐러셀 슬라이더] =================
        function parseImageUrls(urlStr) {
            if (!urlStr) return [];
            const trimmed = String(urlStr).trim();
            if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
                try {
                    const parsed = JSON.parse(trimmed);
                    if (Array.isArray(parsed)) return parsed.map(s => String(s).trim()).filter(Boolean);
                } catch(e) {}
            }
            return [trimmed].filter(Boolean);
        }

        let detailSlideIndex = 0;
        let detailSlideMax = 0;

        function initDetailSlider(count) {
            detailSlideIndex = 0;
            detailSlideMax = count;
            updateDetailSliderView();
        }

        function moveDetailSlide(dir) {
            detailSlideIndex += dir;
            if (detailSlideIndex < 0) detailSlideIndex = detailSlideMax - 1;
            if (detailSlideIndex >= detailSlideMax) detailSlideIndex = 0;
            updateDetailSliderView();
        }

        function goToDetailSlide(idx) {
            detailSlideIndex = idx;
            updateDetailSliderView();
        }

        function updateDetailSliderView() {
            const track = document.getElementById('sliderTrack');
            const badge = document.getElementById('sliderBadge');
            const dots = document.querySelectorAll('#sliderDots .insta-dot');
            
            if (track) {
                track.style.transform = `translateX(-${detailSlideIndex * 100}%)`;
            }
            if (badge) {
                badge.innerText = `${detailSlideIndex + 1} / ${detailSlideMax}`;
            }
            dots.forEach((dot, i) => {
                dot.classList.toggle('active', i === detailSlideIndex);
            });
        }

        // 시간 포맷 헬퍼 함수
        function formatPostDateTime(dateStr, timeStr) {
            if (timeStr) {
                try {
                    const d = new Date(timeStr);
                    if (!isNaN(d.getTime())) {
                        const m = String(d.getMonth() + 1).padStart(2, '0');
                        const day = String(d.getDate()).padStart(2, '0');
                        const hours = d.getHours();
                        const minutes = String(d.getMinutes()).padStart(2, '0');
                        const ampm = hours >= 12 ? '오후' : '오전';
                        const h12 = hours % 12 || 12;
                        return `${m}.${day} ${ampm} ${h12}:${minutes}`;
                    }
                } catch(e) {}
            }
            return dateStr || '';
        }

        function formatPostDetailTime(dateStr, timeStr) {
            let res = '';
            if (dateStr) res += dateStr;
            if (timeStr) {
                try {
                    const d = new Date(timeStr);
                    if (!isNaN(d.getTime())) {
                        const hours = d.getHours();
                        const minutes = String(d.getMinutes()).padStart(2, '0');
                        const ampm = hours >= 12 ? '오후' : '오전';
                        const h12 = hours % 12 || 12;
                        const timePart = `${ampm} ${h12}:${minutes}`;
                        res = res ? `${res} ${timePart}` : timePart;
                    }
                } catch(e) {}
            }
            return res || dateStr || '';
        }

        function formatCommentTime(isoStr) {
            if (!isoStr) return '';
            try {
                if (isoStr.includes('__time:')) {
                    const match = isoStr.match(/__time:(.*?)__/);
                    if (match) isoStr = match[1];
                } else {
                    const legStart = '<' + '!--time:';
                    const legEnd = '-' + '->';
                    if (isoStr.includes(legStart)) {
                        const sIdx = isoStr.indexOf(legStart) + legStart.length;
                        const eIdx = isoStr.indexOf(legEnd, sIdx);
                        if (sIdx > 0 && eIdx > sIdx) isoStr = isoStr.substring(sIdx, eIdx);
                    }
                }
                const d = new Date(isoStr);
                if (isNaN(d.getTime())) return '';
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const hours = d.getHours();
                const minutes = String(d.getMinutes()).padStart(2, '0');
                const ampm = hours >= 12 ? '오후' : '오전';
                const h12 = hours % 12 || 12;
                return `${m}.${day} ${ampm} ${h12}:${minutes}`;
            } catch(e) { return ''; }
        }

        // ================= [게시글 저장 / 수정 / 삭제] =================
        async function submitPost() {
            const cat = document.getElementById('postCategory').value;
            const title = document.getElementById('postTitle').value.trim();
            const content = document.getElementById('postContent').value.trim();
            const inputFiles = document.getElementById('postImage').files;
            const filesToUpload = writeSelectedFiles.length > 0 ? writeSelectedFiles : Array.from(inputFiles || []);
            const startDateVal = document.getElementById('postDate').value || new Date().toISOString().split('T')[0];
            const endDateVal = (cat === '일정' || cat === '긴 여행일정') ? (document.getElementById('postEndDate')?.value || '') : '';
            const dateStr = (endDateVal && endDateVal > startDateVal) ? `${startDateVal}~${endDateVal}` : startDateVal;
            const color = (cat === '일정' || cat === '긴 여행일정') ? document.getElementById('postColor').value : '';
            const nowIso = new Date().toISOString();

            if (!title) return showToast('제목을 입력하세요.');
            if (cat === '갤러리' && filesToUpload.length === 0) return showToast('갤러리는 최소 1장 이상의 사진 첨부가 필수입니다!');

            const fd = new FormData();
            fd.append('author', user.fullName);
            fd.append('username', user.username);
            fd.append('title', title);
            fd.append('category', cat);
            fd.append('date', dateStr);
            fd.append('exactTime', color);
            fd.append('createdAt', nowIso);
            fd.append('content', typeof collectWriteContentWithMeta === 'function' ? collectWriteContentWithMeta(content, cat) : content);
            
            showToast(filesToUpload.length > 0 ? "사진 최적화 및 기록 저장 중..." : "기록 저장 중...");
            // [다중 사진 고속 압축 전송]: WebP 리사이징 후 'images'로 append
            if (filesToUpload.length > 0) {
                const compressedList = await Promise.all(
                    filesToUpload.map(f => compressImageFile(f, { maxSize: 1440, quality: 0.82 }))
                );
                compressedList.forEach(f => fd.append('images', f));
            }
            try {
                const res = await fetch('/api/posts', { method: 'POST', body: fd });
                if (res.ok) {
                    // [해결]: 등록 성공 시 이전에 썼던 기록/입력값이 남지 않도록 폼 완벽 초기화
                    resetWriteForm();
                    hideModal('writeModal');
                    loadPosts();
                    showToast("둘만의 기록이 저장되었습니다! 💖");
                } else {
                    showToast('저장에 실패했습니다.');
                }
            } catch(err) {
                showToast('네트워크 오류가 발생했습니다.');
            }
        }


        // ================= [요구사항 5: 홈 화면에 임박한 일정 상시 렌더링] =================
        function renderHomeUpcomingSchedule() {
            const listEl = document.getElementById('homeUpcomingList');
            const countEl = document.getElementById('homeUpcomingCount');
            if (!listEl) return;

            if (!Array.isArray(postsData)) postsData = [];
            const now = new Date();
            now.setHours(0, 0, 0, 0);

            // 카테고리가 '일정'이고 날짜가 있는 게시글 필터링
            const upcomingList = postsData.map(p => {
                const prts = (p.author || '').split('|');
                return {
                    id: p.id,
                    author: prts[0] || '익명',
                    title: prts[2] || '무제 일정',
                    category: prts[3] || '일정',
                    dateStr: prts[4] || '',
                    color: prts[5] || 'var(--secondary)',
                    content: (typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || '')),
                    imageUrl: p.image_url || ''
                };
            }).filter(item => {
                if (item.category === '일정' && item.dateStr) {
                    const diffDays = getDaysDiffFromToday(item.dateStr);
                    // 오늘부터 30일 이내의 다가오는 일정 표시
                    return diffDays >= 0 && diffDays <= 30;
                }
                return false;
            }).sort((a, b) => {
                return parseLocalDate(a.dateStr) - parseLocalDate(b.dateStr);
            });

            if (countEl) countEl.innerText = `${upcomingList.length}개`;

            if (upcomingList.length === 0) {
                listEl.innerHTML = `
                    <div class="upcoming-empty-box">
                        <i class="fa-regular fa-calendar-check" style="font-size: 2.2rem; color: var(--primary); opacity: 0.5; margin-bottom: 8px;"></i>
                        <p style="font-size: 0.96rem; font-weight: 700;">다가오는 30일 이내 일정이 없습니다.</p>
                        <p style="font-size: 0.82rem; margin-top: 4px;">새로운 데이트나 약속을 계획해 보세요 💖</p>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = upcomingList.map(item => {
                const diffDays = getDaysDiffFromToday(item.dateStr);
                
                let chipClass = 'd-soon';
                let chipText = `D-${diffDays}`;
                if (diffDays === 0) {
                    chipClass = 'd-today';
                    chipText = '오늘 D-Day!';
                } else if (diffDays === 1) {
                    chipClass = 'd-tomorrow';
                    chipText = '내일 D-1';
                }

                const parts = String(item.dateStr || '').split('-');
                const targetDate = parseLocalDate(item.dateStr);
                const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
                const dayOfWeek = dayNames[targetDate.getDay()];
                const dateDisplay = parts.length === 3 ? `${parts[0]}.${parts[1]}.${parts[2]} (${dayOfWeek})` : escapeHtml(item.dateStr);

                return `
                    <div class="upcoming-item-card" style="border-left-color: ${escapeHtml(item.color)};" onclick="openDetail(${Number(item.id)})">
                        <div class="upcoming-left">
                            <span class="upcoming-dday-chip ${chipClass}">${chipText}</span>
                            <div class="upcoming-info">
                                <div class="upcoming-title">${escapeHtml(item.title)}</div>
                                <div class="upcoming-date-sub">
                                    <i class="fa-regular fa-calendar"></i> ${dateDisplay}
                                    <span style="margin-left: 8px;"><i class="fa-solid fa-pen-nib"></i> ${escapeHtml(item.author)}</span>
                                </div>
                            </div>
                        </div>
                        <i class="fa-solid fa-chevron-right" style="color: var(--text-muted); font-size: 0.9rem;"></i>
                    </div>
                `;
            }).join('');
        }

        async function loadPosts() {
            try {
                const [rp, rc] = await Promise.all([
                    fetch('/api/posts', { cache: 'no-store' }),
                    fetch('/api/comments', { cache: 'no-store' })
                ]);
                postsData = await rp.json();
                commentsData = await rc.json();
                
                if (document.getElementById('view-calendar').classList.contains('active')) renderCalendar();
                if (document.getElementById('view-board').classList.contains('active')) renderBoardList();
                renderHomeUpcomingSchedule();
                try { renderHomeMiniCalendar(); renderHomeStatsRibbon(); } catch (_) {} // [요구사항 5] 홈 화면 임박 일정 상시 렌더링
                if (postsData.length > 0) localStorage.setItem('last_post_id', postsData[0].id);
                
                checkUpcomingSchedule();
            } catch(err) {}
        }

        // 로컬 자정 기준 날짜 파서 및 정확한 일수 차이 계산 헬퍼
        function parseLocalDate(dateStr) {
            if (!dateStr) return new Date();
            const p = String(dateStr).split('-');
            if (p.length !== 3) return new Date(dateStr);
            const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
            d.setHours(0, 0, 0, 0);
            return d;
        }

        function getDaysDiffFromToday(dateStr) {
            if (!dateStr) return 0;
            const target = parseLocalDate(dateStr);
            const now = new Date();
            now.setHours(0, 0, 0, 0);
            return Math.round((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        }

        function checkUpcomingSchedule() {
            const now = new Date();
            now.setHours(0,0,0,0);
            const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
            
            const upcoming = postsData.map(p => (p.author||'').split('|')).filter(prts => {
                if (prts[3] === '일정' && prts[4]) {
                    const eDate = parseLocalDate(prts[4]);
                    return eDate >= now && eDate <= nextWeek;
                }
                return false;
            }).sort((a,b) => parseLocalDate(a[4]) - parseLocalDate(b[4]))[0];

            if (upcoming) {
                const diff = getDaysDiffFromToday(upcoming[4]);
                let diffTxt = '';
                if (diff === 0) diffTxt = "오늘 D-Day!";
                else if (diff === 1) diffTxt = "내일 (1일 뒤)";
                else if (diff > 1) diffTxt = `${diff}일 뒤`;
                else diffTxt = `D+${Math.abs(diff)}`;
                document.getElementById('scheduleAlertMsg').innerText = `[${diffTxt}] ${upcoming[2]}`;
                document.getElementById('scheduleAlert').classList.add('show');
            }
        }

        let galleryViewMode = localStorage.getItem('couple_gallery_view_mode') || 'grid'; // 'grid' | 'feed'
        let dailyViewMode = localStorage.getItem('couple_daily_view_mode') || 'card'; // 'card' | 'list'

        function setGalleryViewMode(mode) {
            galleryViewMode = mode;
            localStorage.setItem('couple_gallery_view_mode', mode);
            renderBoardViewModeBar();
            renderBoardList();
        }

        function setDailyViewMode(mode) {
            dailyViewMode = mode;
            localStorage.setItem('couple_daily_view_mode', mode);
            renderBoardViewModeBar();
            renderBoardList();
        }

        function renderBoardViewModeBar() {
            const bar = document.getElementById('boardViewModeBar');
            if (!bar) return;

            if (currentBoardTab === '갤러리') {
                bar.innerHTML = `
                    <button type="button" class="btn-view-mode ${galleryViewMode === 'grid' ? 'active' : ''}" onclick="setGalleryViewMode('grid')" title="사각 그리드">
                        <i class="fa-solid fa-table-cells"></i> 사각
                    </button>
                    <button type="button" class="btn-view-mode ${galleryViewMode === 'feed' ? 'active' : ''}" onclick="setGalleryViewMode('feed')" title="큰 사진 피드">
                        <i class="fa-regular fa-square"></i> 피드
                    </button>
                `;
            } else {
                bar.innerHTML = `
                    <button type="button" class="btn-view-mode ${dailyViewMode === 'card' ? 'active' : ''}" onclick="setDailyViewMode('card')" title="카드형">
                        <i class="fa-solid fa-grip-lines"></i> 카드
                    </button>
                    <button type="button" class="btn-view-mode ${dailyViewMode === 'list' ? 'active' : ''}" onclick="setDailyViewMode('list')" title="목록형">
                        <i class="fa-solid fa-list-ul"></i> 목록
                    </button>
                    <button type="button" class="btn-view-mode ${dailyViewMode === 'square' ? 'active' : ''}" onclick="setDailyViewMode('square')" title="사각 그리드">
                        <i class="fa-solid fa-table-cells"></i> 사각
                    </button>
                `;
            }
        }

        function renderBoardList() {
            renderBoardViewModeBar();

            const list = document.getElementById('boardList');
            if (!list) return;
            list.innerHTML = '';
            
            if (!Array.isArray(postsData)) postsData = [];
            const boardQ = (document.getElementById('boardSearchInput')?.value || '').trim().toLowerCase();
            let filtered = postsData.filter(p => {
                const prts = (p.author || '').split('|');
                const cat = prts[3] || '일상';
                if (!matchesBoardHierarchy(cat, p.id)) return false;
                if (boardQ) {
                    const hay = `${prts[0] || ''} ${prts[2] || ''} ${prts[4] || ''} ${(typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || ''))}`.toLowerCase();
                    if (!hay.includes(boardQ)) return false;
                }
                return true;
            });
            
            if (filtered.length === 0) {
                list.innerHTML = `<p style="text-align:center; color:var(--text-muted); padding:60px 0; font-size:1.05rem; font-weight:600;">작성된 기록이 없습니다. 새로운 추억을 남겨보세요! 💌</p>`;
                list.className = '';
                return;
            }

            const totalPosts = filtered.length;
            const totalPages = Math.ceil(totalPosts / postsPerPage) || 1;
            if (boardCurrentPage > totalPages) boardCurrentPage = totalPages;
            if (boardCurrentPage < 1) boardCurrentPage = 1;

            const startIndex = (boardCurrentPage - 1) * postsPerPage;
            const endIndex = startIndex + postsPerPage;
            const pagedPosts = filtered.slice(startIndex, endIndex);

            let htmlContent = '';

            // [사용자 요청 3]: 갤러리와 자유일상 각각 2가지 보기 모드 완벽 지원!
            if (currentBoardTab === '갤러리') {
                if (galleryViewMode === 'grid') {
                    // 모드 1: 바둑판 그리드 뷰
                    htmlContent += '<div class="gallery-grid-insta">';
                    pagedPosts.forEach(p => {
                        const parts = (p.author || '').split('|');
                        const ccount = Array.isArray(commentsData) ? commentsData.filter(c => Number(c.post_id || c.postId) === Number(p.id)).length : 0;
                        const timeDisplay = formatPostDateTime(parts[4], parts[6]);
                        const authorName = parts[0] || '익명';
                        const postTitle = parts[2] || '우리의 추억 📸';
                        const imgList = parseImageUrls(p.image_url);
                        const imgUrl = imgList[0] || '/icon-512.png?v=5.0';
                        const isMulti = imgList.length > 1;
                        
                        htmlContent += `
                            <div class="gallery-card-insta" onclick="openDetail(${p.id})">
                                <div class="gallery-media-frame">
                                    <img id="galleryImg-${p.id}" src="${imgUrl}" alt="${postTitle}" loading="lazy" decoding="async">
                                    ${isMulti ? `
                                        <div class="gallery-multi-badge" id="galleryBadge-${p.id}" title="사진 ${imgList.length}장">
                                            <i class="fa-solid fa-clone"></i> 1/${imgList.length}
                                        </div>
                                        <button type="button" class="thumb-nav-btn prev" onclick="slideGalleryCardThumb(${p.id}, -1, event)" title="이전 사진">
                                            <i class="fa-solid fa-chevron-left"></i>
                                        </button>
                                        <button type="button" class="thumb-nav-btn next" onclick="slideGalleryCardThumb(${p.id}, 1, event)" title="다음 사진">
                                            <i class="fa-solid fa-chevron-right"></i>
                                        </button>
                                        <div class="thumb-dots" id="galleryDots-${p.id}">
                                            ${imgList.map((_, idx) => `<span class="thumb-dot ${idx === 0 ? 'active' : ''}"></span>`).join('')}
                                        </div>
                                    ` : ''}
                                    <div class="gallery-overlay-zoom" id="galleryZoom-${p.id}" onclick="event.stopPropagation(); openLightbox('${imgUrl}')" title="사진 원본 확대">
                                        <i class="fa-solid fa-magnifying-glass-plus"></i>
                                    </div>
                                </div>
                                <div class="gallery-bottom-bar">
                                    <div class="gallery-title-row">
                                        <div class="gallery-insta-title" title="${postTitle}">${postTitle}</div>
                                        <span class="gallery-comment-chip" title="댓글 ${ccount}개">
                                            <i class="fa-regular fa-comment-dots"></i> ${ccount}
                                        </span>
                                    </div>
                                    <div class="gallery-meta-row">
                                        <span class="gallery-author-tag">
                                            <i class="fa-solid fa-heart" style="font-size:0.65rem;"></i> ${authorName}
                                        </span>
                                        <span><i class="fa-regular fa-clock"></i> ${timeDisplay}</span>
                                    </div>
                                </div>
                            </div>
                        `;
                    });
                    htmlContent += '</div>';
                } else {
                    // 모드 2: 큰 피드 뷰 (인스타그램 타임라인 피드 스타일)
                    htmlContent += '<div class="gallery-feed-wrap">';
                    pagedPosts.forEach(p => {
                        const parts = (p.author || '').split('|');
                        const ccount = Array.isArray(commentsData) ? commentsData.filter(c => Number(c.post_id || c.postId) === Number(p.id)).length : 0;
                        const timeDisplay = formatPostDateTime(parts[4], parts[6]);
                        const authorName = parts[0] || '익명';
                        const postTitle = parts[2] || '우리의 추억 📸';
                        const imgList = parseImageUrls(p.image_url);
                        const imgUrl = imgList[0] || '/icon-512.png?v=5.0';
                        const isMulti = imgList.length > 1;

                        htmlContent += `
                            <div class="gallery-feed-card" onclick="openDetail(${p.id})">
                                <div class="gallery-feed-header">
                                    <div style="display:flex; align-items:center; gap:10px;">
                                        <div style="width:36px; height:36px; border-radius:50%; background:var(--primary-light); color:var(--primary); display:flex; align-items:center; justify-content:center; font-weight:800;">
                                            ${authorName.slice(0, 1)}
                                        </div>
                                        <div>
                                            <div style="font-size:0.95rem; font-weight:800; color:var(--text-main);">${authorName}</div>
                                            <div style="font-size:0.78rem; color:var(--text-muted);"><i class="fa-regular fa-clock"></i> ${timeDisplay}</div>
                                        </div>
                                    </div>
                                    <span class="post-cat-badge">📸 갤러리</span>
                                </div>
                                <div class="gallery-feed-img-wrap">
                                    <img src="${imgUrl}" alt="${postTitle}" loading="lazy" decoding="async">
                                    ${isMulti ? `<div class="gallery-multi-badge"><i class="fa-solid fa-clone"></i> 사진 ${imgList.length}장</div>` : ''}
                                </div>
                                <div class="gallery-feed-body">
                                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                                        <h4 style="font-size:1.2rem; font-weight:800; color:var(--text-main);">${postTitle}</h4>
                                        <span class="gallery-comment-chip"><i class="fa-regular fa-comment-dots"></i> 댓글 ${ccount}</span>
                                    </div>
                                    ${p.content ? `<p style="font-size:0.96rem; color:var(--text-sub); line-height:1.6; margin-bottom:8px;">${p.content}</p>` : ''}
                                </div>
                            </div>
                        `;
                    });
                    htmlContent += '</div>';
                }
            } else {
                // 자유 일상 및 전체보기
                if (dailyViewMode === 'square') {
                    htmlContent += '<div class="board-square-grid">';
                    pagedPosts.forEach(p => {
                        const parts = (p.author || '').split('|');
                        const imgList = parseImageUrls(p.image_url);
                        const hasPhoto = imgList.length > 0;
                        const catMeta = getCategoryVisualMeta(parts[3]);
                        const tripBadge = formatTripRangeBadge(parts[4]);
                        const adminPrefs = typeof getAdminPrefs === 'function' ? getAdminPrefs() : { gridTextNoPhoto: true };
                        const showTextDirectly = !hasPhoto && adminPrefs.gridTextNoPhoto !== false;
                        const plainExcerpt = String((typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || ''))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                        htmlContent += `
                            <div class="board-square-card ${hasPhoto ? '' : (showTextDirectly ? 'text-preview-card ' : 'no-photo ') + catMeta.cls}" onclick="openDetail(${p.id})">
                                ${hasPhoto ? `<img class="board-square-bg" src="${imgList[0]}" alt="${escapeHtml(parts[2] || '추억')}" loading="lazy" decoding="async">` : ''}
                                <div class="board-square-overlay"></div>
                                <span class="board-square-badge">${catMeta.emoji} ${escapeHtml(parts[3] || '일상')}</span>
                                <div class="board-square-body">
                                    <div class="board-square-title">${escapeHtml(parts[2] || '무제')}</div>
                                    ${showTextDirectly ? `<div class="board-square-excerpt">${escapeHtml(plainExcerpt || '작성된 본문 내용이 없습니다.')}</div>` : ''}
                                    <div class="board-square-meta">${tripBadge || escapeHtml(parts[4] || '')} · ${escapeHtml(parts[0] || '우리')}</div>
                                </div>
                            </div>
                        `;
                    });
                    htmlContent += '</div>';
                } else if (dailyViewMode === 'card') {
                    // 모드 1: 카드형 뷰 (리치 카드)
                    htmlContent += '<div class="posts-list-wrap">';
                    pagedPosts.forEach(p => {
                        const parts = (p.author||'').split('|');
                        const ccount = Array.isArray(commentsData) ? commentsData.filter(c => Number(c.post_id || c.postId) === Number(p.id)).length : 0;
                        const timeDisplay = formatPostDateTime(parts[4], parts[6]);
                        htmlContent += `
                            <div class="post-card ${getCategoryVisualMeta(parts[3]).cls}" onclick="openDetail(${p.id})">
                                <div class="post-content-flex">
                                    <div>
                                        <div class="post-top-meta">
                                            <span class="post-cat-badge">${getCategoryVisualMeta(parts[3]).emoji} ${escapeHtml(parts[3] || '일상')}</span>
                                            <span class="post-date"><i class="fa-regular fa-clock"></i> ${timeDisplay}</span> ${formatTripRangeBadge(parts[4]) ? `<span class="post-trip-range-badge">✈️ ${formatTripRangeBadge(parts[4])}</span>` : ""}
                                        </div>
                                        <div class="post-title">${escapeHtml(parts[2] || '무제')}</div>
                                        <div class="post-preview">${escapeHtml(p.content)}</div>
                                    </div>
                                    <div class="post-footer-meta">
                                        <span><i class="fa-solid fa-pen-nib"></i> ${parts[0]}</span>
                                        <span><i class="fa-regular fa-comment-dots"></i> 댓글 ${ccount}개</span> <button type="button" class="post-react-btn ${getPostBookmarks().includes(Number(p.id)) ? 'bookmarked' : ''}" onclick="togglePostBookmark(${p.id}, event)" title="북마크"><i class="fa-${getPostBookmarks().includes(Number(p.id)) ? 'solid' : 'regular'} fa-bookmark"></i></button>
                                    </div>
                                </div>
                                ${(() => {
                            const imgList = parseImageUrls(p.image_url);
                            if (imgList.length === 0) return '';
                            return `
                                <div style="position:relative; flex-shrink:0;">
                                    <img src="${imgList[0]}" class="post-thumb" alt="썸네일" decoding="async" loading="lazy">
                                    ${imgList.length > 1 ? `<span class="post-multi-badge"><i class="fa-solid fa-clone"></i> ${imgList.length}</span>` : ''}
                                </div>
                            `;
                        })()}
                            </div>
                        `;
                    });
                    htmlContent += '</div>';
                } else {
                    // 모드 2: 컴팩트 목록형 뷰 (단정하고 깔끔한 아티클 타임라인)
                    htmlContent += '<div class="posts-compact-wrap">';
                    pagedPosts.forEach(p => {
                        const parts = (p.author||'').split('|');
                        const ccount = Array.isArray(commentsData) ? commentsData.filter(c => Number(c.post_id || c.postId) === Number(p.id)).length : 0;
                        const timeDisplay = formatPostDateTime(parts[4], parts[6]);
                        const imgList = parseImageUrls(p.image_url);

                        htmlContent += `
                            <div class="post-compact-item" onclick="openDetail(${p.id})">
                                <div class="post-compact-left">
                                    <span style="font-size:0.75rem; font-weight:800; background:var(--primary-light); color:var(--primary-dark); padding:3px 9px; border-radius:var(--radius-full); white-space:nowrap;">
                                        ${parts[3] || '일상'}
                                    </span>
                                    <span class="post-compact-title">${parts[2] || '무제'}</span>
                                    <span style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">· ${parts[0]}</span>
                                </div>
                                <div style="display:flex; align-items:center; gap:12px; flex-shrink:0;">
                                    <span style="font-size:0.82rem; color:var(--text-muted);"><i class="fa-regular fa-clock"></i> ${timeDisplay}</span>
                                    <span style="font-size:0.82rem; color:var(--text-muted);"><i class="fa-regular fa-comment-dots"></i> ${ccount}</span>
                                    ${imgList.length > 0 ? `<img src="${imgList[0]}" style="width:38px; height:38px; border-radius:8px; object-fit:cover; border:1px solid var(--border-light);" alt="썸네일" decoding="async" loading="lazy">` : ''}
                                </div>
                            </div>
                        `;
                    });
                    htmlContent += '</div>';
                }
            }

            // 페이지네이션 바
            if (totalPages > 1) {
                let paginationHtml = '<div class="board-pagination">';
                paginationHtml += `
                    <button class="page-nav-btn" onclick="changeBoardPage(${boardCurrentPage - 1})" ${boardCurrentPage === 1 ? 'disabled' : ''} title="이전 페이지">
                        <i class="fa-solid fa-chevron-left"></i>
                    </button>
                `;

                for (let i = 1; i <= totalPages; i++) {
                    paginationHtml += `
                        <button class="page-btn ${i === boardCurrentPage ? 'active' : ''}" onclick="changeBoardPage(${i})">
                            ${i}
                        </button>
                    `;
                }

                paginationHtml += `
                    <button class="page-nav-btn" onclick="changeBoardPage(${boardCurrentPage + 1})" ${boardCurrentPage === totalPages ? 'disabled' : ''} title="다음 페이지">
                        <i class="fa-solid fa-chevron-right"></i>
                    </button>
                `;
                paginationHtml += '</div>';
                htmlContent += paginationHtml;
            }

            list.className = '';
            list.innerHTML = htmlContent;
        }

        function openDetail(id) {
            activePost = postsData.find(p => p.id === id);
            if (!activePost) return;
            const parts = (activePost.author||'').split('|');
            document.getElementById('modalCategory').innerText = parts[3] || '기록';
            const detailTime = formatPostDetailTime(parts[4], parts[6]);
            document.getElementById('modalDateMeta').innerHTML = `<i class="fa-regular fa-clock"></i> ${detailTime}`;
            document.getElementById('modalAuthor').innerHTML = `<i class="fa-solid fa-user-pen"></i> ${parts[0]}`;
            document.getElementById('modalTitle').innerText = parts[2] || '무제';
            const parsedDetail = (typeof extractPostMeta === 'function') ? extractPostMeta(activePost.content || '') : { text: activePost.content || '', meta: null };
            document.getElementById('modalContent').innerText = parsedDetail.text;
            if (typeof renderDetailExtraMetaBox === 'function') renderDetailExtraMetaBox(parsedDetail.meta);
            // [다중 사진 슬라이더 연동]: 1장이면 단일 이미지, 2장 이상이면 인스타그램 슬라이더
            const imgList = parseImageUrls(activePost.image_url);
            const imgWrap = document.getElementById('modalImageWrap');
            if (imgList.length === 0) {
                imgWrap.innerHTML = '';
            } else if (imgList.length === 1) {
                imgWrap.innerHTML = `<img src="${safeUrl(imgList[0])}" class="detail-image" alt="상세 사진" onclick="openPostLightbox(${Number(activePost.id)}, 0)" decoding="async" loading="lazy">`;
            } else {
                imgWrap.innerHTML = `
                    <div class="insta-slider-container" id="detailSliderContainer">
                        <div class="insta-slider-badge" id="sliderBadge">1 / ${imgList.length}</div>
                        <button type="button" class="insta-slider-arrow prev" onclick="moveDetailSlide(-1)" title="이전 사진"><i class="fa-solid fa-chevron-left"></i></button>
                        <button type="button" class="insta-slider-arrow next" onclick="moveDetailSlide(1)" title="다음 사진"><i class="fa-solid fa-chevron-right"></i></button>
                        <div class="insta-slider-track" id="sliderTrack">
                            ${imgList.map((url, idx) => `
                                <div class="insta-slider-slide">
                                    <img src="${safeUrl(url)}" alt="사진 ${idx + 1}" onclick="openPostLightbox(${Number(activePost.id)}, ${idx})" decoding="async" loading="lazy">
                                </div>
                            `).join('')}
                        </div>
                        <div class="insta-slider-dots" id="sliderDots">
                            ${imgList.map((_, idx) => `<span class="insta-dot ${idx === 0 ? 'active' : ''}" onclick="goToDetailSlide(${idx})"></span>`).join('')}
                        </div>
                    </div>
                `;
                initDetailSlider(imgList.length);
            }
            renderComments();
            showModal('detailModal');
        }

        function openEditFromDetail() {
            hideModal('detailModal');
            if (!activePost) return;
            const parts = (activePost.author || '').split('|');
            document.getElementById('editPostId').value = activePost.id;
            document.getElementById('editAuthorMeta').value = `${parts[0]}|${parts[1]}`;
            const cat = parts[3] || '게시판';
            selectEditCategory(cat);
            const rawEditDate = String(parts[4] || '');
            const editDateParts = rawEditDate.includes('~') ? rawEditDate.split('~') : [rawEditDate, ''];
            document.getElementById('editDate').value = (editDateParts[0] || '').trim();
            const editEndEl = document.getElementById('editEndDate');
            if (editEndEl) editEndEl.value = (editDateParts[1] || '').trim();
            document.getElementById('editColor').value = parts[5] || '#FF7582';
            document.getElementById('editKeepImage').value = activePost.image_url || '';
            document.getElementById('editTitle').value = parts[2] || '';
            const parsed = (typeof extractPostMeta === 'function') ? extractPostMeta(activePost.content || '') : { text: activePost.content || '', meta: null };
            document.getElementById('editContent').value = parsed.text || '';
            document.getElementById('editImage').value = '';
            if (typeof populateEditExtraFields === 'function') populateEditExtraFields(parsed.meta);
            showModal('editModal');
        }

        async function submitEdit() {
            const fd = new FormData();
            fd.append('id', document.getElementById('editPostId').value);
            fd.append('authorMeta', document.getElementById('editAuthorMeta').value);
            fd.append('category', document.getElementById('editCategory').value);
            const eStart = document.getElementById('editDate').value || '';
            const eEnd = document.getElementById('editEndDate')?.value || '';
            const eCatNow = document.getElementById('editCategory').value;
            const eDateFinal = ((eCatNow === '일정' || eCatNow === '긴 여행일정') && eEnd && eStart && eEnd > eStart) ? `${eStart}~${eEnd}` : eStart;
            fd.append('date', eDateFinal);
            fd.append('exactTime', document.getElementById('editColor').value);
            fd.append('createdAt', new Date().toISOString());
            fd.append('keepImage', document.getElementById('editKeepImage').value);
            fd.append('title', document.getElementById('editTitle').value.trim());
            const editRawContent = document.getElementById('editContent').value.trim();
            const editCatVal = document.getElementById('editCategory').value;
            fd.append('content', typeof collectEditContentWithMeta === 'function' ? collectEditContentWithMeta(editRawContent, editCatVal) : editRawContent);
            const editFiles = Array.from(document.getElementById('editImage').files || []);
            showToast(editFiles.length > 0 ? "사진 최적화 및 수정 중..." : "수정 중...");
            if (editFiles.length > 0) {
                const compressedEditFiles = await Promise.all(
                    editFiles.map(f => compressImageFile(f, { maxSize: 1440, quality: 0.82 }))
                );
                compressedEditFiles.forEach(f => fd.append('images', f));
            }
            try {
                const res = await fetch('/api/posts', { method:'PUT', body: fd });
                if (res.ok) {
                    hideModal('editModal');
                    loadPosts();
                    showToast("수정이 완료되었습니다!");
                }
            } catch(e) {
                showToast('수정에 실패했습니다.');
            }
        }

        function deleteFromDetail() {
            showConfirm(async () => {
                await fetch('/api/posts', { method:'DELETE', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id:activePost.id}) });
                hideModal('detailModal');
                loadPosts();
                showToast("기록이 삭제되었습니다.");
            });
        }

        // ================= [댓글 시스템 & 시간 표시] =================

        // 모바일 키보드가 올라올 때 댓글 입력창이 가려지지 않도록 뷰포트 보정
        function handleCommentInputFocus(inputEl) {
            setTimeout(() => {
                inputEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 300);
        }

        function renderComments() {
            if (!activePost) return;
            if (!Array.isArray(commentsData)) commentsData = [];
            // [해결]: post_id와 activePost.id의 문자열/숫자 타입 불일치 버그를 Number()로 완벽 방지
            const postComments = commentsData.filter(c => Number(c.post_id || c.postId) === Number(activePost.id));
            
            const headerEl = document.getElementById('modalCommentsHeader');
            if (headerEl) {
                headerEl.innerHTML = `댓글 <span style="color:var(--primary); font-weight:800;">${postComments.length}</span>`;
            }

            const listEl = document.getElementById('modalCommentsList');
            if (!listEl) return;

            if (postComments.length === 0) {
                listEl.innerHTML = `<div style="text-align:center; padding:18px 10px; color:var(--text-muted); font-size:0.92rem; font-weight:600;"><i class="fa-regular fa-comment-dots" style="font-size:1.4rem; opacity:0.5; margin-bottom:6px; display:block;"></i>아직 작성된 댓글이 없습니다. 첫 댓글을 남겨보세요! 💌</div>`;
            } else {
                listEl.innerHTML = postComments.map(c => {
                    let pureContent = c.content || '';
                    let timeStr = formatCommentTime(c.created_at);
                    if (!timeStr && pureContent.includes('__time:')) {
                        const match = pureContent.match(/__time:(.*?)__/);
                        if (match) timeStr = formatCommentTime(match[1]);
                    } else if (!timeStr) {
                        const legStart = '<' + '!--time:';
                        const legEnd = '-' + '->';
                        if (pureContent.includes(legStart)) {
                            const sIdx = pureContent.indexOf(legStart) + legStart.length;
                            const eIdx = pureContent.indexOf(legEnd, sIdx);
                            if (sIdx > 0 && eIdx > sIdx) timeStr = formatCommentTime(pureContent.substring(sIdx, eIdx));
                        }
                    }
                    pureContent = pureContent.replace(/__time:.*?__/g, '');
                    const legStart = '<' + '!--time:';
                    if (pureContent.includes(legStart)) {
                        pureContent = pureContent.split(legStart)[0];
                    }

                    return `
                        <div class="comment-box">
                            <div style="flex-grow: 1;">
                                <div class="comment-top-row">
                                    <span class="comment-author">${escapeHtml(c.author || '익명')}</span>
                                    ${timeStr ? `<span class="comment-time"><i class="fa-regular fa-clock"></i> ${escapeHtml(timeStr)}</span>` : ''}
                                </div>
                                <div class="comment-text">${escapeHtml(pureContent)}</div>
                            </div>
                            <button class="comment-del-btn edit-mode-only-inline" onclick="deleteComment(${Number(c.id)})" title="삭제"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                    `;
                }).join('');
            }
        }

        let isSubmittingComment = false;
        async function submitComment() {
            if (isSubmittingComment) return;
            if (!activePost) {
                showToast("게시글 정보를 찾을 수 없습니다.");
                return;
            }
            const input = document.getElementById('modal-comment-input');
            const content = input ? input.value.trim() : '';
            if (!content) {
                showToast("댓글 내용을 입력해 주세요.");
                return;
            }

            // 작성자 및 사용자 아이디 결정 (comments.username NOT NULL 완벽 대응)
            let authorName = '우리';
            let userLoginId = 'ourlove';
            if (user && user.fullName) {
                authorName = user.fullName;
                if (user.username) userLoginId = user.username;
            } else {
                try {
                    const saved = JSON.parse(localStorage.getItem('couple_user') || '{}');
                    if (saved.fullName) authorName = saved.fullName;
                    if (saved.username) userLoginId = saved.username;
                } catch(e) {}
            }
            if (authorName === '효니') userLoginId = 'hyoni';
            else if (authorName === '히니') userLoginId = 'hini';

            const nowIso = new Date().toISOString();
            const postIdNum = Number(activePost.id);
            const tempId = -Date.now();
            if (!Array.isArray(commentsData)) commentsData = [];

            // 0ms 낙관적 UI: 누르자마자 댓글 즉시 표시
            isSubmittingComment = true;
            if (input) input.value = '';
            commentsData.push({
                id: tempId,
                post_id: postIdNum,
                author: authorName,
                username: userLoginId,
                content: content,
                created_at: nowIso
            });
            renderComments();

            try {
                const res = await fetch('/api/comments', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        postId: postIdNum,
                        post_id: postIdNum,
                        author: authorName,
                        username: userLoginId,
                        content: content,
                        exactTime: nowIso
                    })
                });

                if (res.ok) {
                    const data = await res.json().catch(() => ({}));
                    if (data && data.comment) {
                        const idx = commentsData.findIndex(c => c.id === tempId);
                        if (idx !== -1) commentsData[idx] = data.comment;
                        renderComments();
                    } else {
                        const resJson = await (await fetch('/api/comments', { credentials: 'same-origin', cache: 'no-store' })).json();
                        commentsData = Array.isArray(resJson) ? resJson : [];
                        renderComments();
                    }
                    if (document.getElementById('view-board') && document.getElementById('view-board').classList.contains('active')) {
                        renderBoardList();
                    }
                    showToast("댓글이 소중히 등록되었습니다! 💬");
                } else {
                    commentsData = commentsData.filter(c => c.id !== tempId);
                    renderComments();
                    if (input && !input.value) input.value = content;
                    let errMsg = "댓글 등록에 실패했습니다.";
                    try {
                        const errData = await res.json();
                        if (errData && errData.error) errMsg = errData.error;
                    } catch(errParse) {}
                    showToast(errMsg);
                }
            } catch(e) {
                commentsData = commentsData.filter(c => c.id !== tempId);
                renderComments();
                if (input && !input.value) input.value = content;
                showToast("서버 연결 실패로 댓글을 남기지 못했습니다.");
            } finally {
                isSubmittingComment = false;
            }
        }

        function deleteComment(id) {
            showConfirm(async () => {
                const res = await fetch('/api/comments', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
                if (res.ok) {
                    commentsData = await (await fetch('/api/comments', { cache: 'no-store' })).json();
                    renderComments();
                    if (document.getElementById('view-board').classList.contains('active')) renderBoardList();
                    showToast('댓글이 삭제되었습니다.');
                }
            });
        }


        // ================= [갤러리 피드 썸네일 슬라이더 제어] =================
        const galleryThumbIndexes = {};

        function slideGalleryCardThumb(postId, dir, e) {
            if (e) e.stopPropagation();
            const post = postsData.find(p => p.id === postId);
            if (!post) return;
            const imgList = parseImageUrls(post.image_url);
            if (imgList.length <= 1) return;
            
            let curr = galleryThumbIndexes[postId] || 0;
            curr = (curr + dir + imgList.length) % imgList.length;
            galleryThumbIndexes[postId] = curr;
            
            const imgEl = document.getElementById(`galleryImg-${postId}`);
            const badgeEl = document.getElementById(`galleryBadge-${postId}`);
            const dotsWrap = document.getElementById(`galleryDots-${postId}`);
            const zoomBtn = document.getElementById(`galleryZoom-${postId}`);
            
            if (imgEl) imgEl.src = imgList[curr];
            if (badgeEl) badgeEl.innerHTML = `<i class="fa-solid fa-clone"></i> ${curr + 1}/${imgList.length}`;
            if (zoomBtn) zoomBtn.setAttribute('onclick', `event.stopPropagation(); openLightbox('${imgList[curr]}')`);
            
            if (dotsWrap) {
                const dots = dotsWrap.querySelectorAll('.thumb-dot');
                dots.forEach((dot, idx) => dot.classList.toggle('active', idx === curr));
            }
        }

        // ================= [브라우저 옆 플로팅 하트 위젯 & 설정] =================
        let currentHeartEmoji = '💖';
        let currentHeartText = '효니 ♥ 히니';

                function selectHeartEmojiInSettings(emoji) {
            currentHeartEmoji = emoji;
            const iconEl = document.getElementById('floatingHeartIcon');
            if (iconEl) iconEl.innerText = emoji;
            localStorage.setItem('couple_heart_emoji', emoji);
            fetch('/api/settings', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ key: 'floating_heart_emoji', value: emoji })
            }).catch(() => {});
            showToast(`${emoji} 하트 이모티콘으로 변경되었습니다! ✨`);
        }

        function selectHeartEmoji(emoji) {
            currentHeartEmoji = emoji;
            const iconEl = document.getElementById('floatingHeartIcon');
            if (iconEl) iconEl.innerText = emoji;
            showToast(`${emoji} 이모지가 선택되었습니다.`);
        }


        // ================= [플로팅 하트 위젯 자유 드래그 & 이동 엔진] =================
        let heartIsDragging = false;
        let heartStartX = 0;
        let heartStartY = 0;
        let heartInitialLeft = 0;
        let heartInitialTop = 0;
        let heartHasMoved = false;

        function initFloatingHeartDrag() {
            const badge = document.getElementById('floatingHeartBadge');
            if (!badge) return;

            const clampToViewport = (x, y) => {
                const maxW = Math.max(8, window.innerWidth - badge.offsetWidth - 8);
                const maxH = Math.max(8, window.innerHeight - badge.offsetHeight - 8);
                return {
                    x: Math.max(8, Math.min(x, maxW)),
                    y: Math.max(8, Math.min(y, maxH))
                };
            };

            const savedPos = localStorage.getItem('couple_heart_pos');
            if (savedPos) {
                try {
                    const pos = JSON.parse(savedPos);
                    const safe = clampToViewport(Number(pos.x) || 16, Number(pos.y) || 200);
                    badge.style.left = `${safe.x}px`;
                    badge.style.top = `${safe.y}px`;
                    badge.style.right = 'auto';
                    badge.style.transform = 'none';
                } catch (_) {}
            }

            const isMinimized = localStorage.getItem('couple_heart_minimized') === 'true';
            if (isMinimized) badge.classList.add('minimized');

            let activePointerId = null;
            badge.addEventListener('pointerdown', (e) => {
                if (e.target.closest('.floating-heart-edit-trigger')) return;
                if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
                activePointerId = e.pointerId;
                heartIsDragging = true;
                heartHasMoved = false;
                heartStartX = e.clientX;
                heartStartY = e.clientY;
                const rect = badge.getBoundingClientRect();
                heartInitialLeft = rect.left;
                heartInitialTop = rect.top;
                badge.classList.add('dragging');
                try { badge.setPointerCapture(e.pointerId); } catch (_) {}
            });

            badge.addEventListener('pointermove', (e) => {
                if (!heartIsDragging || activePointerId !== e.pointerId) return;
                const dx = e.clientX - heartStartX;
                const dy = e.clientY - heartStartY;
                if (Math.hypot(dx, dy) > 6) {
                    heartHasMoved = true;
                }
                if (!heartHasMoved) return;
                const safe = clampToViewport(heartInitialLeft + dx, heartInitialTop + dy);
                badge.style.left = `${safe.x}px`;
                badge.style.top = `${safe.y}px`;
                badge.style.right = 'auto';
                badge.style.transform = 'none';
            });

            const finishPointerDrag = (e) => {
                if (!heartIsDragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
                heartIsDragging = false;
                activePointerId = null;
                badge.classList.remove('dragging');
                try { badge.releasePointerCapture(e.pointerId); } catch (_) {}
                if (heartHasMoved) {
                    const rect = badge.getBoundingClientRect();
                    const safe = clampToViewport(rect.left, rect.top);
                    badge.style.left = `${safe.x}px`;
                    badge.style.top = `${safe.y}px`;
                    localStorage.setItem('couple_heart_pos', JSON.stringify(safe));
                    setTimeout(() => { heartHasMoved = false; }, 120);
                }
            };
            badge.addEventListener('pointerup', finishPointerDrag);
            badge.addEventListener('pointercancel', finishPointerDrag);

            window.addEventListener('resize', () => {
                if (badge.style.left && badge.style.top) {
                    const safe = clampToViewport(parseFloat(badge.style.left) || 16, parseFloat(badge.style.top) || 200);
                    badge.style.left = `${safe.x}px`;
                    badge.style.top = `${safe.y}px`;
                }
            });

            // 더블 클릭(더블 탭) 시 미니멀 접기/펼치기 토글
            badge.addEventListener('dblclick', toggleHeartMinimize);
        }

        function toggleHeartMinimize() {
            const badge = document.getElementById('floatingHeartBadge');
            if (!badge) return;
            badge.classList.toggle('minimized');
            const isMin = badge.classList.contains('minimized');
            localStorage.setItem('couple_heart_minimized', isMin);
            showToast(isMin ? "하트 위젯이 미니멀하게 접혔습니다 (더블탭 시 펼침)" : "하트 위젯이 펼쳐졌습니다 💕");
        }

        function resetHeartPosition() {
            const badge = document.getElementById('floatingHeartBadge');
            if (!badge) return;
            localStorage.removeItem('couple_heart_pos');
            badge.style.left = 'auto';
            badge.style.right = '18px';
            badge.style.top = '50%';
            badge.style.transform = 'translateY(-50%)';
            showToast("하트 위젯 위치가 기본 우측 중앙으로 초기화되었습니다.");
        }

        
        // ================= [감성 로맨틱 사랑 문구 라이브러리] =================
        const romanticMessages = [
            "오늘도 너와 함께라 세상에서 제일 행복해 💖",
            "내 하루의 시작과 끝은 항상 너야 ✨",
            "어제보다 오늘 더, 내일 더 사랑해 💕",
            "세상에서 가장 소중하고 예쁜 사람 🌸",
            "너와 함께하는 매 순간이 내겐 기적이야 💘",
            "둘만의 작은 우주 속에서 영원히 함께 💓",
            "우리만의 특별하고 따뜻한 이야기 🧸",
            "너의 웃는 얼굴이 내 삶의 가장 큰 선물이야 💝",
            "변함없이 언제나 네 곁에 있을게 ✨"
        ];

        let romanticCardTimer = null;

        // [요청 반영 1]: 하트를 간단히 '톡' 터치하면 화면의 안전한 랜덤 위치로 스무스하게 슝~ 이동!
        function moveFloatingHeartRandomly() {
            const badge = document.getElementById('floatingHeartBadge');
            if (!badge) return;

            const winW = window.innerWidth;
            const winH = window.innerHeight;
            const badgeW = badge.offsetWidth || 130;
            const badgeH = badge.offsetHeight || 44;

            // 화면 경계 안전 영역 (헤더 아래, 네비게이션 위)
            const minX = 16;
            const maxX = Math.max(16, winW - badgeW - 16);
            const minY = 80;
            const maxY = Math.max(80, winH - badgeH - 95);

            // 좌우 모서리 중 하나를 우선 선택하여 본문 글 가림 원천 방지
            const preferLeft = Math.random() > 0.5;
            const randX = preferLeft ? minX : maxX;
            const randY = Math.floor(minY + Math.random() * (maxY - minY));

            // 스무스 비행 애니메이션
            badge.style.transition = 'left 0.45s cubic-bezier(0.16, 1, 0.3, 1), top 0.45s cubic-bezier(0.16, 1, 0.3, 1), transform 0.3s ease';
            badge.style.right = 'auto';
            badge.style.left = `${randX}px`;
            badge.style.top = `${randY}px`;
            badge.style.transform = `scale(1.12) rotate(${Math.random() > 0.5 ? 4 : -4}deg)`;

            setTimeout(() => {
                badge.style.transform = 'scale(1) rotate(0deg)';
                localStorage.setItem('couple_heart_pos', JSON.stringify({ x: randX, y: randY }));
            }, 300);
        }

        // [요청 반영 2 & 3]: 탭 시 하트 이동 + 세련된 미니멀 사랑 팝업이 화면의 랜덤 위치에 퐁! 등장
        function handleFloatingHeartClick(e) {
            if (e) e.stopPropagation();

            // 1. 하트 위젯을 가벼운 터치로 다른 위치로 이동시켜 화면 가림 완전 해소
            moveFloatingHeartRandomly();

            // 2. 하트 파티클 폭죽 발사
            spawnHeartParticles(e.clientX, e.clientY);

            // 3. 설명/가이드 없이 극도로 세련된 감성 사랑 팝업을 화면의 랜덤한 위치에 띄움
            showRandomRomanticCard();
        }

        function showRandomRomanticCard() {
            const card = document.getElementById('romanticLoveCard');
            const iconEl = document.getElementById('loveCardIcon');
            const ddayEl = document.getElementById('loveCardDday');
            const msgEl = document.getElementById('loveCardMessage');
            const namesEl = document.getElementById('loveCardNames');

            if (!card) return;

            // 랜덤 감성 문구 선택
            const randomMsg = romanticMessages[Math.floor(Math.random() * romanticMessages.length)];
            if (msgEl) msgEl.innerText = randomMsg;
            if (iconEl) iconEl.innerText = currentHeartEmoji;
            if (namesEl) namesEl.innerText = currentHeartText;

            // D-Day 연동
            const ddayText = document.getElementById('ddayText');
            if (ddayEl && ddayText) ddayEl.innerText = ddayText.innerText || 'D+♥';

            // 화면 크기 기준 안전한 랜덤 X, Y 위치 계산 (화면 밖 잘림 100% 방지)
            const winW = window.innerWidth;
            const winH = window.innerHeight;
            const cardW = 250;
            const cardH = 120;

            const minX = 16;
            const maxX = Math.max(16, winW - cardW - 16);
            const minY = 85;
            const maxY = Math.max(85, winH - cardH - 95);

            const randX = Math.floor(minX + Math.random() * (maxX - minX));
            const randY = Math.floor(minY + Math.random() * (maxY - minY));
            const randRot = (Math.random() * 6 - 3).toFixed(1); // -3도 ~ +3도 감성 틸트

            card.style.left = `${randX}px`;
            card.style.top = `${randY}px`;
            card.style.setProperty('--card-rot', `${randRot}deg`);

            card.classList.add('active');

            if (romanticCardTimer) clearTimeout(romanticCardTimer);
            romanticCardTimer = setTimeout(() => {
                card.classList.remove('active');
            }, 3800);
        }

        function dismissRomanticCard(e) {
            if (e) e.stopPropagation();
            const card = document.getElementById('romanticLoveCard');
            if (card) {
                card.classList.remove('active');
                spawnHeartParticles();
            }
        }

        function spawnHeartParticles(x, y) {
            const emojis = [currentHeartEmoji, '💕', '❤️', '✨', '🌸', '💘'];
            for (let i = 0; i < 7; i++) {
                const p = document.createElement('div');
                p.className = 'heart-particle';
                p.innerText = emojis[Math.floor(Math.random() * emojis.length)];
                p.style.left = `${(x || window.innerWidth - 60) + (Math.random() * 40 - 20)}px`;
                p.style.top = `${(y || window.innerHeight / 2) + (Math.random() * 40 - 20)}px`;
                p.style.setProperty('--tx', `${(Math.random() - 0.5) * 120}px`);
                p.style.setProperty('--ty', `${-40 - Math.random() * 100}px`);
                document.body.appendChild(p);
                setTimeout(() => p.remove(), 1400);
            }
        }



        // ================= [유니클로/자라 감성 인터랙티브 토스트 엔진] =================
        let zaraToastTimeout = null;
        let zaraToastCallback = null;

        function showInteractiveToast({ icon = 'fa-solid fa-bell', title = '새로운 소식', desc = '확인하세요', actionText = '확인 ❯', onClick = null }) {
            const toast = document.getElementById('zaraToast');
            const iconEl = document.getElementById('zaraToastIcon');
            const titleEl = document.getElementById('zaraToastTitle');
            const descEl = document.getElementById('zaraToastDesc');
            const actionBtn = document.getElementById('zaraToastActionBtn');

            if (!toast) return;

            if (iconEl) iconEl.innerHTML = `<i class="${icon}"></i>`;
            if (titleEl) titleEl.innerText = title;
            if (descEl) descEl.innerText = desc;
            if (actionBtn) actionBtn.innerText = actionText;

            zaraToastCallback = onClick;

            toast.classList.add('show');

            if (zaraToastTimeout) clearTimeout(zaraToastTimeout);
            zaraToastTimeout = setTimeout(() => {
                toast.classList.remove('show');
            }, 5500);
        }

        function handleZaraToastClick() {
            const toast = document.getElementById('zaraToast');
            if (toast) toast.classList.remove('show');

            if (typeof zaraToastCallback === 'function') {
                zaraToastCallback();
            } else {
                spawnHeartParticles();
            }
        }


        // ================= [유니클로/자라 알림 임의 시뮬레이션 동작 트리거] =================
        function triggerZaraStyleNotification(type) {
            if (type === 'new_post') {
                const firstPost = postsData[0];
                const pTitle = firstPost ? ((firstPost.author || '').split('|')[2] || '우리의 소중한 추억') : '첫 번째 데이트 사진';
                showInteractiveToast({
                    icon: 'fa-regular fa-image',
                    title: '새로운 추억이 등록되었습니다 💌',
                    desc: `"${pTitle}" 탭하여 바로 읽어보세요!`,
                    actionText: '보러가기 ❯',
                    onClick: () => {
                        if (firstPost) openDetail(firstPost.id);
                        else switchView('board', document.querySelectorAll('.nav-item')[2]);
                    }
                });
            } else if (type === 'upcoming') {
                showInteractiveToast({
                    icon: 'fa-regular fa-calendar-check',
                    title: '다가오는 우리들의 약속 📅',
                    desc: '곧 다가오는 기념일 일정을 캘린더에서 확인해보세요!',
                    actionText: '캘린더 보기 ❯',
                    onClick: () => {
                        switchView('calendar', document.querySelectorAll('.nav-item')[1]);
                        const todayStr = new Date().toISOString().split('T')[0];
                        openDayView(todayStr);
                    }
                });
            }
        }

        // ================= [PWA 서비스 워커 & 휴대폰/브라우저 알림] =================
        let swRegistration = null;
        function urlBase64ToUint8Array(base64String) {
            const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
            const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
            const rawData = atob(base64);
            const outputArray = new Uint8Array(rawData.length);
            for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
            return outputArray;
        }

        function uint8ArraysEqual(a, b) {
            if (!a || !b || a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) {
                if (a[i] !== b[i]) return false;
            }
            return true;
        }

        function dismissPushQuickBar() {
            sessionStorage.setItem('our_story_push_bar_dismissed', '1');
            const bar = document.getElementById('pushQuickPromptBar');
            if (bar) bar.style.display = 'none';
        }

        async function refreshPushQuickBar(hasSub) {
            const bar = document.getElementById('pushQuickPromptBar');
            const msg = document.getElementById('pushQuickPromptMsg');
            if (!bar) return;
            if (sessionStorage.getItem('our_story_push_bar_dismissed') === '1') {
                bar.style.display = 'none';
                return;
            }
            if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
                bar.style.display = 'none';
                return;
            }
            if (Notification.permission === 'denied') {
                bar.style.display = 'none';
                return;
            }
            if (Notification.permission === 'granted' && hasSub) {
                bar.style.display = 'none';
                return;
            }
            const who = (user && user.fullName) ? user.fullName : '현재';
            if (msg) {
                msg.innerText = `${who} 기기 알림이 꺼져 있어요 · 브라우저·앱을 내려놔도 알림 받기`;
            }
            bar.style.display = 'flex';
        }

        async function ensureValidPushSubscription(reg, publicKey) {
            const expectedKey = urlBase64ToUint8Array(publicKey);
            let sub = await reg.pushManager.getSubscription();
            if (sub && sub.options && sub.options.applicationServerKey) {
                const currentKey = new Uint8Array(sub.options.applicationServerKey);
                if (!uint8ArraysEqual(currentKey, expectedKey)) {
                    try { await sub.unsubscribe(); } catch (_) {}
                    sub = null;
                }
            }
            if (!sub) {
                sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: expectedKey
                });
            }
            return sub;
        }

        async function syncOrSubscribeWebPush() {
            if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) return;
            if (Notification.permission !== 'granted') {
                await updateNotifPermStatusUI();
                return;
            }
            if (!user || !user.fullName) return;
            try {
                const reg = await navigator.serviceWorker.ready;
                const keyRes = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin', cache: 'no-store' });
                if (keyRes.ok) {
                    const keyData = await keyRes.json().catch(() => ({}));
                    if (keyData && keyData.publicKey) {
                        const sub = await ensureValidPushSubscription(reg, keyData.publicKey);
                        if (sub) {
                            await fetch('/api/push/subscribe', {
                                method: 'POST',
                                credentials: 'same-origin',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ subscription: sub.toJSON(), userName: user.fullName })
                            });
                        }
                    }
                }
                await updateNotifPermStatusUI();
            } catch (_) {}
        }

        async function registerServiceWorker() {
            if (!('serviceWorker' in navigator)) return;
            try {
                swRegistration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
                swRegistration.update().catch(() => {});
                if (!window._swVisBound) {
                    window._swVisBound = true;
                    document.addEventListener('visibilitychange', () => {
                        if (document.visibilityState === 'visible') {
                            if (swRegistration) swRegistration.update().catch(() => {});
                            syncOrSubscribeWebPush();
                        }
                    });
                }
                await updateNotifPermStatusUI();
                await syncOrSubscribeWebPush();
            } catch (e) {}
        }

        async function updateNotifPermStatusUI() {
            const el = document.getElementById('notifPermStatus');
            if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
                if (el) {
                    el.innerText = '이 브라우저는 백그라운드 웹 푸시 미지원 (아이폰은 홈 화면에 추가 후 실행)';
                    el.style.color = 'var(--text-muted)';
                }
                refreshPushQuickBar(false);
                return;
            }
            if (Notification.permission === 'denied') {
                if (el) {
                    el.innerText = '⛔ 차단됨 (브라우저 주소창 자물쇠 → 알림 허용으로 변경)';
                    el.style.color = '#E53E3E';
                }
                refreshPushQuickBar(false);
                return;
            }
            if (Notification.permission === 'granted') {
                try {
                    const reg = await navigator.serviceWorker.ready;
                    const sub = await reg.pushManager.getSubscription();
                    if (sub) {
                        const who = (user && user.fullName) ? user.fullName : '현재 기기';
                        let roleSummary = '';
                        try {
                            const kr = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin', cache: 'no-store' });
                            if (kr.ok) {
                                const kd = await kr.json().catch(() => ({}));
                                if (kd && kd.roleCounts) {
                                    roleSummary = ` · 서버 등록: 효니 ${kd.roleCounts.hyoni || 0}대 / 히니 ${kd.roleCounts.hini || 0}대`;
                                }
                            }
                        } catch (_) {}
                        if (el) {
                            el.innerText = `✅ 웹 푸시 연결됨 (이 기기: ${who}${roleSummary})`;
                            el.style.color = '#2F855A';
                        }
                        refreshPushQuickBar(true); if (typeof loadPushDevicesList === 'function') loadPushDevicesList();
                        return;
                    }
                } catch (e) {}
                if (el) {
                    el.innerText = '알림 권한은 허용됨 · [이 기기 푸시 켜기]로 기기 등록을 완료하세요';
                    el.style.color = '#D69E2E';
                }
                refreshPushQuickBar(false);
                return;
            }
            if (el) {
                el.innerText = '미등록 (오른쪽 버튼으로 이 기기 푸시 켜기)';
                el.style.color = 'var(--text-muted)';
            }
            refreshPushQuickBar(false);
        }

        async function enableWebPushSubscription() {
            if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
                showToast('이 브라우저는 웹 푸시를 지원하지 않습니다. 아이폰은 사파리에서 "홈 화면에 추가" 후 열어주세요.');
                return;
            }
            const btn = document.getElementById('btnEnableWebPush');
            if (btn) btn.disabled = true;
            try {
                const perm = await Notification.requestPermission();
                if (perm !== 'granted') {
                    showToast('알림 권한이 거부되었습니다. 브라우저 사이트 설정에서 알림을 허용해 주세요.', 'warn');
                    await updateNotifPermStatusUI();
                    return;
                }
                const reg = await navigator.serviceWorker.ready;
                const keyRes = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin', cache: 'no-store' });
                const keyData = await keyRes.json().catch(() => ({}));
                if (!keyRes.ok || !keyData.publicKey) {
                    showToast(keyData.error || '푸시 키를 불러오지 못했습니다.', 'warn');
                    return;
                }

                const sub = await ensureValidPushSubscription(reg, keyData.publicKey);
                const who = (user && user.fullName) ? user.fullName : '우리';
                const saveRes = await fetch('/api/push/subscribe', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ subscription: sub.toJSON(), userName: who, isPwa: (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) })
                });
                const saveData = await saveRes.json().catch(() => ({}));
                if (!saveRes.ok) {
                    showToast(saveData.error || '기기 구독 저장에 실패했습니다.', 'warn');
                    return;
                }
                await updateNotifPermStatusUI();
                showToast(`이 기기가 [${who}] 실시간 알림 기기로 등록되었습니다! 🔔`, 'success');
            } catch (e) {
                showToast('웹 푸시 등록 중 오류: ' + (e?.message || '다시 시도해 주세요.'), 'warn');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function requestNotificationPermission(interactive = false) {
            if (!('Notification' in window)) {
                if (interactive) showToast('이 브라우저는 알림을 지원하지 않습니다. 아래 ntfy 토픽을 이용해주세요.');
                updateNotifPermStatusUI();
                return;
            }
            if (Notification.permission === 'granted') {
                updateNotifPermStatusUI();
                if (interactive) {
                    sendLocalDeviceNotification('Our Secret Space 💖', '기기 알림이 정상적으로 활성화되어 있습니다!');
                    showToast('알림이 이미 켜져 있습니다! 테스트 알림을 보냈어요 🔔');
                }
                return;
            }
            if (Notification.permission === 'denied') {
                updateNotifPermStatusUI();
                if (interactive) showToast('브라우저 주소창 왼쪽 자물쇠 메뉴에서 알림을 "허용"으로 바꿔주세요.');
                return;
            }
            try {
                const perm = await Notification.requestPermission();
                updateNotifPermStatusUI();
                if (interactive) {
                    if (perm === 'granted') {
                        sendLocalDeviceNotification('Our Secret Space 💖', '알림이 켜졌습니다! 이제 새 소식을 바로 알려드릴게요.');
                        showToast('알림이 허용되었습니다! 🔔');
                    } else {
                        showToast('알림 권한이 거부되었습니다.');
                    }
                }
            } catch (e) {}
        }

        function sendLocalDeviceNotification(title, body) {
            if (!('Notification' in window) || Notification.permission !== 'granted') return;
            try {
                if (navigator.serviceWorker && navigator.serviceWorker.controller) {
                    navigator.serviceWorker.controller.postMessage({
                        type: 'SHOW_NOTIFICATION',
                        title,
                        body,
                        url: '/'
                    });
                    return;
                }
                if (swRegistration && swRegistration.showNotification) {
                    swRegistration.showNotification(title, { body, tag: 'our-story-alert' });
                    return;
                }
                new Notification(title, { body });
            } catch (e) {}
        }

        // [최적화] 경량 /api/sync 폴링 (채팅 열림 시 5초, 평시 15초, 변경 시에만 해당 리소스 조회)
        let lastPostCommSig = '';
        let lastChatSig = '';
        let syncPollTimer = null;
        async function runSyncPollOnce() {
            if (document.hidden) return;
            try {
                const syncRes = await fetch('/api/sync', { cache: 'no-store' });
                if (syncRes.status === 401 || !syncRes.ok) return;
                const meta = await syncRes.json();

                // 1) 게시글·댓글 변경 감지
                const postSig = `${meta.latestPostId || 0}:${meta.postCount || 0}:${meta.latestCommentId || 0}:${meta.commentCount || 0}`;
                if (!lastPostCommSig) {
                    lastPostCommSig = postSig;
                    if (meta.latestPostId) localStorage.setItem('last_post_id', meta.latestPostId);
                    if (meta.latestCommentId) localStorage.setItem('last_comm_id', meta.latestCommentId);
                } else if (postSig !== lastPostCommSig) {
                    lastPostCommSig = postSig;
                    const [rp, rc] = await Promise.all([
                        fetch('/api/posts', { cache: 'no-store' }),
                        fetch('/api/comments', { cache: 'no-store' })
                    ]);
                    if (rp.ok && rc.ok) {
                        const latestPosts = await rp.json();
                        const latestComms = await rc.json();
                        if (Array.isArray(latestPosts) && Array.isArray(latestComms)) {
                            const lastSeenPostId = parseInt(localStorage.getItem('last_post_id') || '0', 10);
                            let isPartnerPost = false;
                            if (latestPosts.length > 0) {
                                const topPost = latestPosts[0];
                                if (lastSeenPostId && topPost.id > lastSeenPostId) {
                                    if (user && !(topPost.author || '').includes(user.fullName)) isPartnerPost = true;
                                }
                                localStorage.setItem('last_post_id', topPost.id);
                            }
                            if (latestComms.length > 0) {
                                localStorage.setItem('last_comm_id', latestComms[latestComms.length - 1].id);
                            }
                            postsData = latestPosts;
                            commentsData = latestComms;
                            if (currentView === 'home') renderHomeUpcomingSchedule();
                try { renderHomeMiniCalendar(); renderHomeStatsRibbon(); } catch (_) {}
                            if (currentView === 'calendar') renderCalendar();
                            if (currentView === 'board') renderBoardList();
                            const detailModal = document.getElementById('detailModal');
                            if (detailModal && detailModal.classList.contains('active') && activePost) {
                                renderComments();
                            }
                            if (isPartnerPost) {
                                const topPost = latestPosts[0];
                                const postTitle = topPost ? ((topPost.author || '').split('|')[2] || '새로운 추억') : '새 글';
                                showInteractiveToast({
                                    icon: 'fa-solid fa-heart',
                                    title: '상대방이 새로운 추억을 남겼어요! 💌',
                                    desc: `"${postTitle}" 탭하여 바로 확인해보세요.`,
                                    actionText: '지금 보기 ❯',
                                    onClick: () => {
                                        if (topPost) openDetail(topPost.id);
                                        else switchView('board', document.querySelector('.nav-item[data-view="board"]'));
                                    }
                                });
                                sendLocalDeviceNotification("Our Secret Space 💖", `상대방이 "${postTitle}"을(를) 남겼어요!`);
                            }
                        }
                    }
                }

                // 2) 실시간 대화 변경 감지 (새 메시지 · 수정 · 소프트삭제 · 리액션 · 읽음 상태)
                const incomingReadState = (meta.chatReadState && typeof meta.chatReadState === 'object') ? meta.chatReadState : {};
                // 상대방 입력 중 상태 & 기분 위젯 실시간 반영
                if (meta.chatTypingState && typeof meta.chatTypingState === 'object') {
                    renderChatTypingIndicator(meta.chatTypingState);
                }
                let moodChanged = false;
                if (typeof meta.mood_hyoni === 'string' && meta.mood_hyoni !== (siteSettings.mood_hyoni || '')) {
                    siteSettings.mood_hyoni = meta.mood_hyoni;
                    moodChanged = true;
                }
                if (typeof meta.mood_hini === 'string' && meta.mood_hini !== (siteSettings.mood_hini || '')) {
                    siteSettings.mood_hini = meta.mood_hini;
                    moodChanged = true;
                }
                if (moodChanged) renderMoodWidgets();

                const prevReadJson = JSON.stringify(chatReadState || {});
                const nextReadJson = JSON.stringify(incomingReadState);
                if (prevReadJson !== nextReadJson) {
                    chatReadState = incomingReadState;
                    if (isChatModalOpen) renderChatMessages();
                }
                const chatSig = `${meta.latestChatId || 0}:${meta.chatCount || 0}:${meta.chatUpdatedAt || ''}`;
                if (!lastChatSig) {
                    lastChatSig = chatSig;
                } else if (chatSig !== lastChatSig) {
                    const prevLatestId = Number((lastChatSig.split(':')[0]) || 0);
                    lastChatSig = chatSig;
                    await syncIncomingChatMessages(Number(meta.latestChatId || 0) > prevLatestId);
                }
            } catch (e) {}
        }

        function startNotificationPolling() {
            if (syncPollTimer) clearTimeout(syncPollTimer);
            const scheduleNext = () => {
                const isSplitChatActive = document.body.classList.contains('pc-layout-split') && window.innerWidth >= 1024 && !document.body.classList.contains('force-mobile');
                const intervalMs = (isChatModalOpen || isSplitChatActive) ? 1500 : 8000;
                syncPollTimer = setTimeout(async () => {
                    await runSyncPollOnce();
                    scheduleNext();
                }, intervalMs);
            };
            scheduleNext();
        }

        // 백그라운드에서 앱/브라우저로 돌아오자마자 기다림 없이 즉시 동기화
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && user && user.fullName) runSyncPollOnce();
        });
        window.addEventListener('focus', () => {
            if (!document.hidden && user && user.fullName) runSyncPollOnce();
        });


        // ==========================================================================
        // [19. 데이트 플래너 & 오늘 챙겨야 할 물품 메모 비즈니스 로직]
        // ==========================================================================
        let plannerData = {};
        let currentPlannerDate = '';
        let currentPlannerTab = 'itinerary'; // 'itinerary' | 'packing' | 'notes'
        let currentPackingAssigneeFilter = '전체'; // '전체' | '효니' | '히니' | '함께'

        // 로컬 날짜(YYYY-MM-DD) 포맷 헬퍼 (타임존 오프셋 버그 원천 차단)
        function getFormattedDate(d) {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        }

        function formatDateKoreanWithDay(dateStr) {
            if (!dateStr) return '';
            const p = dateStr.split('-');
            if (p.length !== 3) return dateStr;
            const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
            const days = ['일', '월', '화', '수', '목', '금', '토'];
            return `${p[0]}년 ${p[1]}월 ${p[2]}일 (${days[d.getDay()]})`;
        }

        function initPlannerDate() {
            currentPlannerDate = getFormattedDate(new Date());
            updatePlannerDateDisplay();
        }

        function updatePlannerDateDisplay() {
            const txt = document.getElementById('plannerCurrentDateText');
            const picker = document.getElementById('plannerDatePicker');
            const badge = document.getElementById('plannerDdayBadge');

            if (txt) txt.innerText = formatDateKoreanWithDay(currentPlannerDate);
            if (picker) picker.value = currentPlannerDate;

            if (badge) {
                const todayStr = getFormattedDate(new Date());
                if (currentPlannerDate === todayStr) {
                    badge.innerText = '오늘 데이트 💕';
                    badge.style.background = 'var(--primary-light)';
                    badge.style.color = 'var(--primary-dark)';
                } else {
                    const now = new Date(); now.setHours(0,0,0,0);
                    const p = currentPlannerDate.split('-');
                    const target = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
                    target.setHours(0,0,0,0);
                    const diff = Math.ceil((target - now) / (1000 * 60 * 60 * 24));
                    if (diff > 0) {
                        badge.innerText = `D-${diff} 설레는 계획 🌟`;
                        badge.style.background = 'var(--secondary-light)';
                        badge.style.color = 'var(--secondary)';
                    } else {
                        badge.innerText = `D+${Math.abs(diff)} 지난 추억 📸`;
                        badge.style.background = '#EDF2F7';
                        badge.style.color = 'var(--text-muted)';
                    }
                }
            }
        }

        // 날짜 이동 시 메모 즉시 저장 후 이동 (내용 유실 100% 방지)
        function changePlannerDate(offset) {
            savePlannerNotesSilently();
            const p = currentPlannerDate.split('-');
            const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
            d.setDate(d.getDate() + offset);
            currentPlannerDate = getFormattedDate(d);
            updatePlannerDateDisplay();
            loadPlannerData(currentPlannerDate);
        }

        function setPlannerToday() {
            savePlannerNotesSilently();
            currentPlannerDate = getFormattedDate(new Date());
            updatePlannerDateDisplay();
            loadPlannerData(currentPlannerDate);
        }

        function onPlannerDatePickerChange(e) {
            if (e.target.value) {
                savePlannerNotesSilently();
                currentPlannerDate = e.target.value;
                updatePlannerDateDisplay();
                loadPlannerData(currentPlannerDate);
            }
        }

        function openPlannerForDate(dateStr) {
            if (dateStr) {
                savePlannerNotesSilently();
                currentPlannerDate = dateStr;
                updatePlannerDateDisplay();
            }
            switchView('planner', document.querySelectorAll('.nav-item')[2]);
            loadPlannerData(currentPlannerDate);
        }

        function switchPlannerTab(tabName, btnEl) {
            currentPlannerTab = tabName;
            document.querySelectorAll('.planner-tab-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');

            const secItin = document.getElementById('plannerTabSectionItinerary');
            const secPack = document.getElementById('plannerTabSectionPacking');
            const secNotes = document.getElementById('plannerTabSectionNotes');

            if (secItin) secItin.style.display = tabName === 'itinerary' ? 'block' : 'none';
            if (secPack) secPack.style.display = tabName === 'packing' ? 'block' : 'none';
            if (secNotes) secNotes.style.display = tabName === 'notes' ? 'block' : 'none';

            if (tabName === 'itinerary') renderPlannerItinerary();
            if (tabName === 'packing') renderPackingChecklist();
            if (tabName === 'notes') {
                const plan = getDailyPlan(currentPlannerDate);
                const nEl = document.getElementById('plannerNotesTextarea');
                if (nEl) nEl.value = plan.notes || '';
            }
        }

        function getDailyPlan(dateStr) {
            if (!plannerData[dateStr]) {
                try {
                    const localSaved = localStorage.getItem(`planner_${dateStr}`);
                    if (localSaved) {
                        plannerData[dateStr] = JSON.parse(localSaved);
                    }
                } catch(e) {}
            }
            if (!plannerData[dateStr]) {
                plannerData[dateStr] = {
                    plan_date: dateStr,
                    title: `${dateStr} 데이트 계획`,
                    timetable: [],
                    packing_items: [],
                    notes: ''
                };
            }
            return plannerData[dateStr];
        }

        async function loadPlannerData(dateStr) {
            const targetDate = dateStr || currentPlannerDate;
            try {
                const res = await fetch(`/api/planner?date=${targetDate}`, { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.plan_date) {
                        plannerData[targetDate] = {
                            plan_date: data.plan_date,
                            title: data.title || `${targetDate} 데이트 계획`,
                            timetable: typeof data.timetable_json === 'string' ? JSON.parse(data.timetable_json || '[]') : (data.timetable || []),
                            packing_items: typeof data.packing_items_json === 'string' ? JSON.parse(data.packing_items_json || '[]') : (data.packing_items || []),
                            notes: data.notes || ''
                        };
                    }
                }
            } catch(e) {}

            renderPlannerView();
        }

        async function savePlannerData(dateStr) {
            const targetDate = dateStr || currentPlannerDate;
            const plan = getDailyPlan(targetDate);
            try {
                localStorage.setItem(`planner_${targetDate}`, JSON.stringify(plan));
            } catch(e) {}

            try {
                await fetch('/api/planner', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        plan_date: targetDate,
                        title: plan.title,
                        timetable_json: JSON.stringify(plan.timetable || []),
                        packing_items_json: JSON.stringify(plan.packing_items || []),
                        notes: plan.notes || ''
                    })
                });
            } catch(e) {}

            renderHomePlannerSummary();
        }

        function renderPlannerView() {
            updatePlannerDateDisplay();
            if (currentPlannerTab === 'itinerary') renderPlannerItinerary();
            if (currentPlannerTab === 'packing') renderPackingChecklist();
            if (currentPlannerTab === 'notes') {
                const plan = getDailyPlan(currentPlannerDate);
                const nEl = document.getElementById('plannerNotesTextarea');
                if (nEl) nEl.value = plan.notes || '';
            }
            renderHomePlannerSummary();
        }

        // ================= [플래너 타임라인 렌더링 & 제어] =================
        function renderPlannerItinerary() {
            const listEl = document.getElementById('itinerarySlotsList');
            const countEl = document.getElementById('itineraryCourseCount');
            const budgetEl = document.getElementById('itineraryTotalBudget');
            if (!listEl) return;

            const plan = getDailyPlan(currentPlannerDate);
            const slots = plan.timetable || [];

            slots.sort((a, b) => (a.time || '').localeCompare(b.time || ''));

            if (countEl) countEl.innerText = `총 ${slots.length}개의 데이트 코스`;

            let totalBudget = 0;
            slots.forEach(s => {
                if (s.cost) totalBudget += Number(s.cost) || 0;
            });
            if (budgetEl) budgetEl.innerText = `총 예상 비용: ${totalBudget.toLocaleString()}원 · 가계부 ❯`;

            if (slots.length === 0) {
                listEl.innerHTML = `
                    <div style="text-align: center; padding: 45px 20px; background: white; border-radius: var(--radius-md); border: 1px dashed var(--border-light); color: var(--text-muted);">
                        <i class="fa-solid fa-route" style="font-size: 2.6rem; color: var(--primary); opacity: 0.4; margin-bottom: 12px; display: block;"></i>
                        <h4 style="font-size: 1.1rem; font-weight: 800; color: var(--text-main); margin-bottom: 6px;">아직 등록된 일정 코스가 없습니다.</h4>
                        <p style="font-size: 0.88rem; margin-bottom: 16px;">시간대별로 어디에 갈지, 무엇을 할지 등록해보세요!</p>
                        <button class="btn-submit" style="width: auto; margin: 0 auto; padding: 10px 20px; font-size: 0.9rem;" onclick="openAddPlannerSlotModal()">
                            <i class="fa-solid fa-plus"></i> 첫 코스 추가하기
                        </button>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = slots.map((s, idx) => {
                const searchQ = encodeURIComponent(s.place || s.title || '');
                const mapSearchUrl = `https://map.naver.com/p/search/${searchQ}`;
                const mapDirUrl = `https://map.naver.com/p/directions/-,,-,/${searchQ}`;
                const costTxt = s.cost ? `${Number(s.cost).toLocaleString()}원` : '';

                return `
                    <div class="itinerary-slot-card ${s.done ? 'done' : ''}">
                        <div class="itinerary-time-chip">
                            <i class="fa-regular fa-clock"></i> ${s.time || '시간 미지정'}
                        </div>
                        <div class="itinerary-slot-content">
                            <div class="itinerary-slot-title">${escapeHtml(s.title || '새 일정')}</div>
                            ${s.place ? `
                                <div class="itinerary-slot-place">
                                    <i class="fa-solid fa-location-dot"></i> ${escapeHtml(s.place)}
                                </div>
                            ` : ''}
                            ${s.memo ? `<div class="itinerary-slot-memo">${escapeHtml(s.memo)}</div>` : ''}
                            
                            <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 6px;">
                                ${s.place ? `
                                    <a href="${mapSearchUrl}" target="_blank" rel="noopener noreferrer" class="itinerary-btn-naver" style="background: var(--secondary); box-shadow: 0 2px 6px rgba(127, 169, 198, 0.25);">
                                        <i class="fa-solid fa-map-location-dot"></i> 지도 보기
                                    </a>
                                    <a href="${mapDirUrl}" target="_blank" rel="noopener noreferrer" class="itinerary-btn-naver-dir" style="color: var(--secondary); border-color: var(--secondary);">
                                        <i class="fa-solid fa-route"></i> 길찾기
                                    </a>
                                    <button type="button" class="slot-mini-link-btn" onclick="setDestinationByPlaceName('${escapeHtml(s.place).replace(/'/g, "\\'")}')">🎯 목적지</button>
                                    <button type="button" class="slot-mini-link-btn" onclick="savePlannerPlaceToWishlist('${escapeHtml(s.place).replace(/'/g, "\\'")}', '${escapeHtml(s.memo || '').replace(/'/g, "\\'")}')">📍 장소저장</button>
                                ` : ''}
                                ${costTxt ? `<span style="font-size: 0.84rem; font-weight: 800; color: var(--text-muted); margin-left: 4px;">예상 ${costTxt}</span>` : ''}
                            </div>
                        </div>
                        <div class="itinerary-slot-actions">
                            <button class="icon-btn" onclick="togglePlannerSlotDone(${idx})" title="${s.done ? '미완료로 변경' : '완료 체크'}" style="width: 36px; height: 36px; ${s.done ? 'background:var(--primary); color:white;' : ''}">
                                <i class="fa-solid fa-check"></i>
                            </button>
                            <button class="icon-btn" onclick="deletePlannerSlot(${idx})" title="삭제" style="width: 36px; height: 36px; color:#FC8181;">
                                <i class="fa-solid fa-trash-can"></i>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function openAddPlannerSlotModal() {
            document.getElementById('slotTitle').value = '';
            document.getElementById('slotPlace').value = '';
            document.getElementById('slotCost').value = '';
            document.getElementById('slotMemo').value = '';
            showModal('addPlannerSlotModal');
        }

        function previewNaverSearchFromSlot() {
            const place = (document.getElementById('slotPlace')?.value || '').trim() || (document.getElementById('slotTitle')?.value || '').trim();
            openNaverSearch(place);
        }

        function submitPlannerSlot() {
            const time = document.getElementById('slotTime').value || '12:00';
            const title = document.getElementById('slotTitle').value.trim();
            const place = document.getElementById('slotPlace').value.trim();
            const cost = document.getElementById('slotCost').value.trim();
            const memo = document.getElementById('slotMemo').value.trim();

            if (!title) return showToast("일정 활동명을 입력해주세요.");

            const plan = getDailyPlan(currentPlannerDate);
            if (!plan.timetable) plan.timetable = [];
            plan.timetable.push({
                time,
                title,
                place,
                cost: cost ? Number(cost) : 0,
                memo,
                done: false
            });

            hideModal('addPlannerSlotModal');
            savePlannerData(currentPlannerDate);
            renderPlannerItinerary();
            if (typeof renderRecapDashboard === 'function') renderRecapDashboard();
            showToast(cost && Number(cost) > 0 ? "코스 등록 완료! 커플존 가계부에도 자동 반영됐어요 💳" : "새로운 데이트 코스가 등록되었습니다! ✨");
        }

        function deletePlannerSlot(idx) {
            showConfirm(() => {
                const plan = getDailyPlan(currentPlannerDate);
                if (plan.timetable && plan.timetable[idx]) {
                    plan.timetable.splice(idx, 1);
                    savePlannerData(currentPlannerDate);
                    renderPlannerItinerary();
                    if (typeof renderRecapDashboard === 'function') renderRecapDashboard();
                    showToast("일정 코스가 삭제되었습니다. (가계부 자동 반영)");
                }
            });
        }

        function togglePlannerSlotDone(idx) {
            const plan = getDailyPlan(currentPlannerDate);
            if (plan.timetable && plan.timetable[idx]) {
                plan.timetable[idx].done = !plan.timetable[idx].done;
                savePlannerData(currentPlannerDate);
                renderPlannerItinerary();
                showToast(plan.timetable[idx].done ? "코스 완료! 수고했어요 💕" : "미완료로 변경되었습니다.");
            }
        }

        // ================= [오늘 챙겨야 할 물품 메모 렌더링 & 제어] =================
        function filterPackingAssignee(assignee, btnEl) {
            currentPackingAssigneeFilter = assignee;
            document.querySelectorAll('.assignee-filter-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            renderPackingChecklist();
        }

        function renderPackingChecklist() {
            const container = document.getElementById('packingListContainer');
            const pBar = document.getElementById('packingProgressBar');
            const pTxt = document.getElementById('packingPercent');
            const sTxt = document.getElementById('packingStatsText');
            if (!container) return;

            const plan = getDailyPlan(currentPlannerDate);
            const items = plan.packing_items || [];

            const doneCount = items.filter(it => it.done).length;
            const totalCount = items.length;
            const percent = totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);

            if (pBar) pBar.style.width = `${percent}%`;
            if (pTxt) pTxt.innerText = `${percent}%`;
            if (sTxt) sTxt.innerText = `${doneCount}개 준비완료 / 총 ${totalCount}개`;

            if (items.length === 0) {
                container.innerHTML = `
                    <div style="text-align: center; padding: 45px 20px; background: white; border-radius: var(--radius-md); border: 1px dashed var(--border-light); color: var(--text-muted);">
                        <i class="fa-solid fa-suitcase-rolling" style="font-size: 2.6rem; color: var(--primary); opacity: 0.4; margin-bottom: 12px; display: block;"></i>
                        <h4 style="font-size: 1.1rem; font-weight: 800; color: var(--text-main); margin-bottom: 6px;">아직 등록된 챙길 물품이 없습니다.</h4>
                        <p style="font-size: 0.88rem; margin-bottom: 16px;">상단의 '물품 추가' 버튼을 눌러 오늘 챙겨야 할 소지품을 등록해보세요!</p>
                        <button class="btn-submit" style="width: auto; margin: 0 auto; padding: 10px 20px; font-size: 0.9rem;" onclick="openAddPackingItemModal()">
                            <i class="fa-solid fa-plus"></i> 물품 추가하기
                        </button>
                    </div>
                `;
                return;
            }

            let filtered = items;
            if (currentPackingAssigneeFilter !== '전체') {
                filtered = items.filter(it => it.assignee === currentPackingAssigneeFilter);
            }

            const categories = [
                { key: '필수소지품', title: '📱 필수 소지품' },
                { key: '의류코디', title: '👗 의류 & 코디' },
                { key: '뷰티위생', title: '💄 뷰티 & 위생' },
                { key: '데이트소품', title: '📸 데이트 소품' },
                { key: '서프라이즈', title: '🎁 서프라이즈 & 특별 준비물' },
                { key: '기타', title: '✨ 기타 소지품' }
            ];

            let html = '';
            categories.forEach(cat => {
                const groupItems = filtered.map((it, originalIdx) => ({ it, originalIdx })).filter(x => (x.it.category || '기타') === cat.key);
                if (groupItems.length === 0) return;

                html += `
                    <div class="packing-group-card">
                        <div class="packing-group-title">
                            <span>${cat.title}</span>
                            <span style="font-size: 0.82rem; color: var(--primary); font-weight: 800;">${groupItems.filter(x => x.it.done).length}/${groupItems.length}</span>
                        </div>
                        <div class="packing-items-list">
                            ${groupItems.map(({ it, originalIdx }) => {
                                let tagClass = 'tag-together';
                                let tagText = '💖 함께';
                                if (it.assignee === '효니') { tagClass = 'tag-hyoni'; tagText = '👦 효니'; }
                                if (it.assignee === '히니') { tagClass = 'tag-hini'; tagText = '👧 히니'; }

                                return `
                                    <div class="packing-item-row ${it.done ? 'done' : ''}">
                                        <div class="packing-item-left" onclick="togglePackingItemDone(${originalIdx})">
                                            <div class="packing-check-box">
                                                ${it.done ? '<i class="fa-solid fa-check"></i>' : ''}
                                            </div>
                                            <span class="packing-item-text">${escapeHtml(it.name)}</span>
                                            <span class="packing-assignee-tag ${tagClass}">${tagText}</span>
                                            ${it.memo ? `<span style="font-size: 0.8rem; color: var(--text-muted); margin-left: 6px;">(${escapeHtml(it.memo)})</span>` : ''}
                                        </div>
                                        <button class="bucket-del-btn" onclick="deletePackingItem(${originalIdx})" title="삭제">
                                            <i class="fa-regular fa-trash-can"></i>
                                        </button>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            });

            if (!html) {
                html = `<div style="text-align: center; color: var(--text-muted); padding: 30px;">'${currentPackingAssigneeFilter}' 담당으로 등록된 챙길 물품이 없습니다.</div>`;
            }

            container.innerHTML = html;
        }

        function openAddPackingItemModal() {
            document.getElementById('packingNameInput').value = '';
            document.getElementById('packingMemoInput').value = '';
            setPackingAssignee('함께');
            showModal('addPackingItemModal');
        }

        function setPackingAssignee(val) {
            document.getElementById('packingAssigneeInput').value = val;
            const bTogether = document.getElementById('packAssigneeTogether');
            const bHyoni = document.getElementById('packAssigneeHyoni');
            const bHini = document.getElementById('packAssigneeHini');

            if (bTogether) {
                bTogether.style.background = val === '함께' ? 'var(--primary-light)' : '#F8FAFD';
                bTogether.style.borderColor = val === '함께' ? 'var(--primary)' : 'var(--border-light)';
                bTogether.style.color = val === '함께' ? 'var(--primary)' : 'inherit';
            }
            if (bHyoni) {
                bHyoni.style.background = val === '효니' ? '#EBF8FF' : '#F8FAFD';
                bHyoni.style.borderColor = val === '효니' ? '#3182CE' : 'var(--border-light)';
                bHyoni.style.color = val === '효니' ? '#2B6CB0' : 'inherit';
            }
            if (bHini) {
                bHini.style.background = val === '히니' ? '#FFF5F7' : '#F8FAFD';
                bHini.style.borderColor = val === '히니' ? '#D53F8C' : 'var(--border-light)';
                bHini.style.color = val === '히니' ? '#D53F8C' : 'inherit';
            }
        }

        function submitPackingItem() {
            const name = document.getElementById('packingNameInput').value.trim();
            const category = document.getElementById('packingCategorySelect').value || '기타';
            const assignee = document.getElementById('packingAssigneeInput').value || '함께';
            const memo = document.getElementById('packingMemoInput').value.trim();

            if (!name) return showToast("챙길 물품 이름을 입력해주세요.");

            const plan = getDailyPlan(currentPlannerDate);
            if (!plan.packing_items) plan.packing_items = [];
            plan.packing_items.push({
                name,
                category,
                assignee,
                memo,
                done: false
            });

            hideModal('addPackingItemModal');
            savePlannerData(currentPlannerDate);
            renderPackingChecklist();
            showToast("챙길 물품이 등록되었습니다! 🎒");
        }

        function togglePackingItemDone(idx) {
            const plan = getDailyPlan(currentPlannerDate);
            if (plan.packing_items && plan.packing_items[idx]) {
                plan.packing_items[idx].done = !plan.packing_items[idx].done;
                savePlannerData(currentPlannerDate);
                renderPackingChecklist();
                if (plan.packing_items[idx].done) {
                    showToast("준비물 챙김 완료! 꼼꼼해요 ✨");
                }
            }
        }

        function deletePackingItem(idx) {
            showConfirm(() => {
                const plan = getDailyPlan(currentPlannerDate);
                if (plan.packing_items && plan.packing_items[idx]) {
                    plan.packing_items.splice(idx, 1);
                    savePlannerData(currentPlannerDate);
                    renderPackingChecklist();
                    showToast("물품이 삭제되었습니다.");
                }
            });
        }

        function savePlannerNotesSilently() {
            const nEl = document.getElementById('plannerNotesTextarea');
            if (!nEl || !currentPlannerDate) return;
            const plan = getDailyPlan(currentPlannerDate);
            plan.notes = nEl.value;
            try {
                localStorage.setItem(`planner_${currentPlannerDate}`, JSON.stringify(plan));
            } catch(e) {}
        }

        function savePlannerNotes() {
            savePlannerNotesSilently();
            savePlannerData(currentPlannerDate);
            showToast("오늘의 데이트 메모가 저장되었습니다 ✍️");
        }

        function renderHomePlannerSummary() {
            const wrap = document.getElementById('homePlannerSummaryWrap');
            if (!wrap) return;

            const todayStr = getFormattedDate(new Date());
            const plan = getDailyPlan(todayStr);
            const slots = plan.timetable || [];
            const packing = plan.packing_items || [];
            const packDone = packing.filter(p => p.done).length;
            const packPercent = packing.length === 0 ? 0 : Math.round((packDone / packing.length) * 100);

            wrap.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; background: #F8FAFD; padding: 12px 16px; border-radius: var(--radius-sm); border: 1px solid var(--border-light);">
                    <div>
                        <span style="font-size: 0.84rem; font-weight: 800; color: var(--primary);">오늘의 데이트 코스</span>
                        <div style="font-size: 1.05rem; font-weight: 800; color: var(--text-main); margin-top: 2px;">
                            ${slots.length > 0 ? `${slots.length}개 일정 계획됨` : '등록된 일정 없음'}
                        </div>
                    </div>
                    <span style="font-size: 0.88rem; color: var(--text-muted); font-weight: 700;">
                        ${slots.length > 0 && slots[0].title ? slots[0].title : ''}
                    </span>
                </div>
                <div style="background: #F8FAFD; padding: 12px 16px; border-radius: var(--radius-sm); border: 1px solid var(--border-light);">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 0.84rem; font-weight: 800;">
                        <span style="color: var(--secondary);">🎒 오늘 챙길 물품 진행률</span>
                        <span>${packDone}/${packing.length} (${packPercent}%)</span>
                    </div>
                    <div style="background: #E2E8F0; height: 8px; border-radius: var(--radius-full); overflow: hidden;">
                        <div style="width: ${packPercent}%; height: 100%; background: linear-gradient(90deg, var(--primary), var(--secondary)); border-radius: var(--radius-full);"></div>
                    </div>
                </div>
            `;
        }

        // ==========================================================================
        // [21. 데이트 장소 & 지도 위시리스트 비즈니스 로직]
        // ==========================================================================
        let placesData = [];
        let currentPlaceCatFilter = '전체';
        let currentPlaceStatusFilter = 'all';

        async function loadPlacesData() {
            try {
                const res = await fetch('/api/places', { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data)) {
                        placesData = data;
                    }
                }
            } catch(e) {}

            if (!placesData || placesData.length === 0) {
                try {
                    const local = JSON.parse(localStorage.getItem('couple_places') || '[]');
                    if (Array.isArray(local)) placesData = local;
                } catch(e) {
                    placesData = [];
                }
            }

            renderPlacesList();
            renderHomePlacesSummary();
        }

        function savePlacesLocal() {
            try {
                localStorage.setItem('couple_places', JSON.stringify(placesData));
            } catch(e) {}
        }

        function setPlaceUnifiedStatus(status, btnEl) {
            currentPlaceStatusFilter = status || 'all';
            document.querySelectorAll('.places-unified-tabs .place-status-tab').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            renderPlacesList();
        }

        function setPlaceCategoryFilter(cat, btnEl) {
            currentPlaceCatFilter = cat;
            document.querySelectorAll('#placesSubcatStrip .place-sub-chip').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            renderPlacesList();
        }

        function setPlaceStatusFilter(status, btnEl) {
            currentPlaceStatusFilter = currentPlaceStatusFilter === status ? 'all' : status;
            document.querySelectorAll('.places-filter-bar .place-cat-chip').forEach(b => {
                if (b.innerText.includes('가고') || b.innerText.includes('다녀')) {
                    b.classList.remove('active');
                }
            });
            if (currentPlaceStatusFilter !== 'all' && btnEl) {
                btnEl.classList.add('active');
            }
            renderPlacesList();
        }

        function searchNaverDirectly() {
            const q = document.getElementById('naverSearchQuery').value.trim();
            if (!q) return showToast("검색할 장소명을 입력해주세요.");
            openNaverSearch(q);
        }

        function openNaverSearch(query) {
            const q = String(query || '').trim();
            const url = q ? `https://map.naver.com/p/search/${encodeURIComponent(q)}` : 'https://map.naver.com/';
            window.open(url, '_blank', 'noopener');
        }

        function openNaverDirections(dest) {
            if (!dest) return;
            const url = `https://map.naver.com/p/directions/-,,-,/${encodeURIComponent(dest)}`;
            window.open(url, '_blank');
        }

        function renderPlacesList() {
            if (typeof renderPlaceSubcatUI === 'function' && !document.querySelector('#placesSubcatStrip .place-sub-chip')) renderPlaceSubcatUI();
            const grid = document.getElementById('placesCardsGrid');
            if (!grid) return;

            let filtered = placesData;
            if (currentPlaceCatFilter !== '전체') {
                filtered = filtered.filter(p => {
                    const pc = String(p.category || '기타');
                    return pc === currentPlaceCatFilter || pc.includes(currentPlaceCatFilter) || currentPlaceCatFilter.includes(pc);
                });
            }
            if (currentPlaceStatusFilter === 'wish') {
                filtered = filtered.filter(p => !p.visited);
            } else if (currentPlaceStatusFilter === 'visited') {
                filtered = filtered.filter(p => p.visited);
            }

            if (filtered.length === 0) {
                grid.innerHTML = `
                    <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; background: white; border-radius: var(--radius-md); border: 1px dashed var(--border-light); color: var(--text-muted);">
                        <i class="fa-solid fa-map-location-dot" style="font-size: 2.8rem; color: var(--secondary); opacity: 0.4; margin-bottom: 12px; display: block;"></i>
                        <h4 style="font-size: 1.15rem; font-weight: 800; color: var(--text-main); margin-bottom: 6px;">등록된 장소가 없습니다.</h4>
                        <p style="font-size: 0.88rem; margin-bottom: 16px;">장소를 추가해 보세요.</p>
                        <button class="btn-submit" style="width: auto; margin: 0 auto; padding: 10px 22px; font-size: 0.92rem;" onclick="openAddPlaceModal()">
                            <i class="fa-solid fa-plus"></i> 새 장소 추가하기
                        </button>
                    </div>
                `;
                return;
            }

            grid.innerHTML = filtered.map(p => {
                const parsedNote = (typeof extractPlaceCoordsMeta === 'function') ? extractPlaceCoordsMeta(p.notes || '') : { text: p.notes || '', lat: null, lng: null };
                const pLat = Number.isFinite(Number(p.lat)) ? Number(p.lat) : parsedNote.lat;
                const pLng = Number.isFinite(Number(p.lng)) ? Number(p.lng) : parsedNote.lng;
                const hasCoords = Number.isFinite(pLat) && Number.isFinite(pLng);
                const searchQ = encodeURIComponent(p.address || p.name || '');
                const mapSearchUrl = p.naver_map_url || (hasCoords ? `https://map.naver.com/v5/?c=${pLng},${pLat},16,0,0,0,dh` : `https://map.naver.com/p/search/${searchQ}`);
                const myC = _myLastCoords;
                const mapDirUrl = (hasCoords && myC && Number.isFinite(myC.lat))
                    ? `https://map.naver.com/p/directions/${myC.lng},${myC.lat},${encodeURIComponent('내 위치')}/${pLng},${pLat},${encodeURIComponent(p.name)}/-/car`
                    : (hasCoords ? `https://map.naver.com/p/directions/-,,-,/${pLng},${pLat},${encodeURIComponent(p.name)}/-/car` : `https://map.naver.com/p/directions/-,,-,/${encodeURIComponent(p.address || p.name)}`);

                let distBadgeHtml = '';
                if (hasCoords && myC && Number.isFinite(myC.lat)) {
                    const dm = calcDistMeters(myC.lat, myC.lng, pLat, pLng);
                    const walkMin = Math.max(1, Math.round(dm * 1.28 / 70));
                    const carMin = Math.max(2, Math.round((dm * 1.32 / 1000) / 22 * 60 + 2));
                    distBadgeHtml = `<div class="place-dist-badge">📍 내 위치에서 ${formatDistKo(dm)} · 🚶${walkMin}분 · 🚗${carMin}분</div>`;
                }

                const safeName = escapeHtml(p.name).replace(/'/g, "\\'");
                const safeQuery = escapeHtml(p.address || p.name).replace(/'/g, "\\'");
                const destClick = hasCoords
                    ? `selectSearchedDestination('${safeName}', ${pLat}, ${pLng})`
                    : `setDestinationByPlaceName('${safeQuery}', '${safeName}')`;

                return `
                    <div class="place-card">
                        <div>
                            <div class="place-card-top">
                                <span class="place-cat-badge">${escapeHtml(p.category || '맛집')}</span>
                                <span class="place-visited-chip ${p.visited ? 'visited' : 'wish'}" onclick="togglePlaceVisited(${p.id})">
                                    ${p.visited ? '💖 다녀왔어요!' : '🤍 가고 싶어요'}
                                </span>
                            </div>
                            <h3 class="place-name">${escapeHtml(p.name)}</h3>
                            ${p.address ? `<div class="place-address"><i class="fa-solid fa-location-dot" style="color: var(--secondary);"></i> ${escapeHtml(p.address)}</div>` : ''}
                            ${distBadgeHtml}
                            ${parsedNote.text ? `<div class="place-notes-box">${escapeHtml(parsedNote.text)}</div>` : ''}
                        </div>
                        <div>
                            <div class="place-naver-actions">
                                <a href="${mapSearchUrl}" target="_blank" rel="noopener noreferrer" class="btn-naver-link" style="background: var(--secondary);">
                                    <i class="fa-solid fa-map-location-dot"></i> 네이버 지도
                                </a>
                                <a href="${mapDirUrl}" target="_blank" rel="noopener noreferrer" class="btn-naver-dir-link" style="color: var(--secondary); border-color: var(--secondary);">
                                    <i class="fa-solid fa-route"></i> 네이버 길찾기
                                </a>
                            </div>
                            <div style="display: flex; gap: 6px;">
                                <button type="button" class="btn-add-to-plan" style="flex:1;" onclick="addPlaceToItinerary(${p.id})">
                                    <i class="fa-solid fa-calendar-plus"></i> 플래너 추가
                                </button>
                                <button type="button" class="slot-mini-link-btn" style="padding:0 11px; white-space:nowrap;" onclick="${destClick}" title="실시간 GPS 목적지로 지정">
                                    🎯 목적지
                                </button>
                                <button type="button" class="icon-btn edit-mode-only-inline" onclick="deletePlace(${p.id})" title="삭제" style="width: 38px; height: 38px; color: #FC8181; flex-shrink: 0;">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function openAddPlaceModal() {
            document.getElementById('placeNameInput').value = '';
            document.getElementById('placeAddressInput').value = '';
            document.getElementById('placeNaverUrlInput').value = '';
            document.getElementById('placeNotesInput').value = '';
            clearAddPlaceCoords();
            if (typeof renderPlaceSubcatUI === 'function') renderPlaceSubcatUI();
            const cats = (typeof getPlaceSubcategories === 'function') ? getPlaceSubcategories() : ['맛집'];
            const firstChip = document.querySelector('#placeModalSubchips .place-sub-chip');
            selectNewPlaceSubcat(cats[0] || '기타', firstChip);
            showModal('addPlaceModal');
        }

        function previewNaverSearchFromPlaceModal() {
            const addr = (document.getElementById('placeAddressInput')?.value || '').trim();
            const name = (document.getElementById('placeNameInput')?.value || '').trim();
            openNaverSearch(addr || name);
        }

        async function submitPlace() {
            const name = document.getElementById('placeNameInput').value.trim();
            const category = document.getElementById('placeCategorySelect').value || '맛집';
            const address = document.getElementById('placeAddressInput').value.trim();
            let naverUrl = document.getElementById('placeNaverUrlInput').value.trim();
            let notes = document.getElementById('placeNotesInput').value.trim();
            const pLat = Number(document.getElementById('placeLatInput')?.value);
            const pLng = Number(document.getElementById('placeLngInput')?.value);
            if (Number.isFinite(pLat) && Number.isFinite(pLng) && (pLat !== 0 || pLng !== 0)) {
                notes = `${notes}\n<!--place_coords:${pLat.toFixed(6)},${pLng.toFixed(6)}-->`.trim();
            }

            if (!name) return showToast("장소 또는 하고 싶은 일의 이름을 입력해주세요.");

            if (!naverUrl) {
                naverUrl = `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
            }

            const newPlace = {
                id: Date.now(),
                name,
                category,
                address,
                naver_map_url: naverUrl,
                notes,
                author: user ? user.fullName : '우리',
                visited: 0,
                rating: 5,
                created_at: new Date().toISOString()
            };

            placesData.unshift(newPlace);
            savePlacesLocal();
            hideModal('addPlaceModal');
            renderPlacesList();
            renderHomePlacesSummary();

            try {
                await fetch('/api/places', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(newPlace)
                });
            } catch(e) {}

            showToast("새로운 데이트 스팟이 저장되었습니다! 🗺️");
        }

        async function togglePlaceVisited(id) {
            const target = placesData.find(p => p.id === id);
            if (!target) return;
            target.visited = target.visited ? 0 : 1;
            savePlacesLocal();
            renderPlacesList();

            try {
                await fetch('/api/places', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id, toggleVisited: true, visited: target.visited })
                });
            } catch(e) {}

            showToast(target.visited ? "다녀온 장소로 체크되었습니다! 💖" : "가고 싶은 위시리스트로 변경되었습니다 🤍");
        }

        function deletePlace(id) {
            showConfirm(async () => {
                placesData = placesData.filter(p => p.id !== id);
                savePlacesLocal();
                renderPlacesList();
                renderHomePlacesSummary();

                try {
                    await fetch('/api/places', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id })
                    });
                } catch(e) {}
                showToast("장소가 삭제되었습니다.");
            });
        }

        function addPlaceToItinerary(placeId) {
            const p = placesData.find(x => x.id === placeId);
            if (!p) return;

            const plan = getDailyPlan(currentPlannerDate);
            if (!plan.timetable) plan.timetable = [];

            let timeStr = '14:00';
            if (plan.timetable.length > 0) {
                const last = plan.timetable[plan.timetable.length - 1];
                if (last && last.time) {
                    const [h, m] = last.time.split(':');
                    const nextH = Math.min(23, Number(h) + 2);
                    timeStr = `${String(nextH).padStart(2, '0')}:${m}`;
                }
            }

            plan.timetable.push({
                time: timeStr,
                title: `${p.name} 방문`,
                place: p.name,
                cost: 0,
                memo: p.notes || '',
                done: false
            });

            savePlannerData(currentPlannerDate);
            showToast(`'${p.name}' 장소가 오늘 데이트 일정에 추가되었습니다! 📅`);
            showInteractiveToast({
                icon: 'fa-solid fa-route',
                title: '일정에 코스가 추가되었습니다 ✨',
                desc: `${formatDateKoreanWithDay(currentPlannerDate)} 타임라인을 확인해보세요.`,
                actionText: '플래너 보기 ❯',
                onClick: () => switchView('planner', document.querySelectorAll('.nav-item')[2])
            });
        }

        function renderHomePlacesSummary() {
            const wrap = document.getElementById('homePlacesSummaryWrap');
            if (!wrap) return;

            const wishes = placesData.filter(p => !p.visited).slice(0, 2);
            if (wishes.length === 0) {
                wrap.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">가고 싶은 장소를 등록해보세요! 🗺️</div>`;
                return;
            }

            wrap.innerHTML = wishes.map(p => `
                <div style="display: flex; justify-content: space-between; align-items: center; background: #F8FAFD; padding: 10px 14px; border-radius: var(--radius-sm); border: 1px solid var(--border-light);">
                    <div>
                        <span style="font-size: 0.76rem; font-weight: 800; color: var(--primary);">${p.category || '핫플'}</span>
                        <div style="font-size: 0.98rem; font-weight: 800; color: var(--text-main);">${p.name}</div>
                    </div>
                    <a href="${p.naver_map_url || `https://map.naver.com/p/search/${encodeURIComponent(p.name)}`}" target="_blank" rel="noopener noreferrer" style="background: var(--secondary); color: white; padding: 5px 10px; border-radius: var(--radius-full); font-size: 0.76rem; font-weight: 800; text-decoration: none;">
                        지도보기
                    </a>
                </div>
            `).join('');
        }

        // ==========================================================================
        // [22. 커플 문답 및 추가 질문 비즈니스 로직]
        // ==========================================================================
        let questionsData = [];
        let currentQaTab = '전체';
        let currentCoupleTab = 'qa';

        async function loadQuestionsData() {
            try {
                const res = await fetch('/api/questions', { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data)) {
                        questionsData = data;
                    }
                }
            } catch(e) {}

            if (!questionsData || questionsData.length === 0) {
                try {
                    const local = JSON.parse(localStorage.getItem('couple_questions') || '[]');
                    if (Array.isArray(local)) questionsData = local;
                } catch(e) {
                    questionsData = [];
                }
            }

            renderQuestionsList();
            renderHomeQaSummary();
        }

        function saveQuestionsLocal() {
            try {
                localStorage.setItem('couple_questions', JSON.stringify(questionsData));
            } catch(e) {}
        }

        function switchCoupleTab(tabName, btnEl) {
            currentCoupleTab = tabName;
            document.querySelectorAll('#view-couple .planner-tab-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) {
                btnEl.classList.add('active');
            } else {
                const mapId = { qa: 'coupleTabBtnQa', coupons: 'coupleTabBtnCoupons', capsules: 'coupleTabBtnCapsules', recap: 'coupleTabBtnRecap', roulette: 'coupleTabBtnRoulette' };
                const targetBtn = document.getElementById(mapId[tabName]);
                if (targetBtn) targetBtn.classList.add('active');
            }

            const sections = {
                qa: document.getElementById('coupleSectionQa'),
                coupons: document.getElementById('coupleSectionCoupons'),
                capsules: document.getElementById('coupleSectionCapsules'),
                recap: document.getElementById('coupleSectionRecap'),
                roulette: document.getElementById('coupleSectionRoulette'),
            };
            Object.entries(sections).forEach(([k, el]) => {
                if (el) el.style.display = (k === tabName) ? 'block' : 'none';
            });

            if (tabName === 'qa') renderQuestionsList();
            if (tabName === 'coupons') renderCouponsList();
            if (tabName === 'capsules') loadCapsulesData();
            if (tabName === 'recap') renderRecapDashboard();
        }

        function renderCoupleView() {
            if (currentCoupleTab === 'qa') renderQuestionsList();
            if (currentCoupleTab === 'coupons') renderCouponsList();
            if (currentCoupleTab === 'capsules') loadCapsulesData();
            if (currentCoupleTab === 'recap') renderRecapDashboard();
        }

        function filterQuestionsTab(type, btnEl) {
            currentQaTab = type;
            document.querySelectorAll('.qa-filter-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            renderQuestionsList();
        }

        function renderQuestionsList() {
            const listEl = document.getElementById('questionsCardsList');
            if (!listEl) return;

            const isBoyfriend = user && (user.fullName === '효니' || user.fullName.includes('효'));
            const myKey = isBoyfriend ? 'answer_hyoni' : 'answer_hini';

            let filtered = questionsData;
            if (currentQaTab === '미답변') {
                filtered = filtered.filter(q => !q[myKey]);
            } else if (currentQaTab === '완료') {
                filtered = filtered.filter(q => q.answer_hyoni && q.answer_hini);
            }

            if (filtered.length === 0) {
                listEl.innerHTML = `
                    <div style="text-align: center; padding: 45px 20px; background: white; border-radius: var(--radius-md); border: 1px dashed var(--border-light); color: var(--text-muted);">
                        <i class="fa-regular fa-comments" style="font-size: 2.6rem; color: var(--primary); opacity: 0.4; margin-bottom: 12px; display: block;"></i>
                        <h4 style="font-size: 1.15rem; font-weight: 800; color: var(--text-main); margin-bottom: 6px;">아직 등록된 질문이 없습니다.</h4>
                        <p style="font-size: 0.88rem; margin-bottom: 16px;">상단의 '새로운 질문 추가하기' 버튼을 눌러 둘만의 질문을 직접 등록해보세요!</p>
                        <button class="btn-submit" style="width: auto; margin: 0 auto; padding: 10px 22px; font-size: 0.92rem;" onclick="openAddQuestionModal()">
                            <i class="fa-solid fa-plus-circle"></i> 질문 추가하기
                        </button>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = filtered.map(q => {
                const hyoniTime = formatPostDetailTime('', q.answered_at_hyoni);
                const hiniTime = formatPostDetailTime('', q.answered_at_hini);

                return `
                    <div class="qa-card">
                        <div class="qa-card-meta">
                            <span class="qa-cat-chip">${escapeHtml(q.category || '일상')}</span>
                            <div style="display: flex; gap: 8px; align-items: center;">
                                <span style="font-size: 0.8rem; color: var(--text-muted); font-weight: 700;">등록: ${q.created_by || '우리'}</span>
                                <button class="btn-close edit-mode-only-inline" onclick="deleteQuestion(${q.id})" title="질문 삭제" style="color: #FC8181; font-size: 1.1rem; width: 28px; height: 28px;">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                        </div>
                        <h3 class="qa-title">Q. ${escapeHtml(q.question)}</h3>

                        <div class="qa-answers-grid">
                            <!-- 효니 답변 -->
                            <div class="qa-answer-box hyoni">
                                <div>
                                    <div class="qa-ans-header">
                                        <span class="qa-ans-name hyoni"><i class="fa-solid fa-mars"></i> 효니</span>
                                        ${hyoniTime ? `<span class="qa-ans-time">${hyoniTime}</span>` : ''}
                                    </div>
                                    ${q.answer_hyoni ? `
                                        <div class="qa-ans-content">${escapeHtml(q.answer_hyoni)}</div>
                                    ` : `
                                        <div class="qa-ans-empty">아직 답변을 기다리고 있어요... 💭</div>
                                    `}
                                </div>
                                ${isBoyfriend ? `
                                    <button class="btn-submit" style="padding: 8px 14px; font-size: 0.85rem; background: #3182CE; margin-top: 10px;" onclick="openAnswerQuestionModal(${q.id})">
                                        <i class="fa-solid fa-pen"></i> ${q.answer_hyoni ? '답변 수정하기' : '내 답변 남기기'}
                                    </button>
                                ` : ''}
                            </div>

                            <!-- 히니 답변 -->
                            <div class="qa-answer-box hini">
                                <div>
                                    <div class="qa-ans-header">
                                        <span class="qa-ans-name hini"><i class="fa-solid fa-venus"></i> 히니</span>
                                        ${hiniTime ? `<span class="qa-ans-time">${hiniTime}</span>` : ''}
                                    </div>
                                    ${q.answer_hini ? `
                                        <div class="qa-ans-content">${escapeHtml(q.answer_hini)}</div>
                                    ` : `
                                        <div class="qa-ans-empty">아직 답변을 기다리고 있어요... 💭</div>
                                    `}
                                </div>
                                ${!isBoyfriend ? `
                                    <button class="btn-submit" style="padding: 8px 14px; font-size: 0.85rem; background: #D53F8C; margin-top: 10px;" onclick="openAnswerQuestionModal(${q.id})">
                                        <i class="fa-solid fa-pen"></i> ${q.answer_hini ? '답변 수정하기' : '내 답변 남기기'}
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function openAddQuestionModal() {
            document.getElementById('newQuestionTextInput').value = '';
            showModal('addQuestionModal');
        }

        async function submitAddQuestion() {
            const question = document.getElementById('newQuestionTextInput').value.trim();
            const category = document.getElementById('newQuestionCategory').value || '일상';

            if (!question) return showToast("질문 내용을 입력해주세요.");

            const newQ = {
                id: Date.now(),
                question,
                category,
                created_by: user ? user.fullName : '우리',
                answer_hyoni: '',
                answer_hini: '',
                answered_at_hyoni: '',
                answered_at_hini: '',
                created_at: new Date().toISOString()
            };

            questionsData.unshift(newQ);
            saveQuestionsLocal();
            hideModal('addQuestionModal');
            renderQuestionsList();
            renderHomeQaSummary();

            try {
                await fetch('/api/questions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(newQ)
                });
            } catch(e) {}

            showToast("새로운 커플 질문이 등록되었습니다! 💖");
        }

        function openAnswerQuestionModal(qId) {
            const q = questionsData.find(item => item.id === qId);
            if (!q) return;

            document.getElementById('answerQuestionId').value = q.id;
            document.getElementById('answerQuestionCatBadge').innerText = q.category || '일상';
            document.getElementById('answerQuestionTitleText').innerText = `Q. ${q.question}`;

            const isBoyfriend = user && (user.fullName === '효니' || user.fullName.includes('효'));
            document.getElementById('answerAuthorLabel').innerText = isBoyfriend ? '효니의 답변' : '히니의 답변';

            const currentAns = isBoyfriend ? (q.answer_hyoni || '') : (q.answer_hini || '');
            document.getElementById('answerContentTextarea').value = currentAns;

            showModal('answerQuestionModal');
        }

        async function submitAnswerQuestion() {
            const qId = parseInt(document.getElementById('answerQuestionId').value, 10);
            const answer = document.getElementById('answerContentTextarea').value.trim();
            if (!answer) return showToast("답변 내용을 입력해주세요.");

            const q = questionsData.find(item => item.id === qId);
            if (!q) return;

            const isBoyfriend = user && (user.fullName === '효니' || user.fullName.includes('효'));
            const nowIso = new Date().toISOString();

            if (isBoyfriend) {
                q.answer_hyoni = answer;
                q.answered_at_hyoni = nowIso;
            } else {
                q.answer_hini = answer;
                q.answered_at_hini = nowIso;
            }

            saveQuestionsLocal();
            hideModal('answerQuestionModal');
            renderQuestionsList();
            renderHomeQaSummary();

            try {
                await fetch('/api/questions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'answer',
                        id: qId,
                        author: isBoyfriend ? '효니' : '히니',
                        answer
                    })
                });
            } catch(e) {}

            showToast("소중한 답변이 등록되었습니다! 💕");
        }

        function deleteQuestion(qId) {
            showConfirm(async () => {
                questionsData = questionsData.filter(q => q.id !== qId);
                saveQuestionsLocal();
                renderQuestionsList();
                renderHomeQaSummary();

                try {
                    await fetch('/api/questions', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: qId })
                    });
                } catch(e) {}
                showToast("질문이 삭제되었습니다.");
            });
        }

        function renderHomeQaSummary() {
            const box = document.getElementById('homeQaSummaryBox');
            if (!box) return;

            const isBoyfriend = user && (user.fullName === '효니' || user.fullName.includes('효'));
            const myKey = isBoyfriend ? 'answer_hyoni' : 'answer_hini';
            const unanswered = questionsData.find(q => !q[myKey]) || questionsData[0];

            if (!unanswered) {
                box.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <span class="qa-cat-chip" style="font-size:0.75rem;">커플 Q&A</span>
                    </div>
                    <p style="color:var(--text-muted); font-size:0.9rem; margin-bottom:12px;">등록된 질문이 없습니다. 둘만의 질문을 등록해보세요!</p>
                    <button class="btn-submit" style="padding:9px 16px; font-size:0.88rem; width:100%;" onclick="switchView('couple', document.querySelectorAll('.nav-item')[4]); openAddQuestionModal();">
                        <i class="fa-solid fa-plus-circle"></i> 새 질문 등록하기
                    </button>
                `;
                return;
            }

            box.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <span class="qa-cat-chip" style="font-size:0.75rem;">${unanswered.category || '오늘의 질문'}</span>
                    <span style="font-size:0.8rem; color:var(--text-muted); font-weight:700;">커플 Q&A</span>
                </div>
                <h4 style="font-size:1.05rem; font-weight:800; color:var(--text-main); margin-bottom:12px; line-height:1.45;">Q. ${unanswered.question}</h4>
                <button class="btn-submit" style="padding:9px 16px; font-size:0.88rem; width:100%;" onclick="switchView('couple', document.querySelectorAll('.nav-item')[4]); openAnswerQuestionModal(${unanswered.id});">
                    <i class="fa-solid fa-pen-nib"></i> ${unanswered[myKey] ? '내 답변 확인/수정' : '지금 답변 남기러 가기 💕'}
                </button>
            `;
        }

        // ==========================================================================
        // [23. 사랑의 커플 쿠폰북 비즈니스 로직]
        // ==========================================================================
        let couponsData = [];

        async function loadCouponsData() {
            try {
                const res = await fetch('/api/coupons', { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data)) {
                        couponsData = data;
                    }
                }
            } catch(e) {}

            if (!couponsData || couponsData.length === 0) {
                try {
                    const local = JSON.parse(localStorage.getItem('couple_coupons') || '[]');
                    if (Array.isArray(local)) couponsData = local;
                } catch(e) {
                    couponsData = [];
                }
            }

            renderCouponsList();
            renderHomeCouponSummary();
        }

        function saveCouponsLocal() {
            try {
                localStorage.setItem('couple_coupons', JSON.stringify(couponsData));
            } catch(e) {}
        }

        function renderCouponsList() {
            const grid = document.getElementById('couponsCardsGrid');
            if (!grid) return;

            if (couponsData.length === 0) {
                grid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; color: var(--text-muted); padding: 40px 0;">아직 발행된 쿠폰이 없습니다. 연인에게 사랑의 쿠폰을 선물해보세요! 🎟️</div>`;
                return;
            }

            grid.innerHTML = couponsData.map(c => {
                const isUsed = c.status === 'used';
                const usedTime = formatPostDetailTime('', c.used_at);

                return `
                    <div class="coupon-card ${isUsed ? 'used' : ''}">
                        ${isUsed ? `<div class="coupon-stamp">USED · 사용완료</div>` : ''}
                        <div>
                            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                                <span style="font-size: 0.78rem; font-weight: 800; background: var(--primary-light); color: var(--primary-dark); padding: 3px 8px; border-radius: var(--radius-full);">
                                    ${c.issuer} ➔ ${c.receiver}
                                </span>
                                <button class="btn-close edit-mode-only-inline" onclick="deleteCoupon(${c.id})" title="쿠폰 삭제" style="color: #FC8181; font-size: 1.05rem; width: 26px; height: 26px;">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                            <h3 class="coupon-title">${escapeHtml(c.title)}</h3>
                            <p class="coupon-desc">${escapeHtml(c.description)}</p>
                        </div>
                        <div class="coupon-footer">
                            <span style="font-size: 0.8rem; color: var(--text-muted); font-weight: 700;">
                                ${isUsed ? `사용일: ${usedTime}` : '유효기간: 평생 💖'}
                            </span>
                            ${!isUsed ? `
                                <button class="btn-submit" style="width: auto; padding: 7px 16px; font-size: 0.84rem; background: var(--primary);" onclick="useCoupon(${c.id})">
                                    <i class="fa-solid fa-stamp"></i> 쿠폰 사용하기
                                </button>
                            ` : `
                                <span style="font-size: 0.85rem; font-weight: 800; color: #E53E3E;">사용 완료 ✨</span>
                            `}
                        </div>
                    </div>
                `;
            }).join('');
        }

        function openAddCouponModal() {
            document.getElementById('couponTitleInput').value = '';
            document.getElementById('couponDescInput').value = '';
            showModal('addCouponModal');
        }

        async function submitAddCoupon() {
            const title = document.getElementById('couponTitleInput').value.trim();
            const desc = document.getElementById('couponDescInput').value.trim();
            const receiver = document.getElementById('couponReceiverSelect').value || '히니';

            if (!title) return showToast("쿠폰 이름을 입력해주세요.");

            const issuer = user && user.fullName ? user.fullName : (receiver === '히니' ? '효니' : '히니');
            const newC = {
                id: Date.now(),
                title,
                description: desc,
                issuer,
                receiver,
                status: 'available',
                used_at: '',
                created_at: new Date().toISOString()
            };

            couponsData.unshift(newC);
            saveCouponsLocal();
            hideModal('addCouponModal');
            renderCouponsList();
            renderHomeCouponSummary();

            try {
                await fetch('/api/coupons', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(newC)
                });
            } catch(e) {}

            showToast("사랑의 쿠폰이 성공적으로 발행되었습니다! 🎟️");
        }

       async function useCoupon(cId) {
    // 1. 클릭한 쿠폰의 이름을 찾아옴
    const targetCoupon = couponsData.find(item => item.id === cId);
    const couponName = targetCoupon ? `[${targetCoupon.title}]` : '이 쿠폰';

    // 2. 실행 함수 뒤에 '제목', '설명', '버튼명' 등을 함께 전달
    showConfirm(
        async () => {
            // [기존과 동일] 쿠폰 상태 변경, 저장, 서버 API 호출, 하트 파티클
            const c = couponsData.find(item => item.id === cId);
            if (!c) return;
            c.status = 'used';
            c.used_at = new Date().toISOString();
            saveCouponsLocal();
            renderCouponsList();
            renderHomeCouponSummary();
            try {
                await fetch('/api/coupons', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'use', id: cId })
                });
            } catch(e) {}
            showToast("쿠폰이 사용되었습니다! 행복한 시간 보내세요 💖");
            spawnHeartParticles();
        },
        `${couponName}을(를) 사용하시겠습니까? 🎟️`, // 👈 팝업 제목
        '쿠폰을 사용하면 사용 완료 상태로 변경되며 기록에 남습니다.', // 👈 팝업 설명
        '쿠폰 사용하기', // 👈 버튼 문구
        'var(--primary)', // 👈 핑크색 버튼
        'fa-ticket'       // 👈 티켓 아이콘
    );
}

        function deleteCoupon(cId) {
            showConfirm(async () => {
                couponsData = couponsData.filter(c => c.id !== cId);
                saveCouponsLocal();
                renderCouponsList();
                renderHomeCouponSummary();

                try {
                    await fetch('/api/coupons', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: cId })
                    });
                } catch(e) {}
                showToast("쿠폰이 삭제되었습니다.");
            });
        }

        function renderHomeCouponSummary() {
            const box = document.getElementById('homeCouponSummaryBox');
            if (!box) return;

            const availables = couponsData.filter(c => c.status === 'available');
            if (availables.length === 0) {
                box.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <span style="font-size:0.75rem; font-weight:800; background:rgba(255,117,130,0.15); color:var(--primary); padding:2px 8px; border-radius:var(--radius-full);">사랑의 쿠폰북</span>
                    </div>
                    <p style="color:var(--text-muted); font-size:0.9rem; margin-bottom:12px;">사용 가능한 쿠폰이 없습니다. 쿠폰을 선물해보세요!</p>
                    <button class="btn-submit" style="padding:9px 16px; font-size:0.88rem; width:100%; background:var(--secondary);" onclick="switchView('couple', document.querySelectorAll('.nav-item')[4]); switchCoupleTab('coupons');">
                        <i class="fa-solid fa-gift"></i> 쿠폰함 보러가기
                    </button>
                `;
                return;
            }

            const topC = availables[0];
            box.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <span style="font-size:0.75rem; font-weight:800; background:rgba(255,117,130,0.15); color:var(--primary); padding:2px 8px; border-radius:var(--radius-full);">${topC.issuer} ➔ ${topC.receiver}</span>
                    <span style="font-size:0.8rem; color:var(--text-muted); font-weight:700;">보유 쿠폰 ${availables.length}개</span>
                </div>
                <h4 style="font-size:1.05rem; font-weight:800; color:var(--text-main); margin-bottom:6px;">🎟️ ${topC.title}</h4>
                <p style="font-size:0.84rem; color:var(--text-sub); margin-bottom:12px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">${topC.description}</p>
                <button class="btn-submit" style="padding:9px 16px; font-size:0.88rem; width:100%; background:var(--secondary);" onclick="switchView('couple', document.querySelectorAll('.nav-item')[4]); switchCoupleTab('coupons');">
                    <i class="fa-solid fa-gift"></i> 쿠폰함 보러가기
                </button>
            `;
        }


        // ==========================================================================
        // [24. v2 캘린더 키워드·카테고리 통합 검색]
        // ==========================================================================
        function runCalendarSearch() {
            const inputEl = document.getElementById('calSearchInput');
            const catEl = document.getElementById('calSearchCat');
            const resEl = document.getElementById('calSearchResults');
            const clearBtn = document.getElementById('calSearchClearBtn');
            if (!inputEl || !resEl) return;

            const keyword = inputEl.value.trim().toLowerCase();
            const catFilter = catEl ? catEl.value : '전체';
            if (clearBtn) clearBtn.classList.toggle('visible', keyword.length > 0 || catFilter !== '전체');

            if (!keyword && catFilter === '전체') {
                resEl.classList.remove('open');
                resEl.innerHTML = '';
                return;
            }

            const matches = (postsData || []).filter(p => {
                const prts = (p.author || '').split('|');
                const authorName = (prts[0] || '').toLowerCase();
                const title = (prts[2] || '').toLowerCase();
                const cat = prts[3] || '일상';
                const dateStr = (prts[4] || '').toLowerCase();
                const content = ((typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || ''))).toLowerCase();

                if (catFilter !== '전체' && cat !== catFilter) return false;
                if (!keyword) return true;
                return title.includes(keyword) || content.includes(keyword) || authorName.includes(keyword) || dateStr.includes(keyword);
            }).sort((a, b) => {
                const da = ((a.author || '').split('|')[4] || '');
                const db = ((b.author || '').split('|')[4] || '');
                return db.localeCompare(da);
            });

            resEl.classList.add('open');
            if (matches.length === 0) {
                resEl.innerHTML = `<div class="cal-search-empty">검색 결과가 없습니다. 다른 단어로 찾아보세요 🔍</div>`;
                return;
            }

            resEl.innerHTML = matches.slice(0, 30).map(p => {
                const prts = (p.author || '').split('|');
                const title = escapeHtml(prts[2] || '기록');
                const cat = escapeHtml(prts[3] || '일상');
                const dateStr = escapeHtml(prts[4] || '');
                const snippet = escapeHtml(((typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || ''))).replace(/\s+/g, ' ').slice(0, 60));
                return `
                    <div class="cal-search-item" onclick="jumpToCalendarDate('${dateStr}', ${Number(p.id)})">
                        <div class="cal-search-item-main">
                            <div class="cal-search-item-top">
                                <span class="cal-search-date-badge">${dateStr || '날짜 없음'}</span>
                                <span class="cal-search-cat-badge">${cat}</span>
                            </div>
                            <div class="cal-search-title">${title}</div>
                            ${snippet ? `<div class="cal-search-snippet">${snippet}</div>` : ''}
                        </div>
                        <i class="fa-solid fa-chevron-right" style="color: var(--text-muted); font-size: 0.85rem;"></i>
                    </div>
                `;
            }).join('');
        }

        function clearCalendarSearch() {
            const inputEl = document.getElementById('calSearchInput');
            const catEl = document.getElementById('calSearchCat');
            const resEl = document.getElementById('calSearchResults');
            const clearBtn = document.getElementById('calSearchClearBtn');
            if (inputEl) inputEl.value = '';
            if (catEl) catEl.value = '전체';
            if (clearBtn) clearBtn.classList.remove('visible');
            if (resEl) {
                resEl.classList.remove('open');
                resEl.innerHTML = '';
            }
        }

        function jumpToCalendarDate(dateStr, postId) {
            if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
                const [y, m] = dateStr.split('-').map(Number);
                currentCalDate = new Date(y, m - 1, 1);
                renderCalendar();
                openDayView(dateStr);
                const panel = document.getElementById('calDaySlidePanel');
                if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } else if (postId) {
                openDetail(postId);
            }
        }

        // ==========================================================================
        // [25. v2 둘만의 실시간 대화(채팅) - 읽음표시(1) · 수정/소프트삭제 · 답장 · 리액션 · 날짜구분선]
        // ==========================================================================
        let chatMessages = [];
        let chatReadState = {};
        let chatSelectedFile = null;
        let unreadChatCount = 0;
        let isChatModalOpen = false;
        let chatReplyTarget = null; // { id, sender, preview }
        let chatEditTarget = null;  // { id, oldMessage }

        function updateChatUnreadBadge() {
            const badge = document.getElementById('chatUnreadBadge');
            if (!badge) return;
            if (unreadChatCount > 0) {
                badge.innerText = unreadChatCount > 99 ? '99+' : String(unreadChatCount);
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }

        function getPartnerReadId() {
            const myName = String((user && user.fullName) || '').trim();
            const isBoy = (s) => s === '효니' || s === '남자친구' || s.includes('효') || s.toLowerCase() === 'hyoni';
            const isGirl = (s) => s === '히니' || s === '여자친구' || s.includes('히') || s.includes('희') || s.toLowerCase() === 'hini';
            const amBoy = isBoy(myName);
            const amGirl = isGirl(myName);
            let partnerMax = 0;
            Object.entries(chatReadState || {}).forEach(([name, idVal]) => {
                const n = String(name || '').trim();
                if (!n) return;
                const isPartner = amBoy ? isGirl(n) : (amGirl ? isBoy(n) : n !== myName);
                if (isPartner) {
                    const num = Number(idVal || 0);
                    if (num > partnerMax) partnerMax = num;
                }
            });
            return partnerMax;
        }

        async function syncChatReadStateToServer(maxId) {
            const myName = (user && user.fullName) ? user.fullName : '';
            if (!myName || !maxId) return;
            if (Number(chatReadState[myName] || 0) >= maxId) return;
            chatReadState[myName] = maxId;
            try {
                const res = await fetch('/api/chat', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'read', reader: myName, lastReadId: maxId })
                });
                if (res.ok) {
                    const data = await res.json().catch(() => ({}));
                    if (data.chatReadState) chatReadState = data.chatReadState;
                }
            } catch (e) {}
        }

        function markChatsAsRead() {
            unreadChatCount = 0;
            updateChatUnreadBadge();
            if (chatMessages.length > 0) {
                const maxId = chatMessages[chatMessages.length - 1].id;
                localStorage.setItem('last_read_chat_id', String(maxId));
                syncChatReadStateToServer(maxId);
            }
        }

        function autoResizeChatInput(el) {
            if (!el) return;
            el.style.height = 'auto';
            const nextH = Math.min(Math.max(el.scrollHeight, 40), 120);
            el.style.height = nextH + 'px';
        }

        function handleChatInputKeydown(e) {
            const isMobileTouch = window.innerWidth <= 768 || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isMobileTouch) {
                e.preventDefault();
                sendChatMessage();
            }
        }

        function syncChatViewportHeight() {
            const content = document.querySelector('#chatModal .chat-modal-content');
            if (!content) return;
            const isMobileSheet = window.innerWidth <= 768 || document.body.classList.contains('force-mobile');
            if (!isMobileSheet) {
                content.style.height = '';
                content.style.maxHeight = '';
                return;
            }
            if (window.visualViewport) {
                const h = Math.round(window.visualViewport.height);
                content.style.height = h + 'px';
                content.style.maxHeight = h + 'px';
                const box = document.getElementById('chatMessagesList');
                if (box) box.scrollTop = box.scrollHeight;
            }
        }

        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', () => {
                if (isChatModalOpen) syncChatViewportHeight();
            });
        }

        function toggleChatBubbleToolbar(id, ev) {
            if (ev && ev.target && ev.target.tagName === 'IMG') return;
            const targetId = `chatToolbar-${id}`;
            document.querySelectorAll('.chat-bubble-toolbar.show').forEach(el => {
                if (el.id !== targetId) el.classList.remove('show');
            });
            const bar = document.getElementById(targetId);
            if (bar) bar.classList.toggle('show');
        }

        async function openChatModal() {
            isChatModalOpen = true;
            showModal('chatModal');
            syncChatViewportHeight();
            await loadChatMessages(0);
            markChatsAsRead();
            startNotificationPolling();
            const inp = document.getElementById('chatMessageInput');
            if (inp) autoResizeChatInput(inp);
        }

        function closeChatModal() {
            if (document.body.classList.contains('pc-layout-split') && window.innerWidth >= 900 && !document.body.classList.contains('force-mobile')) {
                isChatModalOpen = false;
                cancelChatContext();
                setPcLayout('default');
                return;
            }
            isChatModalOpen = false;
            cancelChatContext();
            const content = document.querySelector('#chatModal .chat-modal-content');
            if (content) { content.style.height = ''; content.style.maxHeight = ''; }
            hideModal('chatModal');
            startNotificationPolling();
        }

        async function loadChatMessages(afterId = 0) {
            try {
                const url = afterId > 0 ? `/api/chat?afterId=${afterId}` : '/api/chat';
                const res = await fetch(url, { cache: 'no-store' });
                if (!res.ok) return;
                const rows = await res.json();
                if (!Array.isArray(rows)) return;
                if (afterId > 0) {
                    const existingIds = new Set(chatMessages.map(m => m.id));
                    rows.forEach(r => { if (!existingIds.has(r.id)) chatMessages.push(r); });
                } else {
                    chatMessages = rows;
                }
                renderChatMessages();
            } catch (e) {}
        }

        async function syncIncomingChatMessages(hasNewMessage = true) {
            const prevMaxId = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1].id : 0;
            try {
                // 수정·소프트삭제·리액션까지 완벽 반영하기 위해 최근 80개 전체 스냅샷 동기화
                const res = await fetch('/api/chat', { cache: 'no-store' });
                if (!res.ok) return;
                const rows = await res.json();
                if (!Array.isArray(rows)) return;

                const newRows = rows.filter(r => r.id > prevMaxId && !r.is_deleted);
                chatMessages = rows;

                const myName = (user && user.fullName) ? user.fullName : '';
                const partnerMsgs = newRows.filter(m => m.sender !== myName);

                if (isChatModalOpen || (document.body.classList.contains('pc-layout-split') && window.innerWidth >= 1024 && !document.body.classList.contains('force-mobile'))) {
                    renderChatMessages();
                    if (newRows.length > 0) markChatsAsRead();
                } else if (hasNewMessage && partnerMsgs.length > 0) {
                    unreadChatCount += partnerMsgs.length;
                    updateChatUnreadBadge();
                    const latest = partnerMsgs[partnerMsgs.length - 1];
                    const previewText = latest.message || '사진을 보냈습니다 📸';
                    showInteractiveToast({
                        icon: 'fa-solid fa-comments',
                        title: `💬 ${latest.sender}님의 새 메시지`,
                        desc: previewText,
                        actionText: '답장하기 ❯',
                        onClick: () => openChatModal()
                    });
                    sendLocalDeviceNotification(`💬 ${latest.sender}님의 새 메시지`, previewText);
                }
            } catch (e) {}
        }

        function formatChatTime(isoStr) {
            if (!isoStr) return '';
            const d = new Date(isoStr);
            if (isNaN(d.getTime())) return '';
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return `${hh}:${mm}`;
        }

        function formatChatDateLabel(isoStr) {
            if (!isoStr) return '';
            const d = new Date(isoStr);
            if (isNaN(d.getTime())) return '';
            const days = ['일', '월', '화', '수', '목', '금', '토'];
            return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})`;
        }

        function renderChatContextBar() {
            const bar = document.getElementById('chatContextBar');
            const txt = document.getElementById('chatContextBarText');
            if (!bar || !txt) return;
            if (chatEditTarget) {
                txt.innerHTML = `<i class="fa-solid fa-pen" style="color:var(--primary); margin-right:5px;"></i> <b>메시지 수정 중</b> · ${escapeHtml(chatEditTarget.oldMessage.slice(0, 40))}`;
                bar.classList.add('show');
            } else if (chatReplyTarget) {
                txt.innerHTML = `<i class="fa-solid fa-reply" style="color:var(--primary); margin-right:5px;"></i> <b>${escapeHtml(chatReplyTarget.sender)}님에게 답장</b> · ${escapeHtml(chatReplyTarget.preview.slice(0, 40))}`;
                bar.classList.add('show');
            } else {
                bar.classList.remove('show');
                txt.innerHTML = '';
            }
        }

        function cancelChatContext() {
            chatReplyTarget = null;
            if (chatEditTarget) {
                chatEditTarget = null;
                const inp = document.getElementById('chatMessageInput');
                if (inp) { inp.value = ''; autoResizeChatInput(inp); }
            }
            renderChatContextBar();
        }

        function startReplyChat(id) {
            const target = chatMessages.find(m => Number(m.id) === Number(id));
            if (!target || target.is_deleted) return;
            chatEditTarget = null;
            chatReplyTarget = {
                id: target.id,
                sender: target.sender || '상대방',
                preview: target.message || (target.image_url ? '사진 📸' : '')
            };
            renderChatContextBar();
            const inp = document.getElementById('chatMessageInput');
            if (inp) inp.focus();
        }

        function startEditChat(id) {
            const target = chatMessages.find(m => Number(m.id) === Number(id));
            if (!target || target.is_deleted) return;
            chatReplyTarget = null;
            chatEditTarget = { id: target.id, oldMessage: target.message || '' };
            renderChatContextBar();
            const inp = document.getElementById('chatMessageInput');
            if (inp) {
                inp.value = target.message || '';
                autoResizeChatInput(inp);
                inp.focus();
            }
        }

        function toggleReactPicker(id) {
            document.querySelectorAll('.chat-react-picker.show').forEach(el => {
                if (el.id !== `reactPicker-${id}`) el.classList.remove('show');
            });
            const picker = document.getElementById(`reactPicker-${id}`);
            if (picker) picker.classList.toggle('show');
        }

        async function toggleChatReaction(id, emoji) {
            const sender = (user && user.fullName) ? user.fullName : '우리';
            const picker = document.getElementById(`reactPicker-${id}`);
            if (picker) picker.classList.remove('show');

            // 낙관적 UI 즉시 반영
            const target = chatMessages.find(m => Number(m.id) === Number(id));
            if (target) {
                let reactions = {};
                try { reactions = JSON.parse(target.reactions_json || '{}'); } catch (e) {}
                const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
                if (list.includes(sender)) {
                    reactions[emoji] = list.filter(u => u !== sender);
                    if (reactions[emoji].length === 0) delete reactions[emoji];
                } else {
                    reactions[emoji] = [...list, sender];
                }
                target.reactions_json = JSON.stringify(reactions);
                renderChatMessages();
            }

            try {
                const res = await fetch('/api/chat', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'react', id, emoji, sender })
                });
                if (res.ok) {
                    const data = await res.json().catch(() => ({}));
                    if (target && data.reactions_json) {
                        target.reactions_json = data.reactions_json;
                        renderChatMessages();
                    }
                }
            } catch (e) {}
        }

        function isPureBigEmoji(str) {
            const s = String(str || '').trim();
            if (!s || s.length > 14) return false;
            // Remove whitespace and check if only emoji codepoints (1 to 3 emojis)
            const stripped = s.replace(/\s+/g, '');
            const noEmoji = stripped.replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, '');
            if (noEmoji.length > 0) return false;
            const matches = stripped.match(/\p{Extended_Pictographic}/gu) || [];
            return matches.length >= 1 && matches.length <= 3;
        }

        function formatChatTextHtml(rawText, searchQuery) {
            const escaped = escapeHtml(rawText || '');
            // Auto-link http(s) URLs safely
            let linked = escaped.replace(/(https?:\/\/[^\s<]+)/g, (url) => {
                return `<a href="${url}" class="chat-link" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">${url}</a>`;
            });
            if (searchQuery) {
                const safeQ = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const rx = new RegExp(`(${safeQ})`, 'gi');
                // Highlight only outside HTML tags
                linked = linked.replace(/(<[^>]+>)|([^<]+)/g, (full, tag, text) => {
                    if (tag) return tag;
                    return text.replace(rx, '<mark class="chat-search-hl">$1</mark>');
                });
            }
            return linked.replace(/\n/g, '<br>');
        }

        function openChatPhotoLightbox(url, ev) {
            if (ev) ev.stopPropagation();
            const photos = (chatMessages || [])
                .filter(m => !Number(m.is_deleted || 0) && m.image_url)
                .map(m => m.image_url);
            const idx = Math.max(0, photos.indexOf(url));
            if (typeof openLightbox === 'function') {
                openLightbox(url, photos.length ? photos : [url], idx);
            } else {
                window.open(url, '_blank');
            }
        }

        function copyChatMessage(id) {
            const target = (chatMessages || []).find(m => Number(m.id) === Number(id));
            if (!target || !target.message) return;
            const text = String(target.message);
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(() => showToast('메시지를 복사했어요! 📋', 'info')).catch(() => {});
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                try { document.execCommand('copy'); showToast('메시지를 복사했어요! 📋', 'info'); } catch (_) {}
                document.body.removeChild(ta);
            }
        }

        function toggleChatGalleryDrawer(forceState) {
            const drawer = document.getElementById('chatGalleryDrawer');
            const btn = document.getElementById('chatGalleryToggleBtn');
            if (!drawer) return;
            const willOpen = typeof forceState === 'boolean' ? forceState : (drawer.style.display === 'none');
            drawer.style.display = willOpen ? 'flex' : 'none';
            if (btn) btn.classList.toggle('active', willOpen);
            if (willOpen) renderChatGalleryDrawer();
        }

        function renderChatGalleryDrawer() {
            const grid = document.getElementById('chatGalleryGrid');
            const cntEl = document.getElementById('chatGalleryCount');
            if (!grid) return;
            const photos = (chatMessages || [])
                .filter(m => !Number(m.is_deleted || 0) && m.image_url)
                .map(m => m.image_url)
                .reverse();
            if (cntEl) cntEl.innerText = `${photos.length}장`;
            if (photos.length === 0) {
                grid.innerHTML = '<div class="chat-gallery-empty">아직 대화방에 주고받은 사진이 없어요 📷</div>';
                return;
            }
            grid.innerHTML = photos.map((u) => `
                <img src="${safeUrl(u)}" class="chat-gallery-thumb" alt="채팅 사진" loading="lazy" decoding="async" onclick="openChatPhotoLightbox('${safeUrl(u)}', event)">
            `).join('');
        }

        function attachChatImageFile(file) {
            if (!file || !file.type || !file.type.startsWith('image/')) return;
            chatSelectedFile = file;
            const previewWrap = document.getElementById('chatImagePreviewWrap');
            const previewImg = document.getElementById('chatImagePreview');
            if (previewImg) previewImg.src = URL.createObjectURL(file);
            if (previewWrap) previewWrap.style.display = 'flex';
            showToast('사진이 첨부되었어요! 전송 버튼을 눌러주세요 📸', 'info');
        }

        function initChatPasteAndDrop() {
            const inp = document.getElementById('chatMessageInput');
            const box = document.getElementById('chatMessagesList');
            if (inp && !inp.dataset.pasteBound) {
                inp.dataset.pasteBound = '1';
                inp.addEventListener('paste', (ev) => {
                    const items = ev.clipboardData && ev.clipboardData.items;
                    if (!items) return;
                    for (const item of items) {
                        if (item.type && item.type.startsWith('image/')) {
                            const f = item.getAsFile();
                            if (f) {
                                ev.preventDefault();
                                attachChatImageFile(f);
                                return;
                            }
                        }
                    }
                });
            }
            if (box && !box.dataset.dropBound) {
                box.dataset.dropBound = '1';
                box.addEventListener('dragover', (ev) => {
                    ev.preventDefault();
                    box.classList.add('drag-over');
                });
                box.addEventListener('dragleave', () => box.classList.remove('drag-over'));
                box.addEventListener('drop', (ev) => {
                    ev.preventDefault();
                    box.classList.remove('drag-over');
                    const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
                    if (f && f.type && f.type.startsWith('image/')) {
                        attachChatImageFile(f);
                    }
                });
            }
        }

        function renderChatMessages(forceScroll = false) {
            const box = document.getElementById('chatMessagesList');
            if (!box) return;
            initChatPasteAndDrop();

            // 스마트 스크롤: 사용자가 위쪽 옛 대화를 읽는 중이면 아래로 강제 이동하지 않음
            const wasNearBottom = forceScroll || (box.scrollHeight - box.scrollTop - box.clientHeight < 130);
            const prevScrollTop = box.scrollTop;

            if (!chatMessages || chatMessages.length === 0) {
                box.innerHTML = `<div class="cal-search-empty">아직 대화가 없어요. 첫 메시지를 보내보세요! 💬</div>`;
                return;
            }
            const myName = (user && user.fullName) ? user.fullName : '';
            const isSameRole = (a, b) => {
                if (!a || !b) return false;
                if (a === b) return true;
                const isBoy = (s) => s === '효니' || s === '남자친구' || s.includes('효');
                const isGirl = (s) => s === '히니' || s === '여자친구' || s.includes('히') || s.includes('희');
                return (isBoy(a) && isBoy(b)) || (isGirl(a) && isGirl(b));
            };
            const partnerReadId = getPartnerReadId();
            const reactionEmojis = ['❤️', '😂', '👍', '🥺'];
            let lastDateKey = '';

            const loadOlderBtnHtml = (chatMessages.length >= 40 && !chatNoMoreOlder)
                ? `<button type="button" class="chat-load-older-btn" onclick="loadOlderChats()"><i class="fa-solid fa-clock-rotate-left"></i> 이전 대화 더 보기</button>`
                : '';
            const _q = (chatSearchQuery || '').trim().toLowerCase();
            const _displayMsgs = _q
                ? chatMessages.filter(m => !Number(m.is_deleted || 0) && String(m.message || '').toLowerCase().includes(_q))
                : chatMessages;
            const _cntEl = document.getElementById('chatSearchCount');
            if (_cntEl) _cntEl.innerText = _q ? `${_displayMsgs.length}건` : '';

            box.innerHTML = (_q ? '' : loadOlderBtnHtml) + _displayMsgs.map((m, idx) => {
                const dateLabel = formatChatDateLabel(m.created_at);
                const dividerHtml = (dateLabel && dateLabel !== lastDateKey)
                    ? `<div class="chat-date-divider">${dateLabel}</div>`
                    : '';
                if (dateLabel) lastDateKey = dateLabel;

                const prevMsg = idx > 0 ? _displayMsgs[idx - 1] : null;
                const nextMsg = idx < _displayMsgs.length - 1 ? _displayMsgs[idx + 1] : null;
                const currMin = formatChatTime(m.created_at);
                const prevSameGroup = !!(
                    prevMsg &&
                    !dividerHtml &&
                    isSameRole(prevMsg.sender, m.sender) &&
                    formatChatTime(prevMsg.created_at) === currMin
                );
                const nextSameGroup = !!(
                    nextMsg &&
                    formatChatDateLabel(nextMsg.created_at) === dateLabel &&
                    isSameRole(nextMsg.sender, m.sender) &&
                    formatChatTime(nextMsg.created_at) === currMin
                );

                const isMine = isSameRole(m.sender, myName);
                const isPending = !!m._pending;
                const isDeleted = Number(m.is_deleted || 0) === 1;
                const isEdited = Number(m.is_edited || 0) === 1;
                const isUnreadByPartner = isMine && !isDeleted && Number(m.id) > partnerReadId;

                let bubbleContent = '';
                if (isDeleted) {
                    bubbleContent = `<div class="chat-bubble deleted"><i class="fa-regular fa-circle-xmark" style="margin-right:4px;"></i>삭제된 메시지입니다</div>`;
                } else {
                    const replyHtml = m.reply_preview
                        ? `<div class="chat-reply-quote">↩ ${escapeHtml(m.reply_preview)}</div>`
                        : '';
                    const imgHtml = m.image_url
                        ? `<img src="${safeUrl(m.image_url)}" class="chat-img-thumb" alt="채팅 사진" loading="lazy" onclick="openChatPhotoLightbox('${safeUrl(m.image_url)}', event)" decoding="async">`
                        : '';
                    const isBigEmoji = !m.image_url && !m.reply_preview && !isEdited && isPureBigEmoji(m.message);
                    const textHtml = m.message
                        ? `<div>${formatChatTextHtml(m.message, _q)}${isEdited ? '<span class="chat-edited-tag">(수정됨)</span>' : ''}</div>`
                        : '';
                    bubbleContent = `<div class="chat-bubble ${isBigEmoji ? 'big-emoji' : ''}" onclick="toggleChatBubbleToolbar(${Number(m.id)}, event)" ondblclick="toggleChatReaction(${Number(m.id)}, '❤️')" title="탭: 답장·공지·복사 · 더블탭: ❤️">${replyHtml}${textHtml}${imgHtml}</div>`;
                }

                // 리액션 칩 렌더링
                let reactionsHtml = '';
                if (!isDeleted && m.reactions_json) {
                    try {
                        const rObj = JSON.parse(m.reactions_json || '{}');
                        const entries = Object.entries(rObj).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
                        if (entries.length > 0) {
                            reactionsHtml = `<div class="chat-reactions-row">` + entries.map(([em, users]) => {
                                const mineReacted = myName && users.includes(myName);
                                return `<button type="button" class="chat-reaction-chip ${mineReacted ? 'active' : ''}" onclick="toggleChatReaction(${Number(m.id)}, '${em}')">${em} <span>${users.length}</span></button>`;
                            }).join('') + `</div>`;
                        }
                    } catch (e) {}
                }

                // 통합 미니 툴바 (이모지 + 답장/공지/복사/수정/삭제)
                const toolbarHtml = !isDeleted ? `
                    <div id="chatToolbar-${Number(m.id)}" class="chat-bubble-toolbar">
                        ${reactionEmojis.map(em => `<button type="button" class="chat-toolbar-emoji" onclick="toggleChatReaction(${Number(m.id)}, '${em}')">${em}</button>`).join('')}
                        <button type="button" class="chat-toolbar-btn" onclick="startReplyChat(${Number(m.id)})">답장</button>
                        <button type="button" class="chat-toolbar-btn" onclick="pinChatMessage(${Number(m.id)})">공지</button>
                        ${m.message ? `<button type="button" class="chat-toolbar-btn" onclick="copyChatMessage(${Number(m.id)})">복사</button>` : ''}
                        ${isMine && m.message ? `<button type="button" class="chat-toolbar-btn" onclick="startEditChat(${Number(m.id)})">수정</button>` : ''}
                        ${isMine ? `<button type="button" class="chat-toolbar-btn danger" onclick="deleteChatMessage(${Number(m.id)})">삭제</button>` : ''}
                    </div>
                ` : '';

                const senderStr = String(m.sender || '');
                const senderIsBoy = senderStr === '효니' || senderStr === '남자친구' || senderStr.includes('효');
                const avatarSrc = senderIsBoy
                    ? (siteSettings.profile_2 || '/icon-192.png?v=5.0')
                    : (siteSettings.profile_1 || '/icon-192.png?v=5.0');
                const senderLabel = senderIsBoy ? '효니' : (senderStr || '히니');

                const showMetaTime = !nextSameGroup || isPending || isUnreadByPartner;

                const sideMetaHtml = `
                    <div class="chat-side-meta">
                        ${isUnreadByPartner && !isPending ? '<span class="chat-kakao-unread" title="상대방이 아직 읽지 않음">1</span>' : ''}
                        ${(!nextSameGroup || isPending) ? `<span class="chat-side-time">${isPending ? '전송중' : currMin}</span>` : ''}
                    </div>
                `;
                return `
                    ${dividerHtml}
                    <div class="chat-msg-wrap ${isMine ? 'mine' : ''} ${isPending ? 'pending' : ''} ${prevSameGroup ? 'grouped' : ''}">
                        <img src="${safeUrl(avatarSrc)}" class="chat-avatar-sm" alt="${escapeHtml(senderLabel)}" loading="lazy" decoding="async">
                        <div class="chat-msg-col">
                            <div class="chat-sender-label">${escapeHtml(senderLabel)}</div>
                            <div class="chat-bubble-row">
                                ${bubbleContent}
                                ${showMetaTime ? sideMetaHtml : ''}
                            </div>
                            ${reactionsHtml}
                            ${toolbarHtml}
                        </div>
                    </div>
                `;
            }).join('');

            if (wasNearBottom) {
                box.scrollTop = box.scrollHeight;
            } else {
                box.scrollTop = prevScrollTop;
            }

            // 사진 모아보기 드로어가 열려 있다면 함께 갱신
            const drawer = document.getElementById('chatGalleryDrawer');
            if (drawer && drawer.style.display !== 'none') {
                renderChatGalleryDrawer();
            }
        }

        function handleChatImageSelect(e) {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            chatSelectedFile = file;
            const prevWrap = document.getElementById('chatImagePreviewWrap');
            const prevImg = document.getElementById('chatImagePreview');
            if (prevImg) prevImg.src = URL.createObjectURL(file);
            if (prevWrap) prevWrap.classList.add('show');
        }

        function clearChatImage() {
            chatSelectedFile = null;
            const inp = document.getElementById('chatImageInput');
            if (inp) inp.value = '';
            const prevWrap = document.getElementById('chatImagePreviewWrap');
            if (prevWrap) prevWrap.classList.remove('show');
        }

        async function sendChatMessage() {
            const inp = document.getElementById('chatMessageInput');
            const sendBtn = document.getElementById('chatSendBtn');
            const msg = inp ? inp.value.trim() : '';
            clearChatTypingState();

            // 수정 모드일 경우 PUT /api/chat (action: 'edit')
            if (chatEditTarget) {
                if (!msg) { showToast('수정할 내용을 입력해주세요.'); return; }
                if (sendBtn) sendBtn.disabled = true;
                try {
                    const editId = chatEditTarget.id;
                    const res = await fetch('/api/chat', {
                        method: 'PUT',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'edit', id: editId, message: msg })
                    });
                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        showToast(err.error || '수정에 실패했습니다.');
                        return;
                    }
                    const target = chatMessages.find(m => Number(m.id) === Number(editId));
                    if (target) {
                        target.message = msg;
                        target.is_edited = 1;
                    }
                    if (inp) { inp.value = ''; autoResizeChatInput(inp); }
                    chatEditTarget = null;
                    renderChatContextBar();
                    renderChatMessages();
                } catch (e) {
                    showToast('네트워크 오류로 수정에 실패했습니다.');
                } finally {
                    if (sendBtn) sendBtn.disabled = false;
                }
                return;
            }

            if (!msg && !chatSelectedFile) return;

            const sender = (user && user.fullName) ? user.fullName : '우리';
            const replyToId = chatReplyTarget ? chatReplyTarget.id : 0;
            const replyPreview = chatReplyTarget ? `${chatReplyTarget.sender}: ${chatReplyTarget.preview}` : '';
            const fileToUpload = chatSelectedFile;
            const localImgPreview = fileToUpload ? URL.createObjectURL(fileToUpload) : '';

            // 0ms 낙관적 UI: 누르자마자 입력창을 비우고 말풍선 즉시 표시
            const tempId = -Date.now();
            const tempMsg = {
                id: tempId,
                sender,
                message: msg,
                image_url: localImgPreview,
                reply_to_id: replyToId,
                reply_preview: replyPreview,
                reactions_json: '{}',
                is_edited: 0,
                is_deleted: 0,
                created_at: new Date().toISOString(),
                _pending: true
            };
            if (inp) { inp.value = ''; autoResizeChatInput(inp); }
            clearChatImage();
            chatReplyTarget = null;
            renderChatContextBar();
            chatMessages.push(tempMsg);
            renderChatMessages();

            try {
                let res;
                if (fileToUpload) {
                    const compressed = await compressImageFile(fileToUpload, { maxSize: 1280, quality: 0.80 });
                    const fd = new FormData();
                    fd.append('sender', sender);
                    fd.append('message', msg);
                    fd.append('reply_to_id', String(replyToId));
                    fd.append('reply_preview', replyPreview);
                    fd.append('image', compressed);
                    res = await fetch('/api/chat', { method: 'POST', credentials: 'same-origin', body: fd });
                } else {
                    res = await fetch('/api/chat', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ sender, message: msg, reply_to_id: replyToId, reply_preview: replyPreview })
                    });
                }

                const data = await res.json();
                if (!res.ok) {
                    chatMessages = chatMessages.filter(m => m.id !== tempId);
                    renderChatMessages();
                    if (inp && !inp.value && msg) { inp.value = msg; autoResizeChatInput(inp); }
                    showToast(data.error || '메시지 전송에 실패했습니다.');
                    return;
                }

                const idx = chatMessages.findIndex(m => m.id === tempId);
                const confirmed = {
                    id: data.id,
                    sender: data.sender,
                    message: data.message,
                    image_url: data.image_url || '',
                    reply_to_id: data.reply_to_id || 0,
                    reply_preview: data.reply_preview || '',
                    reactions_json: data.reactions_json || '{}',
                    is_edited: 0,
                    is_deleted: 0,
                    created_at: data.created_at
                };
                if (idx !== -1) chatMessages[idx] = confirmed;
                else chatMessages.push(confirmed);
                renderChatMessages();
                markChatsAsRead();
            } catch (e) {
                chatMessages = chatMessages.filter(m => m.id !== tempId);
                renderChatMessages();
                if (inp && !inp.value && msg) { inp.value = msg; autoResizeChatInput(inp); }
                showToast('네트워크 오류로 메시지를 보내지 못했습니다.');
            } finally {
                if (localImgPreview) URL.revokeObjectURL(localImgPreview);
            }
        }

        async function deleteChatMessage(id) {
            try {
                const res = await fetch('/api/chat', {
                    method: 'DELETE',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id })
                });
                if (res.ok) {
                    const target = chatMessages.find(m => Number(m.id) === Number(id));
                    if (target) {
                        target.message = '';
                        target.image_url = '';
                        target.is_deleted = 1;
                    }
                    renderChatMessages();
                }
            } catch (e) {}
        }

        // ==========================================================================
        // [26. v2 휴대폰 푸시(ntfy) 설정 & 기존 대용량 사진 1클릭 일괄 WebP 최적화]
        // ==========================================================================
        async function savePushSettings() {
            const topic = (document.getElementById('settingNtfyTopic')?.value || '').trim();
            const topicHyoni = (document.getElementById('settingNtfyTopicHyoni')?.value || '').trim();
            const topicHini = (document.getElementById('settingNtfyTopicHini')?.value || '').trim();
            try {
                const results = await Promise.all([
                    fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'push_ntfy_topic', value: topic }) }),
                    fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'push_ntfy_topic_hyoni', value: topicHyoni }) }),
                    fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'push_ntfy_topic_hini', value: topicHini }) }),
                ]);
                if (results.every(r => r.ok)) {
                    siteSettings.push_ntfy_topic = topic;
                    siteSettings.push_ntfy_topic_hyoni = topicHyoni;
                    siteSettings.push_ntfy_topic_hini = topicHini;
                    const hasAny = !!(topic || topicHyoni || topicHini);
                    showToast(hasAny ? '휴대폰 푸시 토픽이 저장되었습니다! 📱' : '푸시 토픽이 해제되었습니다.');
                } else {
                    showToast('저장에 실패했습니다.');
                }
            } catch (e) {
                showToast('네트워크 오류가 발생했습니다.');
            }
        }

        async function testMobilePush(mode = 'webpush') {
            if (mode === 'ntfy') {
                const t1 = (document.getElementById('settingNtfyTopic')?.value || '').trim();
                const t2 = (document.getElementById('settingNtfyTopicHyoni')?.value || '').trim();
                const t3 = (document.getElementById('settingNtfyTopicHini')?.value || '').trim();
                if (
                    t1 !== (siteSettings.push_ntfy_topic || '') ||
                    t2 !== (siteSettings.push_ntfy_topic_hyoni || '') ||
                    t3 !== (siteSettings.push_ntfy_topic_hini || '')
                ) {
                    await savePushSettings();
                }
            }
            try {
                const res = await fetch('/api/push/test', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode })
                });
                const data = await res.json().catch(() => ({}));
                if (res.ok) {
                    if (mode === 'ntfy') {
                        const topicsStr = Array.isArray(data.sentTopics) && data.sentTopics.length ? ` (${data.sentTopics.join(', ')})` : '';
                        showToast(`백업 ntfy 발송 성공!${topicsStr} 📱`);
                    } else {
                        showToast(`브라우저 푸시 발송 성공! (등록된 기기 ${data.sentCount || 1}대) 🔔`);
                    }
                } else {
                    showToast(data.error || '푸시 테스트에 실패했습니다.');
                }
            } catch (e) {
                showToast('푸시 테스트 요청 중 오류가 발생했습니다.');
            }
        }

        async function optimizeLegacyImages() {
            const btn = document.getElementById('btnOptimizeLegacyImages');
            const statusEl = document.getElementById('optimizeImgStatus');
            if (!btn || !statusEl) return;

            // 사이트 내 모든 내부 R2 이미지 URL 수집
            const urlSet = new Set();
            const collect = (u) => {
                if (typeof u === 'string' && u.startsWith('/api/images/')) {
                    urlSet.add(u.split('?')[0]);
                }
            };
            collect(siteSettings.profile_1);
            collect(siteSettings.profile_2);
            (bannerImagesList || []).forEach(collect);
            (postsData || []).forEach(p => {
                collect(p.image_url);
                if (p.image_url && p.image_url.trim().startsWith('[')) {
                    try { JSON.parse(p.image_url).forEach(collect); } catch (e) {}
                }
            });

            const urls = Array.from(urlSet);
            if (urls.length === 0) {
                statusEl.innerText = '최적화할 내부 이미지가 없습니다.';
                return;
            }

            btn.disabled = true;
            let optimizedCount = 0;
            let skippedCount = 0;
            let totalSavedBytes = 0;

            try {
                for (let i = 0; i < urls.length; i++) {
                    const imgUrl = urls[i];
                    statusEl.innerText = `검사 중 (${i + 1}/${urls.length})...`;
                    try {
                        const r = await fetch(imgUrl, { cache: 'no-store' });
                        if (!r.ok) { skippedCount++; continue; }
                        const blob = await r.blob();
                        if (blob.size < 250 * 1024) {
                            skippedCount++;
                            continue;
                        }
                        const origFile = new File([blob], 'legacy.jpg', { type: blob.type || 'image/jpeg' });
                        const compressed = await compressImageFile(origFile, { maxSize: 1400, quality: 0.80 });
                        if (compressed.size >= blob.size * 0.9) {
                            skippedCount++;
                            continue;
                        }
                        statusEl.innerText = `압축 업로드 중 (${i + 1}/${urls.length}) · ${(blob.size / 1048576).toFixed(1)}MB → ${(compressed.size / 1024).toFixed(0)}KB`;
                        const fd = new FormData();
                        fd.append('targetUrl', imgUrl);
                        fd.append('image', compressed);
                        const upRes = await fetch('/api/admin/optimize-image', { method: 'POST', body: fd });
                        if (upRes.ok) {
                            optimizedCount++;
                            totalSavedBytes += (blob.size - compressed.size);
                        }
                    } catch (e) {}
                }
                const savedMB = (totalSavedBytes / 1048576).toFixed(2);
                statusEl.innerText = optimizedCount > 0
                    ? `✅ 완료! ${optimizedCount}장 압축 (총 ${savedMB}MB 절감 · ${skippedCount}장은 이미 가벼움)`
                    : `✅ 모든 사진(${urls.length}장)이 이미 250KB 이하로 최적화되어 있습니다.`;
                if (optimizedCount > 0) showToast(`기존 대용량 사진 ${optimizedCount}장을 최적화했습니다! (${savedMB}MB 절감) ⚡`);
            } finally {
                btn.disabled = false;
            }
        }

        // ==========================================================================
        // [27. v3.0 업그레이드: 다크모드 · PC 유연 레이아웃 · Ctrl+K 팔레트 · PWA 설치 · 딥링크 · 스토리 검색]
        // ==========================================================================
        function applyDarkMode(enabled, save = true) {
            document.body.classList.toggle('dark-mode', !!enabled);
            if (save) localStorage.setItem('couple_dark_mode', enabled ? 'true' : 'false');
            const iconHtml = enabled ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
            const btn1 = document.getElementById('darkModeBtn');
            const btn2 = document.getElementById('settingsDarkToggleBtn');
            if (btn1) { btn1.innerHTML = iconHtml; btn1.classList.toggle('active', !!enabled); }
            if (btn2) { btn2.innerHTML = iconHtml; btn2.classList.toggle('active', !!enabled); }
            const metaTheme = document.querySelector('meta[name="theme-color"]');
            if (metaTheme) metaTheme.setAttribute('content', enabled ? '#151926' : '#FF7582');
        }

        function toggleDarkMode() {
            const next = !document.body.classList.contains('dark-mode');
            applyDarkMode(next, true);
            showToast(next ? '야간 다크 모드가 켜졌습니다 🌙' : '라이트 모드로 전환되었습니다 ☀️');
        }

        let _splitExitTimer = null;
        function applyPcLayout(layout, save = true) {
            const valid = ['default', 'wide', 'split'].includes(layout) ? layout : 'default';
            const chatModalEl = document.getElementById('chatModal');
            const wasSplit = document.body.classList.contains('pc-layout-split');
            const isPcDesktop = window.innerWidth >= 900 && !document.body.classList.contains('force-mobile');

            if (_splitExitTimer) { clearTimeout(_splitExitTimer); _splitExitTimer = null; }
            if (save) localStorage.setItem('couple_pc_layout', valid);

            document.querySelectorAll('#pcLayoutSwitcher .pc-layout-btn').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-layout') === valid);
            });

            if (valid === 'split' && isPcDesktop) {
                isChatModalOpen = false;
                document.body.classList.remove('pc-layout-wide');
                if (chatModalEl) {
                    chatModalEl.classList.remove('is-leaving', 'pc-split-leaving', 'active');
                    chatModalEl.style.display = 'flex';
                    if (!wasSplit) chatModalEl.classList.add('pc-split-entering');
                }
                document.body.classList.add('pc-layout-split');
                if (chatModalEl && !wasSplit) {
                    requestAnimationFrame(() => {
                        void chatModalEl.offsetWidth;
                        chatModalEl.classList.remove('pc-split-entering');
                    });
                }
                applyChatRoomPreferences();
                renderChatQuickReplies();
                renderChatMessages(true);
                if (user && user.fullName) {
                    loadChatMessages(0).then(() => {
                        markChatsAsRead();
                        const box = document.getElementById('chatMessagesList');
                        if (box) box.scrollTop = box.scrollHeight;
                    });
                    startNotificationPolling();
                }
                return;
            }

            // Exiting split mode smoothly (1->0) without popping up as overlay modal!
            isChatModalOpen = false;
            document.body.classList.remove('pc-layout-wide');
            if (valid === 'wide') document.body.classList.add('pc-layout-wide');

            if (wasSplit && isPcDesktop && chatModalEl) {
                chatModalEl.classList.remove('pc-split-entering', 'active');
                chatModalEl.classList.add('pc-split-leaving');
                _splitExitTimer = setTimeout(() => {
                    _splitExitTimer = null;
                    document.body.classList.remove('pc-layout-split');
                    chatModalEl.classList.remove('pc-split-leaving', 'is-leaving', 'active');
                    chatModalEl.style.display = 'none';
                }, 240);
            } else {
                document.body.classList.remove('pc-layout-split');
                if (chatModalEl) {
                    chatModalEl.classList.remove('pc-split-entering', 'pc-split-leaving', 'is-leaving', 'active');
                    chatModalEl.style.display = 'none';
                }
            }
        }

        function setPcLayout(layout) {
            applyPcLayout(layout, true);
            const labelMap = { default: '기본 레이아웃', wide: '와이드 확장 레이아웃', split: '2단 실시간 채팅 고정' };
            showToast(`${labelMap[layout] || '기본 레이아웃'}으로 전환되었습니다.`);
        }

        // 스토리 검색 제어
        function runBoardSearch() {
            const inp = document.getElementById('boardSearchInput');
            const clr = document.getElementById('boardSearchClearBtn');
            if (clr && inp) clr.classList.toggle('visible', inp.value.trim().length > 0);
            boardCurrentPage = 1;
            renderBoardList();
        }

        function clearBoardSearch() {
            const inp = document.getElementById('boardSearchInput');
            const clr = document.getElementById('boardSearchClearBtn');
            if (inp) inp.value = '';
            if (clr) clr.classList.remove('visible');
            boardCurrentPage = 1;
            renderBoardList();
        }

        // 라이트박스 모바일 터치 스와이프 지원
        function initLightboxSwipe() {
            const lb = document.getElementById('lightbox');
            if (!lb || lb.dataset.swipeBound) return;
            lb.dataset.swipeBound = '1';
            let sx = 0;
            lb.addEventListener('touchstart', (e) => {
                if (e.touches && e.touches.length === 1) sx = e.touches[0].clientX;
            }, { passive: true });
            lb.addEventListener('touchend', (e) => {
                if (!sx || !e.changedTouches || e.changedTouches.length === 0) return;
                const dx = e.changedTouches[0].clientX - sx;
                sx = 0;
                if (Math.abs(dx) > 48) moveLightbox(dx < 0 ? 1 : -1);
            }, { passive: true });
        }

        // PWA 설치 프롬프트 (beforeinstallprompt)
        let deferredPwaPrompt = null;
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPwaPrompt = e;
            updatePwaInstallUI();
        });
        window.addEventListener('appinstalled', () => {
            deferredPwaPrompt = null;
            updatePwaInstallUI(true);
            showToast('Our Story 앱이 홈 화면에 설치되었습니다! 💖');
        });

        function updatePwaInstallUI(installedNow = false) {
            const statusEl = document.getElementById('pwaInstallStatus');
            const btnEl = document.getElementById('pwaInstallBtn');
            const isStandalone = installedNow || window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
            if (isStandalone) {
                if (statusEl) statusEl.innerText = '✅ 이미 전용 앱(PWA) 모드로 실행 중입니다.';
                if (btnEl) { btnEl.innerHTML = '<i class="fa-solid fa-check"></i> 설치됨'; btnEl.disabled = true; }
                return;
            }
            if (deferredPwaPrompt) {
                if (statusEl) statusEl.innerText = '바로 설치 가능! 버튼을 누르면 주소창 없는 전용 앱으로 설치됩니다.';
                if (btnEl) { btnEl.innerHTML = '<i class="fa-solid fa-download"></i> 지금 설치'; btnEl.disabled = false; }
            }
        }

        async function triggerPwaInstall() {
            if (deferredPwaPrompt) {
                deferredPwaPrompt.prompt();
                const choice = await deferredPwaPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
                if (choice.outcome === 'accepted') {
                    deferredPwaPrompt = null;
                    updatePwaInstallUI(true);
                }
                return;
            }
            const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
            if (isMobile) {
                showToast('브라우저 메뉴(≡ 또는 ⋮) → "앱 설치" 또는 "홈 화면에 추가"를 눌러주세요 📱');
            } else {
                showToast('브라우저 주소창 오른쪽의 설치 아이콘(⊕)을 눌러 앱으로 설치할 수 있어요 💻');
            }
        }

        // 푸시 알림 딥링크 라우터 (?open=chat / ?open=post&id=123)
        function handleDeepLinkUrl(rawUrl) {
            try {
                const u = new URL(rawUrl, window.location.origin);
                const openTarget = u.searchParams.get('open');
                const targetId = parseInt(u.searchParams.get('id') || '0', 10);
                if (!openTarget) return;

                if (openTarget === 'chat') {
                    openChatModal();
                } else if (openTarget === 'calendar') {
                    switchView('calendar', document.querySelectorAll('.nav-item')[1]);
                } else if (openTarget === 'capsules') {
                    switchView('couple');
                    switchCoupleTab('capsules');
                } else if (openTarget === 'post' && targetId > 0) {
                    const exists = (postsData || []).some(p => Number(p.id) === targetId);
                    if (exists) openDetail(targetId);
                    else loadPosts().then(() => openDetail(targetId));
                }
                if (window.location.search.includes('open=')) {
                    history.replaceState({}, '', window.location.pathname);
                }
            } catch (e) {}
        }

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', (event) => {
                if (event.data && event.data.type === 'DEEP_LINK' && event.data.url) {
                    handleDeepLinkUrl(event.data.url);
                }
            });
        }

        // PC 퀵 커맨드 팔레트 (Ctrl+K / ⌘K)
        let cmdItemsCache = [];
        let cmdSelectedIdx = 0;

        function openCmdPalette() {
            if (!user || !user.fullName) return;
            const inp = document.getElementById('cmdPaletteInput');
            if (inp) inp.value = '';
            cmdSelectedIdx = 0;
            showModal('cmdPaletteModal');
            renderCmdResults();
            setTimeout(() => { if (inp) inp.focus(); }, 60);
        }

        function closeCmdPalette() {
            hideModal('cmdPaletteModal');
        }

        function buildCmdCatalog(query) {
            const q = String(query || '').trim().toLowerCase();
            const actions = [
                { title: '새 기록 / 일정 쓰기', sub: '글쓰기 모달 열기', tag: '명령', icon: 'fa-pen', run: () => openWriteModal() },
                { title: '둘만의 실시간 대화 열기', sub: '채팅창 바로 열기', tag: '명령', icon: 'fa-comments', run: () => openChatModal() },
                { title: '활동 · 접속 로그 보기', sub: '글 작성·수정·삭제 및 접속 기록 확인', tag: '관리', icon: 'fa-clipboard-list', run: () => openActivityLogModal('activity') },
                { title: '다크 모드 전환', sub: '라이트 / 야간 다크 테마 토글', tag: '테마', icon: 'fa-moon', run: () => toggleDarkMode() },
                { title: 'PC 와이드 레이아웃', sub: '넓은 화면(최대 1800px)으로 보기', tag: '레이아웃', icon: 'fa-expand', run: () => setPcLayout('wide') },
                { title: 'PC 2단 채팅 고정 모드', sub: '오른쪽에 실시간 대화창 상시 고정', tag: '레이아웃', icon: 'fa-table-columns', run: () => setPcLayout('split') },
                { title: 'PC 기본 레이아웃', sub: '표준 중앙 정렬로 복귀', tag: '레이아웃', icon: 'fa-compress', run: () => setPcLayout('default') },
                { title: '홈으로 이동', sub: 'D-Day · 배너 · 다가오는 일정', tag: '탭', icon: 'fa-house', run: () => switchView('home') },
                { title: '캘린더로 이동', sub: '월간 일정 · 다이어리', tag: '탭', icon: 'fa-calendar-check', run: () => switchView('calendar') },
                { title: '데이트 플래너로 이동', sub: '하루 코스 · 챙길 물품 메모', tag: '탭', icon: 'fa-clipboard-check', run: () => switchView('planner') },
                { title: '데이트 장소로 이동', sub: '맛집 · 카페 위시리스트', tag: '탭', icon: 'fa-map-location-dot', run: () => switchView('places') },
                { title: '커플존으로 이동', sub: '백문백답 Q&A · 사랑의 쿠폰북', tag: '탭', icon: 'fa-heart-pulse', run: () => switchView('couple') },
                { title: '스토리로 이동', sub: '사진 갤러리 · 자유 일상', tag: '탭', icon: 'fa-images', run: () => switchView('board') },
                { title: '공간 설정 열기', sub: '푸시 알람 · 배너 · PWA 설치', tag: '설정', icon: 'fa-sliders', run: () => showModal('settingsModal') },
            ];

            const results = [];
            actions.forEach(a => {
                if (!q || `${a.title} ${a.sub} ${a.tag}`.toLowerCase().includes(q)) results.push(a);
            });

            if (q) {
                (postsData || []).slice(0, 80).forEach(p => {
                    const prts = (p.author || '').split('|');
                    const title = prts[2] || '무제';
                    const cat = prts[3] || '일상';
                    const dateStr = prts[4] || '';
                    if (`${title} ${(typeof extractPostMeta === 'function' ? extractPostMeta(p.content || '').text : (p.content || ''))} ${cat} ${dateStr}`.toLowerCase().includes(q)) {
                        results.push({
                            title,
                            sub: `${cat} · ${dateStr || '기록'}`,
                            tag: cat,
                            icon: cat === '일정' ? 'fa-calendar-day' : 'fa-book-open',
                            run: () => openDetail(p.id),
                        });
                    }
                });
                (placesData || []).forEach(pl => {
                    if (`${pl.name || ''} ${pl.address || ''} ${pl.notes || ''} ${pl.category || ''}`.toLowerCase().includes(q)) {
                        results.push({
                            title: pl.name || '장소',
                            sub: `${pl.category || '장소'} · ${pl.address || '지도 보기'}`,
                            tag: '장소',
                            icon: 'fa-location-dot',
                            run: () => switchView('places'),
                        });
                    }
                });
                (questionsData || []).forEach(qu => {
                    if (`${qu.question || ''} ${qu.category || ''}`.toLowerCase().includes(q)) {
                        results.push({
                            title: `Q. ${qu.question}`,
                            sub: qu.category || '커플 Q&A',
                            tag: 'Q&A',
                            icon: 'fa-circle-question',
                            run: () => { switchView('couple'); openAnswerQuestionModal(qu.id); },
                        });
                    }
                });
            }
            return results.slice(0, 18);
        }

        function renderCmdResults() {
            const inp = document.getElementById('cmdPaletteInput');
            const listEl = document.getElementById('cmdPaletteList');
            if (!listEl) return;
            cmdItemsCache = buildCmdCatalog(inp ? inp.value : '');
            if (cmdSelectedIdx >= cmdItemsCache.length) cmdSelectedIdx = 0;

            if (cmdItemsCache.length === 0) {
                listEl.innerHTML = `<div class="cal-search-empty">일치하는 명령이나 기록이 없습니다 🔍</div>`;
                return;
            }
            listEl.innerHTML = cmdItemsCache.map((item, idx) => `
                <div class="cmd-item ${idx === cmdSelectedIdx ? 'active' : ''}" onclick="executeCmdItem(${idx})">
                    <div class="cmd-item-left">
                        <span class="cmd-item-icon"><i class="fa-solid ${item.icon}"></i></span>
                        <div style="min-width:0;">
                            <div class="cmd-item-title">${escapeHtml(item.title)}</div>
                            <div class="cmd-item-sub">${escapeHtml(item.sub)}</div>
                        </div>
                    </div>
                    <span class="cmd-item-tag">${escapeHtml(item.tag)}</span>
                </div>
            `).join('');
        }

        function executeCmdItem(idx) {
            const item = cmdItemsCache[idx];
            closeCmdPalette();
            if (item && typeof item.run === 'function') item.run();
        }

        function handleCmdKeydown(e) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (cmdItemsCache.length > 0) {
                    cmdSelectedIdx = (cmdSelectedIdx + 1) % cmdItemsCache.length;
                    renderCmdResults();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (cmdItemsCache.length > 0) {
                    cmdSelectedIdx = (cmdSelectedIdx - 1 + cmdItemsCache.length) % cmdItemsCache.length;
                    renderCmdResults();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                executeCmdItem(cmdSelectedIdx);
            }
        }
    

        // ==========================================================================
        // [28. v4.8: 모바일 바텀시트 스와이프 닫기 · 기분 위젯 · 타임캡슐 · 가계부/리캡 · 타이핑 인디케이터]
        // ==========================================================================
        function initMobileSheetSwipeDismiss() {
            let activeSheet = null;
            let activeOverlay = null;
            let startY = 0;
            let currentDy = 0;

            document.addEventListener('touchstart', (e) => {
                if (window.innerWidth > 600 || !e.touches || e.touches.length !== 1) return;
                const header = e.target.closest('.modal-header');
                if (!header) return;
                const overlay = header.closest('.modal-overlay.active');
                if (!overlay || ['confirmModal', 'authorSelectModal', 'lightbox', 'cmdPaletteModal'].includes(overlay.id)) return;
                const sheet = overlay.querySelector('.modal-content');
                if (!sheet) return;
                activeOverlay = overlay;
                activeSheet = sheet;
                startY = e.touches[0].clientY;
                currentDy = 0;
                activeSheet.style.transition = 'none';
            }, { passive: true });

            document.addEventListener('touchmove', (e) => {
                if (!activeSheet || !e.touches || e.touches.length !== 1) return;
                const dy = e.touches[0].clientY - startY;
                if (dy > 0) {
                    currentDy = dy;
                    activeSheet.style.transform = `translateY(${dy}px)`;
                }
            }, { passive: true });

            document.addEventListener('touchend', () => {
                if (!activeSheet || !activeOverlay) return;
                activeSheet.style.transition = '';
                if (currentDy > 90) {
                    const id = activeOverlay.id;
                    if (id === 'chatModal') closeChatModal();
                    else hideModal(id);
                } else {
                    activeSheet.style.transform = 'translateY(0)';
                }
                activeSheet = null;
                activeOverlay = null;
                currentDy = 0;
            }, { passive: true });
        }

        // ---------- 1) 홈 '오늘의 기분 & 한마디' 실시간 상태 위젯 ----------
        let selectedMoodEmoji = '🥰';
        function parseMoodSetting(raw, defaultEmoji) {
            if (!raw) return { emoji: defaultEmoji, text: '오늘 기분 남기기' };
            try {
                const obj = JSON.parse(raw);
                return { emoji: obj.emoji || defaultEmoji, text: obj.text || '오늘 기분 남기기' };
            } catch (_) {
                return { emoji: defaultEmoji, text: String(raw).slice(0, 24) };
            }
        }

        function renderMoodWidgets() {
            const hini = parseMoodSetting(siteSettings.mood_hini, '🥰');
            const hyoni = parseMoodSetting(siteSettings.mood_hyoni, '😊');
            const e1 = document.getElementById('moodEmojiHini');
            const t1 = document.getElementById('moodTextHini');
            const e2 = document.getElementById('moodEmojiHyoni');
            const t2 = document.getElementById('moodTextHyoni');
            if (e1) e1.innerText = hini.emoji;
            if (t1) t1.innerText = hini.text;
            if (e2) e2.innerText = hyoni.emoji;
            if (t2) t2.innerText = hyoni.text;
        }

        function handleMoodPillClick(targetWho) {
            const myName = (user && user.fullName) ? user.fullName : '';
            const amIBoy = myName === '효니' || myName.includes('효');
            const myKey = amIBoy ? '효니' : '히니';
            if (targetWho !== myKey) {
                const partnerMood = targetWho === '효니'
                    ? parseMoodSetting(siteSettings.mood_hyoni, '😊')
                    : parseMoodSetting(siteSettings.mood_hini, '🥰');
                showToast(`${targetWho}님의 상태: ${partnerMood.emoji} ${partnerMood.text}`);
                return;
            }
            const mine = amIBoy
                ? parseMoodSetting(siteSettings.mood_hyoni, '😊')
                : parseMoodSetting(siteSettings.mood_hini, '🥰');
            selectedMoodEmoji = mine.emoji;
            const inp = document.getElementById('moodTextInput');
            if (inp) inp.value = mine.text === '오늘 기분 남기기' ? '' : mine.text;
            document.querySelectorAll('#moodEmojiGrid .mood-pick-btn').forEach(b => {
                b.classList.toggle('active', b.innerText.trim() === selectedMoodEmoji);
            });
            showModal('moodModal');
        }

        function selectMoodEmoji(emoji, btnEl) {
            selectedMoodEmoji = emoji;
            document.querySelectorAll('#moodEmojiGrid .mood-pick-btn').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
        }

        async function saveMyMood() {
            const myName = (user && user.fullName) ? user.fullName : '';
            const amIBoy = myName === '효니' || myName.includes('효');
            const key = amIBoy ? 'mood_hyoni' : 'mood_hini';
            const text = (document.getElementById('moodTextInput')?.value || '').trim() || '오늘도 행복해 💕';
            const payload = JSON.stringify({ emoji: selectedMoodEmoji, text, updatedAt: new Date().toISOString() });
            siteSettings[key] = payload;
            renderMoodWidgets();
            hideModal('moodModal');
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key, value: payload }),
                });
                showToast(`상태가 업데이트되었어요! ${selectedMoodEmoji}`);
            } catch (_) {
                showToast('상태 저장 중 오류가 발생했습니다.');
            }
        }

        // ---------- 2) 타임캡슐 편지 ----------
        let capsulesData = [];
        async function loadCapsulesData() {
            try {
                const res = await fetch('/api/capsules', { credentials: 'same-origin', cache: 'no-store' });
                if (res.ok) {
                    const rows = await res.json();
                    if (Array.isArray(rows)) capsulesData = rows;
                }
            } catch (_) {}
            renderCapsulesList();
        }

        function renderCapsulesList() {
            const grid = document.getElementById('capsulesCardsGrid');
            if (!grid) return;
            if (!capsulesData || capsulesData.length === 0) {
                grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:42px 20px; background:var(--surface); border:1px dashed var(--border-light); border-radius:var(--radius-md); color:var(--text-muted);">
                    <i class="fa-solid fa-hourglass-half" style="font-size:2.4rem; color:var(--primary); opacity:0.5; margin-bottom:10px; display:block;"></i>
                    <p style="font-weight:800; color:var(--text-main);">아직 봉인된 타임캡슐 편지가 없어요.</p>
                    <p style="font-size:0.86rem; margin-top:4px;">기념일이나 생일에 열릴 비밀 편지를 미리 써보세요 💌</p>
                </div>`;
                return;
            }
            grid.innerHTML = capsulesData.map(c => {
                const diff = getDaysDiffFromToday(c.unlock_date);
                const isLocked = !!c.locked;
                const badgeText = isLocked
                    ? `🔒 D-${Math.max(diff, 1)} · ${escapeHtml(c.unlock_date)} 개봉`
                    : (c.is_opened ? `💌 개봉 완료 (${escapeHtml(c.unlock_date)})` : `✨ 지금 개봉 가능!`);
                return `
                    <div class="capsule-card ${!isLocked ? 'ready' : ''}">
                        <div>
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
                                <span class="capsule-badge">${badgeText}</span>
                                <button type="button" class="btn-close edit-mode-only-inline" onclick="deleteCapsule(${Number(c.id)})" title="삭제" style="color:#FC8181; width:26px; height:26px; font-size:0.95rem;">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                            <h4 style="font-size:1.12rem; font-weight:800; color:var(--text-main); margin-bottom:6px;">${escapeHtml(c.title)}</h4>
                            <p style="font-size:0.82rem; color:var(--text-muted); font-weight:700;">From. ${escapeHtml(c.sender)} ➔ To. ${escapeHtml(c.receiver)}</p>
                        </div>
                        <button type="button" class="btn-submit" style="padding:10px 14px; font-size:0.86rem; ${isLocked ? 'background:var(--text-muted); box-shadow:none;' : ''}" onclick="openCapsuleLetter(${Number(c.id)})">
                            <i class="fa-solid ${isLocked ? 'fa-lock' : 'fa-envelope-open-text'}"></i>
                            ${isLocked ? '개봉일까지 기다리는 중' : (c.is_opened ? '편지 다시 읽기' : '지금 타임캡슐 열기 💌')}
                        </button>
                    </div>
                `;
            }).join('');
        }

        function openAddCapsuleModal() {
            const nextMonth = new Date(Date.now() + 30 * 86400 * 1000);
            const dateInp = document.getElementById('capsuleUnlockDate');
            if (dateInp) dateInp.value = getFormattedDate(nextMonth);
            const titleInp = document.getElementById('capsuleTitleInput');
            const contInp = document.getElementById('capsuleContentInput');
            if (titleInp) titleInp.value = '';
            if (contInp) contInp.value = '';
            const recvSel = document.getElementById('capsuleReceiverSelect');
            if (recvSel && user && user.fullName) {
                recvSel.value = user.fullName.includes('효') ? '히니' : '효니';
            }
            showModal('addCapsuleModal');
        }

        async function submitAddCapsule() {
            const title = (document.getElementById('capsuleTitleInput')?.value || '').trim();
            const content = (document.getElementById('capsuleContentInput')?.value || '').trim();
            const unlock_date = (document.getElementById('capsuleUnlockDate')?.value || '').trim();
            const receiver = document.getElementById('capsuleReceiverSelect')?.value || '히니';
            const sender = (user && user.fullName) ? user.fullName : '우리';
            if (!title || !content || !unlock_date) return showToast('제목, 내용, 개봉일을 모두 입력해주세요.');
            try {
                const res = await fetch('/api/capsules', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title, content, sender, receiver, unlock_date }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) return showToast(data.error || '봉인에 실패했습니다.');
                hideModal('addCapsuleModal');
                await loadCapsulesData();
                showToast('타임캡슐이 안전하게 봉인되었어요! ⏳');
            } catch (_) {
                showToast('네트워크 오류가 발생했습니다.');
            }
        }

        async function openCapsuleLetter(cId) {
            const target = capsulesData.find(x => Number(x.id) === Number(cId));
            if (!target) return;
            if (target.locked) {
                showToast(`${target.unlock_date} 자정부터 열 수 있어요 🔒`);
                return;
            }
            try {
                const res = await fetch('/api/capsules', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'open', id: cId }),
                });
                const data = await res.json().catch(() => ({}));
                const cap = data.capsule || target;
                const metaEl = document.getElementById('openCapsuleMeta');
                const titleEl = document.getElementById('openCapsuleTitle');
                const contEl = document.getElementById('openCapsuleContent');
                if (metaEl) metaEl.innerText = `From. ${cap.sender} ➔ To. ${cap.receiver} · ${cap.unlock_date} 개봉`;
                if (titleEl) titleEl.innerText = cap.title;
                if (contEl) contEl.innerText = cap.content || '(내용 없음)';
                showModal('openCapsuleModal');
                spawnHeartParticles();
                loadCapsulesData();
            } catch (_) {
                showToast('편지를 여는 중 오류가 발생했습니다.');
            }
        }

        function deleteCapsule(cId) {
            showConfirm(async () => {
                await fetch('/api/capsules', {
                    method: 'DELETE',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: cId }),
                });
                await loadCapsulesData();
                showToast('타임캡슐이 삭제되었습니다.');
            });
        }

        // ---------- 3) 데이트 가계부 & 월별 추억 리캡 ----------
        let recapDate = new Date();
        function changeRecapMonth(offset) {
            recapDate = new Date(recapDate.getFullYear(), recapDate.getMonth() + offset, 1);
            renderRecapDashboard();
        }

        async function renderRecapDashboard() {
            const y = recapDate.getFullYear();
            const m = recapDate.getMonth() + 1;
            const ymPrefix = `${y}-${String(m).padStart(2, '0')}`;
            const titleEl = document.getElementById('recapMonthTitle');
            if (titleEl) titleEl.innerText = `${y}년 ${m}월 추억 & 가계부`;

            const planMap = new Map();
            try {
                const res = await fetch('/api/planner', { credentials: 'same-origin', cache: 'no-store' });
                if (res.ok) {
                    const rows = await res.json();
                    if (Array.isArray(rows)) {
                        rows.forEach(r => { if (r && r.plan_date) planMap.set(r.plan_date, r); });
                    }
                }
            } catch (_) {}
            // 로컬에서 방금 수정/추가한 플래너 데이터도 즉시 합쳐 실시간 가계부 반영
            if (typeof plannerData === 'object' && plannerData) {
                Object.keys(plannerData).forEach(dt => {
                    const lp = plannerData[dt];
                    if (lp && Array.isArray(lp.timetable)) {
                        planMap.set(dt, { plan_date: dt, timetable: lp.timetable });
                    }
                });
            }

            const monthPlans = Array.from(planMap.values()).filter(p => String(p.plan_date || '').startsWith(ymPrefix));
            const expenseRows = [];
            let totalCost = 0;
            monthPlans.forEach(p => {
                let slots = [];
                try { slots = typeof p.timetable_json === 'string' ? JSON.parse(p.timetable_json || '[]') : (p.timetable || []); } catch (_) {}
                const paidSlots = slots.filter(x => Number(x.cost) > 0);
                const dayCost = paidSlots.reduce((s, x) => s + (Number(x.cost) || 0), 0);
                if (dayCost > 0) {
                    totalCost += dayCost;
                    const names = paidSlots.map(x => `${x.title || x.place || '코스'} (${Number(x.cost).toLocaleString()}원)`).join(' · ');
                    expenseRows.push({ date: p.plan_date, cost: dayCost, names });
                }
            });
            expenseRows.sort((a, b) => b.date.localeCompare(a.date));

            const monthPosts = (postsData || []).filter(p => {
                const prts = (p.author || '').split('|');
                const d = prts[4] || prts[6] || '';
                return String(d).startsWith(ymPrefix);
            });
            let photoCount = 0;
            monthPosts.forEach(p => { photoCount += parseImageUrls(p.image_url).length; });
            const visitedCount = (placesData || []).filter(p => p.visited).length;

            const kpiEl = document.getElementById('recapKpiGrid');
            if (kpiEl) {
                kpiEl.innerHTML = `
                    <div class="recap-kpi-card"><span class="recap-kpi-label">이번 달 기록</span><span class="recap-kpi-val">${monthPosts.length}개</span></div>
                    <div class="recap-kpi-card"><span class="recap-kpi-label">남긴 사진</span><span class="recap-kpi-val">${photoCount}장</span></div>
                    <div class="recap-kpi-card"><span class="recap-kpi-label">다녀온 장소</span><span class="recap-kpi-val">${visitedCount}곳</span></div>
                    <div class="recap-kpi-card"><span class="recap-kpi-label">이번 달 지출</span><span class="recap-kpi-val" style="color:var(--primary);">${totalCost.toLocaleString()}원</span></div>
                `;
            }
            const costBadge = document.getElementById('recapTotalCostBadge');
            if (costBadge) costBadge.innerText = `합계 ${totalCost.toLocaleString()}원`;

            const listEl = document.getElementById('recapExpenseList');
            if (!listEl) return;
            if (expenseRows.length === 0) {
                listEl.innerHTML = `<div style="text-align:center; padding:24px 10px; color:var(--text-muted); font-size:0.9rem;">이번 달 플래너에 기록된 데이트 지출이 없습니다.<br>플래너 일정에 예상 비용을 입력하면 자동 집계됩니다 💳</div>`;
                return;
            }
            const maxDayCost = Math.max(...expenseRows.map(r => r.cost), 1);
            listEl.innerHTML = expenseRows.map(r => {
                const pct = Math.max(8, Math.round((r.cost / maxDayCost) * 100));
                return `
                    <div class="recap-expense-row" style="cursor:pointer;" onclick="openPlannerForDate('${escapeHtml(r.date)}')">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                            <div style="min-width:0;">
                                <div style="font-size:0.9rem; font-weight:800; color:var(--text-main);">${escapeHtml(r.date)}</div>
                                <div style="font-size:0.78rem; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(r.names)}</div>
                            </div>
                            <span style="font-size:0.92rem; font-weight:800; color:var(--primary); flex-shrink:0;">${r.cost.toLocaleString()}원</span>
                        </div>
                        <div class="recap-expense-bar-track"><div class="recap-expense-bar-fill" style="width:${pct}%;"></div></div>
                    </div>
                `;
            }).join('');
        }

        // ---------- 4) 채팅 실시간 입력 중("...") & 이전 대화 불러오기 ----------
        let lastTypingEmitAt = 0;
        let _typingIdleTimer = null;
        let chatNoMoreOlder = false;

        function clearChatTypingState() {
            if (_typingIdleTimer) { clearTimeout(_typingIdleTimer); _typingIdleTimer = null; }
            lastTypingEmitAt = 0;
            const sender = (user && user.fullName) ? user.fullName : '';
            if (!sender) return;
            fetch('/api/chat', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'typing', sender, isTyping: false }),
            }).catch(() => {});
        }

        function emitChatTyping() {
            const inp = document.getElementById('chatMessageInput');
            if (inp && !inp.value.trim()) {
                clearChatTypingState();
                return;
            }
            if (_typingIdleTimer) clearTimeout(_typingIdleTimer);
            _typingIdleTimer = setTimeout(() => clearChatTypingState(), 3500);
            const now = Date.now();
            if (now - lastTypingEmitAt < 2200) return;
            lastTypingEmitAt = now;
            const sender = (user && user.fullName) ? user.fullName : '';
            if (!sender) return;
            fetch('/api/chat', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'typing', sender, isTyping: true }),
            }).catch(() => {});
        }

        function renderChatTypingIndicator(typingState) {
            const bar = document.getElementById('chatTypingIndicator');
            const txt = document.getElementById('chatTypingText');
            if (!bar || !txt) return;
            const myName = (user && user.fullName) ? user.fullName : '';
            const now = Date.now();
            const activePartner = Object.entries(typingState || {}).find(([name, ts]) => {
                return name && name !== myName && (now - Number(ts || 0)) < 4500;
            });
            if (activePartner) {
                txt.innerText = `${activePartner[0]}님이 입력 중...`;
                bar.classList.add('show');
            } else {
                bar.classList.remove('show');
            }
        }

        async function loadOlderChats() {
            if (!chatMessages || chatMessages.length === 0) return;
            const oldestId = chatMessages[0].id;
            const box = document.getElementById('chatMessagesList');
            const prevHeight = box ? box.scrollHeight : 0;
            try {
                const res = await fetch(`/api/chat?beforeId=${oldestId}`, { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) return;
                const older = await res.json();
                if (!Array.isArray(older) || older.length === 0) {
                    chatNoMoreOlder = true;
                    renderChatMessages();
                    showToast('가장 처음 대화까지 모두 불러왔습니다.');
                    return;
                }
                chatMessages = [...older, ...chatMessages];
                renderChatMessages();
                if (box) box.scrollTop = Math.max(0, box.scrollHeight - prevHeight);
            } catch (_) {}
        }

        // ---------- 5) 오늘의 기념일·타임캡슐 Cron 알림 수동 체크 ----------
        async function testAnniversaryCron() {
            try {
                const res = await fetch('/api/push/cron-preview', { method: 'POST', credentials: 'same-origin' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) return showToast(data.error || '기념일 체크에 실패했습니다.');
                if (data.alertCount > 0) {
                    showToast(`오늘/내일 알림 ${data.alertCount}건을 푸시로 발송했어요! 🎉`);
                } else {
                    showToast(`오늘(${data.todayKst}) 예정된 기념일·일정·개봉 캡슐이 없습니다 ✨`);
                }
            } catch (_) {
                showToast('네트워크 오류가 발생했습니다.');
            }
        }

        // === v4.8 즉시 로컬 미디어 복원 + 백그라운드 대표 사진 사전 예열 ===
        (function hydrateCachedMediaInstantly() {
            try {
                const raw = localStorage.getItem('our_story_media_cache_v1');
                if (!raw) return;
                const cached = JSON.parse(raw);
                if (cached.profile_1) {
                    const p1 = document.getElementById('profile1');
                    if (p1) p1.src = cached.profile_1;
                }
                if (cached.profile_2) {
                    const p2 = document.getElementById('profile2');
                    if (p2) p2.src = cached.profile_2;
                }
                if (Array.isArray(cached.banner_images) && cached.banner_images.length > 0) {
                    const firstBanner = document.querySelector('#slideTrack .banner-img');
                    if (firstBanner && cached.banner_images[0]) firstBanner.src = cached.banner_images[0];
                }
            } catch (_) {}
        })();

        let _didPrewarmImages = false;
        function prewarmTopImages() {
            if (_didPrewarmImages) return;
            _didPrewarmImages = true;
            const urls = [];
            try {
                (bannerImagesList || []).slice(0, 4).forEach(u => {
                    if (u && String(u).startsWith('/api/images/')) urls.push(u);
                });
                if (siteSettings && siteSettings.profile_1 && String(siteSettings.profile_1).startsWith('/api/images/')) urls.push(siteSettings.profile_1);
                if (siteSettings && siteSettings.profile_2 && String(siteSettings.profile_2).startsWith('/api/images/')) urls.push(siteSettings.profile_2);
                (postsData || []).slice(0, 8).forEach(p => {
                    const list = typeof parseImageUrls === 'function' ? parseImageUrls(p.image_url) : [];
                    if (list[0] && String(list[0]).startsWith('/api/images/')) urls.push(list[0]);
                });
            } catch (_) {}
            const unique = [...new Set(urls)].slice(0, 12);
            const run = () => {
                unique.forEach((u, idx) => {
                    setTimeout(() => {
                        fetch(u, { credentials: 'same-origin' }).catch(() => {});
                    }, idx * 140);
                });
            };
            if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1800 });
            else setTimeout(run, 600);
        }

        // === v4.8 홈 미니 월간 캘린더 로직 ===
        let homeMiniCalDate = new Date();
        function changeHomeMiniCalMonth(delta) {
            homeMiniCalDate = new Date(homeMiniCalDate.getFullYear(), homeMiniCalDate.getMonth() + delta, 1);
            renderHomeMiniCalendar();
        }
        function resetHomeMiniCalMonth() {
            homeMiniCalDate = new Date();
            renderHomeMiniCalendar();
        }
        function openHomeMiniCalDate(dateStr) {
            try {
                const parts = String(dateStr || '').split('-');
                if (parts.length === 3) {
                    currentCalDate = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
                }
            } catch (_) {}
            switchView('calendar', document.querySelectorAll('.nav-item')[1]);
            setTimeout(() => {
                try { renderCalendar(); } catch (_) {}
                try { openDayView(dateStr); } catch (_) {}
            }, 180);
        }
        function renderHomeMiniCalendar() {
            const grid = document.getElementById('homeMiniCalGrid');
            const titleEl = document.getElementById('homeMiniCalTitle');
            const subEl = document.getElementById('homeMiniCalSub');
            if (!grid || !titleEl) return;

            const year = homeMiniCalDate.getFullYear();
            const month = homeMiniCalDate.getMonth();
            titleEl.innerText = `${year}년 ${month + 1}월`;

            const firstDay = new Date(year, month, 1).getDay();
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const ymPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;

            const postDateSet = new Set();
            const schedDateSet = new Set();
            (postsData || []).forEach(p => {
                const d = String(p.event_date || p.created_at || '').split('~')[0].slice(0, 10);
                if (d.startsWith(ymPrefix)) {
                    if (String(p.category || '').includes('일정')) schedDateSet.add(d);
                    else postDateSet.add(d);
                }
            });
            const monthCount = new Set([...postDateSet, ...schedDateSet]).size;
            if (subEl) {
                subEl.innerText = monthCount > 0
                    ? `이번 달 기록·일정이 있는 날 ${monthCount}일 · 날짜를 눌러 바로 확인`
                    : '날짜를 누르면 해당 일정으로 바로 이동해요';
            }

            let html = '';
            for (let i = 0; i < firstDay; i++) {
                html += '<div class="mini-cal-cell is-empty"></div>';
            }
            for (let d = 1; d <= daysInMonth; d++) {
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const dow = (firstDay + d - 1) % 7;
                const cls = [
                    'mini-cal-cell',
                    dateStr === todayStr ? 'is-today' : '',
                    dow === 0 ? 'is-sun' : '',
                    dow === 6 ? 'is-sat' : ''
                ].filter(Boolean).join(' ');
                const hasPost = postDateSet.has(dateStr);
                const hasSched = schedDateSet.has(dateStr);
                const dots = (hasPost || hasSched)
                    ? `<span class="mini-cal-dots">${hasPost ? '<span class="mini-cal-dot"></span>' : ''}${hasSched ? '<span class="mini-cal-dot dot-plan"></span>' : ''}</span>`
                    : '<span class="mini-cal-dots"></span>';
                html += `<button type="button" class="${cls}" onclick="openHomeMiniCalDate('${dateStr}')"><span class="mini-cal-num">${d}</span>${dots}</button>`;
            }
            grid.innerHTML = html;
        }

        // === v4.8 메신저 대화방 꾸미기 · 검색 · 공지 고정 ===
        let chatSearchQuery = '';
        let _selectedChatWp = localStorage.getItem('couple_chat_wallpaper') || 'default';
        let _selectedChatFs = localStorage.getItem('couple_chat_fontsize') || 'md';

        function applyChatRoomPreferences() {
            const titleEl = document.getElementById('chatRoomTitleText');
            const roomTitle = (siteSettings && siteSettings.chat_room_title) || localStorage.getItem('couple_chat_room_title') || '둘만의 실시간 대화';
            if (titleEl) titleEl.innerText = roomTitle;

            const wp = (siteSettings && siteSettings.chat_wallpaper) || localStorage.getItem('couple_chat_wallpaper') || 'default';
            _selectedChatWp = wp;
            const fs = localStorage.getItem('couple_chat_fontsize') || 'md';
            _selectedChatFs = fs;

            const box = document.getElementById('chatMessagesList');
            if (box) {
                box.classList.remove('chat-wp-default', 'chat-wp-kakao', 'chat-wp-rose', 'chat-wp-lavender', 'chat-wp-mint', 'chat-wp-dark', 'chat-wp-photo');
                box.classList.add(`chat-wp-${wp}`);
                box.classList.remove('chat-fs-sm', 'chat-fs-md', 'chat-fs-lg');
                box.classList.add(`chat-fs-${fs}`);
            }

            renderChatPinnedNotice();
        }

        function openChatRoomSettings() {
            const inp = document.getElementById('chatRoomTitleInput');
            if (inp) inp.value = (siteSettings && siteSettings.chat_room_title) || localStorage.getItem('couple_chat_room_title') || '둘만의 실시간 대화';
            selectChatWallpaper(_selectedChatWp, false);
            selectChatFontSize(_selectedChatFs, false);
            showModal('chatRoomSettingsModal');
        }

        function selectChatWallpaper(wp, preview = true) {
            _selectedChatWp = wp;
            document.querySelectorAll('#chatWallpaperGrid .chat-wp-chip').forEach(el => {
                el.classList.toggle('active', el.getAttribute('data-wp') === wp);
            });
            if (preview) {
                const box = document.getElementById('chatMessagesList');
                if (box) {
                    box.classList.remove('chat-wp-default', 'chat-wp-kakao', 'chat-wp-rose', 'chat-wp-lavender', 'chat-wp-mint', 'chat-wp-dark', 'chat-wp-photo');
                    box.classList.add(`chat-wp-${wp}`);
                }
            }
        }

        function selectChatFontSize(fs, preview = true) {
            _selectedChatFs = fs;
            document.querySelectorAll('.chat-fs-btn').forEach(el => {
                el.classList.toggle('active', el.getAttribute('data-fs') === fs);
            });
            if (preview) {
                const box = document.getElementById('chatMessagesList');
                if (box) {
                    box.classList.remove('chat-fs-sm', 'chat-fs-md', 'chat-fs-lg');
                    box.classList.add(`chat-fs-${fs}`);
                }
            }
        }

        async function saveChatRoomSettings() {
            const inp = document.getElementById('chatRoomTitleInput');
            const newTitle = (inp ? inp.value.trim() : '') || '둘만의 실시간 대화';
            localStorage.setItem('couple_chat_room_title', newTitle);
            localStorage.setItem('couple_chat_wallpaper', _selectedChatWp);
            localStorage.setItem('couple_chat_fontsize', _selectedChatFs);
            if (siteSettings) {
                siteSettings.chat_room_title = newTitle;
                siteSettings.chat_wallpaper = _selectedChatWp;
            }
            applyChatRoomPreferences();
            hideModal('chatRoomSettingsModal');
            try {
                await Promise.all([
                    fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'chat_room_title', value: newTitle }) }),
                    fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'chat_wallpaper', value: _selectedChatWp }) })
                ]);
            } catch (_) {}
            showToast('대화방 꾸미기가 저장되었습니다 🎨');
        }

        function toggleChatSearchBar() {
            const bar = document.getElementById('chatSearchBar');
            const btn = document.getElementById('chatSearchToggleBtn');
            const inp = document.getElementById('chatSearchInput');
            if (!bar) return;
            const opening = !bar.classList.contains('open');
            bar.classList.toggle('open', opening);
            if (btn) btn.classList.toggle('active', opening);
            if (opening && inp) {
                setTimeout(() => inp.focus(), 120);
            } else {
                chatSearchQuery = '';
                if (inp) inp.value = '';
                renderChatMessages(false);
            }
        }

        function handleChatSearchInput() {
            const inp = document.getElementById('chatSearchInput');
            chatSearchQuery = inp ? inp.value : '';
            renderChatMessages(false);
        }

        function clearChatSearch() {
            const bar = document.getElementById('chatSearchBar');
            const btn = document.getElementById('chatSearchToggleBtn');
            const inp = document.getElementById('chatSearchInput');
            chatSearchQuery = '';
            if (inp) inp.value = '';
            if (bar) bar.classList.remove('open');
            if (btn) btn.classList.remove('active');
            renderChatMessages(false);
        }

        function renderChatPinnedNotice() {
            const bar = document.getElementById('chatPinnedNoticeBar');
            const txt = document.getElementById('chatPinnedNoticeText');
            if (!bar || !txt) return;
            const raw = (siteSettings && siteSettings.chat_pinned_notice) || '';
            if (!raw.trim()) {
                bar.classList.remove('visible', 'expanded');
                txt.innerText = '';
                return;
            }
            txt.innerText = raw;
            bar.classList.add('visible');
        }

        function toggleChatNoticeExpand() {
            const bar = document.getElementById('chatPinnedNoticeBar');
            if (bar) bar.classList.toggle('expanded');
        }

        async function pinChatMessage(id) {
            const target = (chatMessages || []).find(m => Number(m.id) === Number(id));
            if (!target || Number(target.is_deleted || 0) === 1) return;
            const text = `${target.sender || '우리'}: ${target.message || '사진 📸'}`.slice(0, 140);
            if (siteSettings) siteSettings.chat_pinned_notice = text;
            renderChatPinnedNotice();
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key: 'chat_pinned_notice', value: text })
                });
            } catch (_) {}
            showToast('채팅방 상단 공지로 고정했습니다 📌');
        }

        async function unpinChatNotice() {
            if (siteSettings) siteSettings.chat_pinned_notice = '';
            renderChatPinnedNotice();
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key: 'chat_pinned_notice', value: '' })
                });
            } catch (_) {}
            showToast('상단 공지를 내렸습니다.');
        }

        // === v4.8 다음 기념일 자동 D-Day 마일스톤 계산 ===
        function renderNextMilestone() {
            const chip = document.getElementById('homeNextMilestoneChip');
            if (!chip) return;
            const startStr = (siteSettings && siteSettings.dday_date) || '2025-01-01';
            const parts = String(startStr).split('-').map(Number);
            if (parts.length !== 3 || !parts[0]) { chip.style.display = 'none'; return; }
            const start = new Date(parts[0], parts[1] - 1, parts[2]);
            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const elapsed = Math.floor((today - start) / 86400000) + 1;

            const candidates = [];
            // Next 100-day milestone
            const next100 = Math.max(100, Math.ceil(elapsed / 100) * 100);
            const next100DaysLeft = next100 - elapsed;
            candidates.push({ label: `${next100}일`, daysLeft: next100DaysLeft });

            // Next yearly anniversary
            for (let y = 1; y <= 20; y++) {
                const anniv = new Date(parts[0] + y, parts[1] - 1, parts[2]);
                const diff = Math.round((anniv - today) / 86400000);
                if (diff >= 0) {
                    candidates.push({ label: `${y}주년`, daysLeft: diff });
                    break;
                }
            }
            candidates.sort((a, b) => a.daysLeft - b.daysLeft);
            const best = candidates[0];
            if (!best) { chip.style.display = 'none'; return; }
            chip.style.display = 'inline-flex';
            chip.innerText = best.daysLeft === 0
                ? `🎉 오늘은 ${best.label} 기념일이에요!`
                : `✨ ${best.label}까지 D-${best.daysLeft}`;
        }

        // === v4.8 커플 데이트 & 메뉴 랜덤 룰렛 ===
        const DEFAULT_ROULETTE_PRESETS = {
            food: ['삼겹살 🥓', '초밥·스시 🍣', '마라탕 🍲', '파스타·피자 🍝', '치킨 🍗', '떡볶이 🌶️', '샤브샤브 🥘', '국밥·수육 🥣'],
            date: ['영화관 데이트 🎬', '한강·바다 드라이브 🚗', '예쁜 카페 투어 ☕', '전시회·팝업스토어 🖼️', '만화카페·보드게임 🎲', '야시장·산책 🌙'],
            mission: ['10분 동안 어깨 안마 💆', '서로 칭찬 3가지 말하기 💖', '오늘 커피 사주기 ☕', '인생네컷 찍기 📸', '손잡고 산책하기 🤝']
        };
        let currentRoulettePreset = 'food';
        let _isRouletteSpinning = false;

        function getRouletteStore() {
            try {
                const raw = localStorage.getItem('couple_roulette_store_v1');
                if (raw) return JSON.parse(raw);
            } catch (_) {}
            return JSON.parse(JSON.stringify(DEFAULT_ROULETTE_PRESETS));
        }

        function saveRouletteStore(store) {
            try { localStorage.setItem('couple_roulette_store_v1', JSON.stringify(store)); } catch (_) {}
        }

        function setRoulettePreset(preset, btnEl) {
            currentRoulettePreset = preset;
            document.querySelectorAll('.roulette-preset-btn').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-preset') === preset);
            });
            renderRouletteItems();
        }

        function renderRouletteItems() {
            const wrap = document.getElementById('rouletteItemsList');
            if (!wrap) return;
            const store = getRouletteStore();
            const items = store[currentRoulettePreset] || DEFAULT_ROULETTE_PRESETS[currentRoulettePreset] || [];
            wrap.innerHTML = items.map((item, idx) => `
                <span class="roulette-item-chip">
                    ${escapeHtml(item)}
                    <button type="button" onclick="removeRouletteItem(${idx})" title="삭제"><i class="fa-solid fa-xmark"></i></button>
                </span>
            `).join('');
        }

        function addRouletteItem() {
            const inp = document.getElementById('rouletteNewItemInput');
            const val = inp ? inp.value.trim() : '';
            if (!val) return;
            const store = getRouletteStore();
            if (!Array.isArray(store[currentRoulettePreset])) store[currentRoulettePreset] = [];
            store[currentRoulettePreset].push(val);
            saveRouletteStore(store);
            if (inp) inp.value = '';
            renderRouletteItems();
        }

        function removeRouletteItem(idx) {
            const store = getRouletteStore();
            const list = store[currentRoulettePreset] || [];
            if (list.length <= 2) { showToast('최소 2개 이상의 후보가 필요해요!'); return; }
            list.splice(idx, 1);
            saveRouletteStore(store);
            renderRouletteItems();
        }

        function spinCoupleRoulette() {
            if (_isRouletteSpinning) return;
            const store = getRouletteStore();
            const items = store[currentRoulettePreset] || [];
            if (items.length === 0) { showToast('후보를 먼저 추가해 주세요!'); return; }
            _isRouletteSpinning = true;
            const box = document.getElementById('rouletteDisplayBox');
            const resEl = document.getElementById('rouletteResultText');
            const btn = document.getElementById('rouletteSpinBtn');
            if (box) box.classList.add('spinning');
            if (btn) btn.disabled = true;

            let step = 0;
            const totalSteps = 18;
            const winner = items[Math.floor(Math.random() * items.length)];
            const tick = () => {
                step++;
                if (resEl) {
                    resEl.innerText = step >= totalSteps ? `🎉 ${winner}` : items[Math.floor(Math.random() * items.length)];
                }
                if (step < totalSteps) {
                    const delay = 45 + Math.pow(step, 1.55) * 4;
                    setTimeout(tick, delay);
                } else {
                    _isRouletteSpinning = false;
                    if (box) box.classList.remove('spinning');
                    if (btn) btn.disabled = false;
                    showToast(`오늘의 선택: ${winner}`);
                }
            };
            tick();
        }

        // === v4.8 카테고리별 비주얼 테마 · 빠른 태그 · 홈 통계 리본 · 퀵 스티커 ===
        function getCategoryVisualMeta(rawCat) {
            const c = String(rawCat || '일상').trim();
            if (c.includes('데이트')) return { cls: 'cat-theme-date', emoji: '💕' };
            if (c.includes('맛집') || c.includes('카페')) return { cls: 'cat-theme-food', emoji: '🍽️' };
            if (c.includes('여행')) return { cls: 'cat-theme-travel', emoji: '✈️' };
            if (c.includes('갤러리')) return { cls: 'cat-theme-gallery', emoji: '📸' };
            if (c.includes('다이어리')) return { cls: 'cat-theme-diary', emoji: '📝' };
            if (c.includes('편지')) return { cls: 'cat-theme-letter', emoji: '💌' };
            if (c.includes('일정') || c.includes('기념일')) return { cls: 'cat-theme-schedule', emoji: '📅' };
            return { cls: 'cat-theme-daily', emoji: '🌿' };
        }

        function appendWriteTag(tagText) {
            const ta = document.getElementById('postContent');
            if (!ta) return;
            const cur = ta.value || '';
            ta.value = cur ? `${cur.trimEnd()}
${tagText}` : tagText;
            ta.focus();
        }

        function renderHomeStatsRibbon() {
            const postsEl = document.getElementById('statTotalPosts');
            const photosEl = document.getElementById('statTotalPhotos');
            const bucketEl = document.getElementById('statBucketDone');
            const capEl = document.getElementById('statCapsulesCnt');
            if (!postsEl) return;

            const totalPosts = Array.isArray(postsData) ? postsData.length : 0;
            let totalPhotos = 0;
            (postsData || []).forEach(p => {
                const list = typeof parseImageUrls === 'function' ? parseImageUrls(p.image_url) : [];
                totalPhotos += list.length;
            });
            let bucketDone = 0;
            try {
                const bRaw = siteSettings && siteSettings.bucket_list;
                const bArr = typeof bRaw === 'string' ? JSON.parse(bRaw) : (Array.isArray(bRaw) ? bRaw : []);
                bucketDone = bArr.filter(x => x && x.done).length;
            } catch (_) {}
            const capCnt = Array.isArray(capsulesData) ? capsulesData.length : 0;

            postsEl.innerText = `${totalPosts}`;
            if (photosEl) photosEl.innerText = `${totalPhotos}`;
            if (bucketEl) bucketEl.innerText = `${bucketDone}`;
            if (capEl) capEl.innerText = `${capCnt}`;
        }

        function toggleChatStickerTray() {
            const tray = document.getElementById('chatStickerTray');
            const btn = document.getElementById('chatStickerToggleBtn');
            if (!tray) return;
            const open = !tray.classList.contains('open');
            tray.classList.toggle('open', open);
            if (btn) btn.classList.toggle('active', open);
        }

        function sendQuickChatSticker(text) {
            const inp = document.getElementById('chatMessageInput');
            if (!inp) return;
            inp.value = text;
            const tray = document.getElementById('chatStickerTray');
            const btn = document.getElementById('chatStickerToggleBtn');
            if (tray) tray.classList.remove('open');
            if (btn) btn.classList.remove('active');
            sendChatMessage();
        }

        // === v4.8 대분류·소분류 스토리 계층 · 북마크 · 홈 팝업 · 긴 여행일정 · 채팅 스크롤 ===
        let currentBoardMainCat = '전체';
        let currentBoardSubCat = '전체';

        const BOARD_SUBCAT_MAP = {
            '전체': ['전체', '북마크 ⭐'],
            '다이어리': ['전체', '일상', '다이어리', '편지'],
            '게시판': ['전체', '데이트', '맛집·카페'],
            '여행일정': ['전체', '일정'],
            '갤러리': ['전체', '갤러리']
        };

        function setBoardMainCategory(mainCat, btnEl) {
            currentBoardMainCat = mainCat;
            currentBoardSubCat = '전체';
            currentBoardTab = (mainCat === '갤러리') ? '갤러리' : mainCat;
            boardCurrentPage = 1;
            document.querySelectorAll('.board-tab').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            renderBoardSubCategoryBar();
            updateBoardWriteButtonLabel();
            renderBoardList();
        }

        function setBoardSubCategory(subCat) {
            currentBoardSubCat = subCat;
            boardCurrentPage = 1;
            renderBoardSubCategoryBar();
            renderBoardList();
        }

        function renderBoardSubCategoryBar() { renderBoardTagFilterBar(); }

        function getPostBookmarks() {
            try { return JSON.parse(localStorage.getItem('our_story_bookmarks_v1') || '[]'); } catch (_) { return []; }
        }
        function togglePostBookmark(postId, e) {
            if (e) e.stopPropagation();
            const list = getPostBookmarks();
            const numId = Number(postId);
            const idx = list.indexOf(numId);
            if (idx >= 0) list.splice(idx, 1);
            else list.push(numId);
            localStorage.setItem('our_story_bookmarks_v1', JSON.stringify(list));
            showToast(idx >= 0 ? '북마크에서 해제했어요.' : '북마크에 저장했어요 ⭐');
            renderBoardList();
        }

        function matchesBoardHierarchy(cat, postId) {
            const c = String(cat || '일상').trim();
            if (currentBoardMainCat === '전체') {
                if (currentBoardSubCat === '북마크 ⭐') {
                    return getPostBookmarks().includes(Number(postId));
                }
                return true;
            }
            if (currentBoardMainCat === '다이어리') {
                const allowed = ['일상', '다이어리', '편지'];
                if (!allowed.includes(c)) return false;
                return currentBoardSubCat === '전체' || c === currentBoardSubCat;
            }
            if (currentBoardMainCat === '게시판') {
                const allowed = ['데이트', '맛집·카페'];
                if (!allowed.includes(c)) return false;
                return currentBoardSubCat === '전체' || c === currentBoardSubCat;
            }
            if (currentBoardMainCat === '여행일정') {
                const allowed = ['긴 여행일정', '여행', '일정'];
                if (!allowed.includes(c)) return false;
                if (currentBoardSubCat === '전체') return true;
                if (currentBoardSubCat === '긴 여행일정') return c === '긴 여행일정' || c === '여행';
                return c === currentBoardSubCat;
            }
            if (currentBoardMainCat === '갤러리') {
                return c === '갤러리';
            }
            return true;
        }

        function formatTripRangeBadge(rawDate) {
            const s = String(rawDate || '');
            if (!s.includes('~')) return '';
            const [d1, d2] = s.split('~');
            if (!d1 || !d2 || d2 <= d1) return '';
            const t1 = new Date(d1 + 'T00:00:00');
            const t2 = new Date(d2 + 'T00:00:00');
            const nights = Math.round((t2 - t1) / 86400000);
            if (isNaN(nights) || nights <= 0) return '';
            return `${nights}박 ${nights + 1}일`;
        }

        function updateTripDurationPreview() {
            const d1 = document.getElementById('postDate')?.value;
            const d2 = document.getElementById('postEndDate')?.value;
            const badge = document.getElementById('tripDurationBadge');
            if (!badge) return;
            if (!d1 || !d2 || d2 <= d1) {
                badge.innerText = '당일 일정';
                return;
            }
            const nights = Math.round((new Date(d2 + 'T00:00:00') - new Date(d1 + 'T00:00:00')) / 86400000);
            badge.innerText = `${nights}박 ${nights + 1}일 여행`;
        }

        function insertTripCourseTemplate() {
            const d1 = document.getElementById('postDate')?.value;
            const d2 = document.getElementById('postEndDate')?.value;
            const ta = document.getElementById('postContent');
            if (!ta) return;
            let days = 2;
            if (d1 && d2 && d2 >= d1) {
                days = Math.min(10, Math.max(1, Math.round((new Date(d2 + 'T00:00:00') - new Date(d1 + 'T00:00:00')) / 86400000) + 1));
            }
            const blocks = [];
            for (let i = 1; i <= days; i++) {
                blocks.push(`[${i}일차]\n• 오전: \n• 점심: \n• 오후: \n• 숙소/저녁: `);
            }
            const tpl = blocks.join('\n\n');
            ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${tpl}` : tpl;
            ta.focus();
            showToast(`${days}일치 여행 코스 양식을 넣었어요 ✈️`);
        }

        function openHomeSummaryPopup(type) {
            const titleEl = document.getElementById('homeSummaryPopupTitle');
            const bodyEl = document.getElementById('homeSummaryPopupBody');
            if (!titleEl || !bodyEl) return;

            if (type === 'posts') {
                titleEl.innerHTML = '💌 최근 추억 글';
                const recent = (postsData || []).slice(0, 15);
                bodyEl.innerHTML = recent.length
                    ? recent.map(p => {
                        const prts = (p.author || '').split('|');
                        const meta = getCategoryVisualMeta(prts[3]);
                        return `<div class="home-popup-item" onclick="hideModal('homeSummaryPopupModal'); openDetail(${p.id});">
                            <span style="font-size:1.3rem;">${meta.emoji}</span>
                            <div style="min-width:0; flex:1;">
                                <div style="font-weight:800; font-size:0.92rem; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(prts[2] || '무제')}</div>
                                <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(prts[3] || '일상')} · ${escapeHtml(prts[4] || '')} · ${escapeHtml(prts[0] || '우리')}</div>
                            </div>
                        </div>`;
                    }).join('')
                    : '<p style="text-align:center; color:var(--text-muted); padding:24px 0;">아직 작성된 추억 글이 없어요.</p>';
            } else if (type === 'photos') {
                titleEl.innerHTML = '📸 최근 커플 사진';
                const photoEntries = [];
                (postsData || []).forEach(p => {
                    const list = typeof parseImageUrls === 'function' ? parseImageUrls(p.image_url) : [];
                    list.forEach((u, idx) => photoEntries.push({ url: u, postId: p.id, idx }));
                });
                bodyEl.innerHTML = photoEntries.length
                    ? `<div class="home-popup-photo-grid">${photoEntries.slice(0, 18).map(it => `
                        <div class="home-popup-photo-tile" onclick="openPostLightbox(${it.postId}, ${it.idx})">
                            <img src="${it.url}" alt="커플 사진" loading="lazy" decoding="async">
                        </div>
                    `).join('')}</div>`
                    : '<p style="text-align:center; color:var(--text-muted); padding:24px 0;">아직 업로드된 사진이 없어요.</p>';
            } else if (type === 'buckets') {
                titleEl.innerHTML = '✨ 완료한 버킷리스트';
                let bArr = [];
                try {
                    const raw = siteSettings && siteSettings.bucket_list;
                    bArr = typeof raw === 'string' ? JSON.parse(raw) : (Array.isArray(raw) ? raw : []);
                } catch (_) {}
                const doneList = bArr.filter(x => x && x.done);
                bodyEl.innerHTML = doneList.length
                    ? doneList.map(b => `<div class="home-popup-item"><span>✅</span><span style="font-weight:700; font-size:0.9rem;">${escapeHtml(b.text || b.title || '')}</span></div>`).join('')
                    : '<p style="text-align:center; color:var(--text-muted); padding:24px 0;">아직 완료된 버킷리스트가 없어요.</p>';
            } else if (type === 'capsules') {
                titleEl.innerHTML = '⏳ 타임캡슐 편지함';
                const list = Array.isArray(capsulesData) ? capsulesData : [];
                bodyEl.innerHTML = list.length
                    ? list.map(c => `<div class="home-popup-item" onclick="hideModal('homeSummaryPopupModal'); switchView('couple'); switchCoupleTab('capsules');">
                        <span style="font-size:1.3rem;">${c.locked ? '🔒' : '💌'}</span>
                        <div style="min-width:0; flex:1;">
                            <div style="font-weight:800; font-size:0.9rem;">${escapeHtml(c.title || '비밀 편지')}</div>
                            <div style="font-size:0.76rem; color:var(--text-muted);">개봉일 ${escapeHtml(c.unlock_date || '')} · ${c.locked ? '잠금 중' : '열람 가능'}</div>
                        </div>
                    </div>`).join('')
                    : '<p style="text-align:center; color:var(--text-muted); padding:24px 0;">봉인된 타임캡슐이 없어요.</p>';
            }
            showModal('homeSummaryPopupModal');
        }

        function scrollChatToBottom(smooth = true) {
            const box = document.getElementById('chatMessagesList');
            if (!box) return;
            box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
        }

        (function initV47Enhancements() {
            try { renderBoardSubCategoryBar(); } catch (_) {}
            const box = document.getElementById('chatMessagesList');
            const btn = document.getElementById('chatScrollBottomBtn');
            if (box && btn) {
                box.addEventListener('scroll', () => {
                    const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
                    btn.classList.toggle('visible', dist > 160);
                }, { passive: true });
            }
        })();

        // ================= [v4.12 접속 기록(Access Logs) 자동 기록 및 조회] =================
        function isStandalonePwaMode() {
            return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
        }

        async function recordAccessLog(action = '앱 접속') {
            try {
                const who = (user && user.fullName) ? user.fullName : '미선택';
                await fetch('/api/access-logs', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        userName: who,
                        action,
                        isPwa: isStandalonePwaMode()
                    })
                });
            } catch (_) {}
        }

        function formatShortVisitTime(str) {
            if (!str) return '-';
            // '2026-12-15 16:27:03' -> '12.15 16:27'
            const m = String(str).match(/^\d{4}-(\d{2})-(\d{2})\s+(\d{2}:\d{2})/);
            return m ? `${m[1]}.${m[2]} ${m[3]}` : str;
        }

        async function loadAccessLogs(showFeedback = false) {
            const listEl = document.getElementById('accessLogsList');
            const lastHiniEl = document.getElementById('accessLastHini');
            const lastHyoniEl = document.getElementById('accessLastHyoni');
            if (!listEl) return;
            try {
                const res = await fetch('/api/access-logs', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) throw new Error('조회 실패');
                const data = await res.json();
                const logs = Array.isArray(data.logs) ? data.logs : [];
                const lastHini = data.lastByRole && data.lastByRole.hini;
                const lastHyoni = data.lastByRole && data.lastByRole.hyoni;

                if (lastHiniEl) {
                    lastHiniEl.innerText = lastHini
                        ? `${formatShortVisitTime(lastHini.visited_at)} (${lastHini.device_type})`
                        : '기록 없음';
                }
                if (lastHyoniEl) {
                    lastHyoniEl.innerText = lastHyoni
                        ? `${formatShortVisitTime(lastHyoni.visited_at)} (${lastHyoni.device_type})`
                        : '기록 없음';
                }

                if (logs.length === 0) {
                    listEl.innerHTML = '<div class="access-logs-empty">아직 저장된 접속 기록이 없어요.</div>';
                } else {
                    listEl.innerHTML = logs.map((row) => {
                        const roleCls = row.user_role === 'hini' ? 'hini' : (row.user_role === 'hyoni' ? 'hyoni' : 'couple');
                        const subParts = [row.device_type, row.browser, row.region || row.ip_masked].filter(Boolean);
                        return `
                            <div class="access-log-row">
                                <div class="access-log-left">
                                    <span class="access-role-badge ${roleCls}">${escapeHtml(row.user_name || '미선택')}</span>
                                    <span class="access-log-meta">${escapeHtml(row.action || '접속')}</span>
                                    <span class="access-log-sub">${escapeHtml(subParts.join(' · '))}</span>
                                </div>
                                <span class="access-log-time">${escapeHtml(formatShortVisitTime(row.visited_at))}</span>
                            </div>
                        `;
                    }).join('');
                }
                if (showFeedback) showToast('접속 기록을 새로고침했어요.', 'info');
            } catch (_) {
                listEl.innerHTML = '<div class="access-logs-empty">접속 기록을 불러오지 못했어요. (_worker.js 배포 확인)</div>';
            }
        }

        async function clearAccessLogs() {
            if (!confirm('저장된 최근 접속 기록을 모두 비울까요?')) return;
            try {
                const res = await fetch('/api/access-logs', { method: 'DELETE', credentials: 'same-origin' });
                if (res.ok) {
                    showToast('접속 기록을 모두 비웠어요.', 'success');
                    loadAccessLogs(false);
                } else {
                    showToast('접속 기록 삭제에 실패했어요.', 'warn');
                }
            } catch (_) {
                showToast('네트워크 오류가 발생했어요.', 'warn');
            }
        }

        // ================= [v4.14 이 기기 전용 푸시 테스트 · 개인별 빠른문구 · 통합 활동/접속 로그] =================
        async function testThisDevicePush() {
            if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
                showToast('이 브라우저는 웹 푸시를 지원하지 않아요.', 'warn');
                return;
            }
            try {
                const reg = await navigator.serviceWorker.ready;
                const sub = await reg.pushManager.getSubscription();
                if (!sub || !sub.endpoint) {
                    showToast('이 기기가 아직 등록되지 않았어요. 먼저 [알림 켜기]를 눌러주세요!', 'warn');
                    return;
                }
                const res = await fetch('/api/push/test', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode: 'webpush', endpoint: sub.endpoint })
                });
                const data = await res.json().catch(() => ({}));
                if (res.ok) {
                    showToast(`이 기기(${data.role || '등록됨'})로 테스트 푸시를 보냈어요! 🔔`, 'success');
                } else {
                    showToast(data.error || '이 기기 테스트 푸시에 실패했어요.', 'warn');
                }
            } catch (e) {
                showToast('테스트 요청 오류: ' + (e?.message || ''), 'warn');
            }
        }

        const DEFAULT_QUICK_REPLIES = [
            '💖 보고싶어!',
            '🥰 사랑해',
            '🍚 밥 먹었어?',
            '🚗 지금 출발했어!',
            '☕ 커피 한 잔 할래?',
            '🥺 안아줘',
            '😴 잘 자요 내 꿈 꿔',
            '🎉 최고야!'
        ];
        let _editingQuickReplies = [];

        function getMyQuickReplyInfo() {
            const full = String((user && user.fullName) || '').trim();
            const isBoy = full === '효니' || full === '남자친구' || full.includes('효') || full.toLowerCase() === 'hyoni';
            const isGirl = full === '히니' || full === '여자친구' || full.includes('히') || full.includes('희') || full.toLowerCase() === 'hini';
            if (isBoy) return { key: 'chat_quick_replies_hyoni', label: '👦 효니' };
            if (isGirl) return { key: 'chat_quick_replies_hini', label: '👧 히니' };
            return { key: 'chat_quick_replies_default', label: '💖 우리' };
        }

        function getMyQuickReplies() {
            const { key } = getMyQuickReplyInfo();
            const raw = siteSettings && siteSettings[key];
            if (raw) {
                try {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
                } catch (_) {}
            }
            return DEFAULT_QUICK_REPLIES.slice();
        }

        function renderChatQuickReplies() {
            const tray = document.getElementById('chatStickerTray');
            if (!tray) return;
            const list = getMyQuickReplies();
            tray.innerHTML = list.map((txt) => {
                const safeArg = String(txt).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                return `<button type="button" class="chat-sticker-chip" onclick="sendQuickChatSticker('${safeArg}')">${escapeHtml(txt)}</button>`;
            }).join('') + `<button type="button" class="chat-sticker-chip edit-chip" onclick="openQuickReplyEditor()" title="내 빠른 문구 추가·수정"><i class="fa-solid fa-pen"></i> 편집</button>`;
        }

        function openQuickReplyEditor() {
            const { label } = getMyQuickReplyInfo();
            const titleEl = document.getElementById('quickReplyModalTitle');
            if (titleEl) titleEl.innerHTML = `<i class="fa-regular fa-face-smile" style="color:var(--primary);"></i> ${label}의 빠른 문구 편집`;
            _editingQuickReplies = getMyQuickReplies().slice();
            renderQuickReplyEditorList();
            showModal('chatQuickReplyModal');
        }

        function renderQuickReplyEditorList() {
            const box = document.getElementById('quickReplyEditList');
            if (!box) return;
            if (_editingQuickReplies.length === 0) {
                box.innerHTML = '<div class="access-logs-empty">문구가 없어요. 위에서 새 문구를 추가해보세요!</div>';
                return;
            }
            box.innerHTML = _editingQuickReplies.map((txt, idx) => `
                <div class="quick-reply-edit-row">
                    <input type="text" value="${escapeHtml(txt)}" maxlength="36" oninput="_editingQuickReplies[${idx}] = this.value">
                    <button type="button" class="quick-reply-del-btn" onclick="removeQuickReplyItem(${idx})" title="삭제"><i class="fa-solid fa-xmark"></i></button>
                </div>
            `).join('');
        }

        function addQuickReplyItem() {
            const inp = document.getElementById('newQuickReplyInput');
            if (!inp) return;
            const val = inp.value.trim();
            if (!val) return;
            _editingQuickReplies.push(val);
            inp.value = '';
            renderQuickReplyEditorList();
        }

        function removeQuickReplyItem(idx) {
            _editingQuickReplies.splice(idx, 1);
            renderQuickReplyEditorList();
        }

        function resetQuickRepliesToDefault() {
            _editingQuickReplies = DEFAULT_QUICK_REPLIES.slice();
            renderQuickReplyEditorList();
            showToast('기본 문구로 복원했어요. 저장 버튼을 눌러주세요.', 'info');
        }

        async function saveQuickReplyList() {
            const cleaned = _editingQuickReplies.map(s => String(s || '').trim()).filter(Boolean).slice(0, 20);
            if (cleaned.length === 0) {
                showToast('최소 1개 이상의 문구를 남겨주세요.', 'warn');
                return;
            }
            const { key, label } = getMyQuickReplyInfo();
            const valStr = JSON.stringify(cleaned);
            if (siteSettings) siteSettings[key] = valStr;
            renderChatQuickReplies();
            hideModal('chatQuickReplyModal');
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key, value: valStr })
                });
                showToast(`${label}의 빠른 문구를 저장했어요! ✨`, 'success');
            } catch (_) {
                showToast('저장 중 오류가 발생했어요.', 'warn');
            }
        }

        // === 통합 활동 · 접속 로그 모달 ===
        let currentActivityLogCat = 'all';

        function openActivityLogModal(tab = 'activity') {
            showModal('activityLogModal');
            switchLogModalTab(tab);
        }

        function switchLogModalTab(tab) {
            const isAct = tab !== 'access';
            const pAct = document.getElementById('activityLogPane');
            const pAcc = document.getElementById('accessLogModalPane');
            const tAct = document.getElementById('logTabActivity');
            const tAcc = document.getElementById('logTabAccess');
            if (pAct) pAct.style.display = isAct ? 'block' : 'none';
            if (pAcc) pAcc.style.display = isAct ? 'none' : 'block';
            if (tAct) tAct.classList.toggle('active', isAct);
            if (tAcc) tAcc.classList.toggle('active', !isAct);
            if (isAct) loadActivityLogs(currentActivityLogCat, false);
            else loadModalAccessLogs();
        }

        function filterActivityLogs(cat, btnEl) {
            currentActivityLogCat = cat || 'all';
            document.querySelectorAll('#activityLogPane .log-filter-chip').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
            loadActivityLogs(currentActivityLogCat, false);
        }

        async function loadActivityLogs(cat = 'all', showFeedback = false) {
            const listEl = document.getElementById('activityLogsList');
            if (!listEl) return;
            try {
                const res = await fetch(`/api/activity-logs?category=${encodeURIComponent(cat)}`, { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) throw new Error('조회 실패');
                const data = await res.json();
                const logs = Array.isArray(data.logs) ? data.logs : [];
                if (logs.length === 0) {
                    listEl.innerHTML = '<div class="access-logs-empty">아직 기록된 활동 로그가 없어요.</div>';
                } else {
                    listEl.innerHTML = logs.map((row) => {
                        const roleCls = row.user_role === 'hini' ? 'hini' : (row.user_role === 'hyoni' ? 'hyoni' : 'couple');
                        const actStr = String(row.action || '');
                        const actCls = actStr.includes('삭제') ? 'delete' : (actStr.includes('수정') ? 'edit' : (row.category === 'chat' ? 'chat' : 'create'));
                        return `
                            <div class="access-log-row">
                                <div class="access-log-left">
                                    <span class="access-role-badge ${roleCls}">${escapeHtml(row.user_name || '우리')}</span>
                                    <span class="act-badge ${actCls}">${escapeHtml(actStr)}</span>
                                    <span class="access-log-meta">${escapeHtml(row.target_title || '')}</span>
                                </div>
                                <span class="access-log-time">${escapeHtml(formatShortVisitTime(row.created_at))}</span>
                            </div>
                        `;
                    }).join('');
                }
                if (showFeedback) showToast('활동 로그를 새로고침했어요.', 'info');
            } catch (_) {
                listEl.innerHTML = '<div class="access-logs-empty">활동 로그를 불러오지 못했어요. (_worker.js 배포 확인)</div>';
            }
        }

        async function loadModalAccessLogs() {
            const listEl = document.getElementById('modalAccessLogsList');
            const lastHiniEl = document.getElementById('modalAccessLastHini');
            const lastHyoniEl = document.getElementById('modalAccessLastHyoni');
            if (!listEl) return;
            try {
                const res = await fetch('/api/access-logs', { credentials: 'same-origin', cache: 'no-store' });
                const data = await res.json();
                const logs = Array.isArray(data.logs) ? data.logs : [];
                const lastHini = data.lastByRole && data.lastByRole.hini;
                const lastHyoni = data.lastByRole && data.lastByRole.hyoni;
                if (lastHiniEl) lastHiniEl.innerText = lastHini ? `${formatShortVisitTime(lastHini.visited_at)} (${lastHini.device_type})` : '기록 없음';
                if (lastHyoniEl) lastHyoniEl.innerText = lastHyoni ? `${formatShortVisitTime(lastHyoni.visited_at)} (${lastHyoni.device_type})` : '기록 없음';
                listEl.innerHTML = logs.length === 0
                    ? '<div class="access-logs-empty">아직 저장된 접속 기록이 없어요.</div>'
                    : logs.map((row) => {
                        const roleCls = row.user_role === 'hini' ? 'hini' : (row.user_role === 'hyoni' ? 'hyoni' : 'couple');
                        const subParts = [row.device_type, row.browser, row.region || row.ip_masked].filter(Boolean);
                        return `
                            <div class="access-log-row">
                                <div class="access-log-left">
                                    <span class="access-role-badge ${roleCls}">${escapeHtml(row.user_name || '미선택')}</span>
                                    <span class="access-log-meta">${escapeHtml(row.action || '접속')}</span>
                                    <span class="access-log-sub">${escapeHtml(subParts.join(' · '))}</span>
                                </div>
                                <span class="access-log-time">${escapeHtml(formatShortVisitTime(row.visited_at))}</span>
                            </div>
                        `;
                    }).join('');
            } catch (_) {
                listEl.innerHTML = '<div class="access-logs-empty">접속 로그를 불러오지 못했어요.</div>';
            }
        }

        async function clearActivityLogs() {
            if (!confirm('저장된 활동 로그를 모두 비울까요?')) return;
            try {
                const res = await fetch('/api/activity-logs', { method: 'DELETE', credentials: 'same-origin' });
                if (res.ok) {
                    showToast('활동 로그를 모두 비웠어요.', 'success');
                    loadActivityLogs(currentActivityLogCat, false);
                }
            } catch (_) {}
        }

        // ==========================================================================
        // [v5.0 컨텍스트별 글쓰기 최적화 · 간편 단어 편집 · 캘린더 연/월 피커 · 모바일 스와이프 · 바로 설치 URL]
        // ==========================================================================
        const DEFAULT_WRITE_TAGS = ['☀️ 맑음', '🌧️ 비', '☁️ 흐림', '🌸 설렘', '🥰 행복', '🍽️ 맛집', '☕ 카페', '✨ 특별함'];

        function getCustomWriteTags() {
            const raw = siteSettings && siteSettings.write_custom_tags;
            if (raw) {
                try {
                    const arr = JSON.parse(raw);
                    if (Array.isArray(arr) && arr.length > 0) return arr;
                } catch (_) {}
            }
            return DEFAULT_WRITE_TAGS.slice();
        }

        function renderWriteMoodTags() {
            const row = document.getElementById('writeMoodTagRow');
            if (!row) return;
            const tags = getCustomWriteTags();
            row.innerHTML = tags.map((t) => {
                const safeArg = String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                return `<button type="button" class="write-mood-tag-btn" onclick="appendWriteTag('${safeArg} ')">${escapeHtml(t)}</button>`;
            }).join('') + `<button type="button" class="write-mood-tag-btn edit-tag-btn" onclick="editCustomWriteTags()" title="간편 단어 버튼 추가·수정">✏️ 단어 편집</button>`;
        }

        async function editCustomWriteTags() {
            const current = getCustomWriteTags().join(', ');
            const next = prompt('간편 단어 버튼을 쉼표(,)로 구분해 입력해 주세요.\n(비우고 확인하면 기본값으로 복원됩니다)', current);
            if (next === null) return;
            const arr = next.split(',').map(s => s.trim()).filter(Boolean).slice(0, 14);
            const finalArr = arr.length > 0 ? arr : DEFAULT_WRITE_TAGS.slice();
            const valStr = JSON.stringify(finalArr);
            if (siteSettings) siteSettings.write_custom_tags = valStr;
            renderWriteMoodTags();
            renderBoardTagFilterBar();
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key: 'write_custom_tags', value: valStr })
                });
                showToast('간편 단어 버튼을 저장했어요! ✨', 'success');
            } catch (_) {}
        }

        // 화면별 컨텍스트 글쓰기 (홈 / 게시판 / 캘린더 최적화)
        function detectCurrentViewContext() {
            const active = document.querySelector('.view-section.active');
            if (!active) return 'home';
            if (active.id === 'view-calendar') return 'calendar';
            if (active.id === 'view-board') return 'board';
            return 'home';
        }

        function openContextWriteModal(explicitCtx = null, defaultCat = null, prefillDate = null) {
            const ctx = explicitCtx || detectCurrentViewContext();
            const chips = document.querySelectorAll('#writeCategoryChips .cat-chip-item');
            let firstVisibleCat = null;
            chips.forEach((chip) => {
                const allowed = String(chip.getAttribute('data-ctx') || 'home,board,calendar').split(',');
                const show = allowed.includes(ctx);
                chip.style.display = show ? 'flex' : 'none';
                if (show && !firstVisibleCat) firstVisibleCat = chip.getAttribute('data-cat');
            });

            const titleEl = document.querySelector('#writeModal .modal-title');
            if (titleEl) {
                if (ctx === 'calendar') titleEl.innerHTML = '<i class="fa-regular fa-calendar-plus" style="color:var(--primary);"></i> 캘린더 일정 · 기록 남기기';
                else if (ctx === 'board') titleEl.innerHTML = '<i class="fa-solid fa-pen-fancy" style="color:var(--primary);"></i> 게시판 새 글 쓰기';
                else titleEl.innerHTML = '<i class="fa-solid fa-pen-fancy" style="color:var(--primary);"></i> 새로운 기록 남기기';
            }

            const chosenCat = defaultCat || (ctx === 'calendar' ? '일정' : (firstVisibleCat || '게시판'));
            if (typeof selectWriteCategory === 'function') selectWriteCategory(chosenCat);
            if (prefillDate) {
                const dInput = document.getElementById('postDate');
                if (dInput) dInput.value = prefillDate;
            }
            renderWriteMoodTags();
            showModal('writeModal');
        }

        // 게시판 하단 간편 기분·날씨 필터 바 (서브카테고리 박스 밀림 대신 깔끔한 태그 필터)
        let activeBoardTagFilter = '';
        function renderBoardTagFilterBar() {
            const bar = document.getElementById('boardSubCategoryBar');
            if (!bar) return;
            const tags = getCustomWriteTags().slice(0, 7);
            bar.innerHTML = `<button type="button" class="board-subcat-chip ${!activeBoardTagFilter ? 'active' : ''}" onclick="setBoardTagFilter('')">전체 태그</button>` +
                tags.map((t) => {
                    const kw = t.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/gu, '').trim() || t;
                    const safeKw = kw.replace(/'/g, "\\'");
                    return `<button type="button" class="board-subcat-chip ${activeBoardTagFilter === kw ? 'active' : ''}" onclick="setBoardTagFilter('${safeKw}')">${escapeHtml(t)}</button>`;
                }).join('');
        }

        function setBoardTagFilter(kw) {
            activeBoardTagFilter = (activeBoardTagFilter === kw) ? '' : kw;
            const inp = document.getElementById('boardSearchInput');
            if (inp) inp.value = activeBoardTagFilter;
            renderBoardTagFilterBar();
            if (typeof runBoardSearch === 'function') runBoardSearch();
        }

        // 캘린더 연도·월 한 번에 바꾸기 피커
        let _calPickerYear = new Date().getFullYear();
        function toggleCalYmPicker(ev) {
            if (ev) ev.stopPropagation();
            const picker = document.getElementById('calYmPicker');
            if (!picker) return;
            const isOpen = picker.style.display !== 'none';
            if (isOpen) {
                picker.style.display = 'none';
                return;
            }
            _calPickerYear = (typeof currentCalDate !== 'undefined' && currentCalDate) ? currentCalDate.getFullYear() : new Date().getFullYear();
            renderCalYmPicker();
            picker.style.display = 'block';
        }

        function shiftCalPickerYear(delta) {
            _calPickerYear += delta;
            renderCalYmPicker();
        }

        function renderCalYmPicker() {
            const lbl = document.getElementById('calYmPickerYearLabel');
            const grid = document.getElementById('calYmMonthGrid');
            if (lbl) lbl.innerText = `${_calPickerYear}년`;
            if (!grid) return;
            const curY = currentCalDate ? currentCalDate.getFullYear() : new Date().getFullYear();
            const curM = currentCalDate ? currentCalDate.getMonth() : new Date().getMonth();
            grid.innerHTML = Array.from({ length: 12 }, (_, m) => {
                const isActive = (_calPickerYear === curY && m === curM);
                return `<button type="button" class="cal-ym-month-btn ${isActive ? 'active' : ''}" onclick="jumpCalendarTo(${_calPickerYear}, ${m})">${m + 1}월</button>`;
            }).join('');
        }

        function jumpCalendarTo(y, m) {
            currentCalDate = new Date(y, m, 1);
            const picker = document.getElementById('calYmPicker');
            if (picker) picker.style.display = 'none';
            if (typeof closeCalSlidePanel === 'function') closeCalSlidePanel();
            if (typeof renderCalendar === 'function') renderCalendar();
        }

        // 모바일 좌우 터치 스와이프로 게시판 / 커플존 카테고리 넘기기
        function initMobileCategorySwipe() {
            if (window._mobileSwipeBound) return;
            window._mobileSwipeBound = true;

            const bindSwipe = (containerId, getTabs, onSelectTab) => {
                const el = document.getElementById(containerId);
                if (!el) return;
                let sx = 0, sy = 0;
                el.addEventListener('touchstart', (e) => {
                    if (!e.touches || e.touches.length !== 1) return;
                    const tag = (e.target && e.target.tagName) || '';
                    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
                    sx = e.touches[0].clientX;
                    sy = e.touches[0].clientY;
                }, { passive: true });
                el.addEventListener('touchend', (e) => {
                    if (!sx || !e.changedTouches || !e.changedTouches[0]) return;
                    const dx = e.changedTouches[0].clientX - sx;
                    const dy = e.changedTouches[0].clientY - sy;
                    sx = 0; sy = 0;
                    if (Math.abs(dx) < 62 || Math.abs(dy) > 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
                    const tabs = Array.from(getTabs());
                    const curIdx = tabs.findIndex(t => t.classList.contains('active'));
                    if (curIdx === -1) return;
                    const nextIdx = dx < 0 ? curIdx + 1 : curIdx - 1;
                    if (nextIdx >= 0 && nextIdx < tabs.length) {
                        onSelectTab(tabs[nextIdx]);
                    }
                }, { passive: true });
            };

            bindSwipe(
                'view-board',
                () => document.querySelectorAll('#view-board .board-tab'),
                (btn) => btn.click()
            );
            bindSwipe(
                'view-couple',
                () => document.querySelectorAll('#view-couple .couple-tab-btn, #view-couple .couple-scroll-tabs button'),
                (btn) => btn.click()
            );
        }

        // 바로 설치 초대 주소 (/?install=1)
        function copyAppInstallLink() {
            const installUrl = `${window.location.origin}/?install=1`;
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(installUrl)
                    .then(() => showToast('앱 바로 설치 주소가 복사되었어요! 카톡으로 보내보세요 📲', 'success'))
                    .catch(() => prompt('아래 설치 주소를 복사해 주세요:', installUrl));
            } else {
                prompt('아래 설치 주소를 복사해 주세요:', installUrl);
            }
        }

        function checkDirectInstallUrl() {
            const params = new URLSearchParams(window.location.search);
            if (params.get('install') !== '1') return;
            const isStandalone = isStandalonePwaMode();
            if (isStandalone) {
                showToast('이미 앱으로 설치되어 실행 중이에요! 💖', 'success');
                return;
            }
            const ua = navigator.userAgent || '';
            const isKakao = /KAKAOTALK/i.test(ua);
            const isSamsung = /SamsungBrowser/i.test(ua);
            const isIos = /iPhone|iPad|iPod/i.test(ua);
            const hint = document.getElementById('directInstallFallbackHint');
            const btn = document.getElementById('directInstallActionBtn');

            if (isKakao) {
                if (hint) {
                    hint.style.display = 'block';
                    hint.innerHTML = '<strong>카카오톡 안에서 열렸어요!</strong><br>오른쪽 아래 <strong>⋮</strong> → <strong>다른 브라우저(Chrome)로 열기</strong>를 누르면 바로 설치 버튼이 활성화돼요.';
                }
                if (btn) btn.style.display = 'none';
            } else if (isSamsung) {
                if (hint) {
                    hint.style.display = 'block';
                    hint.innerHTML = '<strong>알림 수신을 위해 Chrome 설치를 추천해요!</strong><br>주소창 링크를 복사해 <strong>Chrome 브라우저</strong>에서 열면 바로 설치 버튼이 뜨고 푸시 알림도 안정적으로 와요.';
                }
            } else if (isIos) {
                if (hint) {
                    hint.style.display = 'block';
                    hint.innerHTML = '<strong>아이폰 Safari 설치 방법</strong><br>하단 <strong>공유 버튼(⬆️)</strong> → <strong>홈 화면에 추가</strong>를 눌러주세요.';
                }
                if (btn) btn.style.display = 'none';
            }
            setTimeout(() => showModal('directInstallModal'), 450);
        }

        async function triggerDirectPwaInstall() {
            if (typeof deferredPwaPrompt !== 'undefined' && deferredPwaPrompt) {
                deferredPwaPrompt.prompt();
                const choice = await deferredPwaPrompt.userChoice.catch(() => ({}));
                deferredPwaPrompt = null;
                if (choice && choice.outcome === 'accepted') {
                    hideModal('directInstallModal');
                    showToast('앱 설치를 시작했어요! 홈 화면을 확인해 주세요 🎉', 'success');
                }
                return;
            }
            const hint = document.getElementById('directInstallFallbackHint');
            if (hint) {
                hint.style.display = 'block';
                hint.innerHTML = 'Chrome 우측 상단 <strong>⋮ 메뉴 → 앱 설치(또는 홈 화면에 추가)</strong>를 눌러 바로 설치해 주세요!';
            }
        }

        document.addEventListener('click', () => {
            const p = document.getElementById('calYmPicker');
            if (p && p.style.display !== 'none') p.style.display = 'none';
        });


        // ==================== [v5.1 연결된 알림 기기 관리] ====================
        async function getCurrentPushEndpoint() {
            try {
                if (!('serviceWorker' in navigator) || !('PushManager' in window)) return '';
                const reg = await navigator.serviceWorker.ready;
                const sub = await reg.pushManager.getSubscription();
                return sub ? String(sub.endpoint || '') : '';
            } catch (_) { return ''; }
        }

        async function loadPushDevicesList() {
            const listEl = document.getElementById('pushDevicesList');
            const cntEl = document.getElementById('pushDevicesCount');
            const warnEl = document.getElementById('pushDupWarning');
            if (!listEl) return;
            try {
                const [res, curEndpoint] = await Promise.all([
                    fetch('/api/push/subscriptions', { credentials: 'same-origin', cache: 'no-store' }),
                    getCurrentPushEndpoint()
                ]);
                const data = await res.json().catch(() => ({}));
                const subs = Array.isArray(data.subscriptions) ? data.subscriptions : [];
                if (cntEl) cntEl.textContent = `${subs.length}대`;

                // 동일 사용자 중복 등록 감지
                const roleCount = {};
                subs.forEach((s) => { roleCount[s.user_role] = (roleCount[s.user_role] || 0) + 1; });
                const hasDup = Object.values(roleCount).some((c) => c >= 2);
                if (warnEl) warnEl.style.display = hasDup ? 'block' : 'none';

                if (subs.length === 0) {
                    listEl.innerHTML = '<div style="text-align:center; padding:8px 0; color:var(--text-muted);">연결된 알림 기기가 없습니다.</div>';
                    return;
                }

                listEl.innerHTML = subs.map((s) => {
                    const isCurrent = Boolean(curEndpoint && s.endpoint === curEndpoint);
                    const roleKo = s.user_role === 'hyoni' ? '효니' : (s.user_role === 'hini' ? '히니' : '공통');
                    const roleCls = s.user_role === 'hyoni' ? 'hyoni' : 'hini';
                    const timeStr = s.created_at ? String(s.created_at).replace('T', ' ').slice(0, 16) : '';
                    return `
                        <div class="push-dev-row ${isCurrent ? 'current' : ''}">
                            <div style="min-width:0; flex:1;">
                                <div style="font-weight:700; color:var(--text-main); font-size:0.8rem; word-break:keep-all;">
                                    <span class="push-dev-badge ${roleCls}">${roleKo}</span>
                                    ${isCurrent ? '<span class="push-dev-badge cur">현재 기기</span>' : ''}
                                    ${escapeHtml(s.label || '등록 기기')}
                                </div>
                                <div style="font-size:0.71rem; color:var(--text-muted); margin-top:2px;">등록: ${escapeHtml(timeStr)}</div>
                            </div>
                            <button type="button" class="push-mini-btn danger" onclick="deletePushDeviceById(${s.id}, ${isCurrent ? 'true' : 'false'})">
                                연결 해제
                            </button>
                        </div>`;
                }).join('');
            } catch (e) {
                listEl.innerHTML = '<div style="color:#E53E3E;">기기 목록을 불러오지 못했습니다. (_worker.js 최신 버전 배포 필요)</div>';
            }
        }

        async function deletePushDeviceById(id, isCurrent) {
            if (!confirm(isCurrent ? '현재 사용 중인 이 기기의 알림 연결을 해제할까요?' : '선택한 기존 기기/브라우저의 알림 연결을 해제할까요?')) return;
            try {
                if (isCurrent && 'serviceWorker' in navigator && 'PushManager' in window) {
                    const reg = await navigator.serviceWorker.ready;
                    const sub = await reg.pushManager.getSubscription();
                    if (sub) await sub.unsubscribe().catch(() => {});
                }
                await fetch('/api/push/unsubscribe', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id })
                });
                showToast('해당 기기의 알림 연결을 해제했습니다.', 'success');
                await updateNotifPermStatusUI();
                await loadPushDevicesList();
            } catch (e) {
                showToast('알림 해제 중 오류가 발생했습니다.', 'warn');
            }
        }

        async function disableThisDevicePush() {
            try {
                const curEndpoint = await getCurrentPushEndpoint();
                if (!curEndpoint) {
                    showToast('이 기기에는 연결된 푸시 알림이 없습니다.');
                    return;
                }
                if (!confirm('현재 사용 중인 이 기기(브라우저/앱)의 푸시 알림을 끄시겠습니까?')) return;
                const reg = await navigator.serviceWorker.ready;
                const sub = await reg.pushManager.getSubscription();
                if (sub) await sub.unsubscribe().catch(() => {});
                await fetch('/api/push/unsubscribe', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ endpoint: curEndpoint })
                });
                showToast('이 기기의 알림을 껐습니다 🔕', 'success');
                await updateNotifPermStatusUI();
                await loadPushDevicesList();
            } catch (e) {
                showToast('알림 끄기 중 오류가 발생했습니다.', 'warn');
            }
        }

        async function cleanupOtherPushDevices() {
            try {
                const curEndpoint = await getCurrentPushEndpoint();
                if (!curEndpoint) {
                    showToast('먼저 이 기기에서 [이 기기 푸시 켜기]를 눌러 연결한 뒤 정리해 주세요.', 'warn');
                    return;
                }
                const who = (user && user.fullName) ? user.fullName : '';
                const msg = who
                    ? `[${who}] 계정으로 등록된 다른 브라우저/앱 알림을 모두 해제하고 현재 기기만 남길까요?`
                    : '현재 기기를 제외한 나머지 중복 알림 연결을 모두 해제할까요?';
                if (!confirm(msg)) return;
                const res = await fetch('/api/push/unsubscribe', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode: 'others', userName: who, keepEndpoint: curEndpoint })
                });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) {
                    showToast(d.error || '정리에 실패했습니다.', 'warn');
                    return;
                }
                showToast(`중복 알림 ${d.deleted || 0}건을 정리했습니다! 현재 기기만 유지됩니다 ✅`, 'success');
                await updateNotifPermStatusUI();
                await loadPushDevicesList();
            } catch (e) {
                showToast('중복 정리 중 오류가 발생했습니다.', 'warn');
            }
        }

        // ==================== [v5.2 통합 관리자 세부 커스텀 설정 & 호환성] ====================
        const DEFAULT_ADMIN_PREFS = {
            quietHyoniOn: false,
            quietHyoniStart: 23,
            quietHyoniEnd: 7,
            quietHiniOn: false,
            quietHiniStart: 23,
            quietHiniEnd: 7,
            gridTextNoPhoto: true,
            gridTextLines: 4,
            gridMobileCols: 2,
            defaultBoardMode: 'square',
            fontScale: 'md',
            calRibbonStyle: 'ribbon',
            calWeekStart: 0,
            calMaxPills: 3,
            chatFontSize: 'md',
            chatEnterSend: true,
            mobileSwipe: true,
            reduceMotion: false,
        };

        function getAdminPrefs() {
            try {
                const raw = localStorage.getItem('ourstory_admin_prefs_v52');
                if (raw) return { ...DEFAULT_ADMIN_PREFS, ...JSON.parse(raw) };
            } catch (_) {}
            return { ...DEFAULT_ADMIN_PREFS };
        }

        function populateHourSelects() {
            const ids = ['prefQuietHyoniStart', 'prefQuietHyoniEnd', 'prefQuietHiniStart', 'prefQuietHiniEnd'];
            const optsHtml = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('');
            ids.forEach((id) => {
                const el = document.getElementById(id);
                if (el && el.options.length === 0) el.innerHTML = optsHtml;
            });
        }

        function syncAdminPrefsToUI(prefs) {
            populateHourSelects();
            const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
            const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
            setChk('prefQuietHyoniOn', prefs.quietHyoniOn);
            setVal('prefQuietHyoniStart', prefs.quietHyoniStart);
            setVal('prefQuietHyoniEnd', prefs.quietHyoniEnd);
            setChk('prefQuietHiniOn', prefs.quietHiniOn);
            setVal('prefQuietHiniStart', prefs.quietHiniStart);
            setVal('prefQuietHiniEnd', prefs.quietHiniEnd);
            setChk('prefGridTextNoPhoto', prefs.gridTextNoPhoto);
            setVal('prefGridTextLines', prefs.gridTextLines);
            setVal('prefGridMobileCols', prefs.gridMobileCols);
            setVal('prefDefaultBoardMode', prefs.defaultBoardMode);
            setVal('prefFontScale', prefs.fontScale);
            setVal('prefCalRibbonStyle', prefs.calRibbonStyle);
            setVal('prefCalWeekStart', prefs.calWeekStart);
            setVal('prefCalMaxPills', prefs.calMaxPills);
            setVal('prefChatFontSize', prefs.chatFontSize);
            setChk('prefChatEnterSend', prefs.chatEnterSend);
            setChk('prefMobileSwipe', prefs.mobileSwipe);
            setChk('prefReduceMotion', prefs.reduceMotion);
        }

        function applyAdminPrefs(prefs, rerender = false) {
            document.documentElement.style.setProperty('--grid-text-lines', String(prefs.gridTextLines || 4));
            document.body.classList.toggle('pref-grid-cols-1', Number(prefs.gridMobileCols) === 1);
            document.body.classList.toggle('pref-font-sm', prefs.fontScale === 'sm');
            document.body.classList.toggle('pref-font-lg', prefs.fontScale === 'lg');
            document.body.classList.toggle('pref-chat-lg', prefs.chatFontSize === 'lg');
            document.body.classList.toggle('pref-reduce-motion', Boolean(prefs.reduceMotion));
            window._ourstoryMobileSwipeEnabled = prefs.mobileSwipe !== false;

            if (rerender) {
                try { if (typeof renderCalendar === 'function') renderCalendar(); } catch (_) {}
                try { if (typeof renderFeed === 'function') renderFeed(); } catch (_) {}
            }
        }

        async function saveAdminPrefsFromUI() {
            const getChk = (id, fb) => { const el = document.getElementById(id); return el ? el.checked : fb; };
            const getVal = (id, fb) => { const el = document.getElementById(id); return el ? el.value : fb; };
            const prefs = {
                quietHyoniOn: getChk('prefQuietHyoniOn', false),
                quietHyoniStart: Number(getVal('prefQuietHyoniStart', 23)),
                quietHyoniEnd: Number(getVal('prefQuietHyoniEnd', 7)),
                quietHiniOn: getChk('prefQuietHiniOn', false),
                quietHiniStart: Number(getVal('prefQuietHiniStart', 23)),
                quietHiniEnd: Number(getVal('prefQuietHiniEnd', 7)),
                gridTextNoPhoto: getChk('prefGridTextNoPhoto', true),
                gridTextLines: Number(getVal('prefGridTextLines', 4)),
                gridMobileCols: Number(getVal('prefGridMobileCols', 2)),
                defaultBoardMode: getVal('prefDefaultBoardMode', 'square'),
                fontScale: getVal('prefFontScale', 'md'),
                calRibbonStyle: getVal('prefCalRibbonStyle', 'ribbon'),
                calWeekStart: Number(getVal('prefCalWeekStart', 0)),
                calMaxPills: Number(getVal('prefCalMaxPills', 3)),
                chatFontSize: getVal('prefChatFontSize', 'md'),
                chatEnterSend: getChk('prefChatEnterSend', true),
                mobileSwipe: getChk('prefMobileSwipe', true),
                reduceMotion: getChk('prefReduceMotion', false),
            };
            localStorage.setItem('ourstory_admin_prefs_v52', JSON.stringify(prefs));
            if (typeof dailyViewMode !== 'undefined' && prefs.defaultBoardMode) {
                dailyViewMode = prefs.defaultBoardMode;
            }
            applyAdminPrefs(prefs, true);

            // 서버(D1 site_settings)에 동기화 + 야간 방해금지 설정 저장
            try {
                const quietPayload = {
                    hyoni: { enabled: prefs.quietHyoniOn, start: prefs.quietHyoniStart, end: prefs.quietHyoniEnd },
                    hini: { enabled: prefs.quietHiniOn, start: prefs.quietHiniStart, end: prefs.quietHiniEnd },
                };
                await Promise.all([
                    fetch('/api/settings', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ key: 'admin_app_prefs', value: JSON.stringify(prefs) })
                    }),
                    fetch('/api/settings', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ key: 'push_quiet_hours', value: JSON.stringify(quietPayload) })
                    })
                ]);
                showToast('세부 설정이 저장되고 동기화되었습니다 ✅', 'success');
            } catch (_) {
                showToast('이 기기에 설정이 적용되었습니다.');
            }
        }

        async function resetAdminPrefsToDefault() {
            if (!confirm('관리자 세부 커스텀 설정을 모두 기본값으로 되돌릴까요?')) return;
            localStorage.setItem('ourstory_admin_prefs_v52', JSON.stringify(DEFAULT_ADMIN_PREFS));
            syncAdminPrefsToUI(DEFAULT_ADMIN_PREFS);
            applyAdminPrefs(DEFAULT_ADMIN_PREFS, true);
            await saveAdminPrefsFromUI();
        }

        async function loadServerAdminPrefs() {
            const localPrefs = getAdminPrefs();
            syncAdminPrefsToUI(localPrefs);
            applyAdminPrefs(localPrefs, false);
            try {
                const res = await fetch('/api/settings', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) return;
                const d = await res.json().catch(() => ({}));
                const map = d.settings || d;
                if (map && map.admin_app_prefs) {
                    const merged = { ...DEFAULT_ADMIN_PREFS, ...JSON.parse(map.admin_app_prefs) };
                    localStorage.setItem('ourstory_admin_prefs_v52', JSON.stringify(merged));
                    syncAdminPrefsToUI(merged);
                    applyAdminPrefs(merged, true);
                }
            } catch (_) {}
        }

        // 채팅 스크롤 맨 아래 버튼 제어
        function scrollChatToBottom(smooth = true) {
            const box = document.getElementById('chatMessagesBox');
            if (!box) return;
            box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
        }

        function initChatScrollWatcher() {
            const box = document.getElementById('chatMessagesBox');
            const btn = document.getElementById('chatScrollBottomBtn');
            if (!box || !btn || box.dataset.scrollBound === '1') return;
            box.dataset.scrollBound = '1';
            box.addEventListener('scroll', () => {
                const distFromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
                btn.classList.toggle('show', distFromBottom > 180);
            }, { passive: true });
        }

        // 카카오톡/네이버 인앱 브라우저 감지 바
        function initInAppCompatBar() {
            const bar = document.getElementById('inAppCompatBar');
            if (!bar || sessionStorage.getItem('ourstory_inapp_dismissed') === '1') return;
            const ua = navigator.userAgent || '';
            if (/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line/i.test(ua)) {
                bar.style.display = 'flex';
            }
        }

        function openInExternalBrowser() {
            const ua = navigator.userAgent || '';
            const cur = location.href;
            if (/KAKAOTALK/i.test(ua)) {
                location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(cur)}`;
                return;
            }
            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(cur).then(() => showToast('주소를 복사했어요! Chrome 또는 Safari에 붙여넣어 열어주세요.', 'success'));
            } else {
                showToast('우측 메뉴에서 [다른 브라우저로 열기]를 선택해 주세요.');
            }
        }

        function dismissInAppCompatBar() {
            sessionStorage.setItem('ourstory_inapp_dismissed', '1');
            const bar = document.getElementById('inAppCompatBar');
            if (bar) bar.style.display = 'none';
        }

        window.addEventListener('DOMContentLoaded', () => {
            initInAppCompatBar();
            initChatScrollWatcher();
            loadServerAdminPrefs();
        });

        // ==================== [v5.5 실시간 상대방 접속 상태 · GPS 위치 공유 · 목적지 ETA] ====================
        let _presenceTimer = null;
        let _gpsTimer = null;
        let _myLastCoords = null;
        let _lastPresenceAction = '홈 화면 보는 중';

        function getMyRoleKey() {
            const nm = (user && user.fullName) ? user.fullName : (localStorage.getItem('ourStoryUser') || '');
            if (nm.includes('효니') || nm.toLowerCase().includes('hyoni')) return 'hyoni';
            if (nm.includes('히니') || nm.toLowerCase().includes('hini')) return 'hini';
            return '';
        }

        function calcDistMeters(lat1, lon1, lat2, lon2) {
            const toRad = (v) => (Number(v) * Math.PI) / 180;
            const R = 6371000;
            const dLat = toRad(lat2 - lat1);
            const dLon = toRad(lon2 - lon1);
            const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
            return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
        }

        function formatDistKo(m) {
            return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
        }

        function formatAgoKo(ts, serverNow) {
            if (!ts) return '기록 없음';
            const sec = Math.max(0, Math.floor(((serverNow || Date.now()) - ts) / 1000));
            if (sec < 50) return '방금 전';
            const min = Math.floor(sec / 60);
            if (min < 60) return `${min}분 전`;
            const hr = Math.floor(min / 60);
            if (hr < 24) return `${hr}시간 전`;
            return `${Math.floor(hr / 24)}일 전`;
        }

        async function sendPresenceHeartbeat(status = 'online', customAction = null, detail = '') {
            const myRole = getMyRoleKey();
            if (!myRole) return;
            if (customAction) _lastPresenceAction = customAction;
            const viewNames = { home: '홈 보는 중', calendar: '캘린더 확인 중', board: '스토리 읽는 중', planner: '플래너 확인 중', places: '장소 보는 중', couple: '커플존 보는 중' };
            const actionText = customAction || viewNames[typeof currentView !== 'undefined' ? currentView : 'home'] || _lastPresenceAction;
            const isPwa = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
            try {
                await fetch('/api/presence', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userName: myRole, status, view: typeof currentView !== 'undefined' ? currentView : 'home', action: actionText, detail, isPwa })
                });
            } catch (_) {}
        }

        async function refreshPartnerPresenceAndLocation() {
            const titleEl = document.getElementById('partnerPresenceTitle');
            const subEl = document.getElementById('partnerPresenceSub');
            const dotEl = document.getElementById('partnerOnlineDot');
            const locBox = document.getElementById('partnerLocBox');
            const locSummary = document.getElementById('partnerLocSummary');
            const destEtaEl = document.getElementById('partnerDestEta');
            const clearDestBtn = document.getElementById('btnClearDest');
            if (!titleEl) return;

            try {
                const res = await fetch('/api/presence', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) return;
                const d = await res.json().catch(() => ({}));
                const myRole = getMyRoleKey();
                const partnerKey = myRole === 'hyoni' ? 'hini' : 'hyoni';
                const partnerName = partnerKey === 'hyoni' ? '효니' : '히니';
                const pInfo = d.presence ? d.presence[partnerKey] : null;
                const serverNow = d.serverNow || Date.now();

                if (pInfo && pInfo.ts) {
                    const isOnline = pInfo.status === 'online' && (serverNow - pInfo.ts) < 55 * 1000;
                    if (dotEl) dotEl.className = `presence-dot ${isOnline ? 'online' : 'offline'}`;
                    titleEl.textContent = isOnline
                        ? `${partnerName}님 지금 접속 중 · ${pInfo.action || '앱 보는 중'}`
                        : `${partnerName}님 ${formatAgoKo(pInfo.ts, serverNow)} 접속`;
                    subEl.textContent = isOnline
                        ? `${pInfo.isPwa ? '모바일 앱' : '브라우저'} 실행 중${pInfo.detail ? ' · ' + pInfo.detail : ''}`
                        : `마지막 활동: ${pInfo.action || '앱 접속'}${pInfo.detail ? ' (' + pInfo.detail + ')' : ''}`;
                } else {
                    if (dotEl) dotEl.className = 'presence-dot offline';
                    titleEl.textContent = `${partnerName}님 접속 대기 중`;
                    subEl.textContent = '앱을 실행하면 실시간 활동이 여기에 표시돼요';
                }

                // v5.6 내 위치 + 상대방 위치(한글 주소 포함) + 내장 미니 지도 + 목적지 ETA 표시
                const pLoc = d.location ? d.location[partnerKey] : null;
                const myLoc = (myRole && d.location) ? d.location[myRole] : null;
                const myName = myRole === 'hyoni' ? '효니' : '히니';
                const dest = d.destination || null;
                const rowsEl = document.getElementById('partnerLocRows');
                if (clearDestBtn) clearDestBtn.style.display = dest ? 'inline-flex' : 'none';

                const isValidLoc = (l) => Boolean(l && l.enabled && l.lat && l.lng && (serverNow - l.ts) < 6 * 3600 * 1000);
                const pActive = isValidLoc(pLoc);
                const myActive = isValidLoc(myLoc);

                if (pActive || myActive || (dest && dest.name)) {
                    locBox.style.display = 'block';
                    let rowsHtml = '';
                    if (pActive) {
                        const moveTag = pLoc.pingLabel || (pLoc.moving ? (pLoc.speedKmh >= 15 ? `🚗 이동 중(${pLoc.speedKmh}km/h)` : '🚶 이동 중') : '📍 머무르는 중');
                        const addrStr = pLoc.addressKo || `위도 ${pLoc.lat.toFixed(4)}, 경도 ${pLoc.lng.toFixed(4)}`;
                        rowsHtml += `<div class="loc-person-row"><div><span class="loc-person-addr">${partnerName}: ${escapeHtml(addrStr)}</span> <span style="font-size:0.74rem; color:var(--primary-dark);">${escapeHtml(moveTag)}</span></div><span class="loc-person-meta">${formatAgoKo(pLoc.ts, serverNow)}</span></div>`;
                    }
                    if (myActive) {
                        const myAddr = myLoc.addressKo || `위도 ${myLoc.lat.toFixed(4)}, 경도 ${myLoc.lng.toFixed(4)}`;
                        const myMoveTag = myLoc.pingLabel || (myLoc.moving ? (myLoc.speedKmh >= 15 ? `🚗 이동 중(${myLoc.speedKmh}km/h)` : '🚶 이동 중') : '📍 머무르는 중');
                        rowsHtml += `<div class="loc-person-row"><div><span style="color:var(--text-sub); font-weight:700;">내 위치(${myName}): ${escapeHtml(myAddr)}</span> <span style="font-size:0.73rem; color:#2563EB; font-weight:700;">${escapeHtml(myMoveTag)}</span></div><span class="loc-person-meta">${formatAgoKo(myLoc.ts, serverNow)}</span></div>`;
                    }
                    if (pActive && myActive) {
                        const betweenM = calcDistMeters(myLoc.lat, myLoc.lng, pLoc.lat, pLoc.lng);
                        rowsHtml += `<div style="font-size:0.75rem; color:var(--text-muted);">💞 지금 두 분 사이 거리: <b>${formatDistKo(betweenM)}</b></div>`;
                    }
                    if (!pActive && !myActive && dest) {
                        rowsHtml += `<div class="loc-person-row"><span class="loc-person-addr">🎯 목적지: ${escapeHtml(dest.name)}</span><span class="loc-person-meta">위치 공유 OFF</span></div>`;
                    }
                    if (rowsEl) rowsEl.innerHTML = rowsHtml;

                    // v6.1 도보/차량 구분 실제 경로 기반 ETA + 네이버 길찾기 연동
                    const refLoc = pActive ? pLoc : (myActive ? myLoc : null);
                    const refLabel = pActive ? partnerName : myName;
                    const etaRowEl = document.getElementById('partnerDestEtaRow');
                    const naverDirBtn = document.getElementById('btnPartnerNaverDir');
                    const activeMode = (dest && dest.travelMode === 'car') ? 'car' : 'walk';
                    const walkBtn = document.getElementById('btnModeWalk');
                    const carBtn = document.getElementById('btnModeCar');
                    if (walkBtn) walkBtn.classList.toggle('active', activeMode === 'walk');
                    if (carBtn) carBtn.classList.toggle('active', activeMode === 'car');

                    if (dest && dest.lat && dest.lng && refLoc) {
                        if (etaRowEl) etaRowEl.style.display = 'flex';
                        const straightM = calcDistMeters(refLoc.lat, refLoc.lng, dest.lat, dest.lng);
                        if (naverDirBtn) {
                            const navMode = activeMode === 'car' ? 'car' : 'walk';
                            naverDirBtn.href = `https://map.naver.com/p/directions/${refLoc.lng},${refLoc.lat},${encodeURIComponent(refLabel + ' 위치')}/${dest.lng},${dest.lat},${encodeURIComponent(dest.name)}/-/${navMode}`;
                            naverDirBtn.textContent = activeMode === 'car' ? '🚗 네이버 차 길찾기' : '🚶 네이버 도보 길찾기';
                            naverDirBtn.style.display = 'inline-flex';
                        }
                        if (straightM <= 80) {
                            destEtaEl.textContent = `🎉 ${refLabel}님 [${dest.name}] 도착 완료! (반경 ${straightM}m)`;
                        } else {
                            // 1차 즉시 보정치 표시 후, 실제 도로/도보 경로 API(/api/location/route) 캐시 조회로 정밀 갱신
                            const estDistM = Math.round(straightM * (activeMode === 'car' ? 1.32 : 1.28));
                            const estMin = activeMode === 'car'
                                ? Math.max(2, Math.round((estDistM / 1000) / 22 * 60 + 2))
                                : Math.max(1, Math.round(estDistM / 70));
                            const modeIcon = activeMode === 'car' ? '🚗 차량' : '🚶 도보';
                            const routeKey = `${activeMode}|${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
                            const c = window._cachedRouteEta;
                            if (c && c.key === routeKey && calcDistMeters(c.fromLat, c.fromLng, refLoc.lat, refLoc.lng) < 40) {
                                destEtaEl.textContent = `${modeIcon} · ${refLabel}님 → [${dest.name}] ${formatDistKo(c.distanceM)} (약 ${c.durationMin}분)`;
                            } else {
                                destEtaEl.textContent = `${modeIcon} · ${refLabel}님 → [${dest.name}] 약 ${formatDistKo(estDistM)} (약 ${estMin}분)`;
                                fetchRealRouteEta(refLoc.lat, refLoc.lng, dest.lat, dest.lng, activeMode, routeKey, refLabel, dest.name);
                            }
                        }
                    } else if (dest && dest.name) {
                        if (etaRowEl) etaRowEl.style.display = 'flex';
                        destEtaEl.textContent = `🎯 설정된 목적지: ${dest.name} (${activeMode === 'car' ? '🚗 차량' : '🚶 도보'} 기준)`;
                        if (naverDirBtn) naverDirBtn.style.display = 'none';
                    } else {
                        if (etaRowEl) etaRowEl.style.display = 'none';
                        if (naverDirBtn) naverDirBtn.style.display = 'none';
                    }

                    // 지도 기준 좌표 및 전체 라이브 상태 저장 (내 위치 + 상대방 위치 + 목적지)
                    const mapTarget = pActive ? { lat: pLoc.lat, lng: pLoc.lng, label: partnerName + '님 위치' }
                        : (myActive ? { lat: myLoc.lat, lng: myLoc.lng, label: '내 위치' }
                        : { lat: dest.lat, lng: dest.lng, label: dest.name });
                    window._lastMapTarget = mapTarget;
                    window._liveMapState = {
                        me: myActive ? { lat: myLoc.lat, lng: myLoc.lng, label: `내 위치(${myName})` } : null,
                        partner: pActive ? { lat: pLoc.lat, lng: pLoc.lng, label: `${partnerName}님` } : null,
                        dest: (dest && dest.lat && dest.lng) ? { lat: dest.lat, lng: dest.lng, label: dest.name } : null,
                    };

                    const naverBtn = document.getElementById('btnPartnerNaverMap');
                    const kakaoBtn = document.getElementById('btnPartnerKakaoMap');
                    if (naverBtn) naverBtn.href = `https://map.naver.com/v5/?c=${mapTarget.lng},${mapTarget.lat},16,0,0,0,dh`;
                    if (kakaoBtn) kakaoBtn.href = `https://map.kakao.com/link/map/${encodeURIComponent(mapTarget.label)},${mapTarget.lat},${mapTarget.lng}`;

                    // 미니 지도가 열려 있으면 자동 갱신
                    const miniWrap = document.getElementById('partnerMiniMapWrap');
                    if (miniWrap && miniWrap.style.display !== 'none') updateMiniMapIframe();
                } else {
                    locBox.style.display = 'none';
                }
            } catch (_) {}
        }

        function pushMyCurrentGps(mode) {
            if (!('geolocation' in navigator)) {
                showToast('이 기기에서는 GPS 위치 공유를 지원하지 않습니다.', 'warn');
                return;
            }
            const myRole = getMyRoleKey();
            if (!myRole) return;
            navigator.geolocation.getCurrentPosition(async (pos) => {
                const { latitude, longitude, accuracy, speed } = pos.coords;
                _myLastCoords = { lat: latitude, lng: longitude };
                const speedKmh = (speed && speed > 0) ? Math.round(speed * 3.6) : 0;
                try {
                    await fetch('/api/location', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userName: myRole, enabled: true, lat: latitude, lng: longitude, accuracy, speedKmh, mode })
                    });
                    refreshPartnerPresenceAndLocation();
                } catch (_) {}
            }, (err) => {
                if (err.code === 1) showToast('위치 권한이 거부되었어요. 브라우저 설정에서 위치를 허용해 주세요.', 'warn');
            }, {
                enableHighAccuracy: mode === 'precise',
                timeout: 12000,
                maximumAge: mode === 'precise' ? 5000 : 20000
            });
        }

        let _gpsWatchId = null;
        async function onGpsModeChange(mode) {
            localStorage.setItem('ourstory_gps_mode', mode);
            if (_gpsTimer) { clearInterval(_gpsTimer); _gpsTimer = null; }
            if (_gpsWatchId !== null && 'geolocation' in navigator) {
                navigator.geolocation.clearWatch(_gpsWatchId);
                _gpsWatchId = null;
            }
            const myRole = getMyRoleKey();
            if (mode === 'off') {
                if (myRole) {
                    await fetch('/api/location', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userName: myRole, enabled: false })
                    }).catch(() => {});
                }
                showToast('내 위치 공유를 껐습니다. (배터리 소모 0%)');
                refreshPartnerPresenceAndLocation();
                return;
            }
            const intervalMs = mode === 'precise' ? 15000 : 60000;
            showToast(mode === 'precise' ? '🚗 정밀 이동 위치 공유를 켰어요 (실시간 표시 · 15초 전송)' : '🔋 저전력 위치 공유를 켰어요 (60초 간격)', 'success');
            pushMyCurrentGps(mode);
            _gpsTimer = setInterval(() => {
                if (document.visibilityState === 'visible') pushMyCurrentGps(mode);
            }, intervalMs);
            // 정밀 이동 모드에서는 지도 위 내 파란 점이 실시간으로 부드럽게 움직이도록 로컬 watchPosition 병행
            if (mode === 'precise' && 'geolocation' in navigator) {
                _gpsWatchId = navigator.geolocation.watchPosition((pos) => {
                    if (document.visibilityState !== 'visible') return;
                    const { latitude, longitude } = pos.coords;
                    _myLastCoords = { lat: latitude, lng: longitude };
                    if (window._liveMapState) {
                        const myName = getMyRoleKey() === 'hyoni' ? '효니' : '히니';
                        window._liveMapState.me = { lat: latitude, lng: longitude, label: `내 위치(${myName})` };
                        const wrap = document.getElementById('partnerMiniMapWrap');
                        if (wrap && wrap.style.display !== 'none') updateMiniMapIframe();
                    }
                }, () => {}, { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 });
            }
        }

        function openDestPrompt() {
            if (!('geolocation' in navigator)) {
                showToast('현재 위치를 가져올 수 없는 브라우저입니다.', 'warn');
                return;
            }
            const name = prompt('목적지 이름을 입력하세요.');
            if (!name || !name.trim()) return;
            navigator.geolocation.getCurrentPosition(async (pos) => {
                try {
                    const res = await fetch('/api/location/destination', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name: name.trim(), lat: pos.coords.latitude, lng: pos.coords.longitude, userName: (user && user.fullName) || '우리' })
                    });
                    if (res.ok) {
                        showToast(`🎯 [${name.trim()}] 목적지가 설정되었습니다!`, 'success');
                        refreshPartnerPresenceAndLocation();
                    }
                } catch (_) { showToast('목적지 저장에 실패했습니다.', 'warn'); }
            }, () => showToast('현재 위치를 가져오지 못했습니다. 위치 권한을 확인해 주세요.', 'warn'), { enableHighAccuracy: true, timeout: 10000 });
        }

        async function clearSharedDestination() {
            if (!confirm('설정한 목적지를 해제할까요?')) return;
            await fetch('/api/location/destination', {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clear: true })
            }).catch(() => {});
            showToast('목적지가 해제되었습니다.');
            refreshPartnerPresenceAndLocation();
        }

        async function sendQuickStatusPing(text) {
            const myRole = getMyRoleKey();
            if (!myRole) return showToast('먼저 효니 또는 히니로 로그인해 주세요.', 'warn');
            let coords = null;
            if ('geolocation' in navigator) {
                coords = await new Promise((resolve) => {
                    navigator.geolocation.getCurrentPosition(
                        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
                        () => resolve(null),
                        { enableHighAccuracy: true, timeout: 4500, maximumAge: 10000 }
                    );
                });
            }
            try {
                const payload = { userName: myRole, text };
                if (coords) {
                    payload.lat = coords.lat;
                    payload.lng = coords.lng;
                    payload.accuracy = coords.accuracy;
                    _myLastCoords = { lat: coords.lat, lng: coords.lng };
                }
                const res = await fetch('/api/location/ping', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const d = await res.json().catch(() => ({}));
                const addrHint = d.addressKo ? ` (${d.addressKo})` : '';
                showToast(`"${text}" 알림${addrHint ? ' + 현재 위치' + addrHint : ''}를 보냈어요 💌`, 'success');
                refreshPartnerPresenceAndLocation();
            } catch (_) { showToast('알림 전송에 실패했습니다.', 'warn'); }
        }

        function initPresenceAndGps() {
            const savedMode = localStorage.getItem('ourstory_gps_mode') || 'off';
            const sel = document.getElementById('gpsModeSelect');
            if (sel) sel.value = savedMode;
            if (savedMode !== 'off') onGpsModeChange(savedMode);

            sendPresenceHeartbeat('online');
            refreshPartnerPresenceAndLocation();

            if (!_presenceTimer) {
                _presenceTimer = setInterval(() => {
                    if (document.visibilityState === 'visible') {
                        sendPresenceHeartbeat('online');
                        refreshPartnerPresenceAndLocation();
                    }
                }, 20000);
            }

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') {
                    sendPresenceHeartbeat('away');
                } else {
                    sendPresenceHeartbeat('online');
                    refreshPartnerPresenceAndLocation();
                }
            });
        }

        window.addEventListener('DOMContentLoaded', () => {
            setTimeout(initPresenceAndGps, 1200);
        });

        // ==================== [v5.6 내장 미니 지도 & 목적지 검색 모달] ====================
        let _liveMap = null;
        let _liveMeMarker = null;
        let _livePartnerMarker = null;
        let _liveDestMarker = null;
        let _liveMeTrail = null;
        let _livePartnerTrail = null;
        let _liveDestLine = null;
        let _liveMePoints = [];
        let _livePartnerPoints = [];
        let _liveMapHasInitialFit = false;

        function _appendTrailPoint(arr, lat, lng) {
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const last = arr[arr.length - 1];
            if (!last || calcDistMeters(last[0], last[1], lat, lng) >= 8) {
                arr.push([lat, lng]);
                if (arr.length > 80) arr.shift();
            }
        }

        function updateMiniMapIframe() {
            const el = document.getElementById('liveTrackMap');
            const st = window._liveMapState;
            if (!el || !st || typeof L === 'undefined') return;

            const initTarget = st.me || st.partner || st.dest || window._lastMapTarget;
            if (!initTarget) return;

            if (!_liveMap) {
                _liveMap = L.map(el, { zoomControl: true }).setView([initTarget.lat, initTarget.lng], 16);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    maxZoom: 19,
                    attribution: '&copy; OpenStreetMap'
                }).addTo(_liveMap);
                _liveMeTrail = L.polyline([], { color: '#3B82F6', weight: 4, opacity: 0.8 }).addTo(_liveMap);
                _livePartnerTrail = L.polyline([], { color: '#FF5C77', weight: 4, opacity: 0.8 }).addTo(_liveMap);
                _liveDestLine = L.polyline([], { color: '#10B981', weight: 2.5, dashArray: '6, 6', opacity: 0.85 }).addTo(_liveMap);
                _liveMapHasInitialFit = false;
            }

            // 1) 내 위치 마커 + 실시간 이동 궤적 (줌 유지!)
            if (st.me) {
                _appendTrailPoint(_liveMePoints, st.me.lat, st.me.lng);
                _liveMeTrail.setLatLngs(_liveMePoints);
                const meIcon = L.divIcon({ className: '', html: '<div class="live-pulse-marker me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
                if (!_liveMeMarker) {
                    _liveMeMarker = L.marker([st.me.lat, st.me.lng], { icon: meIcon }).addTo(_liveMap).bindTooltip(st.me.label, { direction: 'top', offset: [0, -10] });
                } else {
                    _liveMeMarker.setLatLng([st.me.lat, st.me.lng]);
                }
            } else if (_liveMeMarker) {
                _liveMap.removeLayer(_liveMeMarker);
                _liveMeMarker = null;
            }

            // 2) 상대방 위치 마커 + 실시간 이동 궤적
            if (st.partner) {
                _appendTrailPoint(_livePartnerPoints, st.partner.lat, st.partner.lng);
                _livePartnerTrail.setLatLngs(_livePartnerPoints);
                const pIcon = L.divIcon({ className: '', html: '<div class="live-pulse-marker partner"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
                if (!_livePartnerMarker) {
                    _livePartnerMarker = L.marker([st.partner.lat, st.partner.lng], { icon: pIcon }).addTo(_liveMap).bindTooltip(st.partner.label, { direction: 'top', offset: [0, -10] });
                } else {
                    _livePartnerMarker.setLatLng([st.partner.lat, st.partner.lng]);
                }
            } else if (_livePartnerMarker) {
                _liveMap.removeLayer(_livePartnerMarker);
                _livePartnerMarker = null;
            }

            // 3) 목적지 마커 + 점선 연결선
            if (st.dest) {
                const dIcon = L.divIcon({ className: '', html: '<div class="live-dest-pin">🎯</div>', iconSize: [24, 24], iconAnchor: [12, 12] });
                if (!_liveDestMarker) {
                    _liveDestMarker = L.marker([st.dest.lat, st.dest.lng], { icon: dIcon }).addTo(_liveMap).bindTooltip(st.dest.label, { direction: 'top', offset: [0, -12] });
                } else {
                    _liveDestMarker.setLatLng([st.dest.lat, st.dest.lng]);
                    _liveDestMarker.setTooltipContent(st.dest.label);
                }
                const from = st.partner || st.me;
                _liveDestLine.setLatLngs(from ? [[from.lat, from.lng], [st.dest.lat, st.dest.lng]] : []);
            } else {
                if (_liveDestMarker) { _liveMap.removeLayer(_liveDestMarker); _liveDestMarker = null; }
                _liveDestLine.setLatLngs([]);
            }

            // 최초 1회만 자동 범위 맞춤 (이후 새로고침 시에는 사용자가 설정한 줌/위치를 절대 초기화하지 않음!)
            if (!_liveMapHasInitialFit) {
                _liveMapHasInitialFit = true;
                focusLiveMapOn('all');
            }
        }

        function focusLiveMapOn(target) {
            if (!_liveMap || !window._liveMapState) return;
            const st = window._liveMapState;
            if (target === 'me' && st.me) {
                _liveMap.setView([st.me.lat, st.me.lng], Math.max(_liveMap.getZoom(), 16), { animate: true });
                return;
            }
            if (target === 'partner' && st.partner) {
                _liveMap.setView([st.partner.lat, st.partner.lng], Math.max(_liveMap.getZoom(), 16), { animate: true });
                return;
            }
            const pts = [];
            if (st.me) pts.push([st.me.lat, st.me.lng]);
            if (st.partner) pts.push([st.partner.lat, st.partner.lng]);
            if (st.dest) pts.push([st.dest.lat, st.dest.lng]);
            if (pts.length === 1) {
                _liveMap.setView(pts[0], 16, { animate: true });
            } else if (pts.length >= 2) {
                _liveMap.fitBounds(pts, { padding: [36, 36], maxZoom: 16 });
            }
        }

        function togglePartnerMiniMap() {
            const wrap = document.getElementById('partnerMiniMapWrap');
            const btn = document.getElementById('btnToggleMiniMap');
            if (!wrap) return;
            const willShow = wrap.style.display === 'none';
            wrap.style.display = willShow ? 'block' : 'none';
            if (btn) btn.textContent = willShow ? '🗺️ 지도 닫기' : '🗺️ 지도 보기';
            if (willShow) {
                setTimeout(() => {
                    updateMiniMapIframe();
                    if (_liveMap) _liveMap.invalidateSize();
                }, 80);
            }
        }

        let _destLeafletMap = null;
        let _destLeafletMarker = null;
        let _destPickedCoords = null;
        let _destPickedAddr = '';

        function openDestPickerModal(initialTab = 'search') {
            const resBox = document.getElementById('destSearchResults');
            const inp = document.getElementById('destSearchInput');
            if (inp) inp.value = '';
            if (resBox) resBox.innerHTML = '';
            showModal('destPickerModal');
            switchDestPickerTab(initialTab);
            if (initialTab === 'search') setTimeout(() => inp && inp.focus(), 120);
        }

        function switchDestPickerTab(tab) {
            const panes = {
                search: document.getElementById('destPaneSearch'),
                map: document.getElementById('destPaneMap'),
                gps: document.getElementById('destPaneGps'),
            };
            const btns = {
                search: document.getElementById('destTabBtnSearch'),
                map: document.getElementById('destTabBtnMap'),
                gps: document.getElementById('destTabBtnGps'),
            };
            Object.keys(panes).forEach((k) => {
                if (panes[k]) panes[k].style.display = (k === tab) ? 'flex' : 'none';
                if (btns[k]) btns[k].classList.toggle('active', k === tab);
            });
            if (tab === 'map') {
                setTimeout(() => initDestLeafletMap(), 80);
            }
        }

        function initDestLeafletMap(focusLat = null, focusLng = null, focusLabel = '') {
            const el = document.getElementById('destLeafletMap');
            if (!el) return;
            if (typeof L === 'undefined') {
                const addrEl = document.getElementById('destMapPickedAddr');
                if (addrEl) addrEl.textContent = '지도 라이브러리를 불러오는 중입니다. 잠시 후 다시 눌러주세요.';
                return;
            }
            const fallbackLat = focusLat || (_myLastCoords && _myLastCoords.lat) || (window._lastMapTarget && window._lastMapTarget.lat) || 35.5384;
            const fallbackLng = focusLng || (_myLastCoords && _myLastCoords.lng) || (window._lastMapTarget && window._lastMapTarget.lng) || 129.3114;

            if (!_destLeafletMap) {
                _destLeafletMap = L.map(el, { zoomControl: true }).setView([fallbackLat, fallbackLng], 16);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    maxZoom: 19,
                    attribution: '&copy; OpenStreetMap'
                }).addTo(_destLeafletMap);

                _destLeafletMap.on('click', (e) => {
                    placeDestMapPin(e.latlng.lat, e.latlng.lng);
                });
            } else {
                _destLeafletMap.invalidateSize();
                if (focusLat && focusLng) _destLeafletMap.setView([focusLat, focusLng], 16);
            }
            setTimeout(() => _destLeafletMap && _destLeafletMap.invalidateSize(), 180);

            if (focusLat && focusLng) {
                placeDestMapPin(focusLat, focusLng, focusLabel);
            }
        }

        async function placeDestMapPin(lat, lng, presetName = '') {
            _destPickedCoords = { lat, lng };
            if (_destLeafletMap && typeof L !== 'undefined') {
                if (!_destLeafletMarker) {
                    _destLeafletMarker = L.marker([lat, lng], { draggable: true }).addTo(_destLeafletMap);
                    _destLeafletMarker.on('dragend', () => {
                        const p = _destLeafletMarker.getLatLng();
                        placeDestMapPin(p.lat, p.lng);
                    });
                } else {
                    _destLeafletMarker.setLatLng([lat, lng]);
                }
            }
            const addrEl = document.getElementById('destMapPickedAddr');
            const nameInp = document.getElementById('destMapCustomName');
            if (presetName && nameInp) nameInp.value = presetName;
            if (addrEl) addrEl.textContent = `📍 핀 위치 확인 중... (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
            try {
                const res = await fetch(`/api/location/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`, { credentials: 'same-origin' });
                const d = await res.json().catch(() => ({}));
                _destPickedAddr = d.addressKo || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
                if (addrEl) addrEl.textContent = `📍 선택된 위치: ${_destPickedAddr}`;
            } catch (_) {
                _destPickedAddr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
                if (addrEl) addrEl.textContent = `📍 선택된 좌표: ${_destPickedAddr}`;
            }
        }

        function centerDestMapToMyGps() {
            if (!('geolocation' in navigator)) return showToast('위치 권한을 지원하지 않는 기기입니다.', 'warn');
            navigator.geolocation.getCurrentPosition((pos) => {
                const { latitude, longitude } = pos.coords;
                _myLastCoords = { lat: latitude, lng: longitude };
                if (_destLeafletMap) _destLeafletMap.setView([latitude, longitude], 17);
                placeDestMapPin(latitude, longitude);
            }, () => showToast('현재 위치를 가져오지 못했습니다.', 'warn'), { enableHighAccuracy: true, timeout: 8000 });
        }

        async function saveDestFromMapPin() {
            if (!_destPickedCoords) return showToast('먼저 지도를 터치해서 핀을 찍어주세요.', 'warn');
            const nameInp = document.getElementById('destMapCustomName');
            const customName = (nameInp?.value || '').trim() || _destPickedAddr || '지도에서 지정한 위치';
            await selectSearchedDestination(customName, _destPickedCoords.lat, _destPickedCoords.lng);
        }

        function previewResultOnDestMap(name, lat, lng) {
            switchDestPickerTab('map');
            setTimeout(() => initDestLeafletMap(lat, lng, name), 120);
        }

        async function searchDestinationPlaces() {
            const inp = document.getElementById('destSearchInput');
            const resBox = document.getElementById('destSearchResults');
            const q = (inp?.value || '').trim();
            if (!q) return showToast('검색할 장소나 주소를 입력해 주세요.', 'warn');
            resBox.innerHTML = '<div style="font-size:0.8rem; color:var(--text-muted); padding:8px;">주소를 분석하고 검색 중...</div>';
            try {
                const res = await fetch(`/api/location/search?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
                const data = await res.json().catch(() => ({}));
                const list = Array.isArray(data.results) ? data.results : [];
                if (list.length === 0) {
                    resBox.innerHTML = `
                        <div style="font-size:0.8rem; color:var(--text-muted); padding:8px; line-height:1.5;">
                            검색 결과가 없습니다. 지도에서 직접 선택해 주세요.
                        </div>
                        <button type="button" class="btn-submit" style="padding:9px 14px; font-size:0.82rem; background:var(--secondary);" onclick="switchDestPickerTab('map')">🗺️ 지도에서 직접 핀 찍기</button>`;
                    return;
                }
                const customAlias = (document.getElementById('destAliasInput')?.value || '').trim();
                resBox.innerHTML = list.map((it) => {
                    const finalLabel = customAlias || it.name;
                    const safeName = escapeHtml(finalLabel).replace(/'/g, "\\'");
                    return `
                    <div class="dest-result-row">
                        <div style="min-width:0; flex:1; cursor:pointer;" onclick="selectSearchedDestination('${safeName}', ${it.lat}, ${it.lng})">
                            <div style="font-weight:800; font-size:0.84rem; color:var(--text-main);">📍 ${escapeHtml(finalLabel)}</div>
                            <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(it.address)}</div>
                        </div>
                        <div style="display:flex; gap:5px; flex-shrink:0;">
                            <button type="button" class="slot-mini-link-btn" onclick="previewResultOnDestMap('${safeName}', ${it.lat}, ${it.lng})">🗺️ 지도</button>
                            <button type="button" class="loc-map-btn primary" onclick="selectSearchedDestination('${safeName}', ${it.lat}, ${it.lng})">지정</button>
                        </div>
                    </div>`;
                }).join('');
            } catch (_) {
                resBox.innerHTML = '<div style="font-size:0.8rem; color:#E53E3E; padding:8px;">장소 검색에 실패했습니다. (_worker.js v6.0 배포 확인)</div>';
            }
        }

        async function selectSearchedDestination(name, lat, lng) {
            try {
                const res = await fetch('/api/location/destination', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, lat, lng, travelMode: window._modalDestTravelMode || 'walk', userName: (user && user.fullName) || '우리' })
                });
                if (res.ok) {
                    hideModal('destPickerModal');
                    showToast(`🎯 [${name}] 목적지가 설정되었습니다!`, 'success');
                    await refreshPartnerPresenceAndLocation();
                }
            } catch (_) { showToast('목적지 저장에 실패했습니다.', 'warn'); }
        }

        function setDestinationToMyGps() {
            const name = (document.getElementById('destMyGpsName')?.value || '').trim() || '만날 장소';
            if (!('geolocation' in navigator)) return showToast('이 브라우저는 GPS를 지원하지 않습니다.', 'warn');
            navigator.geolocation.getCurrentPosition(async (pos) => {
                await selectSearchedDestination(name, pos.coords.latitude, pos.coords.longitude);
            }, () => showToast('현재 위치를 가져오지 못했습니다. 위치 권한을 확인해 주세요.', 'warn'), { enableHighAccuracy: true, timeout: 10000 });
        }

        // ================= [v5.9 게시판 간 유기적 연계 헬퍼] =================
        function openRecapForPlannerMonth() {
            const dt = (typeof currentPlannerDate === 'string' && currentPlannerDate) ? currentPlannerDate : new Date().toISOString().split('T')[0];
            const [y, m] = dt.split('-').map(Number);
            if (y && m) recapDate = new Date(y, m - 1, 1);
            switchView('couple', document.querySelectorAll('.nav-item')[5]);
            switchCoupleTab('recap', document.getElementById('coupleTabBtnRecap'));
        }

        function openPlannerAddCostQuick() {
            const todayStr = new Date().toISOString().split('T')[0];
            openPlannerForDate(todayStr);
            setTimeout(() => {
                openAddPlannerSlotModal();
                const costEl = document.getElementById('slotCost');
                if (costEl) costEl.placeholder = '지출 금액 입력 → 커플존 가계부 자동 연동';
            }, 220);
        }

        function syncPlannerToCalendar() {
            const dt = (typeof currentPlannerDate === 'string' && currentPlannerDate) ? currentPlannerDate : new Date().toISOString().split('T')[0];
            const plan = getDailyPlan(dt);
            const slots = (plan && Array.isArray(plan.timetable)) ? plan.timetable : [];
            if (slots.length === 0) return showToast('먼저 플래너에 오늘 일정을 1개 이상 추가해 주세요.', 'warn');
            const totalCost = slots.reduce((s, x) => s + (Number(x.cost) || 0), 0);
            const lines = slots.map(s => `• ${s.time || ''} ${s.title}${s.place ? ' (' + s.place + ')' : ''}${s.cost ? ' - ' + Number(s.cost).toLocaleString() + '원' : ''}`);
            if (totalCost > 0) lines.push(`
💳 총 예상 비용: ${totalCost.toLocaleString()}원`);
            switchView('calendar', document.querySelectorAll('.nav-item')[1]);
            setTimeout(() => {
                openWriteModal('일정', dt);
                const tEl = document.getElementById('postTitle');
                const cEl = document.getElementById('postContent');
                if (tEl) tEl.value = `${dt} 데이트 코스 (${slots[0].title}${slots.length > 1 ? ' 외 ' + (slots.length - 1) + '곳' : ''})`;
                if (cEl) cEl.value = lines.join('\n');
            }, 180);
        }

        function createStoryFromPlanner() {
            const dt = (typeof currentPlannerDate === 'string' && currentPlannerDate) ? currentPlannerDate : new Date().toISOString().split('T')[0];
            const plan = getDailyPlan(dt);
            const slots = (plan && Array.isArray(plan.timetable)) ? plan.timetable : [];
            const totalCost = slots.reduce((s, x) => s + (Number(x.cost) || 0), 0);
            const lines = slots.map(s => `- ${s.time || ''} ${s.title}${s.place ? ' @ ' + s.place : ''}`);
            if (totalCost > 0) lines.push(`
💳 오늘 데이트 비용: ${totalCost.toLocaleString()}원`);
            switchView('board', document.querySelectorAll('.nav-item')[2]);
            setTimeout(() => {
                setBoardMainCategory('다이어리', document.querySelector('.board-tab[data-maincat="다이어리"]'));
                openCurrentBoardWriteModal();
                const dEl = document.getElementById('postDate');
                const tEl = document.getElementById('postTitle');
                const cEl = document.getElementById('postContent');
                if (dEl) dEl.value = dt;
                if (tEl) tEl.value = slots.length ? `${slots[0].place || slots[0].title} 데이트 기록 💕` : `${dt} 오늘의 데이트 기록 💕`;
                if (cEl && lines.length) cEl.value = lines.join('\n') + '\n\n';
            }, 180);
        }

        async function savePlannerPlaceToWishlist(placeName, memo = '') {
            const name = String(placeName || '').trim();
            if (!name) return;
            if ((placesData || []).some(p => String(p.name || '').trim() === name)) {
                return showToast(`'${name}'은(는) 이미 장소 목록에 저장되어 있어요! 📍`);
            }
            const newPlace = { id: Date.now(), name, category: '데이트', address: '', naver_map_url: '', notes: memo || '플래너에서 저장', visited: 0 };
            placesData.unshift(newPlace);
            if (typeof savePlacesLocal === 'function') savePlacesLocal();
            if (typeof renderPlacesList === 'function') renderPlacesList();
            if (typeof renderHomePlacesSummary === 'function') renderHomePlacesSummary();
            try {
                await fetch('/api/places', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(newPlace)
                });
            } catch (_) {}
            showToast(`'${name}'을(를) 장소 위시리스트에 저장했어요! 📍`, 'success');
        }

        async function setDestinationByPlaceName(queryStr, displayName = '') {
            const q = String(queryStr || '').trim();
            const label = String(displayName || queryStr || '').trim();
            if (!q) return;
            showToast(`'${label}' 위치를 찾는 중... 🔍`);
            try {
                const res = await fetch('/api/location/search?q=' + encodeURIComponent(q), { credentials: 'same-origin' });
                const d = await res.json().catch(() => ({}));
                const first = (d.results && d.results[0]) ? d.results[0] : null;
                if (!first) {
                    showToast('자동 검색 결과가 없어 목적지 검색 창을 열었어요.', 'warn');
                    openDestPickerModal();
                    const inp = document.getElementById('destSearchInput');
                    if (inp) inp.value = label;
                    return;
                }
                const saveRes = await fetch('/api/location/destination', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: label, lat: first.lat, lng: first.lng, userName: (user && user.fullName) || '우리' })
                });
                if (saveRes.ok) {
                    showToast(`🎯 [${label}]을(를) 실시간 GPS 목적지로 지정했어요!`, 'success');
                    if (typeof refreshPartnerPresenceAndLocation === 'function') refreshPartnerPresenceAndLocation();
                }
            } catch (_) {
                showToast('목적지 설정 중 오류가 발생했어요.', 'warn');
            }
        }

        // ================= [v6.3 네이버 캘린더 스타일 추가 항목 & 공통 장소 메타데이터] =================
        function extractPostMeta(raw) {
            const str = String(raw || '');
            const m = str.match(/\n*<!--ourstory_meta:(\{[\s\S]*?\})-->\s*$/);
            if (!m) return { text: str, meta: null };
            let meta = null;
            try { meta = JSON.parse(m[1]); } catch (_) { meta = null; }
            return { text: str.slice(0, m.index).trimEnd(), meta };
        }

        function toggleWriteAllDay(isAllDay) {
            const row = document.getElementById('writeTimeRangeRow');
            if (row) row.style.display = isAllDay ? 'none' : 'flex';
        }

        function pickWriteColor(hex) {
            const el = document.getElementById('postColor');
            if (el) el.value = hex;
        }

        function resetWriteExtraFields() {
            const allDay = document.getElementById('postAllDay');
            if (allDay) { allDay.checked = true; toggleWriteAllDay(true); }
            const st = document.getElementById('postStartTime'); if (st) st.value = '19:00';
            const et = document.getElementById('postEndTime'); if (et) et.value = '21:00';
            const ann = document.getElementById('postAnniversary'); if (ann) ann.checked = false;
            const rep = document.getElementById('postRepeat'); if (rep) rep.value = 'none';
            const rem = document.getElementById('postReminder'); if (rem) rem.value = '10m';
            clearWritePlaceSelection();
        }

        function clearWritePlaceSelection() {
            ['postPlaceName', 'postPlaceLat', 'postPlaceLng', 'postPlaceAddr'].forEach(id => {
                const el = document.getElementById(id); if (el) el.value = '';
            });
            const res = document.getElementById('writePlaceResults'); if (res) { res.innerHTML = ''; res.style.display = 'none'; }
            const badge = document.getElementById('writePlaceSelectedBadge'); if (badge) { badge.innerHTML = ''; badge.style.display = 'none'; }
        }

        async function searchWritePlaceInline() {
            const inp = document.getElementById('postPlaceName');
            const resBox = document.getElementById('writePlaceResults');
            const q = (inp?.value || '').trim();
            if (!q) return showToast('검색할 장소나 주소를 먼저 입력해 주세요.', 'warn');
            resBox.style.display = 'flex';
            resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">장소 검색 중...</div>';
            try {
                const r = await fetch('/api/location/search?q=' + encodeURIComponent(q), { credentials: 'same-origin' });
                const d = await r.json().catch(() => ({}));
                const list = Array.isArray(d.results) ? d.results : [];
                if (!list.length) {
                    resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">검색 결과가 없어요. 입력한 텍스트 그대로 장소명으로 저장됩니다.</div>';
                    return;
                }
                resBox.innerHTML = list.map(it => {
                    const sn = escapeHtml(it.name).replace(/'/g, "\\'");
                    const sa = escapeHtml(it.address).replace(/'/g, "\\'");
                    return `<button type="button" class="dest-result-item" onclick="selectWritePlaceItem('${sn}', '${sa}', ${it.lat}, ${it.lng})">
                        <div style="font-weight:800; font-size:0.81rem;">📍 ${escapeHtml(it.name)}</div>
                        <div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(it.address)}</div>
                    </button>`;
                }).join('');
            } catch (_) {
                resBox.innerHTML = '<div style="font-size:0.78rem; color:#E53E3E; padding:6px;">장소 검색에 실패했습니다.</div>';
            }
        }

        function selectWritePlaceItem(name, addr, lat, lng) {
            const nameEl = document.getElementById('postPlaceName');
            const latEl = document.getElementById('postPlaceLat');
            const lngEl = document.getElementById('postPlaceLng');
            const addrEl = document.getElementById('postPlaceAddr');
            if (nameEl) nameEl.value = name;
            if (latEl) latEl.value = String(lat);
            if (lngEl) lngEl.value = String(lng);
            if (addrEl) addrEl.value = addr;
            const resBox = document.getElementById('writePlaceResults');
            if (resBox) resBox.style.display = 'none';
            const badge = document.getElementById('writePlaceSelectedBadge');
            if (badge) {
                badge.style.display = 'flex';
                badge.innerHTML = `<span>📍 ${escapeHtml(name)} (${escapeHtml(addr)})</span><button type="button" style="border:none; background:none; cursor:pointer; color:var(--text-muted); font-weight:800;" onclick="clearWritePlaceSelection()">✕</button>`;
            }
        }

        function fillWritePlaceWithMyGps() {
            if (!('geolocation' in navigator)) return showToast('위치 권한을 지원하지 않는 기기입니다.', 'warn');
            showToast('현재 위치를 불러오는 중...');
            navigator.geolocation.getCurrentPosition(async (pos) => {
                const { latitude, longitude } = pos.coords;
                try {
                    const r = await fetch(`/api/location/reverse?lat=${encodeURIComponent(latitude)}&lng=${encodeURIComponent(longitude)}`, { credentials: 'same-origin' });
                    const d = await r.json().catch(() => ({}));
                    const addr = d.addressKo || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
                    selectWritePlaceItem(addr, addr, latitude, longitude);
                    showToast('현재 위치가 입력됐어요 📍', 'success');
                } catch (_) {
                    selectWritePlaceItem('현재 내 위치', `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude);
                }
            }, () => showToast('현재 위치를 가져오지 못했습니다.', 'warn'), { enableHighAccuracy: true, timeout: 8000 });
        }

        function collectWriteContentWithMeta(cleanContent, cat) {
            const meta = {};
            const isCal = (cat === '일정' || cat === '긴 여행일정');
            if (isCal) {
                const allDay = document.getElementById('postAllDay')?.checked !== false;
                meta.allDay = allDay;
                if (!allDay) {
                    meta.startTime = document.getElementById('postStartTime')?.value || '19:00';
                    meta.endTime = document.getElementById('postEndTime')?.value || '21:00';
                }
                if (document.getElementById('postAnniversary')?.checked) meta.anniversary = true;
                const rep = document.getElementById('postRepeat')?.value || 'none';
                if (rep !== 'none') meta.repeat = rep;
                const rem = document.getElementById('postReminder')?.value || 'none';
                if (rem !== 'none') meta.reminder = rem;
                const endD = document.getElementById('postEndDate')?.value || '';
                const startD = document.getElementById('postDate')?.value || '';
                if (endD && startD && endD > startD) meta.endDate = endD;
            }
            const placeName = (document.getElementById('postPlaceName')?.value || '').trim();
            if (placeName) {
                meta.place = placeName;
                const lat = Number(document.getElementById('postPlaceLat')?.value);
                const lng = Number(document.getElementById('postPlaceLng')?.value);
                const addr = (document.getElementById('postPlaceAddr')?.value || '').trim();
                if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
                    meta.lat = lat;
                    meta.lng = lng;
                }
                if (addr) meta.address = addr;
            }
            if (Object.keys(meta).length === 0) return cleanContent;
            return `${cleanContent || ''}\n\n<!--ourstory_meta:${JSON.stringify(meta)}-->`.trim();
        }

        function renderDetailExtraMetaBox(meta) {
            const box = document.getElementById('modalExtraMetaBox');
            if (!box) return;
            if (!meta || typeof meta !== 'object') {
                box.style.display = 'none';
                box.innerHTML = '';
                return;
            }
            const chips = [];
            if (meta.allDay === true) chips.push('🕒 종일 일정');
            else if (meta.startTime) chips.push(`🕒 ${meta.startTime}${meta.endTime ? ' ~ ' + meta.endTime : ''}`);
            if (meta.anniversary) chips.push('🎂 기념일');
            const repMap = { weekly: '🔁 매주 반복', monthly: '🔁 매월 반복', yearly: '🔁 매년 반복' };
            if (meta.repeat && repMap[meta.repeat]) chips.push(repMap[meta.repeat]);
            const remMap = { '0m': '🔔 정각 알림', '10m': '🔔 10분 전', '30m': '🔔 30분 전', '1h': '🔔 1시간 전', '1d': '🔔 하루 전' };
            if (meta.reminder && remMap[meta.reminder]) chips.push(remMap[meta.reminder]);

            let html = '';
            if (chips.length) {
                html += `<div class="detail-meta-chips">${chips.map(c => `<span class="detail-meta-chip">${escapeHtml(c)}</span>`).join('')}</div>`;
            }
            if (meta.place) {
                const hasCoord = Number.isFinite(meta.lat) && Number.isFinite(meta.lng);
                const naverUrl = hasCoord
                    ? `https://map.naver.com/v5/?c=${meta.lng},${meta.lat},16,0,0,0,dh`
                    : `https://map.naver.com/p/search/${encodeURIComponent(meta.place)}`;
                const kakaoUrl = hasCoord
                    ? `https://map.kakao.com/link/map/${encodeURIComponent(meta.place)},${meta.lat},${meta.lng}`
                    : `https://map.kakao.com/link/search/${encodeURIComponent(meta.place)}`;
                const safePlace = escapeHtml(meta.place).replace(/'/g, "\\'");
                const destAction = hasCoord
                    ? `selectSearchedDestination('${safePlace}', ${meta.lat}, ${meta.lng})`
                    : `setDestinationByPlaceName('${safePlace}')`;
                html += `<div class="detail-place-card">
                    <div style="font-size:0.85rem; font-weight:800; color:var(--text-main);">📍 ${escapeHtml(meta.place)}</div>
                    ${meta.address && meta.address !== meta.place ? `<div style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(meta.address)}</div>` : ''}
                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:2px;">
                        <a href="${naverUrl}" target="_blank" rel="noopener" class="loc-map-btn">네이버 지도</a>
                        <a href="${kakaoUrl}" target="_blank" rel="noopener" class="loc-map-btn">카카오맵</a>
                        <button type="button" class="loc-map-btn primary" onclick="${destAction}">🎯 GPS 목적지 지정</button>
                    </div>
                </div>`;
            }
            if (!html) {
                box.style.display = 'none';
                box.innerHTML = '';
                return;
            }
            box.innerHTML = html;
            box.style.display = 'flex';
        }

        // ================= [v6.4 글 수정 모달 추가 항목 & 장소 검색 헬퍼] =================
        function toggleEditAllDay(isAllDay) {
            const row = document.getElementById('editTimeRangeRow');
            if (row) row.style.display = isAllDay ? 'none' : 'flex';
        }

        function pickEditColor(hex) {
            const el = document.getElementById('editColor');
            if (el) el.value = hex;
        }

        function clearEditPlaceSelection() {
            ['editPlaceName', 'editPlaceLat', 'editPlaceLng', 'editPlaceAddr'].forEach(id => {
                const el = document.getElementById(id); if (el) el.value = '';
            });
            const res = document.getElementById('editPlaceResults'); if (res) { res.innerHTML = ''; res.style.display = 'none'; }
            const badge = document.getElementById('editPlaceSelectedBadge'); if (badge) { badge.innerHTML = ''; badge.style.display = 'none'; }
        }

        function populateEditExtraFields(meta) {
            const m = meta || {};
            const allDayEl = document.getElementById('editAllDay');
            const isAllDay = m.allDay !== false;
            if (allDayEl) { allDayEl.checked = isAllDay; toggleEditAllDay(isAllDay); }
            const st = document.getElementById('editStartTime'); if (st) st.value = m.startTime || '19:00';
            const et = document.getElementById('editEndTime'); if (et) et.value = m.endTime || '21:00';
            const ed = document.getElementById('editEndDate'); if (ed && m.endDate) ed.value = m.endDate;
            const ann = document.getElementById('editAnniversary'); if (ann) ann.checked = Boolean(m.anniversary);
            const rep = document.getElementById('editRepeat'); if (rep) rep.value = m.repeat || 'none';
            const rem = document.getElementById('editReminder'); if (rem) rem.value = m.reminder || 'none';
            clearEditPlaceSelection();
            if (m.place) {
                selectEditPlaceItem(m.place, m.address || m.place, Number.isFinite(m.lat) ? m.lat : '', Number.isFinite(m.lng) ? m.lng : '');
            }
        }

        async function searchEditPlaceInline() {
            const inp = document.getElementById('editPlaceName');
            const resBox = document.getElementById('editPlaceResults');
            const q = (inp?.value || '').trim();
            if (!q) return showToast('검색할 장소나 주소를 먼저 입력해 주세요.', 'warn');
            resBox.style.display = 'flex';
            resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">장소 검색 중...</div>';
            try {
                const r = await fetch('/api/location/search?q=' + encodeURIComponent(q), { credentials: 'same-origin' });
                const d = await r.json().catch(() => ({}));
                const list = Array.isArray(d.results) ? d.results : [];
                if (!list.length) {
                    resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">검색 결과가 없어요. 입력한 텍스트 그대로 저장됩니다.</div>';
                    return;
                }
                resBox.innerHTML = list.map(it => {
                    const sn = escapeHtml(it.name).replace(/'/g, "\\'");
                    const sa = escapeHtml(it.address).replace(/'/g, "\\'");
                    return `<button type="button" class="dest-result-item" onclick="selectEditPlaceItem('${sn}', '${sa}', ${it.lat}, ${it.lng})">
                        <div style="font-weight:800; font-size:0.81rem;">📍 ${escapeHtml(it.name)}</div>
                        <div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(it.address)}</div>
                    </button>`;
                }).join('');
            } catch (_) {
                resBox.innerHTML = '<div style="font-size:0.78rem; color:#E53E3E; padding:6px;">장소 검색에 실패했습니다.</div>';
            }
        }

        function selectEditPlaceItem(name, addr, lat, lng) {
            const nameEl = document.getElementById('editPlaceName');
            const latEl = document.getElementById('editPlaceLat');
            const lngEl = document.getElementById('editPlaceLng');
            const addrEl = document.getElementById('editPlaceAddr');
            if (nameEl) nameEl.value = name;
            if (latEl) latEl.value = (lat !== '' && lat !== null && lat !== undefined) ? String(lat) : '';
            if (lngEl) lngEl.value = (lng !== '' && lng !== null && lng !== undefined) ? String(lng) : '';
            if (addrEl) addrEl.value = addr || '';
            const resBox = document.getElementById('editPlaceResults');
            if (resBox) resBox.style.display = 'none';
            const badge = document.getElementById('editPlaceSelectedBadge');
            if (badge) {
                badge.style.display = 'flex';
                const addrPart = addr && addr !== name ? ` (${escapeHtml(addr)})` : '';
                badge.innerHTML = `<span>📍 ${escapeHtml(name)}${addrPart}</span><button type="button" style="border:none; background:none; cursor:pointer; color:var(--text-muted); font-weight:800;" onclick="clearEditPlaceSelection()">✕</button>`;
            }
        }

        function fillEditPlaceWithMyGps() {
            if (!('geolocation' in navigator)) return showToast('위치 권한을 지원하지 않는 기기입니다.', 'warn');
            showToast('현재 위치를 불러오는 중...');
            navigator.geolocation.getCurrentPosition(async (pos) => {
                const { latitude, longitude } = pos.coords;
                try {
                    const r = await fetch(`/api/location/reverse?lat=${encodeURIComponent(latitude)}&lng=${encodeURIComponent(longitude)}`, { credentials: 'same-origin' });
                    const d = await r.json().catch(() => ({}));
                    const addr = d.addressKo || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
                    selectEditPlaceItem(addr, addr, latitude, longitude);
                    showToast('현재 위치가 입력됐어요 📍', 'success');
                } catch (_) {
                    selectEditPlaceItem('현재 내 위치', `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude);
                }
            }, () => showToast('현재 위치를 가져오지 못했습니다.', 'warn'), { enableHighAccuracy: true, timeout: 8000 });
        }

        function collectEditContentWithMeta(cleanContent, cat) {
            const meta = {};
            const isCal = (cat === '일정' || cat === '긴 여행일정');
            if (isCal) {
                const allDay = document.getElementById('editAllDay')?.checked !== false;
                meta.allDay = allDay;
                if (!allDay) {
                    meta.startTime = document.getElementById('editStartTime')?.value || '19:00';
                    meta.endTime = document.getElementById('editEndTime')?.value || '21:00';
                }
                if (document.getElementById('editAnniversary')?.checked) meta.anniversary = true;
                const rep = document.getElementById('editRepeat')?.value || 'none';
                if (rep !== 'none') meta.repeat = rep;
                const rem = document.getElementById('editReminder')?.value || 'none';
                if (rem !== 'none') meta.reminder = rem;
                const endD = document.getElementById('editEndDate')?.value || '';
                const startD = document.getElementById('editDate')?.value || '';
                if (endD && startD && endD > startD) meta.endDate = endD;
            }
            const placeName = (document.getElementById('editPlaceName')?.value || '').trim();
            if (placeName) {
                meta.place = placeName;
                const lat = Number(document.getElementById('editPlaceLat')?.value);
                const lng = Number(document.getElementById('editPlaceLng')?.value);
                const addr = (document.getElementById('editPlaceAddr')?.value || '').trim();
                if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
                    meta.lat = lat;
                    meta.lng = lng;
                }
                if (addr) meta.address = addr;
            }
            if (Object.keys(meta).length === 0) return cleanContent;
            return `${cleanContent || ''}\n\n<!--ourstory_meta:${JSON.stringify(meta)}-->`.trim();
        }

        // ================= [v6.6 도보/차량 전환 & 경로 ETA 핵심 함수 (버그 수정 완료)] =================
        window._modalDestTravelMode = window._modalDestTravelMode || 'walk';
        window._cachedRouteEta = window._cachedRouteEta || null;
        let _routeFetchInFlight = '';

        function setModalDestTravelMode(mode) {
            window._modalDestTravelMode = (mode === 'car') ? 'car' : 'walk';
            const wBtn = document.getElementById('destModalModeWalk');
            const cBtn = document.getElementById('destModalModeCar');
            if (wBtn) wBtn.classList.toggle('active', window._modalDestTravelMode === 'walk');
            if (cBtn) cBtn.classList.toggle('active', window._modalDestTravelMode === 'car');
        }

        async function switchActiveDestTravelMode(mode) {
            const nextMode = (mode === 'car') ? 'car' : 'walk';
            window._modalDestTravelMode = nextMode;
            window._cachedRouteEta = null;
            const walkBtn = document.getElementById('btnModeWalk');
            const carBtn = document.getElementById('btnModeCar');
            if (walkBtn) walkBtn.classList.toggle('active', nextMode === 'walk');
            if (carBtn) carBtn.classList.toggle('active', nextMode === 'car');
            try {
                const res = await fetch('/api/location/destination', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ updateModeOnly: true, travelMode: nextMode })
                });
                if (res.ok) {
                    showToast(nextMode === 'car' ? '🚗 차량 이동 기준으로 전환했어요' : '🚶 도보 이동 기준으로 전환했어요');
                    refreshPartnerPresenceAndLocation();
                }
            } catch (_) {
                showToast('이동 수단 전환 중 오류가 발생했습니다.', 'warn');
            }
        }

        async function fetchRealRouteEta(fromLat, fromLng, toLat, toLng, mode, routeKey, refLabel, destName) {
            const reqTag = `${routeKey}|${fromLat.toFixed(4)},${fromLng.toFixed(4)}`;
            if (_routeFetchInFlight === reqTag) return;
            _routeFetchInFlight = reqTag;
            try {
                const res = await fetch(
                    `/api/location/route?fromLat=${encodeURIComponent(fromLat)}&fromLng=${encodeURIComponent(fromLng)}&toLat=${encodeURIComponent(toLat)}&toLng=${encodeURIComponent(toLng)}&mode=${mode}`,
                    { credentials: 'same-origin' }
                );
                if (!res.ok) return;
                const d = await res.json().catch(() => null);
                if (!d || !Number.isFinite(d.distanceM) || !Number.isFinite(d.durationMin)) return;
                window._cachedRouteEta = {
                    key: routeKey,
                    fromLat,
                    fromLng,
                    distanceM: d.distanceM,
                    durationMin: d.durationMin,
                };
                const destEtaEl = document.getElementById('partnerDestEta');
                if (destEtaEl) {
                    const modeIcon = mode === 'car' ? '🚗 차량' : '🚶 도보';
                    destEtaEl.textContent = `${modeIcon} · ${refLabel}님 → [${destName}] ${formatDistKo(d.distanceM)} (약 ${d.durationMin}분)`;
                }
            } catch (_) {
            } finally {
                if (_routeFetchInFlight === reqTag) _routeFetchInFlight = '';
            }
        }

        // ================= [v6.6 목적지 별칭·네이버 지도 확인 & 새 장소 좌표 저장 헬퍼] =================
        function openNaverMapFromDestModal() {
            const q = (document.getElementById('destSearchInput')?.value || document.getElementById('destAliasInput')?.value || '').trim();
            openNaverSearch(q);
        }

        function openDestMapWithAlias() {
            const alias = (document.getElementById('destAliasInput')?.value || document.getElementById('destSearchInput')?.value || '').trim();
            switchDestPickerTab('map');
            const nameInp = document.getElementById('destMapCustomName');
            if (alias && nameInp) nameInp.value = alias;
        }

        function extractPlaceCoordsMeta(rawNotes) {
            const s = String(rawNotes || '');
            const m = s.match(/\n*<!--place_coords:(-?\d+\.\d+),(-?\d+\.\d+)-->\s*$/);
            if (!m) return { text: s, lat: null, lng: null };
            return { text: s.slice(0, m.index).trimEnd(), lat: Number(m[1]), lng: Number(m[2]) };
        }

        function selectNewPlaceSubcat(cat, btnEl) {
            const hidden = document.getElementById('placeCategorySelect');
            if (hidden) hidden.value = cat;
            document.querySelectorAll('#placeModalSubchips .place-sub-chip').forEach(b => b.classList.remove('active'));
            if (btnEl) btnEl.classList.add('active');
        }

        function clearAddPlaceCoords() {
            ['placeLatInput', 'placeLngInput'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
            const res = document.getElementById('addPlaceSearchResults'); if (res) { res.innerHTML = ''; res.style.display = 'none'; }
            const badge = document.getElementById('addPlaceCoordBadge'); if (badge) { badge.innerHTML = ''; badge.style.display = 'none'; }
        }

        function selectAddPlaceCoord(addr, lat, lng) {
            const addrEl = document.getElementById('placeAddressInput');
            const latEl = document.getElementById('placeLatInput');
            const lngEl = document.getElementById('placeLngInput');
            if (addrEl && addr) addrEl.value = addr;
            if (latEl) latEl.value = String(lat);
            if (lngEl) lngEl.value = String(lng);
            const res = document.getElementById('addPlaceSearchResults'); if (res) res.style.display = 'none';
            const badge = document.getElementById('addPlaceCoordBadge');
            if (badge) {
                badge.style.display = 'flex';
                badge.innerHTML = `<span>📍 위치 좌표 연결됨 (${escapeHtml(addr || '')})</span><button type="button" style="border:none; background:none; cursor:pointer; color:var(--text-muted); font-weight:800;" onclick="clearAddPlaceCoords()">✕</button>`;
            }
        }

        async function searchAddPlaceAddress() {
            const q = (document.getElementById('placeAddressInput')?.value || document.getElementById('placeNameInput')?.value || '').trim();
            const resBox = document.getElementById('addPlaceSearchResults');
            if (!q) return showToast('검색할 주소나 장소명을 입력해 주세요.', 'warn');
            resBox.style.display = 'flex';
            resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">주소 검색 중...</div>';
            try {
                const r = await fetch('/api/location/search?q=' + encodeURIComponent(q), { credentials: 'same-origin' });
                const d = await r.json().catch(() => ({}));
                const list = Array.isArray(d.results) ? d.results : [];
                if (!list.length) {
                    resBox.innerHTML = '<div style="font-size:0.78rem; color:var(--text-muted); padding:6px;">검색 결과가 없습니다. 입력한 주소 그대로 저장할 수 있습니다.</div>';
                    return;
                }
                resBox.innerHTML = list.map(it => {
                    const sa = escapeHtml(it.address || it.name).replace(/'/g, "\\'");
                    return `<button type="button" class="dest-result-item" onclick="selectAddPlaceCoord('${sa}', ${it.lat}, ${it.lng})">
                        <div style="font-weight:800; font-size:0.81rem;">📍 ${escapeHtml(it.name)}</div>
                        <div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(it.address)}</div>
                    </button>`;
                }).join('');
            } catch (_) {
                resBox.innerHTML = '<div style="font-size:0.78rem; color:#E53E3E; padding:6px;">주소 검색에 실패했습니다.</div>';
            }
        }

        function fillAddPlaceWithMyGps() {
            if (!('geolocation' in navigator)) return showToast('위치 권한을 지원하지 않는 기기입니다.', 'warn');
            showToast('현재 위치를 가져오는 중...');
            navigator.geolocation.getCurrentPosition(async (pos) => {
                const { latitude, longitude } = pos.coords;
                _myLastCoords = { lat: latitude, lng: longitude };
                try {
                    const r = await fetch(`/api/location/reverse?lat=${encodeURIComponent(latitude)}&lng=${encodeURIComponent(longitude)}`, { credentials: 'same-origin' });
                    const d = await r.json().catch(() => ({}));
                    const addr = d.addressKo || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
                    selectAddPlaceCoord(addr, latitude, longitude);
                    showToast('현재 위치가 연결됐어요 📍', 'success');
                } catch (_) {
                    selectAddPlaceCoord(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude);
                }
            }, () => showToast('현재 위치를 가져오지 못했습니다.', 'warn'), { enableHighAccuracy: true, timeout: 8000 });
        }

        // ================= [v6.7 장소 소분류 사용자 편집 (추가·삭제·동기화)] =================
        const DEFAULT_PLACE_SUBCATS = ['맛집', '카페', '여행·숙소', '문화·전시', '액티비티', '쇼핑', '기타'];
        const PLACE_SUBCAT_STORAGE_KEY = 'our_story_place_subcats_v1';

        function getPlaceSubcategories() {
            try {
                const raw = localStorage.getItem(PLACE_SUBCAT_STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
                }
            } catch (_) {}
            return [...DEFAULT_PLACE_SUBCATS];
        }

        function syncPlaceSubcatsFromSettings() {
            try {
                const raw = siteSettings && siteSettings.place_subcategories;
                if (raw) {
                    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        localStorage.setItem(PLACE_SUBCAT_STORAGE_KEY, JSON.stringify(parsed));
                    }
                }
            } catch (_) {}
            renderPlaceSubcatUI();
        }

        async function savePlaceSubcategories(list) {
            const cleaned = Array.from(new Set(list.map(x => String(x || '').trim()).filter(Boolean)));
            const finalList = cleaned.length > 0 ? cleaned : ['기타'];
            localStorage.setItem(PLACE_SUBCAT_STORAGE_KEY, JSON.stringify(finalList));
            if (siteSettings) siteSettings.place_subcategories = JSON.stringify(finalList);
            renderPlaceSubcatUI();
            renderPlaceSubcatManagerList();
            try {
                await fetch('/api/settings', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key: 'place_subcategories', value: JSON.stringify(finalList) })
                });
            } catch (_) {}
        }

        function renderPlaceSubcatUI() {
            const cats = getPlaceSubcategories();
            const strip = document.getElementById('placesSubcatStrip');
            if (strip) {
                if (currentPlaceCatFilter !== '전체' && !cats.includes(currentPlaceCatFilter)) {
                    currentPlaceCatFilter = '전체';
                }
                const chipsHtml = [
                    `<button type="button" class="place-sub-chip ${currentPlaceCatFilter === '전체' ? 'active' : ''}" onclick="setPlaceCategoryFilter('전체', this)">전체</button>`,
                    ...cats.map(c => {
                        const sc = escapeHtml(c).replace(/'/g, "\\'");
                        const active = currentPlaceCatFilter === c ? 'active' : '';
                        return `<button type="button" class="place-sub-chip ${active}" onclick="setPlaceCategoryFilter('${sc}', this)">${escapeHtml(c)}</button>`;
                    }),
                    `<button type="button" class="place-sub-chip edit-chip" onclick="openPlaceSubcatManager()" title="소분류 편집"><i class="fa-solid fa-sliders"></i> 편집</button>`
                ].join('');
                strip.innerHTML = chipsHtml;
            }
            const modalChips = document.getElementById('placeModalSubchips');
            if (modalChips) {
                const hidden = document.getElementById('placeCategorySelect');
                const currentSel = (hidden && cats.includes(hidden.value)) ? hidden.value : (cats[0] || '기타');
                if (hidden) hidden.value = currentSel;
                modalChips.innerHTML = cats.map(c => {
                    const sc = escapeHtml(c).replace(/'/g, "\\'");
                    const active = currentSel === c ? 'active' : '';
                    return `<button type="button" class="place-sub-chip ${active}" data-pcat="${escapeHtml(c)}" onclick="selectNewPlaceSubcat('${sc}', this)">${escapeHtml(c)}</button>`;
                }).join('');
            }
        }

        function openPlaceSubcatManager() {
            renderPlaceSubcatManagerList();
            const inp = document.getElementById('newPlaceSubcatInput');
            if (inp) inp.value = '';
            showModal('placeSubcatManagerModal');
        }

        function renderPlaceSubcatManagerList() {
            const box = document.getElementById('placeSubcatManagerList');
            if (!box) return;
            const cats = getPlaceSubcategories();
            box.innerHTML = cats.map(c => {
                const sc = escapeHtml(c).replace(/'/g, "\\'");
                return `<span class="place-subcat-mgr-chip">
                    <span>${escapeHtml(c)}</span>
                    <button type="button" class="place-subcat-mgr-del" onclick="removeCustomPlaceSubcat('${sc}')" title="삭제">✕</button>
                </span>`;
            }).join('');
        }

        function addCustomPlaceSubcat() {
            const inp = document.getElementById('newPlaceSubcatInput');
            const val = (inp?.value || '').trim();
            if (!val) return showToast('소분류 이름을 입력하세요.', 'warn');
            const cats = getPlaceSubcategories();
            if (cats.includes(val)) return showToast('이미 있는 소분류입니다.', 'warn');
            cats.push(val);
            if (inp) inp.value = '';
            savePlaceSubcategories(cats);
            showToast(`'${val}' 추가됨`);
        }

        function removeCustomPlaceSubcat(name) {
            const cats = getPlaceSubcategories();
            if (cats.length <= 1) return showToast('최소 1개는 남겨두어야 합니다.', 'warn');
            const next = cats.filter(c => c !== name);
            savePlaceSubcategories(next);
            renderPlacesList();
        }

        function resetPlaceSubcatsToDefault() {
            savePlaceSubcategories([...DEFAULT_PLACE_SUBCATS]);
            renderPlacesList();
            showToast('기본 소분류로 초기화했습니다.');
        }

        document.addEventListener('DOMContentLoaded', () => {
            renderPlaceSubcatUI();
        });
