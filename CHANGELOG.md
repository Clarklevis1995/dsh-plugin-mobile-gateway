# 版本记录

## 0.13.2

- 首页直接读取 DSH 的默认模型，连接和刷新不再依赖模型目录，避免出现 [#50](https://github.com/Clarklevis1995/dsh-plugin-mobile-gateway/issues/50) 中的接口不可用弹窗。
- 模型目录暂不可用时，全局和会话查询返回空列表及失败说明，保留当前选择。下次请求重新读取，权限拒绝、取消和业务错误照常处理。
- 兼容 `session/events` 与 `session/page` 历史翻页接口，支持可选的 agy-link 译文显示。移动协议仍为 3，Session 格式仍为 4。

## 0.13.1

- 已配对的移动端可以修改 Bot 群名称。在支持群头像的主机上，还可以上传、更换群头像或恢复默认成员拼图。
- 网关按主机能力分别声明 `bot-room-rename` 和 `bot-room-avatar`。只读团队不能修改群资料，每次更新仅允许提交群名称或头像中的一项。
- 移动协议仍为 3，Session 格式仍为 4。详见 [Bot 群资料](PROTOCOL.md#bot-群资料)。

## 0.13.0

- 修复 [#50](https://github.com/Clarklevis1995/dsh-plugin-mobile-gateway/issues/50) 的模型目录调用和控制器启动顺序。新版使用 `models/catalog` 和 `desktopFiles/canOpen`，保留旧版只读接口兼容。
- 沿用宿主的官方 ASR 设置与登录状态。已配对设备可通过 `speech-output-v1` 朗读用户指定的正文，关闭连接时取消合成。移动协议 3、Session 格式 4 保持不变。

## 0.12.4

版本准备日期为 2026 年 11 月 23 日。适配 DSH 0.2.2-rc.5，需要 Node.js 24.9+。

### 连接器上下文控制

- 通用设置新增「向模型提供手机连接器」开关，默认保留原有开启行为；关闭后，后续模型请求不再注入来源手机说明及 phone_* 工具定义，并拒绝旧工具调用。按网关实例持久保存，不关闭聊天、配对、文件传输，不撤销设备授权，App 无需更新。
- 关闭时取消等待中的连接器调用；已发出的写操作保留 outcome_unknown 语义，避免重复写入。已经进入模型请求或历史的内容不会自动移除。详见 [连接器说明](docs/phone-connectors.md#模型上下文开关)。


## 0.12.3

版本准备日期为 2026 年 11 月 22 日。

### DSH 0.2.2-rc.5 兼容性

- Host 契约验证基线由 RC.3 更新至 RC.5，插件版本号更新至 0.12.3，移动协议 3 与 Session 格式 4 不变。
- 补充 `CONTENT_REFUSED` 的实时转发和精简历史回归，保留宿主拒答原因；提取失败 attempt 最后一次累计 usage，修复精简历史删除 stream 后失败请求用量丢失的问题，不叠加累计快照；无需改写既有 RPC。
- 新增 [RC.5 兼容性评估](docs/dsh-0.2.2-rc.5-compatibility-audit.md)，说明 RC.4/RC.5 增量、自动搜索路由、模型 API 中转配置与 App 验收要求。

## 0.12.2

版本准备日期为 2026 年 11 月 18 日。适配 DSH 0.2.2-rc.3，需要 Node.js 24.9+。

- Linux 网关通用设置新增「持久化后台运行」，使用 systemd 用户服务托管 DSH Web，支持 SSH 断开后运行及开机自动启动；工具菜单的重启、停止适配后台服务。关闭开关取消自动启动，当前进程继续运行。详见 [Linux 后台运行说明](docs/linux-background-service.md)。真实 Linux 服务器的断线与开机恢复仍待验收。
- 修复旧会话 `agentPreset: null` 被误判为状态不可用的问题，独立依据持久化元数据判断模式锁定，不回填默认预设；移动端同步兼容成功响应中的空预设。详见 [会话模式接入说明](docs/session-agent-preset-app-integration.md)。
- 健康摘要支持 `schemaVersion: 2` 的 13 项固定指标，校验单位、聚合方式、数值及时间范围，继续兼容旧版手机的步数与睡眠回包。详见 [健康摘要协议](docs/health-summary.md)。

## 0.12.1

版本准备日期为 2026 年 11 月 14 日。

### DSH 0.2.2-rc.3 兼容性

- Host 适配基线更新至 RC.3；修复新版团队投影不含 `members` 导致的 `internal: invalid team projection`。查询、历史/会话快照、控制基线、批量和旧式投影统一兼容，保留 `enabled/tasks/failure` 与严格类型校验。
- 适配新版子代理继续对话与 `interruptByUser` 中断接口；写入前验证直接父子地址，RC.1 宿主保留旧请求路径。
- 新增 `agent-team-mode-v1`，支持根会话开启/关闭 Team 模式，写入后读取宿主投影确认结果；保留历史任务和子代理，旧 RC.1 不提供此写能力。App 按 capability 接入。
- 更新团队 App 接入指南：成员目录、enabled 空团队、ownerId/name 匹配与多层身份路径。移动协议仍为 3，Session 格式仍为 4；详细升级评估、移动端工作项及验证边界见 [RC.3 兼容性说明](docs/dsh-0.2.2-rc.3-compatibility-audit.md)。

## 0.12.0

版本准备日期为 2026 年 11 月 5 日。

### 运行环境与兼容性

- Host 适配基线更新至 DSH 0.2.2-rc.1，最低 Node.js 版本提高至 24.9。
- 适配 Host 的 `changes[]` 批量投影，恢复任务、目标、轮次大纲、团队、子代理和待处理消息的实时同步。
- 适配新版图片读取参数，通过会话历史定位完整附件引用，支持用户图片、工具生图、PTC 图片及深历史读取，并保留会话范围校验。
- Session 持久格式为 V4，移动端通过新增 capability 发现对应能力。

### 新增功能

- `message-quotes-v1` 支持有序文字与引用片段。引用按 DSH Web 的 Markdown 规则保存，实时、历史和排队消息提供紧凑预览数据，排队消息支持引用编辑。
- 普通消息的显式 `requestId` 传递至 Host，用户实时消息提供对应 ID，便于移动端关联发送确认与历史回显。
- `schedule-management-v2` 提供宿主级分页、任务详情、创建、修改、暂停、恢复、立即执行和清理已结束任务，支持既有会话、首次新建并复用会话、每次新建会话三个投递目标。
- 定时任务编辑通过 `expectedUpdatedAt` 检测并发冲突，旧移动端的列表、编辑和删除请求通过适配层转换。
- `plugin-updates-v1` 提供可更新版本查询、插件更新、更新进度、旧版本恢复结果及 Markdown 详情读取。
- 插件“通用设置”新增界面语言选项，默认跟随 DSH 并即时更新。可手动选择简体中文、English 和日本語，偏好保存在当前浏览器。DSH 其他语言使用英文显示。

### 移动端接入

聊天引用、宿主级任务与插件更新页面按 `hello.capabilities` 接入。字段、请求与响应示例、冲突处理、断线恢复和双平台验收用例见 [DSH 0.2.2-rc.1 移动端适配说明](docs/dsh-0.2.2-rc.1-mobile-integration.md)。

### 验证

网关完整回归、官方 0.2.2-rc.1 发布包的隔离契约检查以及 npm/pnpm 安装检查已通过。语言功能通过 28 项界面检查，并验证了真实 DSH LocaleRuntime 的订阅与切换。真实 Android/iOS 页面、插件更新与任务触发需完成端到端联调。
