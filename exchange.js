/* =========================================================
 * exchange.js · 金币兑换（消费数量可调）
 * ------------------------------------------------------------
 * 1. 恢复原系统「兑换金币」功能：学生详情里的
 *    花费1金币(1) / 花费5金币(5) / 花费8金币(8) 三个快捷按钮，
 *    行为与原版完全一致（扣金币 + 提示 + 保存）；
 * 2. 新增"自定义消费数量"：数字输入 + 加减步进 + 快捷数量，
 *    消费多少由老师当场决定，并记住上次使用的数量；
 * 3. 兑换会记入操作流水（类型：金币消费）。
 * ========================================================= */

(function () {
    'use strict';

    var AMOUNT_KEY = 'exchangeAmount';
    var lastAmount = 1;

    function $(id) { return document.getElementById(id); }

    function ready(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn);
        } else { fn(); }
    }

    function loadAmount() {
        try {
            var v = parseInt(localStorage.getItem(AMOUNT_KEY), 10);
            if (!isNaN(v) && v > 0) lastAmount = v;
        } catch (e) { /* ignore */ }
    }

    function saveAmount(v) {
        lastAmount = v;
        try { localStorage.setItem(AMOUNT_KEY, String(v)); } catch (e) { /* ignore */ }
    }

    function currentStudent() {
        var id = null;
        try { id = (typeof selectedStudentId !== 'undefined') ? selectedStudentId : null; } catch (e) { id = null; }
        if (id == null) return null;
        var currentClass = getCurrentClass();
        if (!currentClass) return null;
        for (var i = 0; i < currentClass.students.length; i++) {
            if (String(currentClass.students[i].id) === String(id)) return currentClass.students[i];
        }
        return null;
    }

    function getAmount() {
        var input = $('exchangeAmountInput');
        var v = input ? parseInt(input.value, 10) : NaN;
        if (isNaN(v) || v < 1) return 0;
        return v;
    }

    function setAmount(v) {
        var input = $('exchangeAmountInput');
        if (!input) return;
        if (v < 1) v = 1;
        if (v > 9999) v = 9999;
        input.value = v;
        saveAmount(v);
        syncChips(v);
    }

    function syncChips(v) {
        var chips = document.querySelectorAll('#exchangeAmountChips .amount-chip');
        for (var i = 0; i < chips.length; i++) {
            if (parseInt(chips[i].getAttribute('data-amount'), 10) === v) {
                chips[i].classList.add('active');
            } else {
                chips[i].classList.remove('active');
            }
        }
    }

    // 执行兑换
    function doExchange(amount) {
        var student = currentStudent();
        if (!student) {
            showNotification('请先选择学生', 'error');
            return;
        }
        if (!amount || amount < 1) {
            showNotification('请输入有效的消费数量', 'error');
            return;
        }
        if ((student.coins || 0) < amount) {
            showNotification('金币不足，当前只有 ' + (student.coins || 0) + ' 金币', 'error');
            return;
        }

        student.coins = (student.coins || 0) - amount;

        // 记入操作流水
        if (typeof window.setOpsContext === 'function') {
            window.setOpsContext({
                type: '金币消费',
                reason: '消费 ' + amount + ' 金币',
                scope: (student.num || '') + ' ' + (student.name || '')
            });
        }
        try { saveData(); } catch (e) { /* ignore */ }
        if (typeof window.clearOpsContext === 'function') window.clearOpsContext();

        try {
            renderStudentTable();
            renderIndividualRankingList();
            renderGroupRankingList();
        } catch (e) { /* ignore */ }

        var modalCoins = $('modalCoins');
        if (modalCoins) modalCoins.textContent = student.coins;

        showNotification('成功兑换 ' + amount + ' 金币', 'success');
    }

    function init() {
        loadAmount();

        var input = $('exchangeAmountInput');
        if (input) {
            input.value = lastAmount;
            input.addEventListener('change', function () {
                var v = getAmount();
                if (!v) {
                    showNotification('消费数量需为 1 以上的整数', 'error');
                    this.value = lastAmount;
                    return;
                }
                saveAmount(v);
                syncChips(v);
            });
        }

        var minus = $('exchangeMinus');
        if (minus) {
            minus.addEventListener('click', function () {
                setAmount(getAmount() - 1);
            });
        }
        var plus = $('exchangePlus');
        if (plus) {
            plus.addEventListener('click', function () {
                setAmount(getAmount() + 1);
            });
        }

        var chips = document.querySelectorAll('#exchangeAmountChips .amount-chip');
        for (var i = 0; i < chips.length; i++) {
            chips[i].addEventListener('click', function () {
                setAmount(parseInt(this.getAttribute('data-amount'), 10) || 1);
            });
        }

        var submit = $('exchangeCustomBtn');
        if (submit) {
            submit.addEventListener('click', function () {
                var v = getAmount();
                if (!v) {
                    showNotification('请输入有效的消费数量', 'error');
                    return;
                }
                saveAmount(v);
                doExchange(v);
            });
        }

        // 每次打开学生详情时，把输入框恢复成上次使用的数量
        if (typeof window.openStudentModal === 'function') {
            var origOpen = window.openStudentModal;
            window.openStudentModal = function (studentId) {
                origOpen(studentId);
                var box = $('exchangeAmountInput');
                if (box) {
                    box.value = lastAmount;
                    syncChips(lastAmount);
                }
            };
        }

        syncChips(lastAmount);
    }

    ready(init);
})();
