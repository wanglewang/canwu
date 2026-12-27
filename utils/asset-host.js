'use strict';

// 远端素材真源：主包只留小图标与样式，洞天宝库的插画、书封、底栏水波与六幅道相
// 寄存在自己的云主机（aiteacherpro.cn 的 nginx 静态目录 /opt/apps/canwu/）。
// 页面与组件统一从这里拼 https 直链；换主机、改目录或替换图片只改这一处。
const ASSET_HOST = 'https://aiteacherpro.cn/canwu';

// 洞天宝库目录下的插画按名字取：landscape / hero-book / meditate / tab-wave / cover-*
function bag(name) {
  return ASSET_HOST + '/bag/' + name + '.png';
}

// 道相六幅按编号取：p0..p5
function portrait(index) {
  return ASSET_HOST + '/portrait/p' + index + '.png';
}

// 主页整套美术：底图、身份卡、横幅、属性格与资源条，按名字取。
// nginx 给 /home/ 的图片挂了 max-age=604800，原地换图后手机端会照旧缓存；
// 所以带一个版本号，重画素材时把 HOME_VER 加一，地址一变就重新拉取。
// 底图与身份卡是整幅实底大图，改走 JPEG：底图由 1.5 MB 压到 190 KB 左右，
// 手机首次打开不再长时间停在半张脸上；其余贴片仍是 PNG，保持无损。
const HOME_VER = '9';
const HOME_JPG = { bg: true };
function home(name) {
    return ASSET_HOST + '/home/' + name + (HOME_JPG[name] ? '.jpg' : '.png') + '?v=' + HOME_VER;
}

// 宗门驻地场景图：宽幅插画，jpeg 更省流量。
// 与 home() 同一套版本号策略：重画素材时把 SECT_VER 加一，地址一变就重新拉取。
const SECT_VER = '2';
function sect(name) {
  return ASSET_HOST + '/sect/' + name + '.jpg' + '?v=' + SECT_VER;
}

// 云端字体：标题与数字用的霞鹜文楷屏显版子集（scripts/gen-font.js 生成）。
// 与 home() 同一套版本号策略：重传子集时把 FONT_VER 加一，地址一变就重新拉取。
const FONT_VER = '1';
function font(name) {
  return ASSET_HOST + '/font/' + name + '.woff2?v=' + FONT_VER;
}

module.exports = {
  ASSET_HOST: ASSET_HOST,
  bag: bag,
  home: home,
  portrait: portrait,
  sect: sect,
  font: font,
};
