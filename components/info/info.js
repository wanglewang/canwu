'use strict';

// 说明按钮：把「解释了才懂、但不看也能操作」的文字收进一个小圆标记里，
// 默认只在屏幕上留一个问号；点开才铺全文，关掉就回到干净的盘面。
//
// 这不是把信息删掉，而是渐进披露：规则、代价、目标仍然一处不缺，只是
// 从「常驻占屏」改成「想看时一次看完」。承重数字（耗气、剩余灵力、失败原因）
// 不进这里，它们必须留在常驻层，玩家一眼就能扫到。
//
// 文案落在 slot 里由页面给，组件不另存一份解释——同一句话在页面和组件里
// 各写一遍，改一处就忘另一处。这里的按钮词取 data/copy.js 的真源。

const copy = require('../../data/copy.js');

Component({
    // 浮层里的确认按钮用的是全局 .imm-btn：默认 isolated 隔离下拿不到 app.wxss，
    // 真机会渲染成裸按钮。与 duel-result / move-picker 保持同一档设置。
    options: { styleIsolation: 'apply-shared' },

    properties: {
        // 圆标记里的字符：默认问号；警示类内容可传「!」。
        mark: { type: String, value: '?' },
        // 圆标记前面的短标签。为空时只留圆点本身，适合挤在标题行右侧。
        label: { type: String, value: '' },
        // 弹层标题。留空则取 label。
        title: { type: String, value: '' },
    },

    data: {
        open: false,
        confirmText: copy.UI.actions.confirm,
        fallbackTitle: copy.UI.actions.help,
    },

    methods: {
        onTap: function () {
            this.setData({ open: !this.data.open });
        },
        onClose: function () {
            if (this.data.open) this.setData({ open: false });
        },
        noop: function () {},
    },
});
