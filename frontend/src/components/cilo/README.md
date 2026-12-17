# 第三方组件来源

本目录下的三个组件源码来自 [Cilo](https://cilo.sh)（Preline Labs Ltd.），按 MIT 协议引入：

- `thinking-orb/` —— Thinking Orb（`thinking-orb.tsx` + `thinking-orb-frames.tsx`）
- `beam/` —— Beam（`beam.tsx`）
- `working-arc/` —— Working Arc（`working-arc.tsx`）

原始来源：https://api.cilo.sh/r/styles/base-nova/<name>.json

## 许可证

```
MIT License

Copyright (c) 2026 Preline Labs Ltd.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 本项目做的修改（非原样）

Cilo 采用 shadcn + Base UI 的发行方式；本项目是 Radix + 自写 UI 组件、没有
`components.json`，因此**没有走 `npx shadcn add`**，而是把这三个只依赖
React + `cn` 的纯 React 组件按源码复制进来（其余 Cilo 组件依赖
`@base-ui/react`，未引入）。

改动仅两点：

1. 把 Tailwind 4.3.5 不生成 CSS 的类改成等价的任意值写法：
   `animation-duration-3200` → `[animation-duration:3.2s]`；
   `paused` → `[animation-play-state:paused]`；
   `running` → `[animation-play-state:running]`；
   `direction-reverse` → `[animation-direction:reverse]`。
2. `--beam-*` 配色变量写进 `frontend/src/index.css`（`halo` 按本项目的
   靛蓝强调色调过；其余三套保留原值）。

组件逻辑本身未改动。
