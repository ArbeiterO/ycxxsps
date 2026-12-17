/* =========================================================
 * ops.js · 操作流水 + 一键撤销 + 段位规则 + 小组贡献榜
 * ------------------------------------------------------------
 * 设计原则（与 batchadd.js / theme.js 一致）：
 * 1. 不修改 script.js、group.js 的任何业务代码，
 *    通过包装全局函数（saveData / getRankByPoints /
 *    renderGroupRankingList）扩展能力；
 * 2. 所有新增数据使用独立的 localStorage 键，
 *    不改变原有 studentPointsData 的结构，老数据照常可用；
 * 3. 页面缺少本模块所需元素时自动跳过，不产生报错。
 * ========================================================= */

(function () {
    'use strict';

    var JOURNAL_KEY = 'opsJournal';
    var UNDO_KEY = 'opsUndo';
    var RANK_KEY = 'rankRules';

    var JOURNAL_MAX = 300;   // 内存中最多保留条数
    var JOURNAL_SAVE_MAX = 120;   // 落盘最多保留条数（控制单次写入量）
    var UNDO_MAX = 30;       // 可撤销步数

    // 状态
    var journal = loadJSON(JOURNAL_KEY) || [];
    var undoStack = loadJSON(UNDO_KEY) || [];
    var prevSnapshot = null;
    var suppressRecord = false;
    var opsContext = null;       // 由其它模块设置的操作上下文
    var opsFilter = 'all';
    var saveTimer = null;        // 落盘节流

    function loadJSON(key) {
        try {
            var v = localStorage.getItem(key);
            return v ? JSON.parse(v) : null;
        } catch (e) { return null; }
    }

    // 落盘做节流合并：连续加分时不必每次都写一遍大对象
    function saveJSON(key, val, immediate) {
        if (immediate) {
            if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
            try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 忽略 */ }
            return;
        }
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
            saveTimer = null;
            try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 忽略 */ }
        }, 600);
    }

    // 落盘用的轻量条目：只保留展示所需字段，避免 localStorage 被撑爆
    function lightify(entry) {
        var changes = [];
        (entry.changes || []).forEach(function (c) {
            changes.push({
                num: c.num,
                name: c.name,
                d: (c.after.points || 0) - (c.before.points || 0)
            });
        });
        return {
            id: entry.id, ts: entry.ts, type: entry.type, reason: entry.reason,
            scope: entry.scope, className: entry.className, summary: entry.summary,
            totalDelta: entry.totalDelta, undone: entry.undone, changes: changes
        };
    }

    function journalToSave() {
        return journal.slice(0, JOURNAL_SAVE_MAX).map(lightify);
    }

    function flushPending() {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        try {
            localStorage.setItem(JOURNAL_KEY, JSON.stringify(journalToSave()));
            localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack));
        } catch (e) { /* 忽略 */ }
    }

    // ---------- 段位定义（名称固定，只可调门槛） ----------
    var RANK_NAMES = [
        '倔强青铜', '秩序白银', '荣耀黄金', '尊贵铂金', '永恒钻石', '至尊星耀',
        '最强王者', '荣耀王者', '至圣王者', '无双王者', '非凡王者', '超凡王者', '传奇王者'
    ];
    var RANK_PRESETS = {
        'default': [0, 11, 21, 31, 51, 71, 91, 121, 141, 171, 191, 211, 241],
        'easy': [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 85, 100],
        'hard': [0, 20, 40, 60, 80, 100, 120, 150, 180, 210, 240, 270, 310]
    };

    // ---------- 状态 ----------
    var journal = loadJSON(JOURNAL_KEY) || [];
    var undoStack = loadJSON(UNDO_KEY) || [];
    var prevSnapshot = null;
    var suppressRecord = false;
    var opsContext = null;       // 由其它模块设置的操作上下文
    var opsFilter = 'all';
    var undoBtn = null;

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function ready(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn);
        } else { fn(); }
    }

    function $(id) { return document.getElementById(id); }

    /* =======================================================
     * 一、变更侦测：包装 saveData 做数据差分
     * ======================================================= */
    // 轻量快照：只取差分需要的字段，避免每次保存都做 JSON 序列化/反序列化
    // （低配机上这一步曾占掉单次操作的 1/3 时间）
    function snapshot() {
        var out = [];
        var classes = (schoolData && schoolData.classes) || [];
        for (var i = 0; i < classes.length; i++) {
            var c = classes[i];
            var list = [];
            var students = c.students || [];
            for (var k = 0; k < students.length; k++) {
                var s = students[k];
                list.push({
                    id: s.id, num: s.num, name: s.name,
                    points: s.points || 0, coins: s.coins || 0
                });
            }
            out.push({ id: c.id, name: c.name, students: list });
        }
        return out;
    }

    function findClass(list, id) {
        if (!list) return null;
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].id) === String(id)) return list[i];
        }
        return null;
    }

    // 读取系统当前的操作类型与原因（个人加分 / 减分 / 全班减分）
    function systemContext() {
        var action = '';
        var reason = '';
        try {
            if (typeof currentPointsAction !== 'undefined' && currentPointsAction) {
                action = currentPointsAction;
            }
        } catch (e) { /* ignore */ }
        try {
            if (typeof selectedReason !== 'undefined' && selectedReason) {
                reason = selectedReason;
            }
        } catch (e) { /* ignore */ }
        var map = { add: '个人加分', subtract: '个人减分', classSubtract: '全班减分' };
        return {
            type: map[action] || '数据变更',
            reason: reason,
            scope: action === 'classSubtract' ? '全班' : '个人'
        };
    }

    function buildEntry(before, after) {
        if (!before || !after) return null;

        var entry = {
            id: 'op_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
            ts: Date.now(),
            type: '', reason: '', scope: '',
            classId: '', className: '',
            groups: [],
            changes: [], created: [], removed: [],
            summary: '', undone: false
        };

        var classes = after;
        for (var i = 0; i < classes.length; i++) {
            var acls = classes[i];
            var bcls = findClass(before, acls.id);
            var bmap = {}, amap = {};
            if (bcls) {
                (bcls.students || []).forEach(function (s) { bmap[s.id] = s; });
            }
            (acls.students || []).forEach(function (s) {
                amap[s.id] = s;
                if (!bcls || !bmap[s.id]) entry.created.push(s);
            });
            if (bcls) {
                (bcls.students || []).forEach(function (s) {
                    if (!amap[s.id]) entry.removed.push(s);
                });
            }
            // 每个班级单独记录一组变化，撤销时精确回到对应班级
            var group = {
                classId: acls.id,
                className: acls.name || '',
                changes: [], created: [], removed: []
            };
            (acls.students || []).forEach(function (s) {
                var b = bmap[s.id];
                if (!b) return;
                if (b.points !== s.points || b.coins !== s.coins || b.name !== s.name) {
                    var ch = {
                        id: s.id, num: s.num, name: s.name,
                        before: { points: b.points, coins: b.coins, name: b.name },
                        after: { points: s.points, coins: s.coins, name: s.name }
                    };
                    group.changes.push(ch);
                    entry.changes.push(ch);
                }
            });
            (acls.students || []).forEach(function (s) {
                if (!bcls || !bmap[s.id]) group.created.push(s);
            });
            if (bcls) {
                (bcls.students || []).forEach(function (s) {
                    if (!amap[s.id]) group.removed.push(s);
                });
            }
            if (group.changes.length || group.created.length || group.removed.length) {
                entry.groups.push(group);
            }
        }

        if (!entry.groups.length) return null;

        // 以当前正在使用的班级作为主记录
        var main = entry.groups[0];
        for (var g = 0; g < entry.groups.length; g++) {
            try {
                if (String(entry.groups[g].classId) === String(currentClassId)) {
                    main = entry.groups[g];
                    break;
                }
            } catch (e) { /* ignore */ }
        }
        entry.classId = main.classId;
        entry.className = main.className;

        var ctx = opsContext || systemContext();
        entry.type = ctx.type || '数据变更';
        entry.reason = ctx.reason || '';
        entry.scope = ctx.scope || '';

        // 只动了金币、没动积分 → 判定为"金币消费"（原系统的兑换按钮也归到这一类）
        if (entry.changes.length) {
            var onlyCoins = entry.changes.every(function (c) {
                return (c.after.points || 0) === (c.before.points || 0) &&
                    (c.after.coins || 0) !== (c.before.coins || 0);
            });
            if (onlyCoins) {
                var d0 = entry.changes[0];
                entry.type = '金币消费';
                entry.reason = '消费 ' + Math.abs((d0.after.coins || 0) - (d0.before.coins || 0)) + ' 金币';
                entry.scope = (d0.num || '') + ' ' + (d0.name || '');
            }
        }

        // 总变化量（渲染用）
        entry.totalDelta = entry.changes.reduce(function (a, c) {
            return a + ((c.after.points || 0) - (c.before.points || 0));
        }, 0);

        // 汇总描述
        var parts = [];
        if (entry.changes.length) {
            var deltas = entry.changes.map(function (c) {
                return (c.after.points - c.before.points);
            });
            var total = deltas.reduce(function (a, b) { return a + b; }, 0);
            var names = entry.changes.slice(0, 3).map(function (c) {
                return c.num + ' ' + c.name;
            }).join('、');
            parts.push(entry.changes.length + ' 名学生 ' + (total > 0 ? '+' : '') + total + ' 分'
                + (entry.changes.length > 3 ? ' 等' : '') + '（' + names + '）');
        }
        if (entry.created.length) parts.push('新增 ' + entry.created.length + ' 名学生');
        if (entry.removed.length) parts.push('移除 ' + entry.removed.length + ' 名学生');
        entry.summary = parts.join('；');

        return entry;
    }

    function record(beforeStr, afterStr) {
        var entry = buildEntry(beforeStr, afterStr);
        if (!entry) return;
        journal.unshift(entry);
        if (journal.length > JOURNAL_MAX) journal.length = JOURNAL_MAX;
        saveJSON(JOURNAL_KEY, journalToSave());

        undoStack.unshift(entry);
        if (undoStack.length > UNDO_MAX) undoStack.length = UNDO_MAX;
        saveJSON(UNDO_KEY, undoStack);

        updateUndoButton();
        if (typeof renderOpsList === 'function') renderOpsList();
    }

    function installWatcher() {
        if (typeof window.saveData !== 'function') return;
        var orig = window.saveData;
        prevSnapshot = snapshot();
        window.saveData = function () {
            var after = snapshot();
            if (!suppressRecord && prevSnapshot && after && prevSnapshot !== after) {
                try { record(prevSnapshot, after); } catch (e) { console.error('流水记录失败', e); }
            }
            prevSnapshot = after;
            return orig.apply(this, arguments);
        };
    }

    // 在系统完成首次数据装载后再建立基线，
    // 否则默认班级会被误记成"新增 50 名学生"
    function installWatcherLater() {
        var boot = function () {
            installWatcher();
            updateUndoButton();
        };
        if (document.readyState === 'complete') {
            setTimeout(boot, 0);
        } else {
            window.addEventListener('load', function () { setTimeout(boot, 0); });
        }
    }

    /* =======================================================
     * 二、撤销
     * ======================================================= */
    function undoLast() {
        var entry = undoStack[0];
        if (!entry) {
            showNotification('没有可撤销的操作', 'error');
            return;
        }
        if (!confirm('确定撤销上一步操作吗？\n\n' + entry.type + '｜' + entry.summary)) return;

        var currentClass = getCurrentClass();
        var groups = (entry.groups && entry.groups.length) ? entry.groups : [{
            classId: entry.classId,
            changes: entry.changes || [],
            created: entry.created || [],
            removed: entry.removed || []
        }];

        groups.forEach(function (group) {
            var target = null;
            var list = schoolData.classes || [];
            for (var i = 0; i < list.length; i++) {
                if (String(list[i].id) === String(group.classId)) { target = list[i]; break; }
            }
            if (!target) return;

            (group.changes || []).forEach(function (ch) {
                for (var i = 0; i < target.students.length; i++) {
                    if (String(target.students[i].id) === String(ch.id)) {
                        target.students[i].points = ch.before.points;
                        target.students[i].coins = ch.before.coins;
                        target.students[i].name = ch.before.name;
                        break;
                    }
                }
            });
            (group.created || []).forEach(function (s) {
                for (var i = target.students.length - 1; i >= 0; i--) {
                    if (String(target.students[i].id) === String(s.id)) {
                        target.students.splice(i, 1);
                        break;
                    }
                }
            });
            (group.removed || []).forEach(function (s) {
                var exists = false;
                for (var i = 0; i < target.students.length; i++) {
                    if (String(target.students[i].id) === String(s.id)) { exists = true; break; }
                }
                if (!exists) target.students.push(s);
            });
        });

        entry.undone = true;
        // 同步标记流水列表里的同一条（刷新后条目是两份独立数据）
        for (var j2 = 0; j2 < journal.length; j2++) {
            if (journal[j2] && journal[j2].id === entry.id) {
                journal[j2].undone = true;
                break;
            }
        }
        undoStack.shift();
        saveJSON(UNDO_KEY, undoStack, true);
        saveJSON(JOURNAL_KEY, journalToSave(), true);

        suppressRecord = true;
        try { window.saveData(); } catch (e) { /* ignore */ }
        suppressRecord = false;
        prevSnapshot = snapshot();

        try {
            renderStudentTable();
            renderIndividualRankingList();
            renderGroupRankingList();
            updateStudentCount();
        } catch (e) { /* ignore */ }

        updateUndoButton();
        if (typeof renderOpsList === 'function') renderOpsList();
        showNotification('已撤销：' + entry.type, 'success');
    }

    function updateUndoButton() {
        var btn = $('opsUndoBtn');
        if (!btn) return;
        var has = undoStack.length > 0;
        btn.disabled = !has;
        var top = undoStack[0];
        var label = btn.querySelector('span');
        if (label) label.textContent = has ? '撤销上一步' : '暂无可撤销';
        btn.title = has ? ('撤销：' + top.type + '｜' + top.summary) : '没有可撤销的操作';
    }

    /* =======================================================
     * 三、段位规则（可配置门槛）
     * ======================================================= */
    function getRankRules() {
        var saved = loadJSON(RANK_KEY);
        if (saved && saved.length === RANK_NAMES.length) return saved;
        return RANK_NAMES.map(function (name, i) {
            return { name: name, min: RANK_PRESETS['default'][i] };
        });
    }

    function saveRankRules(rules) {
        saveJSON(RANK_KEY, rules, true);
        try {
            renderStudentTable();
            renderIndividualRankingList();
        } catch (e) { /* ignore */ }
    }

    function installRankRules() {
        if (typeof window.getRankByPoints !== 'function') return;
        window.getRankByPoints = function (points) {
            var rules = getRankRules();
            for (var i = rules.length - 1; i >= 0; i--) {
                if (points >= rules[i].min) return rules[i].name;
            }
            return rules.length ? rules[0].name : RANK_NAMES[0];
        };
    }

    function renderRankRuleEditor() {
        var grid = $('rankRuleGrid');
        if (!grid) return;
        grid.innerHTML = '';
        getRankRules().forEach(function (rule, i) {
            var row = document.createElement('div');
            row.className = 'rank-rule-row';
            row.innerHTML =
                '<span class="rank-rule-name">' + escapeHtml(rule.name) + '</span>' +
                '<input type="number" min="0" max="9999" step="1" value="' + rule.min + '" data-idx="' + i + '">' +
                '<span class="rank-rule-unit">分</span>';
            grid.appendChild(row);
        });
    }

    function collectRankRules() {
        var grid = $('rankRuleGrid');
        if (!grid) return null;
        var rules = getRankRules().map(function (r) { return { name: r.name, min: r.min }; });
        var inputs = grid.querySelectorAll('input');
        for (var i = 0; i < inputs.length; i++) {
            var idx = parseInt(inputs[i].getAttribute('data-idx'), 10);
            var v = parseInt(inputs[i].value, 10);
            if (!isNaN(idx) && !isNaN(v)) rules[idx].min = Math.max(0, v);
        }
        // 保证门槛递增
        for (var j = 1; j < rules.length; j++) {
            if (rules[j].min <= rules[j - 1].min) rules[j].min = rules[j - 1].min + 1;
        }
        return rules;
    }

    function applyPreset(name) {
        var preset = RANK_PRESETS[name];
        if (!preset) return;
        var rules = getRankRules();
        rules.forEach(function (r, i) { r.min = preset[i]; });
        renderRankRuleEditor();
    }

    /* =======================================================
     * 四、小组贡献榜
     * ======================================================= */
    function enhanceGroupRanking() {
        if (typeof calculateGroupRanking !== 'function') return;
        var list = $('groupRankingList');
        if (!list) return;
        var data;
        try { data = calculateGroupRanking(); } catch (e) { return; }
        if (!data) return;

        var items = list.querySelectorAll('.ranking-item');
        for (var i = 0; i < items.length; i++) {
            var item = items[i];
            var nameEl = item.querySelector('.group-name');
            if (!nameEl) continue;
            var m = /第\s*(\d+)\s*小组/.exec(nameEl.textContent || '');
            if (!m) continue;
            var group = data[m[1]];
            if (!group || !group.students || !group.students.length) continue;

            var top = group.students.slice().sort(function (a, b) {
                return (b.points || 0) - (a.points || 0);
            }).slice(0, 3);

            var line = document.createElement('div');
            line.className = 'group-contrib';
            var html = '<span class="contrib-label">贡献榜</span>';
            for (var k = 0; k < top.length; k++) {
                html += '<span class="contrib-item">' + escapeHtml(top[k].name)
                    + ' <b>' + (top[k].points || 0) + '</b></span>';
            }
            line.innerHTML = html;
            item.appendChild(line);
        }
    }

    function installContribution() {
        if (typeof window.renderGroupRankingList !== 'function') return;
        var orig = window.renderGroupRankingList;
        window.renderGroupRankingList = function () {
            var r = orig.apply(this, arguments);
            try { enhanceGroupRanking(); } catch (e) { /* ignore */ }
            return r;
        };
    }

    /* =======================================================
     * 五、操作流水界面
     * ======================================================= */
    function renderOpsList() {
        var box = $('opsList');
        if (!box) return;

        var list = journal.slice();
        if (opsFilter === 'score') {
            list = list.filter(function (e) {
                return (e.changes && e.changes.length) || (e.created && e.created.length) || (e.removed && e.removed.length);
            });
        }

        if (!list.length) {
            box.innerHTML = '<p class="form-hint">暂无操作记录。之后的加分、减分、导入、编辑都会自动记在这里。</p>';
            return;
        }

        var html = '';
        for (var i = 0; i < Math.min(list.length, 200); i++) {
            var e = list[i];
            var time = new Date(e.ts).toLocaleString('zh-CN', { hour12: false });
            var sign = '';
            if (e.changes && e.changes.length) {
                var total = (typeof e.totalDelta === 'number') ? e.totalDelta : e.changes.reduce(function (a, c) {
                    return a + ((c.after && c.after.points || 0) - (c.before && c.before.points || 0));
                }, 0);
                sign = ' <span class="ops-delta ' + (total >= 0 ? 'up' : 'down') + '">'
                    + (total > 0 ? '+' : '') + total + '</span>';
            }
            html += '<div class="ops-entry' + (e.undone ? ' undone' : '') + '">'
                + '<div class="ops-time">' + escapeHtml(time) + '</div>'
                + '<div class="ops-type">' + escapeHtml(e.type) + sign + '</div>'
                + '<div class="ops-desc">' + escapeHtml(e.summary || '')
                + (e.reason ? '<span class="ops-reason">原因：' + escapeHtml(e.reason) + '</span>' : '')
                + '</div>'
                + (e.undone ? '<span class="ops-undone-tag">已撤销</span>' : '')
                + '</div>';
        }
        box.innerHTML = html;

        var hint = $('opsHint');
        if (hint) {
            hint.textContent = '共 ' + journal.length + ' 条记录（最多保留 ' + JOURNAL_MAX + ' 条），可撤销最近 ' + UNDO_MAX + ' 步。';
        }
    }

    function exportOpsCsv() {
        if (!journal.length) {
            showNotification('暂无操作记录可导出', 'error');
            return;
        }
        var rows = [['时间', '类型', '班级', '范围', '学生', '分值变化', '金币变化', '原因', '摘要']];
        journal.forEach(function (e) {
            var time = new Date(e.ts).toLocaleString('zh-CN', { hour12: false });
            (e.changes || []).forEach(function (c) {
                rows.push([
                    time, e.type, e.className || '', e.scope || '',
                    (c.num || '') + ' ' + c.name,
                    (c.after.points - c.before.points),
                    (c.after.coins - c.before.coins),
                    e.reason || '',
                    e.summary || ''
                ]);
            });
            if (!(e.changes || []).length) {
                rows.push([time, e.type, e.className || '', e.scope || '', '', '', '', e.reason || '', e.summary || '']);
            }
        });
        var csv = '\ufeff' + rows.map(function (r) {
            return r.map(function (c) {
                return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
            }).join(',');
        }).join('\r\n');

        try {
            var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = '操作流水_' + new Date().toISOString().slice(0, 10) + '.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
            showNotification('操作流水已导出为 CSV', 'success');
        } catch (e) {
            showNotification('导出失败：' + e.message, 'error');
        }
    }

    /* =======================================================
     * 六、初始化
     * ======================================================= */
    function init() {
        installRankRules();
        installContribution();

        // 打开流水面板
        var opsBtn = $('opsBtn');
        if (opsBtn) {
            opsBtn.addEventListener('click', function () {
                renderOpsList();
                updateUndoButton();
                var modal = $('opsModal');
                if (modal) modal.style.display = 'flex';
            });
        }

        var closeOps = $('closeOpsModal');
        if (closeOps) closeOps.addEventListener('click', function () {
            var m = $('opsModal'); if (m) m.style.display = 'none';
        });
        var closeOpsBtn = $('closeOpsModalBtn');
        if (closeOpsBtn) closeOpsBtn.addEventListener('click', function () {
            var m = $('opsModal'); if (m) m.style.display = 'none';
        });

        var uBtn = $('opsUndoBtn');
        if (uBtn) uBtn.addEventListener('click', undoLast);

        var eBtn = $('opsExportBtn');
        if (eBtn) eBtn.addEventListener('click', exportOpsCsv);

        var filters = document.querySelectorAll('#opsFilters .ops-filter');
        for (var i = 0; i < filters.length; i++) {
            filters[i].addEventListener('click', function () {
                opsFilter = this.getAttribute('data-filter') || 'all';
                var all = document.querySelectorAll('#opsFilters .ops-filter');
                for (var j = 0; j < all.length; j++) all[j].classList.remove('active');
                this.classList.add('active');
                renderOpsList();
            });
        }

        // 段位规则编辑器
        var presetBtns = document.querySelectorAll('#rankPresets .btn');
        for (var p = 0; p < presetBtns.length; p++) {
            presetBtns[p].addEventListener('click', function () {
                applyPreset(this.getAttribute('data-preset'));
            });
        }
        var saveRules = $('saveRankRules');
        if (saveRules) {
            saveRules.addEventListener('click', function () {
                var rules = collectRankRules();
                if (!rules) return;
                saveRankRules(rules);
                showNotification('段位规则已保存', 'success');
                renderRankRuleEditor();
            });
        }
        var resetRules = $('resetRankRules');
        if (resetRules) {
            resetRules.addEventListener('click', function () {
                applyPreset('default');
                showNotification('已恢复默认段位门槛（点保存生效）', 'success');
            });
        }

        // 打开班级管理时刷新段位规则编辑器
        var manageBtn = $('manageClassesBtn');
        if (manageBtn) {
            manageBtn.addEventListener('click', function () {
                setTimeout(renderRankRuleEditor, 60);
            });
        }

        // Ctrl+Z 撤销
        // 离开页面前把待写入的流水落盘，避免丢失最后几条
        window.addEventListener('pagehide', flushPending);
        window.addEventListener('beforeunload', flushPending);
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) flushPending();
        });

        document.addEventListener('keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
                var modal = $('opsModal');
                if (modal && modal.style.display === 'flex') {
                    e.preventDefault();
                    undoLast();
                }
            }
        });

        installWatcherLater();
        updateUndoButton();
    }

    // 暴露给其它模块设置操作上下文
    window.setOpsContext = function (ctx) {
        opsContext = ctx;
    };
    window.clearOpsContext = function () {
        opsContext = null;
    };
    window.getOpsJournal = function () { return journal; };
    window.getRankRules = getRankRules;

    ready(init);
})();
