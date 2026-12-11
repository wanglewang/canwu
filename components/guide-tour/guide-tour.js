'use strict';

// 界面引导：高亮真实控件，一步一句短提示，点高亮处推进下一步。
// 和盘面教学盘是两层：教学盘教「这盘怎么玩」，这里教「这页先点哪、再点哪」。
//
// 三条纪律：
//   1. 锚点用 data-tour 属性，不用样式类名。改皮肤改布局不会把引导指错地方。
//   2. 不做全屏黑遮罩。业界复盘指出强遮罩会打断探索、激防御心理；
//      这里只画一圈脉冲光环和一句气泡，玩家想点别处照样能点。
//   3. 看过一次就记住（utils/guide.js 落本地存储），不占游戏存档码。

const guide = require('../../utils/guide.js');

const RETRY_MAX = 10;
const RETRY_MS = 200;

Component({
    options: { styleIsolation: 'apply-shared' },

    properties: {
        tourKey: { type: String, value: '' },
        steps: { type: Array, value: [] },
    },

    data: {
        visible: false,
        index: 0,
        total: 0,
        tip: '',
        spotStyle: '',
        bubbleStyle: '',
        isLast: false,
        retry: 0,
    },

    lifetimes: {
        ready: function () {
            this._winHeight = 0;
            try {
                const info = wx.getSystemInfoSync();
                this._winHeight = info.windowHeight || 0;
            } catch (e) {
                this._winHeight = 0;
            }
            this.start();
        },
    },

    methods: {
        // 页面在数据未就绪时按钮还不存在，锚点查不到就短隔重试，不把引导吞掉。
        start: function () {
            if (guide.seen(this.data.tourKey) || !this.data.steps.length) return;
            this.setData({ visible: true, index: 0, retry: 0, total: this.data.steps.length });
            this._showStep(0);
        },

        _showStep: function (i) {
            const steps = this.data.steps;
            if (i >= steps.length) {
                this._finish();
                return;
            }
            const step = steps[i] || {};
            const anchor = step.anchor || '';
            // 查页面上的锚点用全局 query，不带 .in()——那个接口只收组件实例，
            // 传页面实例会查不到节点，引导就静默消失了。
            const q = wx.createSelectorQuery();
            q.select('[data-tour="' + anchor + '"]').boundingClientRect();
            q.exec((res) => {
                const rect = res && res[0];
                if (!rect || !rect.width || !rect.height) {
                    const retry = this.data.retry + 1;
                    if (retry <= RETRY_MAX && this.data.visible) {
                        this.setData({ retry: retry });
                        const self = this;
                        setTimeout(function () { self._showStep(i); }, RETRY_MS);
                    } else {
                        // 锚点始终没出现：宁可不引导，也不能卡在屏上挡路。
                        this._finish();
                    }
                    return;
                }
                const pad = 6;
                const spotStyle = 'left:' + (rect.left - pad) + 'px;top:' + (rect.top - pad)
                    + 'px;width:' + (rect.width + pad * 2) + 'px;height:' + (rect.height + pad * 2) + 'px;';
                const place = step.place === 'top' ? 'top' : 'bottom';
                let bubbleStyle;
                if (place === 'top' && this._winHeight) {
                    bubbleStyle = 'left:' + Math.max(12, rect.left) + 'px;bottom:'
                        + (this._winHeight - rect.top + pad + 10) + 'px;';
                } else {
                    bubbleStyle = 'left:' + Math.max(12, rect.left) + 'px;top:'
                        + (rect.top + rect.height + pad + 10) + 'px;';
                }
                this.setData({
                    index: i,
                    tip: step.tip || '',
                    spotStyle: spotStyle,
                    bubbleStyle: bubbleStyle,
                    isLast: i === steps.length - 1,
                    retry: 0,
                });
            });
        },

        onNext: function () {
            if (!this.data.visible) return;
            this._showStep(this.data.index + 1);
        },

        onSkip: function () {
            this._finish();
        },

        onMaskTap: function () {
            // 遮罩不拦操作：点在别处直接结束引导，把屏还给玩家。
            this._finish();
        },

        noop: function () {},

        _finish: function () {
            if (!this.data.visible) return;
            guide.mark(this.data.tourKey);
            this.setData({ visible: false });
            this.triggerEvent('finish');
        },
    },
});
