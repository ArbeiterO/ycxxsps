/* =========================================================
   theme.js · Design Styles 视觉动效模块
   ------------------------------------------------------------
   仅负责视觉：背景视差、玻璃切片跟随（可拖动错觉）、聚光跟随
   不触碰任何业务逻辑，页面缺少对应元素时自动跳过
   ========================================================= */

(function () {
    'use strict';

    var root = document.documentElement;
    var reduceMotion = false;
    try {
        reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { /* 忽略 */ }

    if (reduceMotion) {
        return;
    }

    // 目标值与当前值（缓动插值，保证顺滑）
    var pointer = { x: 0, y: 0 };
    var current = { x: 0, y: 0 };
    var drag = { active: false, startX: 0, startY: 0, x: 0, y: 0 };
    var running = false;
    var spotlight = null;

    // ---------- 聚光层（跟随指针的柔光） ----------
    function ensureSpotlight() {
        if (spotlight || !document.body) return;
        spotlight = document.createElement('div');
        spotlight.className = 'bg-spotlight';
        spotlight.setAttribute('aria-hidden', 'true');
        document.body.appendChild(spotlight);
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
        document.body.classList.add('is-dragging');
    }

    function handlePointerUp() {
        if (!drag.active) return;
        drag.active = false;
        document.body.classList.remove('is-dragging');
    }

    // ---------- 渲染循环 ----------
    function tick() {
        current.x += (pointer.x - current.x) * 0.075;
        current.y += (pointer.y - current.y) * 0.075;

        // 松手后回弹
        if (!drag.active) {
            drag.x *= 0.9;
            drag.y *= 0.9;
        }

        root.style.setProperty('--px', current.x.toFixed(4));
        root.style.setProperty('--py', current.y.toFixed(4));
        root.style.setProperty('--dx', drag.x.toFixed(2) + 'px');
        root.style.setProperty('--dy', drag.y.toFixed(2) + 'px');

        running = false;
        start();
    }

    function start() {
        if (running) return;
        running = true;
        requestAnimationFrame(tick);
    }

    function init() {
        ensureSpotlight();

        window.addEventListener('pointermove', handlePointerMove, { passive: true });
        window.addEventListener('pointerdown', handlePointerDown, { passive: true });
        window.addEventListener('pointerup', handlePointerUp, { passive: true });
        window.addEventListener('pointercancel', handlePointerUp, { passive: true });
        window.addEventListener('pointerleave', handlePointerUp, { passive: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
