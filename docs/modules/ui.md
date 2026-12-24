# 界面

React 加 Tailwind。产品上的要求见 [product](../product.md#界面)。

## 组件和样式

- 通用组件在 `src/ui/`，按 shadcn/ui 的写法（Radix + Tailwind），颜色在 `src/styles.css` 的 `@theme` 里接到自己的配色。题目和关卡按钮是游戏元素，单独画。
- **CSS 分层**：组件样式在 `@layer components`，Tailwind 工具类优先级更高。所以隐藏 Button 要用工具类，如 `hidden max-[760px]:inline-flex`。
- React Flow 和 KaTeX 的覆盖样式在层外，放进层里会失效。
- 类名不要和 Tailwind 工具类重名。
- `scrollIntoView` 写在 effect 里要加花括号：新版浏览器会返回 Promise，React 会把它当成清理函数。

## 动效

都写在 `src/styles.css` 的「动效」一节。进场的位移和缩放乘以 `--m`。系统开了「减弱动态效果」时 `--m` 为 0，只剩淡入淡出；设置里可以固定用完整动效（`src/motion.ts`）。

验收动效时先看 `<html data-motion>`：值是 `less` 时看不到位移，可能是系统选项，不是代码问题。

## 知识图

`src/Canvas.tsx` 用 React Flow，`src/layout.ts` 分两步：`place` 决定节点位置，`draw` 按位置画线和章节底色。拖动后只重画线。排版没有真随机，同一门课每次一样；节点不重叠、线不穿过别的节点，有测试把关。

## 路由

用 `location.hash`，定义在 `src/main.tsx` 的 `fromHash`：`#new`、`#courses`、`#library`、`#c-<id>`（知识图）、`#read-<id>`（闯关地图）。权限读到之前不显示内容，避免先闪出建课页。启动时读取失败会自动重试（`src/retry.ts`），因为后端可能比页面晚启动。
