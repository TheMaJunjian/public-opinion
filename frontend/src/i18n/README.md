# 公论界面语言

网页首次打开时，按浏览器语言列表选择匹配的语言。没有匹配项时显示简体中文。手动切换后，选择保存在当前浏览器的 `gonglun.locale`，同源标签页会同步更新。语言包按需加载，生产版的离线缓存也包含语言包。

## 增加一种语言

1. 在 [locales.ts](locales.ts) 的 `locales` 中添加一个 BCP 47 语言标签，例如 `fr`。用该语言填写名称、按钮提示、标题、启动提示、书写方向、帮助地址和新建小结的提纲。两个语言选项显示切换按钮，三个及以上自动显示下拉菜单。
2. 添加 `src/i18n/fr/index.ts`，默认导出以中文界面原文为键的对象。可沿用 [en](en/index.ts) 的文件分组，保留键并翻译值。下面是开发时可用的最小示例，缺失的键会显示中文。

```ts
import type { Catalog } from '../messages';

export default {
  '登录': 'Se connecter',
  '关系类型': 'Type de relation',
  '回复': 'Répondre',
  '{0} 点': '{0} {0|point|points}',
} satisfies Catalog;
```

React 组件通过 `const t = useTranslation()` 订阅语言变化，普通格式化函数按调用时的语言使用 `translate()`。英语词表为中文键提供类型检查。把完整句子放进词表，使用 `{0}`、`{1}` 调整参数顺序。`{0|point|points}` 根据第一个参数和 `Intl.PluralRules` 在 one 和 other 之间选择。需要更多复数形式时需扩展格式化函数。日期使用 `dateFormatter` 或当前区域设置。

## 界面与原文

- 菜单、按钮、提示、无障碍标签、系统枚举和内置关系名随界面切换。显示关系时使用 `relationDisplayName(type)`。传输、保存和比较仍使用原始类型码。同一个词有多种译法时可用 `contextualLabel`，例如 `relation/通知` 显示 Notify，导航里的“通知”显示 Notifications。
- 消息正文、标题、作者、摘录、自定义标签、评论及已有草稿原样显示。即使正文恰好是“登录”或“回复”，也直接渲染。只把确定来自系统的标签交给 `systemLabel`。
- 界面内嵌用户数据时，把数据作为参数传入，例如 `t('由 {0} 发起', author)`。切换语言不会改写文件、重建消息或重新生成已有提纲。
- 弹窗、通知和其他跨语言保留的状态优先保存类型、参数或词条键，显示时再翻译。更正预览通过 `messageCorrectionFields` 取得选段和替换文字，操作说明单独翻译。筛选线程在语言变化后的第一次主页查询中接收当前词表。
- 对保留在页面上的请求错误，使用 `useErrorNotice()` 保存错误对象或源语言提示。将 `.message` 提前存为字符串会丢失重新格式化所需的字段和错误码。
- 导入文件时，用来源信息区分系统占位文字和真实数据。例如缺失作者时标记 `missingAuthor`，原作者确实叫“作者未提供”时保留其名字。文件提示使用 [archiveNotice.ts](archiveNotice.ts) 中的模板，把原始问题描述、编号和用户名作为普通参数保留。

## 验证

[i18n-source.test.mjs](../test/i18n-source.test.mjs) 检查直接写在 JSX 和无障碍属性中的中文，以及英文分组文件的遗漏和重复。对动态生成的文字，在 [i18n-dynamic.test.tsx](../test/i18n-dynamic.test.tsx) 中验证切换前后的界面，特别检查与系统词条同名的内容。

在仓库根目录执行 `npm test -- frontend/src/test/i18n frontend/tests/i18n-node` 和 `npm --workspace frontend run build`。Node 测试会直接导入会议和阅览模块，检查命令行工具在没有 Vite 的环境中能否启动。发布前检查不同语言的关系选择器、图中连线、表格、窄屏和离线打开。新增从右向左书写的语言时还需检查图形方向、键盘导航和布局。
