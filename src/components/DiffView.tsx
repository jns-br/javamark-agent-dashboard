import { codeToHtml } from "shiki";

/** Server component: syntax-highlighted unified diff. */
export async function DiffView({ diff }: { diff: string }) {
  const html = await codeToHtml(diff, { lang: "diff", theme: "github-dark-dimmed" });
  return (
    <div
      className="max-h-96 overflow-auto rounded-lg border border-zinc-800 text-xs [&_pre]:!bg-zinc-950 [&_pre]:p-3"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
