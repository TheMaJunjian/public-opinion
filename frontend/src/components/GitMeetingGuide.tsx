import { useTranslation } from '../i18n/useTranslation';
import './GitMeetingGuide.css';

export function GitHubTokenLink({ mode = 'write' }: { mode?: 'write' | 'read' }) {
  const t = useTranslation();
  return <a href={`https://github.com/settings/personal-access-tokens/new?name=Gonglun&issues=${mode}`}
    target="_blank" rel="noreferrer">{mode === 'write' ? t('创建发言令牌') : t('创建只读令牌')}</a>;
}

export function GitHubArchiveWorkflowLink() {
  const t = useTranslation();
  const base = import.meta.env.DEV ? location.origin : document.baseURI;
  const href = new URL(`${import.meta.env.BASE_URL}gonglun-archive.yml`, base).href;
  return <a href={href} download="gonglun-archive.yml">{t('下载讨论归档工作流')}</a>;
}

export function GitLiveSetup() {
  const t = useTranslation();
  const base = import.meta.env.DEV ? location.origin : document.baseURI;
  const href = new URL(import.meta.env.BASE_URL + 'gonglun-points.yml', base).href;
  return <details className="git-meeting-guide"><summary>{t('设置大规模实时讨论 · 启用仓库贡献点')}</summary>
    <p>{t('管理员为仓库设置一次，所有讨论 Issue 共用同一套贡献点规则。参会者只需在登记的公论站点打开 Issue 链接。')}</p>
    <p><strong>{t('每条文字或关系消耗 1 点。')}</strong>{t('成员登录 GitHub 后，每累计前台使用 1 分钟获得 1 点。 同一账号在多场讨论中的重叠时长只计一次。阅读不消耗贡献点。')}</p>
    <ol>
      <li>{t('准备好启用 Issues 的仓库。在仓库的 Actions 变量 ')}<code>GONGLUN_PUBLIC_ORIGIN</code>{t(' 填写部署了公论后端的 HTTPS 站点地址。 私有仓库还需设置仅可读取本仓库 Issues 的 Actions 密钥 ')}<code>GONGLUN_ARCHIVE_READ_TOKEN</code>{t('。')}</li>
      <li><a href={href} download="gonglun-points.yml">{t('下载贡献点工作流')}</a>{t('，提交到默认分支的 ')}<code>.github/workflows/gonglun-points.yml</code>{t('。 允许初始化任务写入 Issues、归档任务提交到默认分支，确认工作流运行成功。')}</li>
      <li>{t('新建或进入讨论，已打开的讨论可点“会议交换 → 立即同步”。看到“会议交换 · 实时”后，点“复制加入信息”邀请成员。')}</li>
    </ol>
    <p>{t('公论后端统一结算并推送发言，工作流按五分钟计划将新发言按 Issue 分批归档到 ')}<code>gonglun/live/</code>{t('。 升级旧版贡献点仓库时，后端会导入原有余额和已入账发言。')}</p>
  </details>;
}

function PersonalTokenSteps() {
  const t = useTranslation();
  return <>
    <p>{t('在 GitHub 生成细粒度个人访问令牌时，选择仓库所有者和讨论仓库。新建讨论或发言需要')}<b> Issues → Read and write</b>{t('，仅读取私有讨论可选 ')}<b>Issues → Read-only</b>{t('。 把生成的令牌粘贴到公论的「GitHub 访问令牌」。公开讨论可以留空直接阅读。 ')}<GitHubTokenLink /> · <GitHubTokenLink mode="read" /></p>
    <p>{t('为别人的个人仓库发言时，GitHub 对细粒度令牌有使用限制。受邀协作者可使用已授权仓库访问的 GitHub 登录， 或在了解授权范围后为自己的账号选择 classic 令牌。 ')}<a href="https://docs.github.com/zh/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens"
        target="_blank" rel="noreferrer">{t('查看 GitHub 的令牌权限和限制')}</a></p>
  </>;
}

