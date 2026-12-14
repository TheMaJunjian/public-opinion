import { discussionParts } from '@gonglun/core';

export function discussionText(raw: string, author: string, kind: string) {
  const { title, body } = discussionParts(raw, kind);
  return { title: title ?? `${author} 的${kind}`, body, hasTitle: title !== undefined };
}

export default function DiscussionText({ title, body }: ReturnType<typeof discussionText>) {
  return <>
    <h1>{title}</h1>
    {body && <p className="discussion-body">{body}</p>}
  </>;
}
