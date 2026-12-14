// Preview, permalink and invitation must agree on where a title ends.
export function discussionText(raw: string, author: string, kind: string) {
  const content = raw.trim();
  const first = content.split('\n', 1)[0]!;
  const hasTitle = first.length <= 85 && kind !== '代码';
  return {
    title: hasTitle ? first : `${author} 的${kind}`,
    body: hasTitle ? content.slice(first.length).trim() : content,
    hasTitle,
  };
}

export default function DiscussionText({ title, body }: ReturnType<typeof discussionText>) {
  return <>
    <h1>{title}</h1>
    {body && <p className="discussion-body">{body}</p>}
  </>;
}
