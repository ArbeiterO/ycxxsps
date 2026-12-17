/* =========================================================
 * report.js · 学生成长曲线与期末报告
 * ------------------------------------------------------------
 * 数据来源：ops.js 记录的操作流水（opsJournal）。
 * 1. 成长曲线：还原每名学生的积分随时间的变化（内联 SVG，不依赖图表库）；
 * 2. 期末报告：统计班级概览 + 每人的加分/扣分/点名/兑换情况，
 *    支持导出 CSV 与打印成可交给学生的报告页。
 * ========================================================= */

(function () {
    'use strict';

    var RANGES = [
        { key: '7', label: '近 7 天', days: 7 },
        { key: '30', label: '近 30 天', days: 30 },
        { key: '0', label: '全部', days: 0 }
    ];
    var currentRange = '30';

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

    function journal() {
        try {
            if (typeof window.getOpsJournal === 'function') return window.getOpsJournal();
            return JSON.parse(localStorage.getItem('opsJournal') || '[]');
        } catch (e) { return []; }
    }

    function rangeStart() {
        var r = null;
        for (var i = 0; i < RANGES.length; i++) {
            if (RANGES[i].key === currentRange) r = RANGES[i];
        }
        if (!r || !r.days) return 0;
        return Date.now() - r.days * 86400000;
    }

    /* ---------- 统计 ---------- */
    function analyze() {
        var currentClass = getCurrentClass();
        var students = (currentClass && currentClass.students) || [];
        var cid = currentClass ? String(currentClass.id) : '';
        var from = rangeStart();

        var stats = {};
        students.forEach(function (s) {
            stats[String(s.id)] = {
                student: s,
                addCount: 0, subCount: 0, addPoints: 0, subPoints: 0,
                events: [], series: []
            };
        });

        var list = journal().slice().sort(function (a, b) { return a.ts - b.ts; });
        var totalAdd = 0, totalSub = 0, addEvents = 0, subEvents = 0;

        list.forEach(function (e) {
            if (e.undone) return;
            if (e.ts < from) return;
            (e.changes || []).forEach(function (c) {
                var st = stats[String(c.id)];
                if (!st) return;
                var delta = (c.after.points || 0) - (c.before.points || 0);
                if (delta === 0) return;
                st.events.push({ ts: e.ts, delta: delta, type: e.type, reason: e.reason });
                if (delta > 0) {
                    st.addCount++; st.addPoints += delta; totalAdd += delta; addEvents++;
                } else {
                    st.subCount++; st.subPoints += -delta; totalSub += -delta; subEvents++;
                }
            });
        });

        // 还原积分曲线：从"当前积分"倒推起点，再正向累加
        students.forEach(function (s) {
            var st = stats[String(s.id)];
            if (!st) return;
            var deltaSum = 0;
            st.events.forEach(function (ev) { deltaSum += ev.delta; });
            var startValue = (s.points || 0) - deltaSum;
            var acc = startValue;
            var series = [{ ts: st.events.length ? st.events[0].ts : Date.now(), points: startValue }];
            st.events.forEach(function (ev) {
                acc += ev.delta;
                series.push({ ts: ev.ts, points: acc });
            });
            series.push({ ts: Date.now(), points: s.points || 0 });
            st.series = series;
        });

        // 点名与兑换数据
        var pickCounts = {};
        try { pickCounts = (typeof window.getPickCounts === 'function') ? window.getPickCounts() : {}; } catch (e) { }
        var classPicks = (cid && pickCounts[cid]) || {};
        var rewardLog = [];
        try {
            rewardLog = (typeof window.getRewardLog === 'function') ? window.getRewardLog() : [];
        } catch (e) { }

        var exchangeCount = {};
        rewardLog.forEach(function (r) {
            if (from && r.ts < from) return;
            var key = String(r.studentId);
            exchangeCount[key] = (exchangeCount[key] || 0) + 1;
        });

        var pickTotal = 0;
        students.forEach(function (s) {
            var st = stats[String(s.id)];
            if (!st) return;
            st.pickCount = classPicks[String(s.id)] || 0;
            st.exchangeCount = exchangeCount[String(s.id)] || 0;
            pickTotal += st.pickCount;
        });

        return {
            className: currentClass ? (currentClass.name || '当前班级') : '无班级',
            students: stats,
            list: students.map(function (s) { return stats[String(s.id)]; }),
            totalAdd: totalAdd, totalSub: totalSub,
            addEvents: addEvents, subEvents: subEvents,
            pickTotal: pickTotal
        };
    }

    /* ---------- 迷你成长曲线（内联 SVG） ---------- */
    function sparkline(series, w, h) {
        w = w || 150; h = h || 38;
        if (!series || series.length < 2) {
            return '<svg class="spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"></svg>';
        }
        var min = Infinity, max = -Infinity;
        series.forEach(function (p) {
            if (p.points < min) min = p.points;
            if (p.points > max) max = p.points;
        });
        if (max === min) { max = min + 1; }
        var pad = 3;
        var step = (w - pad * 2) / (series.length - 1);
        var pts = [];
        for (var i = 0; i < series.length; i++) {
            var x = pad + i * step;
            var y = h - pad - ((series[i].points - min) / (max - min)) * (h - pad * 2);
            pts.push(x.toFixed(1) + ',' + y.toFixed(1));
        }
        var last = series[series.length - 1];
        var lastY = h - pad - ((last.points - min) / (max - min)) * (h - pad * 2);
        return '<svg class="spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">'
            + '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#1a9ed2" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>'
            + '<circle cx="' + (w - pad) + '" cy="' + lastY.toFixed(1) + '" r="2.6" fill="#35c9e8"/>'
            + '</svg>';
    }

    /* ---------- 渲染报告 ---------- */
    function renderReport() {
        var box = $('reportBody');
        if (!box) return;
        var data = analyze();
        var rangeLabel = '全部';
        for (var i = 0; i < RANGES.length; i++) {
            if (RANGES[i].key === currentRange) rangeLabel = RANGES[i].label;
        }

        var html = '';
        html += '<div class="report-summary">'
            + '<div class="report-card"><span class="rc-num">' + data.list.length + '</span><span class="rc-label">学生人数</span></div>'
            + '<div class="report-card"><span class="rc-num up">' + (data.totalAdd > 0 ? '+' + data.totalAdd : '0') + '</span><span class="rc-label">累计加分</span></div>'
            + '<div class="report-card"><span class="rc-num down">' + (data.totalSub > 0 ? '-' + data.totalSub : '0') + '</span><span class="rc-label">累计扣分</span></div>'
            + '<div class="report-card"><span class="rc-num">' + data.addEvents + '/' + data.subEvents + '</span><span class="rc-label">加分/扣分次数</span></div>'
            + '<div class="report-card"><span class="rc-num">' + data.pickTotal + '</span><span class="rc-label">点名人次</span></div>'
            + '</div>';

        html += '<div class="report-meta">' + escapeHtml(data.className) + ' · ' + rangeLabel
            + ' · 生成于 ' + new Date().toLocaleString('zh-CN', { hour12: false }) + '</div>';

        html += '<div class="report-table-wrap"><table class="report-table"><thead><tr>'
            + '<th>学号</th><th>姓名</th><th>当前积分</th><th>加分</th><th>扣分</th>'
            + '<th>净变化</th><th>被点名</th><th>兑换</th><th>成长曲线</th>'
            + '</tr></thead><tbody>';

        var sorted = data.list.slice().sort(function (a, b) {
            return (b.student.points || 0) - (a.student.points || 0);
        });
        for (var k = 0; k < sorted.length; k++) {
            var st = sorted[k];
            var net = st.addPoints - st.subPoints;
            var addText = st.addPoints > 0 ? ('+' + st.addPoints) : '0';
            var subText = st.subPoints > 0 ? ('-' + st.subPoints) : '0';
            html += '<tr>'
                + '<td>' + escapeHtml(st.student.num || '') + '</td>'
                + '<td class="rt-name">' + escapeHtml(st.student.name || '') + '</td>'
                + '<td class="rt-points">' + (st.student.points || 0) + '</td>'
                + '<td class="rt-up">' + addText + '<em>' + st.addCount + '次</em></td>'
                + '<td class="rt-down">' + subText + '<em>' + st.subCount + '次</em></td>'
                + '<td class="' + (net >= 0 ? 'rt-up' : 'rt-down') + '">' + (net > 0 ? '+' : '') + net + '</td>'
                + '<td>' + st.pickCount + '</td>'
                + '<td>' + st.exchangeCount + '</td>'
                + '<td class="rt-spark">' + sparkline(st.series) + '</td>'
                + '</tr>';
        }
        html += '</tbody></table></div>';

        if (!data.list.length) {
            html = '<p class="form-hint">当前班级没有学生。</p>';
        }
        box.innerHTML = html;
    }

    /* ---------- 导出 CSV ---------- */
    function exportCsv() {
        var data = analyze();
        if (!data.list.length) {
            showNotification('没有可导出的数据', 'error');
            return;
        }
        var rows = [['学号', '姓名', '当前积分', '当前金币', '加分分值', '加分次数', '扣分分值', '扣分次数', '净变化', '被点名次数', '兑换次数']];
        data.list.forEach(function (st) {
            rows.push([
                st.student.num || '', st.student.name || '',
                st.student.points || 0, st.student.coins || 0,
                st.addPoints, st.addCount, st.subPoints, st.subCount,
                st.addPoints - st.subPoints, st.pickCount, st.exchangeCount
            ]);
        });
        var csv = '\ufeff' + rows.map(function (r) {
            return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
        }).join('\r\n');
        try {
            var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = '成长报告_' + (getCurrentClass() ? getCurrentClass().name : '班级') + '_' + new Date().toISOString().slice(0, 10) + '.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
            showNotification('成长报告已导出为 CSV', 'success');
        } catch (e) {
            showNotification('导出失败：' + e.message, 'error');
        }
    }

    /* ---------- 打印报告 ---------- */
    function printReport() {
        var data = analyze();
        if (!data.list.length) {
            showNotification('没有可打印的数据', 'error');
            return;
        }
        var w = window.open('', '_blank');
        if (!w) {
            showNotification('浏览器拦截了打印窗口，请允许弹出窗口', 'error');
            return;
        }
        var rows = '';
        data.list.forEach(function (st) {
            var net = st.addPoints - st.subPoints;
            var addText = st.addPoints > 0 ? ('+' + st.addPoints + '（' + st.addCount + '次）') : ('0（' + st.addCount + '次）');
            var subText = st.subPoints > 0 ? ('-' + st.subPoints + '（' + st.subCount + '次）') : ('0（' + st.subCount + '次）');
            rows += '<tr><td>' + escapeHtml(st.student.num || '') + '</td>'
                + '<td>' + escapeHtml(st.student.name || '') + '</td>'
                + '<td>' + (st.student.points || 0) + '</td>'
                + '<td>' + addText + '</td>'
                + '<td>' + subText + '</td>'
                + '<td>' + (net > 0 ? '+' : '') + net + '</td>'
                + '<td>' + st.pickCount + '</td>'
                + '<td>' + st.exchangeCount + '</td>'
                + '<td>' + sparkline(st.series, 120, 30) + '</td></tr>';
        });
        var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
            + '<title>课堂积分成长报告</title>'
            + '<style>body{font-family:"Microsoft YaHei",sans-serif;color:#1d3b53;padding:28px;}'
            + 'h1{font-size:20px;margin:0 0 4px;}p.meta{color:#6a859c;font-size:13px;margin:0 0 18px;}'
            + 'table{border-collapse:collapse;width:100%;font-size:13px;}'
            + 'th,td{border:1px solid #d8e4ee;padding:7px 9px;text-align:left;}'
            + 'th{background:#eef6fb;color:#33506b;}'
            + '.sum{display:flex;gap:14px;margin-bottom:16px;flex-wrap:wrap;}'
            + '.sum div{border:1px solid #d8e4ee;border-radius:10px;padding:8px 14px;font-size:13px;}'
            + '.sum b{font-size:16px;margin-right:5px;}'
            + '</style></head><body>'
            + '<h1>课堂积分成长报告</h1>'
            + '<p class="meta">' + escapeHtml(data.className) + ' · 生成于 ' + new Date().toLocaleString('zh-CN', { hour12: false }) + '</p>'
            + '<div class="sum"><div><b>' + data.list.length + '</b>学生</div>'
            + '<div><b>' + (data.totalAdd > 0 ? '+' + data.totalAdd : '0') + '</b>累计加分</div>'
            + '<div><b>' + (data.totalSub > 0 ? '-' + data.totalSub : '0') + '</b>累计扣分</div>'
            + '<div><b>' + data.pickTotal + '</b>点名人次</div></div>'
            + '<table><thead><tr><th>学号</th><th>姓名</th><th>当前积分</th><th>加分</th><th>扣分</th>'
            + '<th>净变化</th><th>被点名</th><th>兑换</th><th>成长曲线</th></tr></thead><tbody>'
            + rows + '</tbody></table>'
            + '<script>window.onload=function(){window.print();};<\/script>'
            + '</body></html>';
        w.document.write(html);
        w.document.close();
    }

    function init() {
        var btn = $('reportBtn');
        if (btn) {
            btn.addEventListener('click', function () {
                renderReport();
                var modal = $('reportModal');
                if (modal) modal.style.display = 'flex';
            });
        }
        var close = $('closeReportModal');
        if (close) close.addEventListener('click', function () {
            var m = $('reportModal'); if (m) m.style.display = 'none';
        });
        var closeBtn = $('closeReportModalBtn');
        if (closeBtn) closeBtn.addEventListener('click', function () {
            var m = $('reportModal'); if (m) m.style.display = 'none';
        });

        var ranges = document.querySelectorAll('#reportRanges .report-range');
        for (var i = 0; i < ranges.length; i++) {
            ranges[i].addEventListener('click', function () {
                currentRange = this.getAttribute('data-range') || '30';
                var all = document.querySelectorAll('#reportRanges .report-range');
                for (var j = 0; j < all.length; j++) all[j].classList.remove('active');
                this.classList.add('active');
                renderReport();
            });
        }

        var refresh = $('reportRefresh');
        if (refresh) refresh.addEventListener('click', renderReport);

        var exportBtn = $('reportExport');
        if (exportBtn) exportBtn.addEventListener('click', exportCsv);

        var printBtn = $('reportPrint');
        if (printBtn) printBtn.addEventListener('click', printReport);
    }

    ready(init);
})();
