// 十五个工位各是谁的。这里只写"这个人什么样、屏幕怎么配"，桌椅由 desks.js 搭，杂物由 stuff-a.js、stuff-b.js 摆。
// 排在前面的坐在第一眼看得最清楚的位子（顺序由布局的 order 决定）。
import { zh } from 'cw/lang.js';
export const CREW = [
  { key: 'plant', name: zh`植物党`, rig: 'side', tint: '#7FB58A', coat: '燕麦色针织开衫，对折搭着' },
  { key: 'figure', name: zh`手办党`, rig: 'mon', tint: '#6FB4EA', coat: '墨灰连帽衫，套在两角' },
  { key: 'coffee', name: zh`续命咖啡`, rig: 'side', tint: '#B98A5C', coat: '' },
  { key: 'pen', name: zh`数位板设计`, rig: 'pen', tint: '#F39AB4', coat: '牛仔外套，套在两角' },
  { key: 'music', name: zh`耳机音乐`, rig: 'mon', tint: '#A78BFA', coat: '深灰紫夹克，对折搭着' },
  { key: 'snack', name: zh`零食`, rig: 'lap', tint: '#FFC861', coat: '带穗的小毯' },
  { key: 'toy', name: zh`玩具积木`, rig: 'side', tint: '#F0765A', coat: '' },
  { key: 'camera', name: zh`相机镜头`, rig: 'side', tint: '#5C6BA8', coat: '' },
  { key: 'tea', name: zh`养生茶`, rig: 'mon', tint: '#8FB7A0', coat: '豆沙色羽绒马甲，套在两角' },
  { key: 'paper', name: zh`文具手帐`, rig: 'lap', tint: '#F7B7C8', coat: '碎花靠垫' },
  { key: 'phones', name: zh`测试机堆`, rig: 'dual', tint: '#4FB7F5', coat: '' },
  { key: 'gym', name: zh`健身`, rig: 'side', tint: '#3FCF9F', coat: '运动毛巾' },
  { key: 'nap', name: zh`午睡党`, rig: 'lap', tint: '#B9A7E8', coat: '雾紫卫衣，挂在一角' },
  { key: 'newbie', name: zh`新人`, rig: 'lap', tint: '#1E2A5A', coat: '藏青西装，对折搭着' },
  { key: 'plain', name: zh`极简`, rig: 'wide', tint: '#C8CDD6', coat: '' },
];

// 屏幕的摆法，写在桌子的局部坐标里：人坐在 -z、脸朝 +z，屏幕朝 -z。x 要乘桌子的 side（显示器让到哪一边，好让人看见脸）。
// y 是屏幕下沿离桌面多高；turn 是朝着人偏多少度（也乘 side）；lap 是笔记本。
// 正对着看，两只眼睛落在 |x| 0.17 以内：竖着的屏里侧边都让到 0.17 外；从邻桌斜着看过来，视线离桌面 0.33，所以上沿也压到这以下
export const RIG = {
  lap: [{ lap: true, x: 0, z: 0.05, w: 0.31, h: 0.2, y: 0.025, turn: 0 }],
  side: [{ lap: true, x: -0.08, z: 0.05, w: 0.31, h: 0.2, y: 0.025, turn: -4 }, { x: 0.395, z: 0.16, w: 0.48, h: 0.265, y: 0.054, turn: 30 }],
  mon: [{ x: 0.39, z: 0.17, w: 0.48, h: 0.265, y: 0.054, turn: 28 }],
  dual: [{ x: 0.39, z: 0.16, w: 0.48, h: 0.265, y: 0.054, turn: 30 }, { x: -0.43, z: 0.13, w: 0.31, h: 0.19, y: 0.05, turn: -28 }],
  wide: [{ x: 0.41, z: 0.17, w: 0.57, h: 0.25, y: 0.056, turn: 35 }],
  pen: [{ tablet: true, x: -0.04, z: -0.06, w: 0.42, h: 0.26, y: 0.03, turn: 0 }, { x: 0.45, z: 0.13, w: 0.3, h: 0.5, y: 0.06, turn: 30 }],
};
// clawd 的大小：身体宽 U 米，其余按比例。椅面 0.48，再垫一块坐垫，它坐在 SEAT 高
export const U = 0.6, SEAT = 0.7;
