/* =========================================================
 * theme.js · Design Styles 视觉动效模块
 * ------------------------------------------------------------
 * 仅负责视觉：背景视差、玻璃条跟随（可拖动错觉）、聚光跟随
 * 不触碰任何业务逻辑，页面缺少对应元素时自动跳过
 *
 * 性能约定（面向 Win7 等低配设备）：
 * 1. 动画按需运行 —— 只有指针移动或正在拖拽时才启动 rAF，
 *    静止后自动停止，空闲时 CPU 占用接近 0；
 * 2. 轻量模式下逐帧写入的 CSS 变量降到约 30 次/秒；
 * 3. 探测到设备吃力时自动给 <html> 加 .lite，
 *    由 style.css 关闭最耗 CPU 的实时背景模糊（观感基本不变）；
 * 4. 可用地址栏参数强制切换：?lite=1 强制开启 / ?lite=0 强制关闭。
 * ========================================================= */

(function () {
    'use strict';

    var root = document.documentElement;
    var reduceMotion = false;
    try {
        reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { /* 忽略 */ }

    // ---------- 轻量模式判定 ----------
    var lite = false;
    var liteLocked = false;   // 用地址栏参数强制指定后，不再自动切换

    function applyLite(on) {
        lite = !!on;
        root.classList.toggle('lite', lite);
    }

    // ?motion=0 → 完全关闭背景动效（最老机器的兜底开关）
    var motionOff = false;
    try {
        var forced = new URLSearchParams(location.search).get('lite');
        if (forced === '1') {
            applyLite(true);
            liteLocked = true;
        } else if (forced === '0') {
            applyLite(false);
            liteLocked = true;
        }
        if (new URLSearchParams(location.search).get('motion') === '0') {
            motionOff = true;
        }
    } catch (e) { /* 老浏览器忽略 */ }

    if (reduceMotion || motionOff) {
        // 系统开启「减弱动效」或用户指定 motion=0：完全不做视差，但保留静态 UI
        return;
    }

    // ---------- 状态 ----------
    var pointer = { x: 0, y: 0 };   // 目标值
    var current = { x: 0, y: 0 };   // 当前值（缓动插值）
    var drag = { active: false, startX: 0, startY: 0, x: 0, y: 0 };
    var running = false;
    var spotlight = null;
    var lastMoveTs = 0;          // 最近一次指针活动的时间
    var probe = { frames: 0, sum: 0, last: 0, done: false };

    // ---------- 聚光层（跟随指针的柔光） ----------
    function ensureSpotlight() {
        if (spotlight || lite || !document.body) return;
        spotlight = document.createElement('div');
        spotlight.className = 'bg-spotlight';
        spotlight.setAttribute('aria-hidden', 'true');
        document.body.appendChild(spotlight);
    }

    function removeSpotlight() {
        if (spotlight && spotlight.parentNode) {
            spotlight.parentNode.removeChild(spotlight);
        }
        spotlight = null;
    }

    // ---------- 判断是否点在了可交互元素上 ----------
    function isInteractive(el) {
        while (el && el !== document.body) {
            var tag = el.tagName;
            if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' ||
                tag === 'TEXTAREA' || tag === 'A' || tag === 'LABEL') {
                return true;
            }
            el = el.parentElement;
        }
        return false;
    }

    // ---------- 指针移动 ----------
    function handlePointerMove(e) {
        var w = window.innerWidth || 1;
        var h = window.innerHeight || 1;
        pointer.x = (e.clientX / w - 0.5) * 2;
        pointer.y = (e.clientY / h - 0.5) * 2;
        lastMoveTs = performance.now();

        if (drag.active) {
            drag.x = Math.max(-110, Math.min(110, e.clientX - drag.startX));
            drag.y = Math.max(-60, Math.min(60, e.clientY - drag.startY));
        }

        if (spotlight) {
            spotlight.style.transform = 'translate3d(' + (e.clientX - 260) + 'px,' + (e.clientY - 260) + 'px,0)';
        }

        start();
    }

    // ---------- 按下 / 松开（拖动错觉） ----------
    function handlePointerDown(e) {
        if (e.button !== 0 || isInteractive(e.target)) return;
        var stage = document.querySelector('.logo');
        if (!stage || !stage.contains(e.target)) return;

        drag.active = true;
        drag.startX = e.clientX;
        drag.startY = e.clientY;
        drag.x = 0;
        drag.y = 0;
        lastMoveTs = performance.now();
        document.body.classList.add('is-dragging');
        start();
    }

    function handlePointerUp() {
        if (!drag.active) return;
        drag.active = false;
        lastMoveTs = performance.now();
        document.body.classList.remove('is-dragging');
        start();
    }

    // ---------- 页面不可见时停机 ----------
    function handleVisibility() {
        if (document.hidden) {
            running = false;
        } else {
            start();
        }
    }

    // ---------- 渲染循环 ----------
    var lastFrameTs = 0;
    var frameTick = 0;

    function tick(ts) {
        // 轻量模式下限制更新频率（约 30fps），进一步降低每帧开销
        if (lite && lastFrameTs && (ts - lastFrameTs) < 30) {
            running = true;
            requestAnimationFrame(tick);
            return;
        }
        lastFrameTs = ts;

        var dx = pointer.x - current.x;
        var dy = pointer.y - current.y;

        // 指针已静止一小段时间 → 直接吸附到终点并停机（肉眼无差别，CPU 归零）
        if (!drag.active && (performance.now() - lastMoveTs) > 260) {
            current.x = pointer.x;
            current.y = pointer.y;
            drag.x = 0;
            drag.y = 0;
            root.style.setProperty('--px', current.x.toFixed(4));
            root.style.setProperty('--py', current.y.toFixed(4));
            root.style.setProperty('--dx', '0px');
            root.style.setProperty('--dy', '0px');
            running = false;
            return;
        }

        current.x += dx * 0.075;
        current.y += dy * 0.075;

        // 松手后回弹
        if (!drag.active) {
            drag.x *= 0.9;
            drag.y *= 0.9;
        }

        // 低配机上：背景玻璃条的整层合成很贵，改为每 4 帧才更新一次位移。
        // 界面本身仍然跑满帧率，只是背景漂移变慢，体感更顺。
        frameTick++;
        if (!lite || frameTick % 4 === 0) {
            root.style.setProperty('--px', current.x.toFixed(4));
            root.style.setProperty('--py', current.y.toFixed(4));
            root.style.setProperty('--dx', drag.x.toFixed(2) + 'px');
            root.style.setProperty('--dy', drag.y.toFixed(2) + 'px');
        }

        // 帧率采样：若明显掉帧则降级
        if (!probe.done && probe.last) {
            var delta = ts - probe.last;
            if (delta > 0 && delta < 500) {
                probe.sum += delta;
                probe.frames++;
            }
            if (probe.frames >= 12) {
                var avg = probe.sum / probe.frames;
                probe.done = true;
                if (avg > 30 && !liteLocked) {
                    applyLite(true);
                    removeSpotlight();
                }
            }
        }
        probe.last = ts;

        // 已经收敛且没有拖拽 → 停止循环，空闲时不占 CPU
        var settled = Math.abs(dx) < 0.0015 && Math.abs(dy) < 0.0015 &&
            Math.abs(drag.x) < 0.4 && Math.abs(drag.y) < 0.4;
        if (settled && !drag.active) {
            running = false;
            return;
        }

        running = true;
        requestAnimationFrame(tick);
    }

    function start() {
        if (running || document.hidden) return;
        running = true;
        requestAnimationFrame(tick);
    }

    // ---------- 一次性成本探测：样式重算 + 布局 ----------
    function measureStyleCost() {
        try {
            var t0 = performance.now();
            root.style.setProperty('--px', '0.02');
            root.style.setProperty('--py', '0.02');
            void document.body.offsetHeight;   // 强制样式重算与布局
            var cost = performance.now() - t0;
            root.style.setProperty('--px', '0');
            root.style.setProperty('--py', '0');
            return cost;
        } catch (e) {
            return 0;
        }
    }

    // ---------- 加载完成后的帧率体检 ----------
    // 页面静止时连测几帧：如果连静态画面都跑不动，说明这台机器扛不住，
    // 直接切到性能模式（不需要用户先动鼠标）。
    function probeIdleFps() {
        if (liteLocked || lite) return;
        var samples = [];
        var last = 0;
        var count = 0;
        function step(ts) {
            if (last) {
                var d = ts - last;
                if (d > 0 && d < 1000) samples.push(d);
            }
            last = ts;
            count++;
            if (count <= 8) {
                requestAnimationFrame(step);
            } else {
                if (samples.length >= 5) {
                    var sorted = samples.slice().sort(function (a, b) { return a - b; });
                    var median = sorted[Math.floor(sorted.length / 2)];
                    if (median > 40) {
                        applyLite(true);
                        removeSpotlight();
                    }
                }
            }
        }
        requestAnimationFrame(step);
    }

    function init() {
        ensureSpotlight();

        // 设备硬指标提示
        var mem = navigator.deviceMemory;          // Chrome 63+
        var cores = navigator.hardwareConcurrency || 0;
        var weak = false;
        if (mem && mem <= 2) weak = true;
        if (mem && mem <= 4 && cores && cores <= 4) weak = true;
        if (!mem && cores && cores <= 2) weak = true;

        if (weak && !liteLocked) {
            applyLite(true);
            removeSpotlight();
        } else if (!liteLocked) {
            // 样式重算很慢 → 说明这台机器扛不住实时模糊
            if (measureStyleCost() > 9) {
                applyLite(true);
                removeSpotlight();
            }
        }

        window.addEventListener('pointermove', handlePointerMove, { passive: true });
        window.addEventListener('pointerdown', handlePointerDown, { passive: true });
        window.addEventListener('pointerup', handlePointerUp, { passive: true });
        window.addEventListener('pointercancel', handlePointerUp, { passive: true });
        window.addEventListener('pointerleave', handlePointerUp, { passive: true });
        document.addEventListener('visibilitychange', handleVisibility);

        // 页面就绪后做一次静态帧率体检
        if (document.readyState === 'complete') {
            setTimeout(probeIdleFps, 300);
        } else {
            window.addEventListener('load', function () { setTimeout(probeIdleFps, 300); });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
