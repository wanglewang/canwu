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
function home(name) {
  return ASSET_HOST + '/home/' + name + '.png';
}

// 宗门驻地场景图：宽幅插画，jpeg 更省流量
function sect(name) {
  return ASSET_HOST + '/sect/' + name + '.jpg';
}

module.exports = {
  ASSET_HOST: ASSET_HOST,
  bag: bag,
  home: home,
  portrait: portrait,
  sect: sect,
};
