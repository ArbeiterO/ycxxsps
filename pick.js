/* =========================================================
 * pick.js · 随机点名闭环 + 轮流抽
 * ------------------------------------------------------------
 * 1. 轮流抽：优先抽到"被点名次数最少"的学生，避免总是同几个人；
 * 2. 闭环：抽到人后可以"回答正确 +1 分"或"未答（不计）"，
 *    点名结果与加分都会记入操作流水。
 * 通过包装 startRandomPick / stopRandomPick 实现，
 * 不改动 script.js 的原有逻辑。
 * ========================================================= */

(function () {
    'use strict';

    var COUNTS_KEY = 'pickCounts';

    var counts = loadJSON(COUNTS_KEY) || {};   // { classId: { studentId: n } }
    var lastPicked = null;                      // 最近一次抽到的学生

    function loadJSON(key) {
        try {
            var v = localStorage.getItem(key);
            return v ? JSON.parse(v) : null;
        } catch (e) { return null; }
    }

    function saveJSON(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
    }

    function $(id) { return document.getElementById(id); }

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

    function classId() {
        var c = getCurrentClass();
        return c ? String(c.id) : '';
    }

    function map() {
        var cid = classId();
        if (!cid) return null;
        if (!counts[cid]) counts[cid] = {};
        return counts[cid];
    }

    function countOf(studentId) {
        var m = map();
        if (!m) return 0;
        return m[String(studentId)] || 0;
    }

    function bump(studentId) {
        var m = map();
        if (!m) return 0;
        var key = String(studentId);
        m[key] = (m[key] || 0) + 1;
        saveJSON(COUNTS_KEY, counts);
        return m[key];
    }

    // 找出被点名次数最少的候选人
    function leastPickedStudents(students) {
        var m = map();
        if (!m || !students.length) return students;
        var min = Infinity;
        for (var i = 0; i < students.length; i++) {
            var n = m[String(students[i].id)] || 0;
            if (n < min) min = n;
        }
        var pool = [];
        for (var k = 0; k < students.length; k++) {
            if ((m[String(students[k].id)] || 0) === min) pool.push(students[k]);
        }
        return pool.length ? pool : students;
    }

    function pickOne() {
        var currentClass = getCurrentClass();
        if (!currentClass || !currentClass.students || !currentClass.students.length) return null;
        var pool = leastPickedStudents(currentClass.students);
        return pool[Math.floor(Math.random() * pool.length)];
    }

    /* ---------- 覆盖原生点名逻辑 ---------- */
    function installPick() {
        if (typeof window.startRandomPick === 'function') {
            window.startRandomPick = function () {
                var isPicking = false;
                try { isPicking = isRandomPicking; } catch (e) { /* ignore */ }
                if (isPicking) return;

                try { isRandomPicking = true; } catch (e) { /* ignore */ }
                try { startRandomBtn.disabled = true; stopRandomBtn.disabled = false; } catch (e) { /* ignore */ }
                try { randomStudentDisplay.classList.remove('highlight'); } catch (e) { /* ignore */ }

                // 滚动过程中也只在"最少被点名"的同学里转，看起来更公平
                try {
                    randomInterval = setInterval(function () {
                        var s = pickOne();
                        if (s) randomStudentDisplay.textContent = s.name;
                    }, 100);
                } catch (e) { /* ignore */ }
            };
        }

        if (typeof window.stopRandomPick === 'function') {
            window.stopRandomPick = function () {
                var isPicking = false;
                try { isPicking = isRandomPicking; } catch (e) { /* ignore */ }
                if (!isPicking) return;

                try { clearInterval(randomInterval); } catch (e) { /* ignore */ }
                try { isRandomPicking = false; } catch (e) { /* ignore */ }
                try { startRandomBtn.disabled = false; stopRandomBtn.disabled = true; } catch (e) { /* ignore */ }

                var selected = pickOne();
                if (!selected) return;

                try {
                    randomStudentDisplay.textContent = selected.name;
                    randomStudentDisplay.classList.add('highlight');
                    highlightSelectedStudent(selected.id);
                } catch (e) { /* ignore */ }

                lastPicked = selected;
                var n = bump(selected.id);
                showPickInfo(selected, n);
                var actions = $('pickActions');
                if (actions) actions.style.display = 'flex';
            };
        }
    }

    /* ---------- 点名信息 ---------- */
    function showPickInfo(student, n) {
        var box = $('pickInfo');
        if (!box) return;
        var currentClass = getCurrentClass();
        var total = 0;
        if (currentClass) {
            (currentClass.students || []).forEach(function (s) {
                total += countOf(s.id);
            });
        }
        var next = null;
        if (currentClass) {
            var pool = leastPickedStudents(currentClass.students || []);
            if (pool.length) next = pool[0];
        }
        var html = '本次抽到：<b>' + escapeHtml((student.num || '') + ' ' + (student.name || '')) + '</b>'
            + '（累计被点名 ' + n + ' 次）· 全班累计点名 ' + total + ' 次';
        if (next && (!student || String(next.id) !== String(student.id))) {
            html += '<br>下次优先：<b>' + escapeHtml((next.num || '') + ' ' + (next.name || '')) + '</b>'
                + '（被点名 ' + countOf(next.id) + ' 次）';
        }
        box.innerHTML = html;
    }

    /* ---------- 回答正确 → 加分 ---------- */
    function answerCorrect() {
        if (!lastPicked) {
            showNotification('请先点名', 'error');
            return;
        }
        var student = lastPicked;
        if (typeof window.setOpsContext === 'function') {
            window.setOpsContext({
                type: '点名加分',
                reason: '回答正确',
                scope: (student.num || '') + ' ' + (student.name || '')
            });
        }
        try {
            addPoints(student.id, 1, '回答正确');
        } catch (e) { /* ignore */ }
        if (typeof window.clearOpsContext === 'function') window.clearOpsContext();

        var actions = $('pickActions');
        if (actions) actions.style.display = 'none';
        showNotification((student.name || '') + ' 回答正确，+1 分', 'success');
    }

    function answerWrong() {
        var actions = $('pickActions');
        if (actions) actions.style.display = 'none';
        showNotification('本次不计分，继续下一位', 'success');
    }

    function resetCounts() {
        if (!confirm('确定清空本班的点名次数吗？轮流抽会重新开始。')) return;
        var cid = classId();
        if (cid && counts[cid]) delete counts[cid];
        saveJSON(COUNTS_KEY, counts);
        var box = $('pickInfo');
        if (box) box.innerHTML = '点名次数已清空。';
        showNotification('点名次数已清空', 'success');
    }

    function init() {
        installPick();

        var correctBtn = $('pickCorrectBtn');
        if (correctBtn) correctBtn.addEventListener('click', answerCorrect);

        var wrongBtn = $('pickWrongBtn');
        if (wrongBtn) wrongBtn.addEventListener('click', answerWrong);

        var resetBtn = $('pickResetBtn');
        if (resetBtn) resetBtn.addEventListener('click', resetCounts);

        // 打开点名弹窗时重置上次的操作区
        var randomBtn = $('randomPickBtn');
        if (randomBtn) {
            randomBtn.addEventListener('click', function () {
                var actions = $('pickActions');
                if (actions) actions.style.display = 'none';
                var box = $('pickInfo');
                if (box) {
                    var currentClass = getCurrentClass();
                    var total = 0;
                    if (currentClass) {
                        (currentClass.students || []).forEach(function (s) { total += countOf(s.id); });
                    }
                    box.innerHTML = '轮流抽已开启：优先抽到被点名少的同学 · 本班累计点名 ' + total + ' 次';
                }
            });
        }
    }

    window.getPickCounts = function () { return counts; };

    ready(init);
})();
