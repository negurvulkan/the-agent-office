# 署名和许可 · Credits and licenses

Claude Office 是非官方的同人作品，和 Anthropic 没有关系。"Claude" 和 "Claude Code" 是 Anthropic 的商标。

Claude Office is an unofficial fan project, not affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

## 主角 · The main character


| | |
| --- | --- |
| 角色设计 · Character design | ZipZipPipe，[《大AI和小AI们》](https://www.bilibili.com/video/BV1tE9XBbErS/) ("Big AI and Little AIs") |
| 参考图像 · Reference art | ApprenTice，[Claude-Girl](https://github.com/ApprenTice-Von/AI-Fanworks/tree/main/ApprenTice/AI-Girls-and-Chibis)，[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，照着做成了三维模型 · adapted into a 3D model |
| 三维模型 · 3D model | lazy088 为这个项目做的，用了 Claude Code、GPT 生图和 Tripo · Made for this project by lazy088, using Claude Code, GPT image generation and Tripo |
| 模型的许可 · Model license | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)：可以用、可以改，要署名，不能商用；改过的版本分享出去时，也用同样的许可 · Use it and change it with credit, not commercially, and share changes under the same license |

这份许可管两个文件：`sketch/hero/claude-chan.vrm`，和 `sketch/src/claude-chan.js`（里面嵌着一张眼珠图，和模型来自同一批画）；还管所有画着主角的图：截图、宣传片的片段，和程序的图标（`host/icon.ico`，`sketch/index.html` 里也嵌着两张小的）。模型是怎么做的，写在 `sketch/hero/LICENSE.md` 里。角色设计归 ZipZipPipe。原作者没有参与这个项目，我们也没有单独去问过；上面这份许可只管我们做的模型，给不了角色设计本身的许可。

This license covers two files: `sketch/hero/claude-chan.vrm`, and `sketch/src/claude-chan.js`, which has an iris image from the same set of drawings embedded in it. It also covers every picture of the character: the screenshots, the trailer clip and the program's icon (`host/icon.ico`, with two small copies embedded in `sketch/index.html`). `sketch/hero/LICENSE.md` explains how the model was made. The character design belongs to ZipZipPipe, who isn't involved in this project, and we haven't asked them. The license above covers the model we made. It can't grant rights to the character design itself.

## clawd


clawd 是 Claude Code 的吉祥物，属于 Anthropic。这里的是照着它用代码搭的，没有用官方的图。

clawd is the mascot of Claude Code and belongs to Anthropic. The ones here are modeled on it and built entirely in code. No official artwork is used.

## 代码 · Code

[MIT](LICENSE)。屋子、家具、桌上的杂物、窗外的东京、声音、界面，都是代码搭出来的，和代码一样用 MIT。主角的模型、`claude-chan.js`、画着她的图（截图、宣传片的片段、图标）不在里面，按上面那张表来。MIT 只管代码，不包括 clawd 这个形象，也不包括 "Claude"、"Claude Code" 这些名字，那些是 Anthropic 的。

[MIT](LICENSE). The rooms, the furniture, the clutter on the desks, Tokyo outside the windows, the sounds and the interface are all made in code, so the MIT license covers them too. The main character's model, `claude-chan.js`, and the pictures that show her (the screenshots, the trailer clip and the icon) are not covered. Their license is in the table above. The MIT license covers the code. It gives you no rights to clawd as a character, or to the names "Claude" and "Claude Code", which belong to Anthropic.

## 别人的库和字体 · Libraries and fonts

都在 `sketch/lib/` 里，是从 npm 上的包原样取来的，我们没有改过，各自的许可原文就在旁边。思源黑体和 JetBrains Mono 用的是 fontsource 切成小块的网页版；思源黑体旁边的 `NOTICE.txt` 是我们加的，补上原包漏掉的版权行。

They're all in `sketch/lib/`, taken as they are from their npm packages, each with its own license next to it. We haven't modified them. Noto Sans SC and JetBrains Mono are the web versions that fontsource splits into small pieces. We added the `NOTICE.txt` next to Noto Sans SC, for a copyright line the package leaves out.

| | 许可 · License | |
| --- | --- | --- |
| [three.js](https://threejs.org/) | MIT | © 2010–2026 three.js authors |
| [three-vrm](https://github.com/pixiv/three-vrm) | MIT | © 2019–2026 pixiv Inc. |
| [得意黑 Smiley Sans](https://github.com/atelier-anchor/smiley-sans) | SIL OFL 1.1 | © 2022–2024 atelierAnchor |
| [思源黑体 Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC) | SIL OFL 1.1 | © 2014–2021 Adobe |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | SIL OFL 1.1 | © 2020 The JetBrains Mono Project Authors |
