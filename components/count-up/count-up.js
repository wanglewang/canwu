'use strict';

// 数字滚动（阶段三 · 生动档）：value 变化时从旧值缓动递增到新值。
// 预算纪律：一次滚动最多 24 步、每步 ≥16ms，只 setData 一个小数字，
// 结束即停——不挂常驻定时器，低端机不累积（断言钉步数上限与实例数）。

Component({
    properties: {
        value: {
            type: Number,
            value: 0,
            observer: 'onValue',
        },
        // 滚动时长（毫秒），默认 400。
        dur: {
            type: Number,
            value: 400,
        },
    },

    data: {
        shown: 0,
    },

    lifetimes: {
        attached: function () {
            this._last = this.data.value;
            this.setData({ shown: this.data.value });
        },
        detached: function () {
            if (this._timer) { clearInterval(this._timer); this._timer = null; }
        },
    },

    methods: {
        onValue: function (next) {
            const prev = this._last == null ? this.data.shown : this._last;
            this._last = next;
            if (prev === next) return;
            if (this._timer) { clearInterval(this._timer); this._timer = null; }
            // 步数随差值收口在 6–24 步：差值大步进粗一点也看不出跳，差值小也保证有滚动感。
            const steps = Math.max(6, Math.min(24, Math.ceil(Math.abs(next - prev) / 4)));
            const wait = Math.max(16, Math.floor(this.data.dur / steps));
            let i = 0;
            this._timer = setInterval(function () {
                i += 1;
                const t = i / steps;
                const eased = 1 - Math.pow(1 - t, 3);
                const v = Math.round(prev + (next - prev) * eased);
                if (i >= steps) {
                    clearInterval(this._timer);
                    this._timer = null;
                    this.setData({ shown: next });
                    return;
                }
                this.setData({ shown: v });
            }.bind(this), wait);
        },
    },
});
