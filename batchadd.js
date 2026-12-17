/* =========================================================
 * 增强模块：全班 / 指定学号 / 勾选名单 的批量加分与批量减分
 * ---------------------------------------------------------
 * 设计原则：
 * 1. 本文件为独立新增文件，不修改 script.js、group.js 的原有代码，
 *    原有个性加分、个人减分、全班减分、随机点名、计时器、
 *    导入导出、备份恢复、分组等功能全部保持原样可用。
 * 2. 数据结构向后兼容：仅在执行批量加减分时才给学生追加可选的
 *    history 字段，老数据（旧版本导出的 JSON）可直接正常加载。
 * 3. 页面若缺少本模块所需元素（例如使用了旧版 index.html），
 *    本模块会自动跳过，不产生任何报错。
 * 4. 减分语义与系统原有「个人减分 / 全班减分」完全一致：
 *    积分与金币同步减少，不做负数下限保护。
 * ========================================================= */

(function () {
    'use strict';

    // 批量加分使用的加分原因
    var BATCH_REASONS = [
        '课堂整体表现优秀',
        '全班任务完成出色',
        '积极回答问题',
        '小组合作互助',
        '其他原因'
    ];

    // 批量减分使用的减分原因（与系统原有减分原因风格一致）
    var BATCH_SUBTRACT_REASONS = [
        '违反课堂纪律',
        '未完成课堂任务',
        '上课注意力不集中',
        '作业未提交',
        '其他原因'
    ];

    // 当前操作范围：class=全班，range=指定学号，selected=勾选的学生
    var scope = 'class';
    // 当前操作类型：add=加分，subtract=减分
    var operation = 'add';
    // 当前选中的原因
    var chosenReason = null;

    function $(id) {
        return document.getElementById(id);
    }

    function ready(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn);
        } else {
            fn();
        }
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // --------------------------------------------------
    // 打开 / 关闭模态框
    // --------------------------------------------------
    function openModal(initialScope, initialOperation) {
        var modal = $('batchAddModal');
        if (!modal) return;

        scope = initialScope || 'class';
        operation = initialOperation === 'subtract' ? 'subtract' : 'add';
        chosenReason = null;

        // 重置输入项
        var startInput = $('batchRangeStart');
        var endInput = $('batchRangeEnd');
        var listInput = $('batchNumList');
        var pointsInput = $('batchPointsInput');
        if (startInput) startInput.value = '';
        if (endInput) endInput.value = '';
        if (listInput) listInput.value = '';
        if (pointsInput) pointsInput.value = '1';

        // 范围切换按钮高亮
        var scopeBtns = document.querySelectorAll('#batchScopeButtons .scope-btn');
        for (var i = 0; i < scopeBtns.length; i++) {
            if (scopeBtns[i].getAttribute('data-scope') === scope) {
                scopeBtns[i].classList.add('active');
            } else {
                scopeBtns[i].classList.remove('active');
            }
        }

        // 指定学号输入区仅在 range 模式显示
        var rangeGroup = $('batchRangeGroup');
        if (rangeGroup) {
            rangeGroup.style.display = scope === 'range' ? 'block' : 'none';
        }

        applyOperationUI();

        modal.style.display = 'flex';
    }

    function closeModal() {
        var modal = $('batchAddModal');
        if (modal) modal.style.display = 'none';
    }

    // --------------------------------------------------
    // 加/减分模式：文案、按钮与快捷分值
    // --------------------------------------------------
    function applyOperationUI() {
        var isAdd = operation === 'add';

        var title = $('batchAddModalTitle');
        if (title) {
            title.textContent = scope === 'class' ? (isAdd ? '全班加分' : '全班减分')
                : (scope === 'range' ? (isAdd ? '指定学号统一加分' : '指定学号统一减分')
                    : (isAdd ? '选中学生统一加分' : '选中学生统一减分'));
        }

        var pointsLabel = $('batchPointsLabel');
        if (pointsLabel) {
            pointsLabel.textContent = isAdd ? '加分分值（每人）' : '减分分值（每人）';
        }

        var unitText = $('batchUnitText');
        if (unitText) {
            unitText.textContent = isAdd ? '积分 + 金币' : '积分 − 金币';
        }

        var confirmBtn = $('confirmBatchAdd');
        if (confirmBtn) {
            var span = confirmBtn.querySelector('span');
            if (span) span.textContent = isAdd ? '确认加分' : '确认减分';
            confirmBtn.classList.toggle('btn-danger', !isAdd);
        }

        // 快捷分值按钮的正负号
        var quickBtns = document.querySelectorAll('#batchQuickPoints .quick-point-btn');
        for (var q = 0; q < quickBtns.length; q++) {
            var n = quickBtns[q].getAttribute('data-points');
            quickBtns[q].textContent = (isAdd ? '+' : '−') + n;
        }

        // 加/减分切换按钮高亮
        var opBtns = document.querySelectorAll('#batchOperationButtons .op-btn');
        for (var o = 0; o < opBtns.length; o++) {
            if (opBtns[o].getAttribute('data-op') === operation) {
                opBtns[o].classList.add('active');
            } else {
                opBtns[o].classList.remove('active');
            }
        }

        renderReasonButtons();
        updatePreview();
    }

    // --------------------------------------------------
    // 原因按钮
    // --------------------------------------------------
    function renderReasonButtons() {
        var container = $('batchReasonButtons');
        if (!container) return;

        var reasons = operation === 'subtract' ? BATCH_SUBTRACT_REASONS : BATCH_REASONS;

        container.innerHTML = '';
        reasons.forEach(function (reason) {
            var button = document.createElement('button');
            button.className = 'reason-btn';
            button.textContent = reason;
            button.addEventListener('click', function () {
                var all = container.querySelectorAll('.reason-btn');
                for (var i = 0; i < all.length; i++) {
                    all[i].classList.remove('selected');
                }
                this.classList.add('selected');
                chosenReason = reason;
            });
            container.appendChild(button);
        });
    }

    // --------------------------------------------------
    // 计算当前范围内的目标学生
    // --------------------------------------------------
    function getTargets() {
        var currentClass = getCurrentClass();
        if (!currentClass) return [];

        var students = currentClass.students || [];

        if (scope === 'class') {
            return students.slice();
        }

        if (scope === 'selected') {
            var picked = [];
            for (var i = 0; i < students.length; i++) {
                if (selectedStudents && selectedStudents.has(students[i].id)) {
                    picked.push(students[i]);
                }
            }
            return picked;
        }

        // scope === 'range'：学号区间 + 自定义学号列表
        var exactNums = {};
        var numericNums = {};

        function addNum(raw) {
            var token = String(raw == null ? '' : raw).trim();
            if (!token) return;
            exactNums[token] = true;
            var num = parseInt(token, 10);
            if (!isNaN(num)) numericNums[num] = true;
        }

        // 起始/结束学号
        var startInput = $('batchRangeStart');
        var endInput = $('batchRangeEnd');
        var start = startInput ? parseInt(startInput.value, 10) : NaN;
        var end = endInput ? parseInt(endInput.value, 10) : NaN;
        if (!isNaN(start) && !isNaN(end)) {
            var lo = Math.min(start, end);
            var hi = Math.max(start, end);
            for (var n = lo; n <= hi; n++) {
                addNum(String(n));
            }
        }

        // 自定义学号列表，支持 "3,5,8" 与 "12-20" 两种写法
        var listInput = $('batchNumList');
        var raw = listInput ? listInput.value : '';
        if (raw) {
            var parts = raw.split(/[,，、;；\s]+/);
            for (var p = 0; p < parts.length; p++) {
                var token = parts[p].trim();
                if (!token) continue;
                var rangeMatch = token.match(/^(\d+)\s*[-~－—至]\s*(\d+)$/);
                if (rangeMatch) {
                    var a = parseInt(rangeMatch[1], 10);
                    var b = parseInt(rangeMatch[2], 10);
                    var rLo = Math.min(a, b);
                    var rHi = Math.max(a, b);
                    for (var m = rLo; m <= rHi; m++) {
                        addNum(String(m));
                    }
                } else {
                    addNum(token);
                }
            }
        }

        var matched = [];
        for (var k = 0; k < students.length; k++) {
            var numStr = String(students[k].num == null ? '' : students[k].num).trim();
            var numVal = parseInt(numStr, 10);
            var hit = !!exactNums[numStr];
            if (!hit && !isNaN(numVal) && numericNums[numVal]) {
                hit = true;
            }
            if (hit) matched.push(students[k]);
        }
        return matched;
    }

    // --------------------------------------------------
    // 实时预览将要加分/减分的学生
    // --------------------------------------------------
    function updatePreview() {
        var box = $('batchScopePreview');
        if (!box) return;

        var targets = getTargets();
        var points = getPointsValue();
        var isAdd = operation === 'add';

        if (!targets.length) {
            box.innerHTML = '<b>当前范围没有匹配到学生</b><br>请调整学号区间、学号列表，或先在表格中勾选学生。';
            return;
        }

        var preview = targets.slice(0, 30).map(function (s) {
            return s.num + ' ' + s.name;
        });
        var more = targets.length - preview.length;

        var html = isAdd
            ? '<b>将给 ' + targets.length + ' 名学生各加 ' + points + ' 分（并同步增加 ' + points + ' 金币）</b><br>'
            : '<b>将从 ' + targets.length + ' 名学生各减 ' + points + ' 分（并同步减少 ' + points + ' 金币）</b><br>';
        html += preview.join('、');
        if (more > 0) html += ' 等';
        box.innerHTML = html;
    }

    function getPointsValue() {
        var input = $('batchPointsInput');
        var value = input ? parseInt(input.value, 10) : NaN;
        return isNaN(value) ? 0 : value;
    }

    // --------------------------------------------------
    // 执行批量加分 / 减分
    // --------------------------------------------------
    function applyBatchAdd() {
        var points = getPointsValue();
        var isAdd = operation === 'add';
        var actionName = isAdd ? '加分' : '减分';

        if (!points || points <= 0) {
            showNotification('请输入有效的' + actionName + '分值', 'error');
            return;
        }
        if (points > 100) {
            showNotification('单次' + actionName + '不能超过 100 分', 'error');
            return;
        }

        var targets = getTargets();
        if (!targets.length) {
            showNotification('没有匹配到学生，请检查学号范围或先勾选学生', 'error');
            return;
        }

        var reason = chosenReason || ('统一' + actionName);

        if (!confirm('确定' + (isAdd ? '给' : '从') + ' ' + targets.length + ' 名学生各'
            + (isAdd ? '加' : '减') + ' ' + points + ' 分（和 ' + points + ' 金币）吗？')) {
            return;
        }

        var now = new Date().toISOString();
        var scopeText = (scope === 'class' ? '全班' : (scope === 'range' ? '指定学号' : '选中学生'))
            + actionName;

        // 记录操作上下文，供流水模块识别本次操作
        if (typeof window.setOpsContext === 'function') {
            window.setOpsContext({
                type: scopeText,
                reason: reason,
                scope: scope === 'class' ? '全班' : (scope === 'range' ? '指定学号' : '勾选名单')
            });
        }

        targets.forEach(function (student) {
            if (isAdd) {
                student.points = (student.points || 0) + points;
                student.coins = (student.coins || 0) + points;
            } else {
                student.points = (student.points || 0) - points;
                student.coins = (student.coins || 0) - points;
            }
            if (!Array.isArray(student.history)) {
                student.history = [];
            }
            student.history.push({
                time: now,
                reason: reason,
                points: isAdd ? points : -points,
                scope: scopeText
            });
        });

        saveData();
        renderStudentTable();
        renderIndividualRankingList();
        renderGroupRankingList();
        updateStudentCount();

        if (typeof window.clearOpsContext === 'function') {
            window.clearOpsContext();
        }

        closeModal();
        showNotification('已为 ' + targets.length + ' 名学生各' + actionName + ' ' + points + '（' + reason + '）', 'success');
    }

    // --------------------------------------------------
    // 学生详情中的加分记录（附加信息，不影响原有字段）
    // --------------------------------------------------
    function renderStudentHistory(studentId) {
        var box = $('studentHistory');
        if (!box) return;

        var currentClass = getCurrentClass();
        var student = currentClass
            ? currentClass.students.find(function (s) { return s.id === studentId; })
            : null;

        var history = (student && Array.isArray(student.history)) ? student.history : [];
        if (!history.length) {
            box.innerHTML = '<p class="form-hint">暂无加分记录</p>';
            return;
        }

        var html = '';
        history.slice(-5).reverse().forEach(function (item) {
            var time = item.time ? new Date(item.time).toLocaleString('zh-CN') : '';
            var value = item.points || 0;
            var valueText = (value > 0 ? '+' : '') + value;
            html += '<div class="history-item">'
                + '<span class="history-main">' + escapeHtml(item.scope || '加分') + '：'
                + escapeHtml(item.reason || '加分') + ' <b>' + valueText + '</b></span>'
                + '<span class="history-time">' + escapeHtml(time) + '</span>'
                + '</div>';
        });
        box.innerHTML = html;
    }

    // --------------------------------------------------
    // 初始化
    // --------------------------------------------------
    ready(function () {
        var modal = $('batchAddModal');
        if (!modal) {
            // 页面结构中没有本模块的模态框，直接退出，不影响原有系统
            return;
        }

        // 顶部按钮
        var classAddBtn = $('classAddBtn');
        if (classAddBtn) {
            classAddBtn.addEventListener('click', function () {
                if (!currentClassId) {
                    showNotification('请先选择班级', 'error');
                    return;
                }
                openModal('class', 'add');
            });
        }

        var rangeAddBtn = $('rangeAddBtn');
        if (rangeAddBtn) {
            rangeAddBtn.addEventListener('click', function () {
                if (!currentClassId) {
                    showNotification('请先选择班级', 'error');
                    return;
                }
                openModal('range', 'add');
            });
        }

        // 顶部按钮：指定学号减分
        var rangeSubtractBtn = $('rangeSubtractBtn');
        if (rangeSubtractBtn) {
            rangeSubtractBtn.addEventListener('click', function () {
                if (!currentClassId) {
                    showNotification('请先选择班级', 'error');
                    return;
                }
                openModal('range', 'subtract');
            });
        }

        // 批量操作区：勾选学生统一加分
        var addSelectedBtn = $('addSelectedBtn');
        if (addSelectedBtn) {
            addSelectedBtn.addEventListener('click', function () {
                if (!currentClassId) {
                    showNotification('请先选择班级', 'error');
                    return;
                }
                if (!selectedStudents || selectedStudents.size === 0) {
                    showNotification('请先在表格中勾选要加分的学生', 'error');
                    return;
                }
                openModal('selected', 'add');
            });
        }

        // 批量操作区：勾选学生统一减分
        var subtractSelectedBtn = $('subtractSelectedBtn');
        if (subtractSelectedBtn) {
            subtractSelectedBtn.addEventListener('click', function () {
                if (!currentClassId) {
                    showNotification('请先选择班级', 'error');
                    return;
                }
                if (!selectedStudents || selectedStudents.size === 0) {
                    showNotification('请先在表格中勾选要减分的学生', 'error');
                    return;
                }
                openModal('selected', 'subtract');
            });
        }

        // 关闭 / 取消
        var closeBtn = $('closeBatchAddModal');
        if (closeBtn) {
            closeBtn.addEventListener('click', closeModal);
        }

        var cancelBtn = $('cancelBatchAdd');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', closeModal);
        }

        // 确认加分
        var confirmBtn = $('confirmBatchAdd');
        if (confirmBtn) {
            confirmBtn.addEventListener('click', applyBatchAdd);
        }

        // 范围切换
        var scopeButtons = document.querySelectorAll('#batchScopeButtons .scope-btn');
        for (var i = 0; i < scopeButtons.length; i++) {
            scopeButtons[i].addEventListener('click', function () {
                scope = this.getAttribute('data-scope') || 'class';

                var all = document.querySelectorAll('#batchScopeButtons .scope-btn');
                for (var j = 0; j < all.length; j++) {
                    all[j].classList.remove('active');
                }
                this.classList.add('active');

                var rangeGroup = $('batchRangeGroup');
                if (rangeGroup) {
                    rangeGroup.style.display = scope === 'range' ? 'block' : 'none';
                }

                applyOperationUI();
            });
        }

        // 加分 / 减分切换
        var opButtons = document.querySelectorAll('#batchOperationButtons .op-btn');
        for (var o = 0; o < opButtons.length; o++) {
            opButtons[o].addEventListener('click', function () {
                operation = this.getAttribute('data-op') === 'subtract' ? 'subtract' : 'add';
                chosenReason = null;
                applyOperationUI();
            });
        }

        // 快捷分值
        var quickBtns = document.querySelectorAll('#batchQuickPoints .quick-point-btn');
        for (var k = 0; k < quickBtns.length; k++) {
            quickBtns[k].addEventListener('click', function () {
                var input = $('batchPointsInput');
                if (input) {
                    input.value = this.getAttribute('data-points');
                }
                updatePreview();
            });
        }

        // 学号输入变化时更新预览
        var startInput = $('batchRangeStart');
        if (startInput) {
            startInput.addEventListener('input', updatePreview);
        }
        var endInput = $('batchRangeEnd');
        if (endInput) {
            endInput.addEventListener('input', updatePreview);
        }
        var listInput = $('batchNumList');
        if (listInput) {
            listInput.addEventListener('input', updatePreview);
        }
        var pointsInput = $('batchPointsInput');
        if (pointsInput) {
            pointsInput.addEventListener('input', updatePreview);
        }

        // 在原有 openStudentModal 之外附加“加分记录”渲染，不改动原函数内部逻辑
        if (typeof window.openStudentModal === 'function') {
            var originalOpenStudentModal = window.openStudentModal;
            window.openStudentModal = function (studentId) {
                originalOpenStudentModal(studentId);
                renderStudentHistory(studentId);
            };
        }
    });
})();
