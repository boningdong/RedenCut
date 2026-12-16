<p align="center">
  <img src="src/assets/icons/designs/vaporwave-dark-pink-cyan-1024.png" alt="RedenCut 图标" width="120" height="120" />
</p>

<h1 align="center">RedenCut</h1>

<p align="center">
  <strong>播客剪辑？编辑文字就够了！</strong><br />
  RedenCut 是一款免费开源的 AI 播客剪辑工具，从转写到剪辑都在你的 Mac 上完成。
</p>

<p align="center">
  <a href="https://github.com/boningdong/RedenCut/releases/latest">下载 Mac 版（Apple 芯片）</a> ·
  <a href="#开始使用">开始使用</a> ·
  <a href="https://github.com/boningdong/RedenCut/issues">反馈问题</a> ·
  <a href="README.md">English</a>
</p>

## 用编辑文字去做播客剪辑

有句话不想留？只需在逐字稿里选中要删的内容，右键点击 **删减所选内容**。
在预览模式下点一下播放，就能听到跳过这句话的效果。

![选中文字，点击删减所选内容，播放时跳过划掉的那一段](docs/images/zh/transcript-editing.gif)

## 微调剪辑切口，让衔接更自然

多剪了半个字？拖一拖删减区域的边缘，就能把它找回来。
每次删减，RedenCut 都会自动加上交叉淡化，让前后两段声音自然衔接。
想调长或调短？放大波形，右键点击删减区域，选择 **编辑交叉淡化**，拖动任意一侧的控制点就行。

![拖动删减区域的边缘，放大波形，再拉长交叉淡化的时间](docs/images/zh/track-redaction.gif)

## 多轨联动，一起切、一起挪

把每个人的独立音轨关联到混音轨，剪辑时就不用反复对齐了。
有一支麦克风录进了咳嗽声？这一小段只用另外两支麦克风的录音就好。

![同步移动、切分关联音轨，再用其中两条音轨替换一小段混音](docs/images/zh/linked-recordings.gif)

## 更多功能

- **区分说话人**：为每位说话人设置名称，按说话人筛选转录文字。
- **多轨混音**：移动音频片段，调整各音轨的音量，也可以用 Auto Level 自动平衡人声。
- **用 Git 管理每一版剪辑**：逐字稿和剪辑记录都以纯文本保存。和搭档一起剪节目时，哪段删了、哪段挪了，都能对照着看。想改回上一版也没问题。

### 录音在本地处理

转录、说话人识别、剪辑和导出都在你的 Mac 上完成。
下载语音模型需要联网，下载后即可离线转录。

## 开始使用

1. 新建项目，导入录音。
2. 在 **设置 → 模型与依赖** 中下载语音模型。你可以只转录一条音轨，也可以转录全部音轨，支持中文和英文。
3. 选中想删减的文字，按 **Delete** 标记删减，再按空格键试听。
4. 保存项目，导出剪辑好的节目。

如果只用波形剪辑或做多轨混音，无需下载语音模型。

[剪辑快捷键](docs/key-mappings.md) · [如何更新 RedenCut](docs/updating.md)（英文）

### 支持的音频格式

| 操作 | 格式                                |
| ---- | ----------------------------------- |
| 导入 | WAV, MP3, FLAC, AAC, M4A, OGG, AIFF |
| 导出 | MP3, WAV, FLAC, AAC                 |

## 参与贡献

RedenCut 目前主要由作者本人维护，暂不接受涉及大规模改动的 PR。
如果你想参与开发，请先发邮件给作者，一起确认改动范围。

搭建开发环境、运行和测试 RedenCut 的步骤见[开发指南](docs/development.md)（英文）。

## 帮助与反馈

欢迎在 [GitHub Issues](https://github.com/boningdong/RedenCut/issues) 提出功能建议或反馈问题。
[问题反馈指南](docs/reporting-problems.md)（英文）介绍了如何描述问题，以及如何在需要时收集诊断日志。

## 致谢

RedenCut 使用了 Electron、React、FFmpeg、whisper.cpp、WhisperX、pyannote.audio 以及语音模型清单中列出的模型。

## 许可证

RedenCut 自身的代码以 [Apache 2.0 许可证](LICENSE)（Apache-2.0）开源。
第三方依赖和模型遵循各自的许可协议和访问条件。
