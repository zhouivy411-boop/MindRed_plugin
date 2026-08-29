# MindRed (XHS Tag Extension)

Chrome 扩展框架，用于在小红书网页中实时识别当前可见帖子、把新增帖子发送到远端服务请求 tag，并把结果回写到网页 badge。

## 当前能力

- 扫描小红书 feed 中当前可见的帖子
- 提取帖子唯一标识符、标题、作者和 URL
- 在页面滚动、刷新、切页时更新可见队列
- 后台维护当前页面可见帖子的队列状态
- 新增帖子会自动发送到远端 tag 服务
- 空 tag 会按周期重新询问远端服务
- 标签结果会实时回写到页面 badge
- 日志页展示最新可见队列、tag 请求与历史记录

## 目录

- `content/`：DOM 扫描和可见队列上报
- `background/`：可见队列持久化、tag 请求调度和日志记录
- `core/`：tagger 等基础工具
- `logs/`：可见队列日志面板
- `utils/`：日志和 debounce

## 安装

1. 打开 Chrome 扩展管理页
2. 选择“加载已解压的扩展程序”
3. 选择这个仓库目录

## 日志页

- 点击扩展图标会直接打开队列日志面板
- 面板里会显示当前页面的可见帖子 id 队列、tag 请求记录和历史更新记录

## 远端 Tag 服务

- 默认会请求 `http://127.0.0.1:60000/v1/chat/completions`
- 如果你的远端服务地址不同，修改 `background/tag_client.js` 里的 `TAG_SERVICE_CONFIG.baseUrl`

## 后续建议

- 增加更稳的 XHS DOM selector fallback
- 给可见队列增加页面内高亮定位
