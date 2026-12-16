<p align="center">
  <img src="src/assets/icons/designs/vaporwave-dark-pink-cyan-1024.png" alt="RedenCut 图标" width="120" height="120" />
</p>

<h1 align="center">RedenCut</h1>

<p align="center">
  <strong>像编辑文字一样剪辑播客。</strong><br />
  RedenCut 是一款免费开源的播客剪辑工具，AI 在你的 Mac 上运行。
</p>

<p align="center">
  <a href="https://github.com/boningdong/RedenCut/releases/latest">下载 Mac 版（Apple 芯片）</a> ·
  <a href="#开始使用">开始使用</a> ·
  <a href="https://github.com/boningdong/RedenCut/issues">反馈问题</a> ·
  <a href="README.md">English</a>
</p>

## 选中文字，剪辑录音

开场白录了三遍，只想保留最后一遍？
在转录文字中选中前两遍，按 **Delete** 标记删减。
预览时会跳过这两段，想保留哪一段，随时都能恢复。

![选中文字后，波形上同步标出对应的删减片段](docs/images/zh/transcript-editing.gif)

## 在波形上微调删减范围

想去掉一声咳嗽，或是缩短两句话之间的停顿，可以直接在波形上标记删减。
拖动删减片段的两端，边听边调，让前后衔接更自然。

![在波形上选中一段录音并标记删减](docs/images/zh/track-redaction.gif)

## 关联录音，同步剪辑

将主持人和嘉宾的独立录音关联到主 Mix，剪辑时各条音轨保持同步。
如果嘉宾说话时主持人咳了一声，就可以单独用嘉宾的录音替换这一段。

![将独立录音关联到主 Mix，再用嘉宾的录音替换其中一段](docs/images/zh/linked-recordings.gif)

## 更多功能

- **区分说话人**：为每位说话人设置名称，按说话人筛选转录文字。
- **多轨混音**：移动音频片段，调整各音轨的音量，也可以用 Auto Level 自动平衡人声。
- **分享项目**：`.redencut` 项目包含录音、转录文字和剪辑记录。把项目发给别人，对方就能接着剪辑。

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
