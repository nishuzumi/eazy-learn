# 开发文档

轻松学（英文名 Eazy Learn）是一个适用于任何领域的学习 agent：对话画出知识图，再为每个知识点出一节闯关小课。功能介绍和使用方法见仓库根目录的 [README](../README.zh.md)，这里写给改代码的人。

## 阅读顺序

1. [architecture.md](architecture.md)：三个版本、数据流、目录、数据格式、安全边界。
2. [product.md](product.md)：产品规则。改功能、文案或提示词前必读。
3. [operations.md](operations.md)：本地开发、检查、部署、环境变量、已知问题。
4. 要改哪一块，再读对应的模块文档：

| 文档 | 内容 |
|---|---|
| [modules/generation.md](modules/generation.md) | 对话、大纲、出题、画图、审校，模型选择和实测 |
| [modules/learning.md](modules/learning.md) | 进度、等级、重考、复习、难点、助教、知识库、跨课程复习 |
| [modules/sources.md](modules/sources.md) | 用 PDF、网页、图片建课，前置摸底 |
| [modules/sharing.md](modules/sharing.md) | 大纲、母本、子本，分享码、文件、课程库、局域网 |
| [modules/code-and-plugins.md](modules/code-and-plugins.md) | 在浏览器里运行 Python，插件 |
| [modules/local-engines.md](modules/local-engines.md) | 本地版怎么驱动 agent，自定义接口，主人身份 |
| [modules/site.md](modules/site.md) | 网站版的登录、存储、限流、隐私、模型直连 |
| [modules/ui.md](modules/ui.md) | 组件、样式分层、动效、知识图画布 |
| [modules/i18n.md](modules/i18n.md) | 界面的中英文 |

## 改了什么，更新哪篇

| 改动 | 更新 |
|---|---|
| 产品规则、文案约定 | [product.md](product.md) |
| 目录、数据格式、存储位置、安全边界 | [architecture.md](architecture.md) |
| 提示词、角色、检查、默认模型，或重新实测 | [modules/generation.md](modules/generation.md) |
| 某个模块的做法或限制 | 对应的模块文档 |
| 环境变量、命令、部署、域名、已知问题 | [operations.md](operations.md) |
| 多存一种数据、换服务商、改保留时间 | [隐私说明的同步要求](operations.md#隐私说明) |

一件事只写在一处，别处用链接。写清限制的原因，不写过程和日期；实测数据和外部规范的日期除外。

`README.md`（英文，GitHub 首页显示）和 `README.zh.md`（中文）内容对应，改一份时同步另一份。截图在 `images/`，每张分 `.zh`、`.en`；重拍时用示例课和测试账号，不要出现真实用户的内容。