export default function GitMeetingGuide({ hosted }: { hosted: boolean }) {
  const t = useTranslation();
  return <details className="git-meeting-guide">
    <summary>{t('首次使用 GitHub')}</summary>
    <ol>
      <li><strong>{t('新建讨论。')}</strong>{t('在公论选「新建讨论」，填写讨论名称。')}{hosted
          ? t('勾选「同时新建个人 GitHub 仓库」即可指定仓库名称及可见性，也可以取消勾选，填入一个已有仓库的地址。按提示授权 GitHub 后即可创建。')
          : <>{t('填写已有仓库地址和自己的令牌，再点「创建并进入讨论」。首次建仓可在 GitHub 选择仓库名称和可见性。 ')}<a href="https://github.com/new" target="_blank" rel="noreferrer">{t('在 GitHub 新建仓库')}</a></>}{t(' 已有仓库需在 Settings 中启用 Issues。仅限成员阅读时请选择私有仓库。')}</li>
      <li><strong>{t('邀请成员。')}</strong>{t('在讨论里点「会议交换 → 复制加入信息」，把讨论链接发给参与者。 仓库所有者、所属组织成员和受邀协作者可以参与。个人仓库可在 GitHub 的 ')}<b>Settings → Collaborators</b>{t(' 中邀请成员，由对方接受。 ')}<a href="https://docs.github.com/zh/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/inviting-collaborators-to-a-personal-repository"
          target="_blank" rel="noreferrer">{t('GitHub 邀请协作者说明')}</a></li>
      <li><strong>{t('加入讨论。')}</strong>{t('在「进入已有讨论」粘贴 Issue 链接可直达讨论。粘贴仓库地址可浏览开放和已关闭的 Issues，选择要进入的公论讨论。{0}', hosted ? t('要发言可点「GitHub 授权并进入讨论」。私有仓库需选择「公开和私有仓库」范围。只阅读公开讨论时可以点「只读进入公开讨论」。')
          : t('需要发言或读取私有讨论时，填写自己的令牌。公开讨论可以留空直接阅读。'))}</li>
    </ol>
    <p>{t('同一仓库可以开多场讨论，每场有独立的 Issue 链接。公论使用当前授权的 GitHub 用户名署名。普通讨论逐条写入 Issue 评论，启用集中结算的讨论实时推送并批量归档到仓库。 在「会议交换 → 查看仓库其他 Issues」可以按标题关键词或编号搜索，也可以点「新建讨论 Issue」在当前仓库开一场讨论。 请保留 Issue 中的讨论信息。公论会自动签名发言，正文被手改后，消息图会在原位置显示提示。')}</p>
    {hosted ? <details><summary>{t('改用个人访问令牌')}</summary><PersonalTokenSteps /></details> : <PersonalTokenSteps />}
    <details>
      <summary>{t('为讨论生成 JSONL 归档文件')}</summary>
      <p>{t('需要在仓库中保留一份讨论文件时，管理员可安装归档工作流。启用集中结算的仓库请同时更新归档工作流。 私有仓库还需在 Actions 密钥中设置限本仓库、可读取 Issues 的 GONGLUN_ARCHIVE_READ_TOKEN。单个归档上限为 32 MiB。')}</p>
      <p>{t('新版只归档签名中绑定了 GitHub 账号的发言。旧版仅用设备签名的发言可在原 Issue 评论或归档文件的 Git 提交历史中查看。')}</p>
      <ol>
        <li>{t('下载工作流，在讨论仓库的默认分支提交为 ')}<code>.github/workflows/gonglun-archive.yml</code>{t('。 仓库需要启用 GitHub Actions，并允许工作流写入该分支。 ')}<GitHubArchiveWorkflowLink /></li>
        <li>{t('同一仓库只需安装一次。每场讨论各有一个文件，例如第 17 号 Issue 的记录会写入 ')}<code>gonglun/discussion-17.jsonl</code>{t('。要补归档已有讨论，可在 GitHub 的 Actions 中打开归档工作流， 点击 ')}<b>Run workflow</b>{t('，填入 Issue 编号。')}</li>
      </ol>
    </details>
  </details>;
}
