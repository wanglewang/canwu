'use strict';

// 道相：半身像圆徽章，图源是六幅透明底半身像（p0..p5），由组件裁圆并描奶白圈。
// 图片不走主包，六幅统一放在云端素材目录，由 asset-host 拼 https 直链（换图只改资产目录）。
// 参数（variant / realm）都是存档数据，随云端同步。换一尊道相只是换编号；
// 外圈光晕与境界光环由 CSS 叠在徽章后面。

const assetHost = require('../../utils/asset-host.js');

const PALETTES = [
    { aura: '#8fcf9b', glow: 'rgba(79, 159, 109, 0.34)' },
    { aura: '#8fc6f2', glow: 'rgba(63, 134, 216, 0.34)' },
    { aura: '#ffb27e', glow: 'rgba(232, 102, 59, 0.34)' },
    { aura: '#c3d685', glow: 'rgba(126, 169, 75, 0.34)' },
    { aura: '#c3a8f0', glow: 'rgba(124, 85, 201, 0.34)' },
    { aura: '#f3d38f', glow: 'rgba(204, 150, 65, 0.34)' },
];

Component({
    properties: {
        variant: { type: Number, value: 0, observer: 'refresh' },
        realm: { type: Number, value: 0, observer: 'refresh' },
        // 主页身份卡用的大幅主视觉道相：图源走 home 目录，不带徽章边与境界环。
        hero: { type: Boolean, value: false, observer: 'refresh' },
        size: { type: String, value: 'normal' },
    },

    data: {
        p: PALETTES[0],
        src: assetHost.portrait(0),
        rings: [],
    },

    lifetimes: {
        attached: function () { this.refresh(); },
    },

    methods: {
        refresh: function () {
            const v = Math.floor(Number(this.data.variant)) || 0;
            const i = ((v % PALETTES.length) + PALETTES.length) % PALETTES.length;
            const r = Math.max(0, Math.min(3, Math.floor(Number(this.data.realm)) || 0));
            const hero = !!this.data.hero;
            const rings = [];
            if (!hero) {
                for (let k = 0; k < r; k += 1) {
                    rings.push({ scale: 1 + k * 0.09, opacity: 0.8 - k * 0.18 });
                }
            }
            this.setData({
                p: PALETTES[i],
                src: hero ? assetHost.home('hero') : assetHost.portrait(i),
                rings: rings,
            });
        },
    },
});
